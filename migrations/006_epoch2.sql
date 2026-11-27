-- EPOCH 2.0: canonical events, three-axis evidence taxonomy, editorial scoring, research trackers,
-- model route auditing and annual reports. Additive: existing rows are preserved.

-- Every rejected or failed model route (zero-cost audit, circuit breaker and budget events).
CREATE TABLE si_route_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  provider    TEXT NOT NULL,
  model       TEXT NOT NULL,
  purpose     TEXT NOT NULL,
  event       TEXT NOT NULL,
  detail      TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX si_route_events_time ON si_route_events (created_at);

-- Evidence taxonomy (separate axes, never merged into one certainty score) and editorial scoring.
ALTER TABLE ein_items ADD COLUMN event_id INTEGER;
ALTER TABLE ein_items ADD COLUMN source_class TEXT;
ALTER TABLE ein_items ADD COLUMN verification TEXT;
ALTER TABLE ein_items ADD COLUMN maturity TEXT;
ALTER TABLE ein_items ADD COLUMN maturity_field TEXT;
ALTER TABLE ein_items ADD COLUMN identifiers TEXT NOT NULL DEFAULT '{}';
ALTER TABLE ein_items ADD COLUMN editorial TEXT;
ALTER TABLE ein_items ADD COLUMN band TEXT;
CREATE INDEX ein_items_event ON ein_items (event_id);
CREATE INDEX ein_items_band ON ein_items (guild_id, band, created_at);

-- One canonical record per underlying development; many items (reports) can point at it.
CREATE TABLE ein_events (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id             TEXT NOT NULL,
  title                TEXT NOT NULL,
  title_norm           TEXT NOT NULL,
  canonical_item_id    INTEGER,
  identifiers          TEXT NOT NULL DEFAULT '{}',
  entities             TEXT NOT NULL DEFAULT '[]',
  topics               TEXT NOT NULL DEFAULT '[]',
  status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','published','corrected','retracted','archived')),
  total_reports        INTEGER NOT NULL DEFAULT 1,
  independent_sources  INTEGER NOT NULL DEFAULT 1,
  best_score           INTEGER,
  published_item_id    INTEGER,
  first_seen           INTEGER NOT NULL,
  last_update          INTEGER NOT NULL
);
CREATE INDEX ein_events_guild_time ON ein_events (guild_id, last_update);

CREATE TABLE ein_event_links (
  event_id    INTEGER NOT NULL,
  item_id     INTEGER NOT NULL,
  -- origin · coverage (independent report) · syndicated (repeat of another report) · follow-up ·
  -- supporting · contradicting · correction
  relation    TEXT NOT NULL,
  domain      TEXT,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (event_id, item_id)
);
CREATE INDEX ein_event_links_item ON ein_event_links (item_id);

-- Longitudinal research trackers with version history.
CREATE TABLE ein_trackers (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  slug           TEXT NOT NULL,
  name           TEXT NOT NULL,
  keywords       TEXT NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL,
  limitations    TEXT NOT NULL DEFAULT '[]',
  next_milestone TEXT,
  last_update    INTEGER,
  last_verified  INTEGER,
  version        INTEGER NOT NULL DEFAULT 1,
  UNIQUE (guild_id, slug)
);

CREATE TABLE ein_tracker_versions (
  tracker_id  INTEGER NOT NULL,
  version     INTEGER NOT NULL,
  status      TEXT NOT NULL,
  change      TEXT NOT NULL,
  item_id     INTEGER,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (tracker_id, version)
);

CREATE TABLE ein_tracker_milestones (
  tracker_id  INTEGER NOT NULL,
  item_id     INTEGER NOT NULL,
  event_id    INTEGER,
  headline    TEXT NOT NULL,
  evidence    TEXT,
  maturity    TEXT,
  occurred_at INTEGER NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'milestone' CHECK (kind IN ('milestone','supporting','contradicting','setback')),
  PRIMARY KEY (tracker_id, item_id)
);

-- Reports gain annual editions and edition numbers (rebuild: SQLite cannot alter a CHECK constraint).
CREATE TABLE ein_reports_v2 (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('daily','weekly','monthly','annual')),
  edition       INTEGER,
  period_start  INTEGER NOT NULL,
  period_end    INTEGER NOT NULL,
  content       TEXT NOT NULL,
  message_id    TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE (guild_id, kind, period_start)
);
INSERT INTO ein_reports_v2 (id, guild_id, kind, period_start, period_end, content, message_id, created_at)
  SELECT id, guild_id, kind, period_start, period_end, content, message_id, created_at FROM ein_reports;
DROP TABLE ein_reports;
ALTER TABLE ein_reports_v2 RENAME TO ein_reports;
