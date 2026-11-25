/**
 * Sliding-window rate limiter (in-memory). Used for command cooldowns, verification button spam,
 * SI assistant requests and anti-spam heuristics. Bounded memory: stale keys are swept periodically.
 */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(private readonly clock: () => number = Date.now) {}

  /** Record a hit and report whether it is within `limit` per `windowMs`. */
  hit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterMs: number; count: number } {
    const t = this.clock();
    this.sweep(t, windowMs);
    const arr = (this.hits.get(key) ?? []).filter((x) => x > t - windowMs);
    if (arr.length >= limit) {
      this.hits.set(key, arr);
      return { ok: false, retryAfterMs: arr[0]! + windowMs - t, count: arr.length };
    }
    arr.push(t);
    this.hits.set(key, arr);
    return { ok: true, retryAfterMs: 0, count: arr.length };
  }

  /** Count without recording. */
  count(key: string, windowMs: number): number {
    const t = this.clock();
    return (this.hits.get(key) ?? []).filter((x) => x > t - windowMs).length;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  get size(): number {
    return this.hits.size;
  }

  private sweep(t: number, windowMs: number) {
    if (t - this.lastSweep < 60_000 && this.hits.size < 50_000) return;
    this.lastSweep = t;
    const horizon = t - Math.max(windowMs, 3_600_000);
    for (const [k, arr] of this.hits) if (!arr.length || arr[arr.length - 1]! < horizon) this.hits.delete(k);
  }
}
