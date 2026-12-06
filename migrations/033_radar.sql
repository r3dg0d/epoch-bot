CREATE TABLE radar_sources (
  id TEXT PRIMARY KEY,
  definition TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  next_poll INTEGER NOT NULL DEFAULT 0,
  last_success INTEGER,
  failures INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  etag TEXT,
  last_modified TEXT,
  metadata TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  claim TEXT,
  priority INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX radar_poll ON radar_sources(enabled, next_poll);

CREATE TABLE radar_host_limits (
  host TEXT PRIMARY KEY,
  available_at INTEGER NOT NULL
) STRICT;

CREATE TABLE radar_artifacts (
  sha256 TEXT PRIMARY KEY CHECK (length(sha256) = 64),
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  cached_at INTEGER NOT NULL
) STRICT;

CREATE TABLE radar_versions (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL REFERENCES radar_sources(id),
  version TEXT NOT NULL,
  lane TEXT NOT NULL,
  url TEXT NOT NULL,
  integrity TEXT,
  format TEXT NOT NULL,
  published_at INTEGER,
  discovered_at INTEGER NOT NULL,
  baseline INTEGER NOT NULL DEFAULT 0 CHECK (baseline IN (0,1)),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','dead')),
  stage TEXT NOT NULL DEFAULT 'acquisition',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  claim TEXT,
  finished_at INTEGER,
  error TEXT,
  digest TEXT REFERENCES radar_artifacts(sha256),
  retrieved_at INTEGER,
  parser_version INTEGER,
  previous_id INTEGER REFERENCES radar_versions(id),
  diff TEXT,
  UNIQUE(source, version, lane)
) STRICT;
CREATE INDEX radar_version_queue ON radar_versions(status, next_attempt);
CREATE INDEX radar_version_history ON radar_versions(source, lane, status, id);

CREATE TABLE radar_snapshots (
  sha256 TEXT NOT NULL REFERENCES radar_artifacts(sha256),
  profile TEXT NOT NULL,
  parser_version INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY(sha256, profile, parser_version)
) STRICT;

CREATE TABLE radar_scan_runs (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL REFERENCES radar_sources(id),
  version_id INTEGER REFERENCES radar_versions(id),
  stage TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  result TEXT,
  detail TEXT
) STRICT;

CREATE TABLE radar_events (
  id INTEGER PRIMARY KEY,
  lab TEXT NOT NULL,
  event_key TEXT NOT NULL,
  identifier TEXT NOT NULL,
  family TEXT NOT NULL,
  category TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  current_revision INTEGER NOT NULL DEFAULT 0,
  UNIQUE(lab, event_key)
) STRICT;

CREATE TABLE radar_evidence (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES radar_events(id),
  version_id INTEGER NOT NULL REFERENCES radar_versions(id),
  observation TEXT NOT NULL CHECK (observation IN ('added','changed','continued','removed')),
  upstream TEXT NOT NULL,
  details TEXT NOT NULL,
  UNIQUE(event_id, version_id)
) STRICT;
CREATE INDEX radar_event_evidence ON radar_evidence(event_id, version_id);

CREATE TABLE radar_revisions (
  event_id INTEGER NOT NULL REFERENCES radar_events(id),
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  PRIMARY KEY(event_id, revision)
) STRICT;

CREATE VIRTUAL TABLE radar_events_fts USING fts5(identifier, family, lab, category, content='radar_events', content_rowid='id');
CREATE TRIGGER radar_event_insert AFTER INSERT ON radar_events BEGIN
  INSERT INTO radar_events_fts(rowid, identifier, family, lab, category)
    VALUES (new.id, new.identifier, new.family, new.lab, new.category);
END;

CREATE TABLE radar_guilds (
  guild_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0,1)),
  configured_at INTEGER NOT NULL,
  channel_id TEXT
) STRICT;

CREATE TABLE radar_reviews (
  guild_id TEXT NOT NULL REFERENCES radar_guilds(guild_id),
  event_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  queue_id INTEGER NOT NULL UNIQUE REFERENCES review_queue(id),
  decision TEXT CHECK (decision IN ('approved','rejected','superseded','more-evidence')),
  actor_id TEXT,
  decided_at INTEGER,
  reason TEXT,
  PRIMARY KEY(guild_id, event_id, revision),
  FOREIGN KEY(event_id, revision) REFERENCES radar_revisions(event_id, revision)
) STRICT;
CREATE INDEX radar_pending_review ON radar_reviews(guild_id, decision, event_id);

CREATE TABLE radar_publications (
  guild_id TEXT NOT NULL,
  event_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','sent','unknown','cancelled')),
  attempted_at INTEGER,
  published_at INTEGER,
  PRIMARY KEY(guild_id, event_id, revision),
  FOREIGN KEY(guild_id, event_id, revision) REFERENCES radar_reviews(guild_id, event_id, revision)
) STRICT;
CREATE INDEX radar_pending_publication ON radar_publications(state, guild_id, event_id);

CREATE TABLE radar_watchlists (
  guild_id TEXT NOT NULL REFERENCES radar_guilds(guild_id),
  user_id TEXT NOT NULL,
  target TEXT NOT NULL,
  PRIMARY KEY(guild_id, user_id, target)
) STRICT;

CREATE TABLE radar_corrections (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES radar_guilds(guild_id),
  event_id INTEGER NOT NULL REFERENCES radar_events(id),
  actor_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('disputed','retracted','unresolved','superseded')),
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  applied_at INTEGER
) STRICT;

CREATE TABLE radar_guild_sources (
  guild_id TEXT NOT NULL REFERENCES radar_guilds(guild_id),
  source_id TEXT NOT NULL REFERENCES radar_sources(id),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  PRIMARY KEY(guild_id, source_id)
) STRICT;
