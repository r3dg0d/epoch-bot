-- Stickers and soundboard sounds: the generated catalogue, what EPOCH deployed where, and every run.

-- Catalogue snapshot, synced from assets/{stickers,soundboard}/manifest.json at start-up.
CREATE TABLE expression_assets (
  kind          TEXT NOT NULL CHECK (kind IN ('sticker','sound')),
  slug          TEXT NOT NULL,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  category      TEXT NOT NULL,
  emoji_name    TEXT,             -- EPOCH custom emoji to associate (resolved live; never invented)
  unicode       TEXT NOT NULL,    -- Unicode fallback
  tag           TEXT,             -- sticker autocomplete tag (Discord's emoji name)
  source_path   TEXT,
  file_path     TEXT NOT NULL,
  format        TEXT NOT NULL,
  bytes         INTEGER NOT NULL,
  duration_ms   INTEGER,
  animated      INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT NOT NULL,
  priority      INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (kind, slug)
);

-- Per-guild deployment state.
CREATE TABLE expression_registry (
  guild_id      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('sticker','sound')),
  slug          TEXT NOT NULL,
  name          TEXT NOT NULL,
  discord_id    TEXT,
  asset_hash    TEXT NOT NULL,
  emoji_id      TEXT,             -- custom emoji actually attached (soundboard), if any
  emoji_name    TEXT,             -- Unicode emoji / tag actually attached
  -- pending: upload started (crash-safety marker) · installed · missing: deleted on Discord · removed
  status        TEXT NOT NULL CHECK (status IN ('pending','installed','missing','removed')),
  installed_by  TEXT,
  installed_at  INTEGER,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (guild_id, kind, slug)
);
CREATE INDEX expression_registry_id ON expression_registry (discord_id);

CREATE TABLE expression_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('sticker','sound')),
  actor_id    TEXT,
  action      TEXT NOT NULL,
  preset      TEXT,
  status      TEXT NOT NULL CHECK (status IN ('running','completed','partial','failed')),
  planned     INTEGER NOT NULL DEFAULT 0,
  completed   INTEGER NOT NULL DEFAULT 0,
  failed      INTEGER NOT NULL DEFAULT 0,
  deferred    INTEGER NOT NULL DEFAULT 0,
  report      TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX expression_runs_guild ON expression_runs (guild_id, kind, created_at);
