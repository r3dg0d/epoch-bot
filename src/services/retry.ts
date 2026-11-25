export interface RetryOptions {
  attempts?: number;
  baseMs?: number;
  maxMs?: number;
  /** Return false for errors that must not be retried (permission errors, validation). */
  retryable?: (err: unknown) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Discord REST errors carry `status`; 4xx other than 408/429 are not transient. */
export function isTransient(err: unknown): boolean {
  const e = err as { status?: number; code?: string | number; name?: string };
  if (typeof e?.status === 'number') return e.status === 408 || e.status === 429 || e.status >= 500;
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return true;
  if (typeof e?.code === 'string')
    return ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(e.code);
  return false;
}

/** Exponential backoff with full jitter. discord.js already queues 429s; this covers 5xx and network faults. */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? 4;
  const base = opts.baseMs ?? 500;
  const max = opts.maxMs ?? 15_000;
  const retryable = opts.retryable ?? isTransient;
  const wait = opts.sleep ?? sleep;
  let last: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (i === attempts || !retryable(err)) throw err;
      const delay = Math.min(max, base * 2 ** (i - 1)) * (0.5 + Math.random() / 2);
      opts.onRetry?.(err, i, delay);
      await wait(delay);
    }
  }
  throw last;
}

/** Per-key async mutex: serialises provisioning/lockdown per guild. */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<unknown>>();
  isLocked(key: string): boolean {
    return this.tails.has(key);
  }
  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const tail = prev.then(() => mine);
    this.tails.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}
