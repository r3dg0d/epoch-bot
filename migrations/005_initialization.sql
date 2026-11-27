-- Server content initialization: every message /initialize manages, and every run.

CREATE TABLE init_messages (
  guild_id       TEXT NOT NULL,
  template_key   TEXT NOT NULL,
  channel_id     TEXT NOT NULL,
  message_id     TEXT,
  version        INTEGER NOT NULL,
  -- SHA-256 of the rendered payload (includes resolved emoji IDs): unchanged hash ⇒ no edit needed.
  content_hash   TEXT NOT NULL,
  emoji_ids      TEXT NOT NULL DEFAULT '[]',
  pinned         INTEGER NOT NULL DEFAULT 0,
  -- pending: send started (crash-safety marker) · active · missing: deleted on Discord · removed: /initialize reset
  status         TEXT NOT NULL CHECK (status IN ('pending','active','missing','removed')),
  -- Set when the message is one of /setup's provisioned panels (shared, never deleted by reset).
  provisioned    TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (guild_id, template_key)
);
CREATE INDEX init_messages_message ON init_messages (message_id);

CREATE TABLE init_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  actor_id    TEXT,
  action      TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('running','completed','partial','failed')),
  report      TEXT,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER
);
