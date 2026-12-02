import type { AppConfig } from '../configuration/schema.js';
import type { Database } from '../database/db.js';

const DAY = 864e5;

/** Data-minimisation job: deletes member data that is no longer needed (runs hourly). */
export function runRetention(db: Database, cfg: AppConfig, now = Date.now()): Record<string, number> {
  const r = cfg.retention;
  const out: Record<string, number> = {};
  const del = (name: string, sql: string, params: Array<number | string>) =>
    (out[name] = db.run(sql, params).changes);
  del('verification_events', 'DELETE FROM verification_events WHERE created_at < ?', [
    now - r.verificationEventsDays * DAY,
  ]);
  del('verification_challenges', 'DELETE FROM verification_challenges WHERE created_at < ?', [
    now - r.challengeHours * 3_600_000,
  ]);
  del('join_events', 'DELETE FROM join_events WHERE joined_at < ?', [now - r.joinEventsDays * DAY]);
  del('si_history', 'DELETE FROM si_history WHERE created_at < ?', [
    now - Math.max(r.conversationDays, cfg.si.historyEnabled ? 1 : 0) * DAY,
  ]);
  del('action_tokens', 'DELETE FROM action_tokens WHERE expires_at < ?', [now - DAY]);
  del('audit_log', 'DELETE FROM audit_log WHERE created_at < ?', [now - r.auditDays * DAY]);
  // Automod review items may hold message text for false-positive recovery; scrub it after 30 days.
  out.review_payloads = db.run(
    "UPDATE review_queue SET payload = '{}' WHERE kind = 'automod' AND created_at < ? AND payload != '{}'",
    [now - 30 * DAY],
  ).changes;
  del('review_queue', "DELETE FROM review_queue WHERE status != 'open' AND resolved_at < ?", [
    now - 180 * DAY,
  ]);
  del('si_analysis_cache', 'DELETE FROM si_analysis_cache WHERE created_at < ?', [now - 90 * DAY]);
  del(
    'schedule_runs',
    "DELETE FROM schedule_runs WHERE status NOT IN ('running', 'retry') AND finished_at < ?",
    [now - 90 * DAY],
  );
  del('ein_jobs', "DELETE FROM ein_jobs WHERE status IN ('done', 'dead') AND updated_at < ?", [
    now - 14 * DAY,
  ]);
  del(
    'ein_items_irrelevant',
    "DELETE FROM ein_items WHERE status IN ('irrelevant', 'duplicate') AND created_at < ?",
    [now - 30 * DAY],
  );
  return out;
}
