/**
 * Zero-cost enforcement: a live catalog of OpenRouter models with their *published pricing*.
 *
 * A remote model may be called only when the catalog positively shows every price component as zero.
 * Unknown pricing, a missing model, or a stale/unreachable catalog all fail closed (the route is
 * refused). This is an application-level guard; it complements — and cannot replace — a spending
 * limit configured on the provider account itself.
 */
import type { Logger } from 'pino';
import type { Database } from '../database/db.js';

export interface ModelInfo {
  id: string;
  name: string;
  contextLength: number | null;
  pricing: Record<string, string>;
  supported: string[];
}

export type Verdict =
  | { allowed: true; reason: 'free' }
  | {
      allowed: false;
      reason: 'paid' | 'unknown-pricing' | 'not-in-catalog' | 'catalog-unavailable' | 'not-allowlisted';
    };

const STATE_KEY = 'openrouter-model-catalog';

/** True only when every published price component parses to exactly 0. */
export function isZeroPricing(pricing: Record<string, unknown> | null | undefined): boolean | null {
  if (!pricing || typeof pricing !== 'object') return null;
  const values = Object.values(pricing);
  if (!values.length) return null;
  for (const v of values) {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    if (!Number.isFinite(n)) return null; // unknown component → unknown pricing
    if (n !== 0) return false;
  }
  return true;
}

export class ModelCatalog {
  private models = new Map<string, ModelInfo>();
  private fetchedAt = 0;

  constructor(
    private readonly db: Database,
    private readonly fetchJson: (url: string) => Promise<unknown>,
    private readonly log: Logger,
    private readonly opts: { maxAgeMs?: number; allowlist?: string[] } = {},
    private readonly clock: () => number = Date.now,
  ) {
    const row = db.get<{ value: string }>('SELECT value FROM runtime_state WHERE key = ?', [STATE_KEY]);
    if (row) {
      try {
        const saved = JSON.parse(row.value) as { fetchedAt: number; models: ModelInfo[] };
        this.models = new Map(saved.models.map((m) => [m.id, m]));
        this.fetchedAt = saved.fetchedAt;
      } catch {
        /* ignore corrupt snapshot */
      }
    }
  }

  get age(): number {
    return this.fetchedAt ? this.clock() - this.fetchedAt : Infinity;
  }

  get size(): number {
    return this.models.size;
  }

  get lastFetched(): number {
    return this.fetchedAt;
  }

  /** Refresh from OpenRouter's public model list (no credentials needed). */
  async refresh(): Promise<{ ok: boolean; count: number; error?: string }> {
    try {
      const json = (await this.fetchJson('https://openrouter.ai/api/v1/models')) as {
        data?: Array<{
          id: string;
          name?: string;
          context_length?: number;
          pricing?: Record<string, string>;
          supported_parameters?: string[];
        }>;
      };
      if (!json?.data?.length) throw new Error('empty catalog');
      this.models = new Map(
        json.data.map((m) => [
          m.id,
          {
            id: m.id,
            name: m.name ?? m.id,
            contextLength: m.context_length ?? null,
            pricing: m.pricing ?? {},
            supported: m.supported_parameters ?? [],
          },
        ]),
      );
      this.fetchedAt = this.clock();
      this.db.run(
        'INSERT INTO runtime_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [STATE_KEY, JSON.stringify({ fetchedAt: this.fetchedAt, models: [...this.models.values()] })],
      );
      return { ok: true, count: this.models.size };
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'model catalog refresh failed');
      return { ok: false, count: this.models.size, error: (err as Error).message };
    }
  }

  get(id: string): ModelInfo | undefined {
    return this.models.get(id);
  }

  supports(id: string, param: string): boolean {
    return this.models.get(id)?.supported.includes(param) ?? false;
  }

  /** May this model be called? Fails closed on anything but positively verified zero pricing. */
  verdict(id: string): Verdict {
    const allow = this.opts.allowlist;
    if (allow?.length && !allow.includes(id)) return { allowed: false, reason: 'not-allowlisted' };
    if (this.age > (this.opts.maxAgeMs ?? 48 * 3_600_000))
      return { allowed: false, reason: 'catalog-unavailable' };
    const m = this.models.get(id);
    if (!m) return { allowed: false, reason: 'not-in-catalog' };
    const zero = isZeroPricing(m.pricing);
    if (zero === null) return { allowed: false, reason: 'unknown-pricing' };
    if (!zero) return { allowed: false, reason: 'paid' };
    return { allowed: true, reason: 'free' };
  }
}

// ── Circuit breakers ──────────────────────────────────────────────────────────

/** Per-route circuit breaker: repeated outages or rate limits open the circuit with exponential cooldown. */
export class CircuitBreakers {
  private state = new Map<string, { failures: number; openUntil: number }>();

  constructor(
    private readonly clock: () => number = Date.now,
    private readonly opts: { threshold?: number; baseMs?: number; maxMs?: number } = {},
  ) {}

  isOpen(key: string): boolean {
    const s = this.state.get(key);
    return !!s && s.openUntil > this.clock();
  }

  success(key: string) {
    this.state.delete(key);
  }

  failure(key: string) {
    const s = this.state.get(key) ?? { failures: 0, openUntil: 0 };
    s.failures++;
    if (s.failures >= (this.opts.threshold ?? 2)) {
      const base = this.opts.baseMs ?? 60_000;
      s.openUntil =
        this.clock() +
        Math.min(this.opts.maxMs ?? 30 * 60_000, base * 2 ** (s.failures - (this.opts.threshold ?? 2)));
    }
    this.state.set(key, s);
  }

  snapshot(): Array<{ key: string; failures: number; openUntil: number }> {
    return [...this.state].map(([key, s]) => ({ key, ...s }));
  }
}
