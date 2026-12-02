-- 021: Track when forecast synchronization first became overdue, across retries.
-- Restore the pre-migration backup to roll back.
ALTER TABLE forecast_questions ADD COLUMN card_pending_since INTEGER;
UPDATE forecast_questions SET card_pending_since = unixepoch() * 1000
  WHERE message_id IS NOT NULL AND (card_revision > card_synced_revision OR thread_pending = 1);
CREATE INDEX idx_forecast_pending_age ON forecast_questions (guild_id, card_pending_since)
  WHERE message_id IS NOT NULL AND card_pending_since IS NOT NULL;
