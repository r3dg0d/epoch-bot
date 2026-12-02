import { Cron } from 'croner';
import type { Logger } from 'pino';
import type { Database } from '../database/db.js';

export type JobHandler = (guildId: string, scheduledAt: number) => Promise<void>;
type RunStatus = 'running' | 'retry' | 'ok' | 'error' | 'interrupted' | 'skipped';

interface Occurrence {
  guild_id: string;
  name: string;
  scheduled_at: number;
  attempts: number;
}

const MAX_ATTEMPTS = 3;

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

/** Persistent cron with bounded retries for handlers explicitly registered as safe to repeat. */
export class Scheduler {
  private readonly handlers = new Map<string, { run: JobHandler; retry: boolean }>();
  private timer: NodeJS.Timeout | null = null;
  private active: Promise<number> | null = null;
  private stopping = false;

  constructor(
    private readonly db: Database,
    private readonly log: Logger,
    private readonly clock: () => number = Date.now,
    private readonly catchUpMs = 6 * 3_600_000,
  ) {}

  register(name: string, handler: JobHandler, retry = false): void {
    this.handlers.set(name, { run: handler, retry });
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

  private finish(run: Occurrence, status: RunStatus, detail: string | null = null): void {
    const now = this.clock();
    this.db.tx(() => {
      this.db.run(
        `UPDATE schedule_runs SET status = ?, detail = ?, finished_at = ?, retry_at = ?
         WHERE guild_id = ? AND name = ? AND scheduled_at = ?`,
        [
          status,
          detail,
          now,
          status === 'retry' ? now + run.attempts * 60_000 : null,
          run.guild_id,
          run.name,
          run.scheduled_at,
        ],
      );
      this.db.run(
        `UPDATE schedules SET last_run_at = ?, last_status = ?,
           last_success_at = CASE WHEN ? = 'ok' THEN ? ELSE last_success_at END
         WHERE guild_id = ? AND name = ?`,
        [now, detail ? `${status}: ${detail}` : status, status, now, run.guild_id, run.name],
      );
    });
  }

  recoverInterrupted(): void {
    for (const run of this.db.all<Occurrence>("SELECT * FROM schedule_runs WHERE status = 'running'")) {
      const retry =
        this.handlers.get(run.name)?.retry &&
        run.attempts < MAX_ATTEMPTS &&
        this.clock() - run.scheduled_at <= this.catchUpMs;
      this.finish(run, retry ? 'retry' : 'interrupted', 'previous process stopped during this occurrence');
    }
  }

  private claim(now: number): Occurrence | undefined {
    return this.db.tx(() => {
      const retry = this.db.get<Occurrence>(
        `SELECT r.* FROM schedule_runs r JOIN schedules s USING (guild_id, name)
         WHERE r.status = 'retry' AND r.retry_at <= ? AND s.enabled = 1
         ORDER BY r.retry_at, r.scheduled_at LIMIT 1`,
        [now],
      );
      if (retry) {
        this.db.run(
          `UPDATE schedule_runs SET status = 'running', attempts = attempts + 1, started_at = ?, finished_at = NULL
           WHERE guild_id = ? AND name = ? AND scheduled_at = ?`,
          [now, retry.guild_id, retry.name, retry.scheduled_at],
        );
        return { ...retry, attempts: retry.attempts + 1 };
      }
      const due = this.db.get<Occurrence & { cron: string; timezone: string }>(
        `SELECT guild_id, name, cron, timezone, next_run_at AS scheduled_at, 1 AS attempts
         FROM schedules WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at, guild_id, name LIMIT 1`,
        [now],
      );
      if (!due) return undefined;
      this.db.run(
        "INSERT INTO schedule_runs (guild_id, name, scheduled_at, status, started_at) VALUES (?, ?, ?, 'running', ?)",
        [due.guild_id, due.name, due.scheduled_at, now],
      );
      this.db.run('UPDATE schedules SET next_run_at = ? WHERE guild_id = ? AND name = ?', [
        nextRunAt(due.cron, due.timezone, now),
        due.guild_id,
        due.name,
      ]);
      return due;
    });
  }

  private async runTick(): Promise<number> {
    let completed = 0;
    const now = this.clock();
    while (!this.stopping) {
      const run = this.claim(now);
      if (!run) break;
      const handler = this.handlers.get(run.name);
      if (!handler || now - run.scheduled_at > this.catchUpMs) {
        this.finish(run, 'skipped', handler ? 'missed while offline' : 'handler unavailable');
        continue;
      }
      try {
        await handler.run(run.guild_id, run.scheduled_at);
      } catch (err) {
        const detail = (err as Error).message.slice(0, 250);
        this.finish(run, handler.retry && run.attempts < MAX_ATTEMPTS ? 'retry' : 'error', detail);
        this.log.error(
          { err, schedule: run.name, guildId: run.guild_id, scheduledAt: run.scheduled_at },
          'scheduled job failed',
        );
        continue;
      }
      this.finish(run, 'ok');
      completed++;
    }
    return completed;
  }

  tick(): Promise<number> {
    if (this.stopping || this.active) return Promise.resolve(0);
    this.active = this.runTick().finally(() => {
      this.active = null;
    });
    return this.active;
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.stopping = false;
    this.recoverInterrupted();
    const tick = () =>
      void this.tick().catch((err: unknown) => this.log.error({ err }, 'scheduler tick failed'));
    this.timer = setInterval(tick, intervalMs).unref();
    tick();
  }

  stop(): Promise<unknown> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    return this.active ?? Promise.resolve();
  }
}
