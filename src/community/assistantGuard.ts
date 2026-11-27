/**
 * Admission control for EPOCH Assistant requests, layered in front of the existing Assistant (which
 * already enforces the per-user hourly limit, input size, opt-out and the SI spend budgets):
 *   - per-user daily request budget and a server-wide hourly ceiling (counted from the si_usage ledger),
 *   - a bounded FIFO queue with a concurrency limit, so bursts wait briefly instead of piling onto the
 *     model provider, and overflow is refused immediately.
 */
import type { Database } from '../database/db.js';
import type { CommunitySettings } from '../configuration/guildSettings.js';
import { periodStart } from './time.js';

export type Admission = { ok: true } | { ok: false; reason: 'user-daily' | 'global-hourly' | 'queue-full' };

export class RequestQueue {
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  get size(): number {
    return this.waiting.length;
  }

  get running(): number {
    return this.active;
  }

  /** Run `fn` when a slot is free; returns null without running when the queue is full. */
  async run<T>(maxConcurrent: number, maxQueue: number, fn: () => Promise<T>): Promise<{ value: T } | null> {
    if (this.active >= maxConcurrent) {
      if (this.waiting.length >= maxQueue) return null;
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.active++;
    try {
      return { value: await fn() };
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

export class AssistantGuard {
  private readonly queues = new Map<string, RequestQueue>();

  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  queue(guildId: string): RequestQueue {
    let q = this.queues.get(guildId);
    if (!q) this.queues.set(guildId, (q = new RequestQueue()));
    return q;
  }

  userToday(guildId: string, userId: string, tz: string): number {
    return (
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM si_usage WHERE guild_id = ? AND user_id = ? AND purpose = 'assistant' AND created_at >= ?",
        [guildId, userId, periodStart('daily', tz, this.clock())],
      )?.n ?? 0
    );
  }

  guildLastHour(guildId: string): number {
    return (
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM si_usage WHERE guild_id = ? AND purpose = 'assistant' AND created_at >= ?",
        [guildId, this.clock() - 3_600_000],
      )?.n ?? 0
    );
  }

  admit(guildId: string, userId: string, cfg: CommunitySettings['assistant'], tz: string): Admission {
    if (this.userToday(guildId, userId, tz) >= cfg.perUserPerDay) return { ok: false, reason: 'user-daily' };
    if (this.guildLastHour(guildId) >= cfg.globalPerHour) return { ok: false, reason: 'global-hourly' };
    const q = this.queue(guildId);
    if (q.running >= cfg.maxConcurrent && q.size >= cfg.maxQueue) return { ok: false, reason: 'queue-full' };
    return { ok: true };
  }

  /** Usage summary for dashboards. */
  usage(guildId: string, tz: string) {
    const since = periodStart('daily', tz, this.clock());
    const r = this.db.get<{ calls: number; failures: number; users: number; cost: number | null }>(
      `SELECT COUNT(*) AS calls, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failures, COUNT(DISTINCT user_id) AS users,
              SUM(cost_usd) AS cost FROM si_usage WHERE guild_id = ? AND purpose = 'assistant' AND created_at >= ?`,
      [guildId, since],
    );
    const q = this.queue(guildId);
    return {
      today: r?.calls ?? 0,
      failures: r?.failures ?? 0,
      users: r?.users ?? 0,
      costUsd: r?.cost ?? 0,
      lastHour: this.guildLastHour(guildId),
      running: q.running,
      queued: q.size,
    };
  }
}

export const ADMISSION_MESSAGES: Record<Exclude<Admission, { ok: true }>['reason'], string> = {
  'user-daily': 'You have reached today’s EPOCH Assistant limit. It resets at midnight (community time).',
  'global-hourly':
    'EPOCH Assistant is at its hourly capacity for the server. Please try again a little later.',
  'queue-full': 'EPOCH Assistant is busy with other requests right now. Please try again in a minute.',
};
