import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import type { AppConfig, SiProviderKind } from '../configuration/schema.js';
import type { Database } from '../database/db.js';
import { AnthropicProvider } from './providers/anthropic.js';
import { OpenAICompatibleProvider } from './providers/openaiCompatible.js';
import { z } from 'zod';
import { CircuitBreakers, type ModelCatalog } from './catalog.js';
import {
  ProviderError,
  type CompletionRequest,
  type CompletionResult,
  type LlmProvider,
} from './providers/types.js';

export type Purpose =
  'assistant' | 'classification' | 'summarization' | 'verification' | 'analysis' | 'briefing' | 'radar';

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

/** Compact, model-readable description of a Zod output contract (appended to schema-bound prompts). */
export function schemaInstructions(schema: z.ZodType): string {
  const js = z.toJSONSchema(schema, { io: 'input' });
  return (
    'Respond with ONE JSON object and nothing else (no prose, no code fences). It must use exactly these keys and types; ' +
    'use null or [] where information is not available in the provided material:\n' +
    JSON.stringify(js)
  );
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
    reasoning: cfg.si.reasoning,
  });
}

interface Route {
  provider: LlmProvider;
  model: string;
  local: boolean;
  /** Purposes a local route may serve (default: si.localPurposes). */
  purposes?: readonly Purpose[];
}

/**
 * Every model call in EPOCH goes through here: model routing per purpose, fallback chain,
 * hard daily/monthly spend limits (checked *before* the call with a worst-case estimate),
 * a usage ledger, and a result cache for deterministic analysis tasks.
 */
export class SiGateway {
  private primary: LlmProvider | null = null;
  private locals: Route[] = [];
  /** Zero-cost enforcement (production): remote routes must be verified free in the live catalog. */
  catalog: ModelCatalog | null = null;
  readonly breakers: CircuitBreakers;
  /** Models that reject `reasoning: { enabled: false }` (learned at runtime). */
  private readonly reasoningMandatory = new Set<string>();

  constructor(
    private readonly db: Database,
    private readonly cfg: AppConfig,
    private readonly log: Logger,
    providers?: {
      primary?: LlmProvider | null;
      local?: Route | null;
      locals?: Route[];
      catalog?: ModelCatalog | null;
    },
    private readonly clock: () => number = Date.now,
  ) {
    this.breakers = new CircuitBreakers(clock);
    if (providers) {
      this.primary = providers.primary ?? null;
      this.locals = [...(providers.locals ?? []), ...(providers.local ? [providers.local] : [])];
      this.catalog = providers.catalog ?? null;
      return;
    }
    if (cfg.si.enabled) this.primary = buildProvider(cfg.si.provider, cfg);
    const local = (lf: { provider: (typeof cfg.si)['provider']; baseUrl: string; model: string }) =>
      buildProvider(
        lf.provider,
        { ...cfg, si: { ...cfg.si, allowPrivateEndpoint: true } },
        { baseUrl: lf.baseUrl },
      );
    // Larger local models first, the tiny last-resort fallback last.
    for (const m of cfg.si.localModels)
      this.locals.push({
        provider: local(m),
        model: m.model,
        local: true,
        ...(m.purposes ? { purposes: m.purposes } : {}),
      });
    const lf = cfg.si.localFallback;
    if (lf) this.locals.push({ provider: local(lf), model: lf.model, local: true });
  }

  get available(): boolean {
    return this.primary !== null || this.locals.length > 0;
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
    // Local models only serve the tasks they are trusted with (the tiny fallback: classification only).
    for (const l of this.locals) if ((l.purposes ?? this.cfg.si.localPurposes).includes(purpose)) out.push(l);
    return out;
  }

