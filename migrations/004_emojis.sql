-- Custom emoji collection: what EPOCH has uploaded where, and every install run.
-- scope = a guild ID, or 'app' for the bot application's own emojis.

CREATE TABLE emoji_registry (
  scope         TEXT NOT NULL,
  name          TEXT NOT NULL,
  emoji_id      TEXT,
  -- SHA-256 of the uploaded asset; 'adopted' when an existing EPOCH-created emoji was re-linked.
  asset_hash    TEXT NOT NULL,
  animated      INTEGER NOT NULL DEFAULT 0,
  -- pending: upload started (crash-safety marker) · installed · missing: deleted on Discord · removed
  status        TEXT NOT NULL CHECK (status IN ('pending','installed','missing','removed')),
  installed_by  TEXT,
  installed_at  INTEGER,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (scope, name)
);
CREATE INDEX emoji_registry_id ON emoji_registry (emoji_id);

CREATE TABLE emoji_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  scope       TEXT NOT NULL,
  actor_id    TEXT,
  action      TEXT NOT NULL,
  preset      TEXT,
  status      TEXT NOT NULL CHECK (status IN ('running','completed','partial','failed')),
  planned     INTEGER NOT NULL DEFAULT 0,
  completed   INTEGER NOT NULL DEFAULT 0,
  failed      INTEGER NOT NULL DEFAULT 0,
  report      TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
