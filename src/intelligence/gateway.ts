import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import type { AppConfig, SiProviderKind } from '../configuration/schema.js';
import type { Database } from '../database/db.js';
import { AnthropicProvider } from './providers/anthropic.js';
import { OpenAICompatibleProvider } from './providers/openaiCompatible.js';
import {
  ProviderError,
  type CompletionRequest,
  type CompletionResult,
  type LlmProvider,
} from './providers/types.js';

export type Purpose =
  'assistant' | 'classification' | 'summarization' | 'verification' | 'analysis' | 'briefing';

export class BudgetExceededError extends Error {
  constructor(
    readonly scope: 'daily' | 'monthly',
    readonly spent: number,
    readonly limit: number,
  ) {
    super(`SI ${scope} budget exhausted ($${spent.toFixed(4)} of $${limit.toFixed(2)})`);
    this.name = 'BudgetExceededError';
  }
}

export class SiDisabledError extends Error {
  constructor() {
    super('No SI provider is configured');
    this.name = 'SiDisabledError';
  }
}

const LOCAL: SiProviderKind[] = ['ollama', 'llamacpp'];

export function buildProvider(
  kind: SiProviderKind,
  cfg: AppConfig,
  override?: { baseUrl?: string },
): LlmProvider {
  if (kind === 'anthropic') {
    if (!cfg.si.apiKey) throw new Error('SI_API_KEY is required for anthropic');
    return new AnthropicProvider({ apiKey: cfg.si.apiKey, timeoutMs: cfg.si.timeoutMs });
  }
  return new OpenAICompatibleProvider(kind, {
    baseUrl: override?.baseUrl ?? cfg.si.baseUrl,
    apiKey: LOCAL.includes(kind) ? undefined : cfg.si.apiKey,
    allowPrivate: cfg.si.allowPrivateEndpoint,
    userAgent: cfg.http.userAgent,
  });
}

interface Route {
  provider: LlmProvider;
  model: string;
  local: boolean;
}

/**
 * Every model call in EPOCH goes through here: model routing per purpose, fallback chain,
 * hard daily/monthly spend limits (checked *before* the call with a worst-case estimate),
 * a usage ledger, and a result cache for deterministic analysis tasks.
 */
export class SiGateway {
  private primary: LlmProvider | null = null;
  private local: Route | null = null;

  constructor(
    private readonly db: Database,
    private readonly cfg: AppConfig,
    private readonly log: Logger,
    providers?: { primary?: LlmProvider | null; local?: Route | null },
  ) {
    if (providers) {
      this.primary = providers.primary ?? null;
      this.local = providers.local ?? null;
      return;
    }
    if (cfg.si.enabled) this.primary = buildProvider(cfg.si.provider, cfg);
    const lf = cfg.si.localFallback;
    if (lf) {
      this.local = {
        provider: buildProvider(
          lf.provider,
          { ...cfg, si: { ...cfg.si, allowPrivateEndpoint: true } },
          { baseUrl: lf.baseUrl },
        ),
        model: lf.model,
        local: true,
      };
    }
  }

  get available(): boolean {
    return this.primary !== null || this.local !== null;
  }

  modelFor(purpose: Purpose): string | undefined {
    const m = this.cfg.si.models;
    const byPurpose: Partial<Record<Purpose, string | undefined>> = {
      classification: m.classification,
      summarization: m.summarization,
      verification: m.verification,
      analysis: m.analysis,
      briefing: m.summarization,
    };
    return byPurpose[purpose] ?? this.cfg.si.model;
  }

  private isLocalPrimary(): boolean {
    return LOCAL.includes(this.cfg.si.provider);
  }

  costOf(promptTokens: number, completionTokens: number, local: boolean): number {
    if (local) return 0;
    const p = this.cfg.si.pricing;
    return (promptTokens * p.inputPerMTokUsd + completionTokens * p.outputPerMTokUsd) / 1_000_000;
  }

  spent(guildId: string | null, sinceMs: number): number {
    const row = guildId
      ? this.db.get<{ s: number | null }>(
          'SELECT SUM(cost_usd) AS s FROM si_usage WHERE guild_id = ? AND created_at >= ?',
          [guildId, sinceMs],
        )
      : this.db.get<{ s: number | null }>('SELECT SUM(cost_usd) AS s FROM si_usage WHERE created_at >= ?', [
          sinceMs,
        ]);
    return row?.s ?? 0;
  }

  budgetStatus(now = Date.now()) {
    const d = new Date(now);
    const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    return {
      day: { spent: this.spent(null, dayStart), limit: this.cfg.si.dailyBudgetUsd },
      month: { spent: this.spent(null, monthStart), limit: this.cfg.si.monthlyBudgetUsd },
    };
  }

  /** Throws BudgetExceededError if the worst-case cost of this call would cross a limit. */
  checkBudget(estimatedUsd: number, now = Date.now()): void {
    const b = this.budgetStatus(now);
    if (b.day.spent + estimatedUsd > b.day.limit)
      throw new BudgetExceededError('daily', b.day.spent, b.day.limit);
    if (b.month.spent + estimatedUsd > b.month.limit)
      throw new BudgetExceededError('monthly', b.month.spent, b.month.limit);
  }

