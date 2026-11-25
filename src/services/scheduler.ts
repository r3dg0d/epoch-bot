import { Cron } from 'croner';
import type { Logger } from 'pino';
import type { Database } from '../database/db.js';

export type JobHandler = (guildId: string) => Promise<void>;

export function nextRunAt(cron: string, timezone: string, after: number): number {
  const next = new Cron(cron, { timezone, paused: true }).nextRun(new Date(after));
  if (!next) throw new Error(`cron "${cron}" has no future run`);
  return next.getTime();
}

export function validateCron(cron: string, timezone: string): string | null {
  try {
    nextRunAt(cron, timezone, Date.now());
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/**
 * Persistent cron scheduler. Schedules live in SQLite, so restarts lose nothing. A run that was missed
 * while EPOCH was offline is caught up exactly once if it is less than `catchUpMs` overdue; older
 * misses are skipped (no burst of stale briefings after a long outage).
 */
export class Scheduler {
  private readonly handlers = new Map<string, JobHandler>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: Database,
    private readonly log: Logger,
    private readonly clock: () => number = Date.now,
    private readonly catchUpMs = 6 * 3_600_000,
  ) {}

  register(name: string, handler: JobHandler): void {
    this.handlers.set(name, handler);
  }

  /** Create or update a schedule without disturbing an existing next-run unless the cron changed. */
  ensure(guildId: string, name: string, cron: string, timezone: string, enabled = true): void {
    const cur = this.db.get<{ cron: string; timezone: string }>(
      'SELECT cron, timezone FROM schedules WHERE guild_id = ? AND name = ?',
      [guildId, name],
    );
    if (cur && cur.cron === cron && cur.timezone === timezone) {
      this.db.run('UPDATE schedules SET enabled = ? WHERE guild_id = ? AND name = ?', [
        enabled ? 1 : 0,
        guildId,
        name,
      ]);
      return;
    }
    const next = nextRunAt(cron, timezone, this.clock());
    this.db.run(
      `INSERT INTO schedules (guild_id, name, cron, timezone, enabled, next_run_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, name) DO UPDATE SET cron = excluded.cron, timezone = excluded.timezone, enabled = excluded.enabled, next_run_at = excluded.next_run_at`,
      [guildId, name, cron, timezone, enabled ? 1 : 0, next],
    );
  }

  list(guildId: string) {
    return this.db.all<{
      name: string;
      cron: string;
      timezone: string;
      enabled: number;
      next_run_at: number;
      last_run_at: number | null;
      last_status: string | null;
    }>(
      'SELECT name, cron, timezone, enabled, next_run_at, last_run_at, last_status FROM schedules WHERE guild_id = ? ORDER BY next_run_at',
      [guildId],
    );
  }

  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let ran = 0;
    try {
      const now = this.clock();
      const due = this.db.all<{
        guild_id: string;
        name: string;
        cron: string;
        timezone: string;
        next_run_at: number;
      }>(
        'SELECT guild_id, name, cron, timezone, next_run_at FROM schedules WHERE enabled = 1 AND next_run_at <= ?',
        [now],
      );
      for (const s of due) {
        const next = nextRunAt(s.cron, s.timezone, now);
        // Advance first: a crash during the handler must not cause a re-run loop.
        this.db.run('UPDATE schedules SET next_run_at = ? WHERE guild_id = ? AND name = ?', [
          next,
          s.guild_id,
          s.name,
        ]);
        const handler = this.handlers.get(s.name);
        if (!handler) continue;
        if (now - s.next_run_at > this.catchUpMs) {
          this.db.run(
            "UPDATE schedules SET last_status = 'skipped (missed while offline)' WHERE guild_id = ? AND name = ?",
            [s.guild_id, s.name],
          );
          continue;
        }
        let status = 'ok';
        try {
          await handler(s.guild_id);
          ran++;
        } catch (err) {
          status = `error: ${(err as Error).message}`.slice(0, 300);
          this.log.error({ err, schedule: s.name, guildId: s.guild_id }, 'scheduled job failed');
        }
        this.db.run('UPDATE schedules SET last_run_at = ?, last_status = ? WHERE guild_id = ? AND name = ?', [
          now,
          status,
          s.guild_id,
          s.name,
        ]);
      }
    } finally {
      this.running = false;
    }
    return ran;
  }

  start(intervalMs = 30_000): void {
    this.stop();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
