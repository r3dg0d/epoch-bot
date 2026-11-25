-- EPOCH Intelligence Network (EIN): sources, items, durable job queue, publications, archive.

CREATE TABLE ein_sources (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT NOT NULL,
  name              TEXT NOT NULL,
  kind              TEXT NOT NULL,
  url               TEXT,
  query             TEXT,
  config            TEXT NOT NULL DEFAULT '{}',
  tier              TEXT NOT NULL DEFAULT 'general' CHECK (tier IN ('priority','general','database','longform')),
  priority          INTEGER NOT NULL DEFAULT 50,
  credibility       REAL NOT NULL DEFAULT 0.6,
  enabled           INTEGER NOT NULL DEFAULT 1,
  interval_minutes  INTEGER NOT NULL DEFAULT 30,
  next_poll_at      INTEGER NOT NULL DEFAULT 0,
  last_success_at   INTEGER,
  last_error        TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  etag              TEXT,
  last_modified     TEXT,
  created_at        INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);

CREATE TABLE ein_topics (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  slug        TEXT NOT NULL,
  name        TEXT NOT NULL,
  family      TEXT NOT NULL,
  keywords    TEXT NOT NULL DEFAULT '[]',
  exclusions  TEXT NOT NULL DEFAULT '[]',
  channels    TEXT NOT NULL DEFAULT '[]',
  enabled     INTEGER NOT NULL DEFAULT 1,
  UNIQUE (guild_id, slug)
);

CREATE TABLE ein_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id       TEXT NOT NULL,
  source_id      INTEGER REFERENCES ein_sources(id) ON DELETE SET NULL,
  source_name    TEXT NOT NULL,
  dedup_key      TEXT NOT NULL,
  title          TEXT NOT NULL,
  title_norm     TEXT NOT NULL,
  url            TEXT NOT NULL,
  doi            TEXT,
  authors        TEXT NOT NULL DEFAULT '[]',
  institutions   TEXT NOT NULL DEFAULT '[]',
  published_at   INTEGER,
  abstract       TEXT,
  source_type    TEXT NOT NULL DEFAULT 'news',
  status         TEXT NOT NULL DEFAULT 'discovered',
  topics         TEXT NOT NULL DEFAULT '[]',
  evidence       TEXT,
  stage_label    TEXT,
  score          INTEGER,
  score_detail   TEXT,
  analysis       TEXT,
  summary        TEXT,
  abstain_reason TEXT,
  duplicate_of   INTEGER,
  flagged        TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE (guild_id, dedup_key)
);
CREATE INDEX ein_items_status ON ein_items (guild_id, status);
CREATE INDEX ein_items_published ON ein_items (guild_id, published_at);
CREATE INDEX ein_items_doi ON ein_items (guild_id, doi);

CREATE VIRTUAL TABLE ein_items_fts USING fts5(
  title, summary, abstract, topics,
  content='ein_items', content_rowid='id', tokenize='porter unicode61'
);
CREATE TRIGGER ein_items_ai AFTER INSERT ON ein_items BEGIN
  INSERT INTO ein_items_fts(rowid, title, summary, abstract, topics) VALUES (new.id, new.title, new.summary, new.abstract, new.topics);
END;
CREATE TRIGGER ein_items_ad AFTER DELETE ON ein_items BEGIN
  INSERT INTO ein_items_fts(ein_items_fts, rowid, title, summary, abstract, topics) VALUES ('delete', old.id, old.title, old.summary, old.abstract, old.topics);
END;
CREATE TRIGGER ein_items_au AFTER UPDATE OF title, summary, abstract, topics ON ein_items BEGIN
  INSERT INTO ein_items_fts(ein_items_fts, rowid, title, summary, abstract, topics) VALUES ('delete', old.id, old.title, old.summary, old.abstract, old.topics);
  INSERT INTO ein_items_fts(rowid, title, summary, abstract, topics) VALUES (new.id, new.title, new.summary, new.abstract, new.topics);
END;

-- Durable pipeline queue: one row per (item, stage). Survives restarts.
CREATE TABLE ein_jobs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  item_id     INTEGER NOT NULL REFERENCES ein_items(id) ON DELETE CASCADE,
  stage       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','dead','deferred')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  run_after   INTEGER NOT NULL,
  locked_at   INTEGER,
  last_error  TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (item_id, stage)
);
CREATE INDEX ein_jobs_ready ON ein_jobs (status, run_after);

CREATE TABLE ein_publications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  item_id     INTEGER NOT NULL REFERENCES ein_items(id) ON DELETE CASCADE,
  channel_id  TEXT NOT NULL,
  message_id  TEXT,
  kind        TEXT NOT NULL CHECK (kind IN ('canonical','crossref','breakthrough','correction')),
  created_at  INTEGER NOT NULL,
  UNIQUE (guild_id, item_id, channel_id, kind)
);

CREATE TABLE ein_corrections (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  item_id     INTEGER NOT NULL REFERENCES ein_items(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('retraction','correction','contradiction','clarification')),
  note        TEXT NOT NULL,
  actor_id    TEXT,
  significant INTEGER NOT NULL DEFAULT 0,
  message_id  TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE ein_reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('daily','weekly','monthly')),
  period_start  INTEGER NOT NULL,
  period_end    INTEGER NOT NULL,
  content       TEXT NOT NULL,
  message_id    TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE (guild_id, kind, period_start)
);

CREATE TABLE ein_saved (
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  item_id     INTEGER NOT NULL REFERENCES ein_items(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, item_id)
);

CREATE TABLE ein_channel_suggestions (
  guild_id    TEXT NOT NULL,
  channel_id  TEXT NOT NULL,
  suggested   TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','dismissed')),
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

-- Model usage ledger shared by the SI assistant and EIN (budget enforcement).
CREATE TABLE si_usage (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id           TEXT NOT NULL,
  user_id            TEXT,
  purpose            TEXT NOT NULL,
  provider           TEXT NOT NULL,
  model              TEXT NOT NULL,
  prompt_tokens      INTEGER NOT NULL DEFAULT 0,
  completion_tokens  INTEGER NOT NULL DEFAULT 0,
  cost_usd           REAL NOT NULL DEFAULT 0,
  ok                 INTEGER NOT NULL DEFAULT 1,
  created_at         INTEGER NOT NULL
);
CREATE INDEX si_usage_time ON si_usage (guild_id, created_at);

CREATE TABLE si_analysis_cache (
  cache_key   TEXT PRIMARY KEY,
  result      TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE si_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  channel_id  TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content     TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX si_history_user ON si_history (guild_id, user_id, channel_id, id);

CREATE TABLE si_optout (
  guild_id  TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

-- Persistent scheduler (briefings, retention, digests). Survives restarts; missed runs are caught up once.
CREATE TABLE schedules (
  guild_id     TEXT NOT NULL,
  name         TEXT NOT NULL,
  cron         TEXT NOT NULL,
  timezone     TEXT NOT NULL,
  enabled      INTEGER NOT NULL DEFAULT 1,
  next_run_at  INTEGER NOT NULL,
  last_run_at  INTEGER,
  last_status  TEXT,
  PRIMARY KEY (guild_id, name)
);

CREATE TABLE runtime_state (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
