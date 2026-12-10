import type { QueryOutcome, RawHit, SearchProvider, SubQuery } from './types.js';

/**
 * Run subqueries against providers concurrently: a global concurrency cap, a per-provider cap (so one
 * slow or rate-limited provider cannot starve the others), a timeout per call, one retry with
 * exponential backoff for errors, and an overall deadline after which unstarted work is skipped.
 * Failures are recorded, never thrown: partial results always come back.
 */
export type ProviderFn = (query: string, limit: number) => Promise<RawHit[]>;
export type ProviderFns = Partial<Record<SearchProvider, ProviderFn>>;

export interface ExecuteOptions {
  concurrency: number;
  perProvider: Partial<Record<SearchProvider, number>>;
  timeoutMs: number;
  retries: number;
  backoffMs: number;
  /** Absolute time (ms) after which no new calls start. */
  deadline: number;
  limit: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onDone?: (done: number, total: number) => void;
}

export interface ExecutedHit extends RawHit {
  provider: SearchProvider;
  queryId: string;
}

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError('timeout')), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

class Gate {
  private active = 0;
  private waiters: (() => void)[] = [];
  constructor(private readonly max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}

export async function executeQueries(
  queries: readonly SubQuery[],
  providers: ProviderFns,
  o: ExecuteOptions,
): Promise<{ hits: ExecutedHit[]; outcomes: QueryOutcome[] }> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const global = new Gate(Math.max(1, o.concurrency));
  const gates = new Map<SearchProvider, Gate>();
  const gate = (p: SearchProvider) => {
    if (!gates.has(p)) gates.set(p, new Gate(Math.max(1, o.perProvider[p] ?? o.concurrency)));
    return gates.get(p)!;
  };
  const tasks = queries.flatMap((q) => q.providers.map((provider) => ({ q, provider })));
  const hits: ExecutedHit[] = [];
  const outcomes: QueryOutcome[] = [];
  let done = 0;
  await Promise.all(
    tasks.map(({ q, provider }) =>
      gate(provider).run(() =>
        global.run(async () => {
          const started = now();
          const fn = providers[provider];
          let outcome: QueryOutcome['status'] = 'skipped';
          let count = 0;
          if (fn && started < o.deadline) {
            for (let attempt = 0; attempt <= o.retries; attempt++) {
              try {
                const budget = Math.min(o.timeoutMs, Math.max(500, o.deadline - now()));
                const rows = await withTimeout(fn(q.q, o.limit), budget);
                for (const r of rows) hits.push({ ...r, provider, queryId: q.id });
                count = rows.length;
                outcome = 'ok';
                break;
              } catch (err) {
                outcome = err instanceof TimeoutError ? 'timeout' : 'error';
                // Timeouts are not retried: the provider is slow, and the deadline is shared.
                if (outcome === 'timeout' || attempt === o.retries || now() + o.backoffMs >= o.deadline)
                  break;
                await sleep(o.backoffMs * 2 ** attempt);
              }
            }
          }
          outcomes.push({ queryId: q.id, provider, status: outcome, ms: now() - started, count });
          o.onDone?.(++done, tasks.length);
        }),
      ),
    ),
  );
  return { hits, outcomes };
}
