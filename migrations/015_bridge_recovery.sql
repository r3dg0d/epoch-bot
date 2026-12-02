-- 015: Resume each Bridge channel independently, and scope signed event deduplication to its guild.
-- Rollback: restore the automatic pre-migration backup.
CREATE TABLE reddit_backfill_cursors (
  guild_id   TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

ALTER TABLE reddit_events RENAME TO reddit_events_old;
CREATE TABLE reddit_events (
  event_id     TEXT    NOT NULL,
  guild_id     TEXT    NOT NULL,
  type         TEXT    NOT NULL,
  object_id    TEXT,
  status       TEXT    NOT NULL CHECK (status IN ('processed', 'ignored', 'rejected', 'failed')),
  reason       TEXT,
  attempts     INTEGER NOT NULL DEFAULT 1,
  event_ts     INTEGER,
  received_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, event_id)
);
INSERT INTO reddit_events SELECT * FROM reddit_events_old;
DROP TABLE reddit_events_old;
CREATE INDEX idx_reddit_events_received ON reddit_events (guild_id, received_at);
