-- 012: Reddit bridge reliability.
--
-- reddit_posts     + notify_attempts / next_notify_at: bounded retries with exponential back-off when
--                    Discord rejects or cannot accept a notification (instead of retrying every minute).
--                    A row can now also be a tombstone (removed = 1, empty title) for a removal that
--                    arrived before its post — so an out-of-order creation is never announced.
-- reddit_comments  notifications for (opt-in) comment events, so a removed comment's notice can be taken down.
--                  IDs and message references only — no comment text.
--
-- Rollback: restore the automatic pre-migration backup, or
--   DROP TABLE reddit_comments; ALTER TABLE reddit_posts DROP COLUMN next_notify_at;
--   ALTER TABLE reddit_posts DROP COLUMN notify_attempts; DELETE FROM schema_migrations WHERE version = 12;

ALTER TABLE reddit_posts ADD COLUMN notify_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reddit_posts ADD COLUMN next_notify_at INTEGER;

CREATE TABLE reddit_comments (
  guild_id          TEXT    NOT NULL,
  comment_id        TEXT    NOT NULL,
  post_id           TEXT    NOT NULL,
  removed           INTEGER NOT NULL DEFAULT 0,
  notify_channel_id TEXT,
  notify_message_id TEXT,
  created_at        INTEGER NOT NULL,
  PRIMARY KEY (guild_id, comment_id)
);
CREATE INDEX idx_reddit_comments_recent ON reddit_comments (guild_id, created_at);
