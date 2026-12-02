-- 018: Durable inbox for authenticated Bridge events. Restore the pre-migration backup to roll back.
ALTER TABLE reddit_events RENAME TO reddit_events_old;
CREATE TABLE reddit_events (
  event_id     TEXT    NOT NULL,
  guild_id     TEXT    NOT NULL,
  type         TEXT    NOT NULL,
  object_id    TEXT,
  status       TEXT    NOT NULL CHECK (status IN ('pending', 'processed', 'ignored', 'rejected', 'failed')),
  reason       TEXT,
  attempts     INTEGER NOT NULL DEFAULT 1,
  event_ts     INTEGER,
  received_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, event_id)
);
INSERT INTO reddit_events SELECT * FROM reddit_events_old;
DROP TABLE reddit_events_old;
CREATE INDEX idx_reddit_events_received ON reddit_events (guild_id, received_at);

CREATE TABLE reddit_event_inbox (
  guild_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  available_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, event_id),
  FOREIGN KEY (guild_id, event_id) REFERENCES reddit_events (guild_id, event_id) ON DELETE CASCADE
);
CREATE INDEX idx_reddit_inbox_due ON reddit_event_inbox (guild_id, available_at);
