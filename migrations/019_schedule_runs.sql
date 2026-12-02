-- 019: Record each scheduled occurrence before invoking its handler.
-- Restore the pre-migration backup to roll back.
CREATE TABLE schedule_runs (
  guild_id TEXT NOT NULL,
  name TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'retry', 'ok', 'error', 'interrupted', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 1,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  retry_at INTEGER,
  detail TEXT,
  PRIMARY KEY (guild_id, name, scheduled_at),
  FOREIGN KEY (guild_id, name) REFERENCES schedules (guild_id, name) ON DELETE CASCADE
);
CREATE INDEX idx_schedule_runs_ready ON schedule_runs (status, retry_at);
ALTER TABLE schedules ADD COLUMN last_success_at INTEGER;
UPDATE schedules SET last_success_at = last_run_at WHERE last_status = 'ok';
