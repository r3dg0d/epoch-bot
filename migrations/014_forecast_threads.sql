-- 014: Discussion thread for each forecast question card (in #predictions).
-- Rollback: ALTER TABLE forecast_questions DROP COLUMN thread_id; DELETE FROM schema_migrations WHERE version = 14;
ALTER TABLE forecast_questions ADD COLUMN thread_id TEXT;