  usage(guildId: string, sinceMs: number) {
    return this.db.all<{
      purpose: string;
      provider: string;
      model: string;
      calls: number;
      prompt: number;
      completion: number;
      cost: number;
      failures: number;
    }>(
      `SELECT purpose, provider, model, COUNT(*) AS calls, SUM(prompt_tokens) AS prompt, SUM(completion_tokens) AS completion,
              SUM(cost_usd) AS cost, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failures
       FROM si_usage WHERE guild_id = ? AND created_at >= ? GROUP BY purpose, provider, model ORDER BY cost DESC`,
      [guildId, sinceMs],
    );
  }

  userCalls(guildId: string, userId: string, sinceMs: number): number {
    return (
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM si_usage WHERE guild_id = ? AND user_id = ? AND purpose = 'assistant' AND created_at >= ?",
        [guildId, userId, sinceMs],
      )?.n ?? 0
    );
  }

  private record(
    guildId: string,
    userId: string | null,
    purpose: Purpose,
    route: Route,
    r: Pick<CompletionResult, 'promptTokens' | 'completionTokens'> | null,
    ok: boolean,
  ) {
    this.db.run(
      `INSERT INTO si_usage (guild_id, user_id, purpose, provider, model, prompt_tokens, completion_tokens, cost_usd, ok, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        guildId,
        userId,
        purpose,
        route.provider.kind,
        route.model,
        r?.promptTokens ?? 0,
        r?.completionTokens ?? 0,
        r ? this.costOf(r.promptTokens, r.completionTokens, route.local) : 0,
        ok ? 1 : 0,
        Date.now(),
      ],
    );
  }

  private routes(purpose: Purpose): Route[] {
    const out: Route[] = [];
    const model = this.modelFor(purpose);
    if (this.primary && model) {
      const local = this.isLocalPrimary();
      out.push({ provider: this.primary, model, local });
      for (const fb of this.cfg.si.fallbackModels)
        if (fb !== model) out.push({ provider: this.primary, model: fb, local });
    }
    if (this.local) out.push(this.local);
    return out;
  }

  /**
   * Run a completion through the fallback chain. Paid routes are skipped (not exceeded) when the budget
   * would be crossed; a local route, if configured, still serves the request.
   */
  async complete<T>(
    purpose: Purpose,
    guildId: string,
    userId: string | null,
    req: Omit<CompletionRequest<T>, 'model'>,
    opts: { cache?: boolean } = {},
  ): Promise<CompletionResult<T>> {
    const routes = this.routes(purpose);
    if (!routes.length) throw new SiDisabledError();
    const cacheKey = opts.cache
      ? createHash('sha256')
          .update(JSON.stringify([purpose, routes[0]!.model, req.system, req.messages, req.maxTokens]))
          .digest('hex')
      : null;
    if (cacheKey) {
      const hit = this.db.get<{ result: string }>(
        'SELECT result FROM si_analysis_cache WHERE cache_key = ?',
        [cacheKey],
      );
      if (hit) {
        const cached = JSON.parse(hit.result) as CompletionResult<T>;
        if (!req.schema || req.schema.safeParse(cached.parsed).success) return cached;
      }
    }
    const inputChars = req.system.length + req.messages.reduce((a, m) => a + m.content.length, 0);
    let lastErr: unknown = null;
    let budgetErr: BudgetExceededError | null = null;
    for (const route of routes) {
      if (!route.local) {
        try {
          // Worst case: ≤1 token per input character (+ chat-template overhead) and the full output allowance.
          // Refusing on this upper bound is what guarantees a call can never push spend past the limit.
          this.checkBudget(this.costOf(inputChars + 64, req.maxTokens, false));
        } catch (e) {
          budgetErr = e as BudgetExceededError;
          continue;
        }
      }
      try {
        const res = await route.provider.complete<T>({
          ...req,
          model: route.model,
          timeoutMs: req.timeoutMs ?? this.cfg.si.timeoutMs,
        });
        this.record(guildId, userId, purpose, route, res, true);
        if (cacheKey) {
          this.db.run(
            'INSERT OR REPLACE INTO si_analysis_cache (cache_key, result, created_at) VALUES (?, ?, ?)',
            [cacheKey, JSON.stringify(res), Date.now()],
          );
        }
        return res;
      } catch (err) {
        lastErr = err;
        this.record(guildId, userId, purpose, route, null, false);
        this.log.warn(
          { provider: route.provider.kind, model: route.model, err: (err as Error).message },
          'SI route failed',
        );
        if (
          err instanceof ProviderError &&
          (err.kind === 'auth' || err.kind === 'bad-request') &&
          route === routes[0] &&
          routes.length === 1
        )
          break;
      }
    }
    if (budgetErr && !lastErr) throw budgetErr;
    if (lastErr instanceof Error) throw lastErr;
    throw budgetErr ?? new SiDisabledError();
  }
}
