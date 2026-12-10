-- EPOCH Radar Intel: researcher and primary-source monitoring, codename lifecycle, reliability.
-- Restore the pre-migration backup to roll back.

-- People and organisations whose published findings Radar follows.
CREATE TABLE intel_researchers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  profile_url TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'candidate', 'retired')),
  origin TEXT NOT NULL DEFAULT 'seed' CHECK (origin IN ('seed', 'discovered', 'staff')),
  prior_confirmed REAL NOT NULL DEFAULT 1,
  prior_refuted REAL NOT NULL DEFAULT 1,
  confirmed INTEGER NOT NULL DEFAULT 0,
  refuted INTEGER NOT NULL DEFAULT 0,
  originals INTEGER NOT NULL DEFAULT 0,
  reposts INTEGER NOT NULL DEFAULT 0,
  discovered_from INTEGER,
  notes TEXT,
  added_at INTEGER NOT NULL
) STRICT;

-- Every monitored feed: researcher feeds (X, RSS, GitHub) and primary sources (model lists, docs...).
CREATE TABLE intel_sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  class TEXT NOT NULL CHECK (class IN ('researcher', 'primary')),
  name TEXT NOT NULL,
  researcher TEXT REFERENCES intel_researchers(id),
  provider TEXT,
  technique TEXT NOT NULL,
  signal TEXT NOT NULL DEFAULT 'discussion',
  lab TEXT,
  credit TEXT,
  config TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  -- Why a source is idle: the permissions registry, a missing API key, or a staff decision.
  gate TEXT,
  staff_disabled INTEGER NOT NULL DEFAULT 0,
  interval_ms INTEGER NOT NULL,
  next_poll INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  last_success INTEGER,
  last_error TEXT,
  cursor TEXT,
  updated_at INTEGER NOT NULL
) STRICT;

-- One fetched post, article, commit, model-list entry or page revision.
CREATE TABLE intel_items (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL REFERENCES intel_sources(id),
  researcher TEXT,
  external_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT,
  excerpt TEXT NOT NULL,
  published_at INTEGER,
  fetched_at INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  shingles TEXT NOT NULL DEFAULT '[]',
  images TEXT NOT NULL DEFAULT '[]',
  links TEXT NOT NULL DEFAULT '[]',
  ocr TEXT,
  original_id INTEGER REFERENCES intel_items(id),
  repost_reason TEXT,
  UNIQUE(source, external_id)
) STRICT;
CREATE INDEX intel_items_recent ON intel_items(fetched_at);
CREATE INDEX intel_items_hash ON intel_items(content_hash);

-- Identifiers, codenames, feature flags and endpoints mentioned by an item.
CREATE TABLE intel_mentions (
  item_id INTEGER NOT NULL REFERENCES intel_items(id),
  identifier TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('model', 'codename', 'flag', 'endpoint')),
  lab TEXT,
  via TEXT NOT NULL CHECK (via IN ('text', 'ocr', 'structured')),
  context TEXT NOT NULL,
  PRIMARY KEY(item_id, identifier, kind)
) STRICT;
CREATE INDEX intel_mentions_identifier ON intel_mentions(identifier);

-- A model or codename tracked from first sighting to release.
CREATE TABLE intel_codenames (
  id INTEGER PRIMARY KEY,
  canonical TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  lab TEXT,
  stage TEXT NOT NULL CHECK (stage IN ('rumored', 'sighted', 'corroborated', 'announced', 'released', 'debunked', 'stale')),
  score INTEGER NOT NULL DEFAULT 0,
  first_seen INTEGER NOT NULL,
  first_item INTEGER REFERENCES intel_items(id),
  last_seen INTEGER NOT NULL,
  stage_changed INTEGER NOT NULL,
  official_name TEXT,
  -- Whether researcher reliability has been settled for this codename (1 confirmed, -1 refuted).
  credited INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE intel_aliases (
  alias TEXT PRIMARY KEY,
  codename_id INTEGER NOT NULL REFERENCES intel_codenames(id),
  added_at INTEGER NOT NULL
) STRICT;
CREATE TABLE intel_stage_history (
  codename_id INTEGER NOT NULL REFERENCES intel_codenames(id),
  stage TEXT NOT NULL,
  at INTEGER NOT NULL,
  item_id INTEGER,
  note TEXT
) STRICT;
CREATE INDEX intel_stage_history_codename ON intel_stage_history(codename_id, at);

-- Per-host pacing so every source respects its site's limits.
CREATE TABLE intel_host_limits (
  host TEXT PRIMARY KEY,
  next_request INTEGER NOT NULL
) STRICT;

-- Staff-reviewed community reports, one per guild, codename and lifecycle stage.
CREATE TABLE intel_publications (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL,
  codename_id INTEGER NOT NULL REFERENCES intel_codenames(id),
  stage TEXT NOT NULL,
  score INTEGER NOT NULL,
  queue_id INTEGER,
  state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'rejected', 'sent', 'failed')),
  staff_message TEXT,
  message_id TEXT,
  actor_id TEXT,
  decided_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE(guild_id, codename_id, stage)
) STRICT;
CREATE INDEX intel_publications_state ON intel_publications(state, guild_id);