  /** Requests made today (UTC) by provider/model — for per-provider request budgets. */
  requestsToday(provider: string, model?: string, now = this.clock()): number {
    const d = new Date(now);
    const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return (
      this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM si_usage WHERE provider = ? ${model ? 'AND model = ?' : ''} AND created_at >= ?`,
        model ? [provider, model, dayStart] : [provider, dayStart],
      )?.n ?? 0
    );
  }

  /** Why a route may not be used right now (null = usable). Recorded in the route audit log. */
  private routeBlock(route: Route): string | null {
    const key = `${route.provider.kind}:${route.model}`;
    if (!route.local && this.catalog && this.cfg.si.zeroCost) {
      const v = this.catalog.verdict(route.model);
      if (!v.allowed) return `rejected:${v.reason}`;
    }
    if (this.breakers.isOpen(key)) return 'circuit-open';
    if (!route.local) {
      const b = this.cfg.si.requestBudgets;
      if (this.requestsToday(route.provider.kind) >= b.perProviderPerDay) return 'request-budget:provider';
      if (this.requestsToday(route.provider.kind, route.model) >= b.perModelPerDay)
        return 'request-budget:model';
    }
    return null;
  }

  private routeEvent(route: Route, purpose: Purpose, event: string, detail: string | null = null) {
    this.db.run(
      'INSERT INTO si_route_events (provider, model, purpose, event, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [route.provider.kind, route.model, purpose, event, detail?.slice(0, 300) ?? null, this.clock()],
    );
  }

  routeEvents(sinceMs: number) {
    return this.db.all<{ provider: string; model: string; event: string; n: number }>(
      'SELECT provider, model, event, COUNT(*) AS n FROM si_route_events WHERE created_at >= ? GROUP BY 1,2,3 ORDER BY n DESC',
      [sinceMs],
    );
  }

  /** Route table for /epoch models: configured order, verdicts and live state. */
  routeStatus(purpose: Purpose = 'analysis') {
    return this.routes(purpose).map((r) => ({
      provider: r.provider.kind,
      model: r.model,
      local: r.local,
      block: this.routeBlock(r),
      verdict: !r.local && this.catalog ? this.catalog.verdict(r.model) : null,
      contextLength: this.catalog?.get(r.model)?.contextLength ?? null,
      requestsToday: this.requestsToday(r.provider.kind, r.model),
    }));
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
    opts: { cache?: boolean; requireZeroCost?: boolean } = {},
  ): Promise<CompletionResult<T>> {
    const routes = this.routes(purpose).filter(
      (route) =>
        !opts.requireZeroCost ||
        route.local ||
        (route.provider.kind === 'openrouter' && this.catalog?.verdict(route.model).allowed),
    );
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
      const block = this.routeBlock(route);
      if (block) {
        this.routeEvent(route, purpose, block);
        continue;
      }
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
      const key = `${route.provider.kind}:${route.model}`;
      const call = (reasoning: 'off' | 'default', maxTokens: number) =>
        route.provider.complete<T>({
          ...req,
          // Show the model the exact output contract (models otherwise invent their own field names).
          ...(req.schema ? { system: `${req.system}\n\n${schemaInstructions(req.schema)}` } : {}),
          maxTokens,
          model: route.model,
          timeoutMs: req.timeoutMs ?? this.cfg.si.timeoutMs,
          reasoning,
          strictSchema: !!req.schema && !!this.catalog?.supports(route.model, 'structured_outputs'),
        });
      try {
        let res: CompletionResult<T>;
        const mandatory = this.reasoningMandatory.has(route.model);
        try {
          res = await call(mandatory ? 'default' : 'off', mandatory ? req.maxTokens * 3 : req.maxTokens);
        } catch (e) {
          if (!(e instanceof ProviderError && /reasoning is mandatory/i.test(e.message))) throw e;
          // Some models cannot disable reasoning: remember, and retry once with a larger allowance.
          this.reasoningMandatory.add(route.model);
          this.record(guildId, userId, purpose, route, null, false);
          res = await call('default', req.maxTokens * 3);
        }
        this.breakers.success(key);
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
        const kind = err instanceof ProviderError ? err.kind : 'unavailable';
        if (kind === 'rate-limited' || kind === 'unavailable') this.breakers.failure(key);
        this.routeEvent(route, purpose, `error:${kind}`, (err as Error).message);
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
