import type { Database } from '../database/db.js';
import { nextRunAt } from './scheduler.js';

const MINUTE = 60_000;
type ScheduleHealth = { name: string; lastSuccessAt: number | null; overdue: boolean };
export interface WorkHealth {
  guilds: Record<
    string,
    {
      bridgePendingSince: number | null;
      forecastPendingSince: number | null;
      researchQueuedSince: number | null;
      researchRunningSince: number | null;
      schedules: ScheduleHealth[];
    }
  >;
  issues: string[];
}

/** Queue ages use original timestamps so retries do not make stalled work look fresh. */
export function workHealth(db: Database, guildIds: Iterable<string>, now = Date.now()): WorkHealth {
  const health: WorkHealth = { guilds: {}, issues: [] };
  const oldest = (sql: string, guildId: string) =>
    db.get<{ since: number | null }>(sql, [guildId])?.since ?? null;
  for (const id of ['global', ...guildIds]) {
    const schedules = db
      .all<{
        name: string;
        cron: string;
        timezone: string;
        last_success_at: number | null;
        next_run_at: number;
      }>('SELECT * FROM schedules WHERE guild_id = ? AND enabled = 1 ORDER BY name', [id])
      .map((s) => {
        const reference =
          s.last_success_at === null
            ? (db.get<{ t: number | null }>(
                'SELECT MIN(scheduled_at) AS t FROM schedule_runs WHERE guild_id = ? AND name = ?',
                [id, s.name],
              )?.t ?? s.next_run_at)
            : nextRunAt(s.cron, s.timezone, s.last_success_at);
        const overdue = now - reference > 10 * MINUTE;
        if (overdue) health.issues.push(`${id} ${s.name}: scheduled run overdue`);
        return { name: s.name, lastSuccessAt: s.last_success_at, overdue };
      });
    const queues = {
      bridgePendingSince: oldest(
        `SELECT MIN(e.received_at) AS since FROM reddit_event_inbox i
        JOIN reddit_events e USING (guild_id, event_id) WHERE i.guild_id = ?`,
        id,
      ),
      forecastPendingSince: oldest(
        `SELECT MIN(card_pending_since) AS since FROM forecast_questions
        WHERE guild_id = ? AND message_id IS NOT NULL AND card_pending_since IS NOT NULL`,
        id,
      ),
      researchQueuedSince: oldest(
        "SELECT MIN(run_after) AS since FROM ein_jobs WHERE guild_id = ? AND status = 'queued'",
        id,
      ),
      researchRunningSince: oldest(
        "SELECT MIN(locked_at) AS since FROM ein_jobs WHERE guild_id = ? AND status = 'running'",
        id,
      ),
    };
    const signals = [
      ['Bridge inbox has pending events', queues.bridgePendingSince, 15],
      ['forecast cards are overdue', queues.forecastPendingSince, 15],
      ['research queue is overdue', queues.researchQueuedSince, 30],
      ['research job is stalled', queues.researchRunningSince, 15],
    ] as const;
    for (const [label, since, minutes] of signals)
      if (since !== null && now - since > minutes * MINUTE) health.issues.push(`${id}: ${label}`);
    const unsettled = oldest(
      `SELECT MIN(p.updated_at) AS since FROM publication_deliveries p
       JOIN publication_drafts d ON d.id = p.draft_id WHERE d.guild_id = ? AND p.status = 'unknown'`,
      id,
    );
    if (unsettled !== null && now - unsettled > 10 * MINUTE)
      health.issues.push(`${id}: Reddit publication needs reconciliation`);
    health.guilds[id] = { ...queues, schedules };
  }
  return health;
}
