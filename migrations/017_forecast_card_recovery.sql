-- 017: Keep Discord card refreshes and discussion creation pending across bot restarts.
-- Rollback: restore the automatic pre-migration backup.
ALTER TABLE forecast_questions ADD COLUMN card_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE forecast_questions ADD COLUMN card_synced_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE forecast_questions ADD COLUMN card_retry_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE forecast_questions ADD COLUMN thread_pending INTEGER NOT NULL DEFAULT 0 CHECK (thread_pending IN (0, 1));

-- Reconcile pre-upgrade cards once so any stale status or controls are replaced.
UPDATE forecast_questions SET card_revision = 1 WHERE message_id IS NOT NULL;
CREATE INDEX idx_forecast_cards_pending ON forecast_questions (card_retry_at, id)
  WHERE message_id IS NOT NULL AND (card_revision > card_synced_revision OR thread_pending = 1);
