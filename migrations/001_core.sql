-- EPOCH core schema: configuration, provisioning, verification, moderation, audit.

CREATE TABLE guild_settings (
  guild_id   TEXT PRIMARY KEY,
  data       TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

-- Every Discord object EPOCH creates or adopts, keyed by a stable template key.
CREATE TABLE managed_resources (
  guild_id      TEXT NOT NULL,
  key           TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('role','category','text','voice','forum','announcement','message','automod')),
  discord_id    TEXT NOT NULL,
  spec_hash     TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (guild_id, key)
);
CREATE INDEX managed_resources_discord ON managed_resources (guild_id, discord_id);

CREATE TABLE provisioning_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  mode        TEXT NOT NULL,
  preset      TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('planned','running','completed','failed','cancelled')),
  plan        TEXT NOT NULL,
  completed   TEXT NOT NULL DEFAULT '[]',
  report      TEXT,
  started_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  error       TEXT
);
CREATE INDEX provisioning_runs_guild ON provisioning_runs (guild_id, id DESC);

-- One-time confirmation tokens for destructive or privileged component actions.
CREATE TABLE action_tokens (
  token       TEXT PRIMARY KEY,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  action      TEXT NOT NULL,
  payload     TEXT NOT NULL DEFAULT '{}',
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);

CREATE TABLE verification_state (
  guild_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('pending','verified','review','denied')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  rules_ack_at    INTEGER,
  cooldown_until  INTEGER,
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE verification_challenges (
  id           TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  kind         TEXT NOT NULL,
  answer_hash  TEXT NOT NULL,
  salt         TEXT NOT NULL,
  expires_at   INTEGER NOT NULL,
  consumed_at  INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX verification_challenges_user ON verification_challenges (guild_id, user_id);

CREATE TABLE verification_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  event       TEXT NOT NULL,
  detail      TEXT,
  actor_id    TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX verification_events_guild ON verification_events (guild_id, created_at);

CREATE TABLE join_events (
  guild_id            TEXT NOT NULL,
  user_id             TEXT NOT NULL,
  account_created_at  INTEGER NOT NULL,
  joined_at           INTEGER NOT NULL
);
CREATE INDEX join_events_guild ON join_events (guild_id, joined_at);

CREATE TABLE mod_cases (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  case_number   INTEGER NOT NULL,
  action        TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  moderator_id  TEXT NOT NULL,
  reason        TEXT,
  duration_ms   INTEGER,
  automated     INTEGER NOT NULL DEFAULT 0,
  reverted_at   INTEGER,
  reverted_by   TEXT,
  meta          TEXT NOT NULL DEFAULT '{}',
  created_at    INTEGER NOT NULL,
  UNIQUE (guild_id, case_number)
);
CREATE INDEX mod_cases_target ON mod_cases (guild_id, target_id);

CREATE TABLE mod_reports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  reporter_id  TEXT NOT NULL,
  target_id    TEXT NOT NULL,
  message_url  TEXT,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  handled_by   TEXT,
  created_at   INTEGER NOT NULL
);

CREATE TABLE appeals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  case_number INTEGER NOT NULL,
  user_id     TEXT NOT NULL,
  statement   TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  decided_by  TEXT,
  decided_at  INTEGER,
  created_at  INTEGER NOT NULL,
  UNIQUE (guild_id, case_number, user_id)
);

-- Human review queue: automod flags, verification reviews, exceptional research claims.
CREATE TABLE review_queue (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  kind         TEXT NOT NULL,
  subject_id   TEXT NOT NULL,
  summary      TEXT NOT NULL,
  payload      TEXT NOT NULL DEFAULT '{}',
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','rejected','dismissed')),
  resolved_by  TEXT,
  resolved_at  INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX review_queue_open ON review_queue (guild_id, status, kind);

CREATE TABLE lockdown_state (
  guild_id    TEXT PRIMARY KEY,
  active      INTEGER NOT NULL,
  reason      TEXT,
  started_by  TEXT,
  started_at  INTEGER,
  ended_at    INTEGER
);

CREATE TABLE lockdown_snapshots (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id     TEXT NOT NULL,
  channel_id   TEXT NOT NULL,
  overwrites   TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  restored_at  INTEGER,
  UNIQUE (guild_id, channel_id, created_at)
);

CREATE TABLE channel_locks (
  guild_id    TEXT NOT NULL,
  channel_id  TEXT NOT NULL,
  overwrite   TEXT NOT NULL,
  locked_by   TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  actor_id    TEXT,
  action      TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL
);
CREATE INDEX audit_log_guild ON audit_log (guild_id, created_at);
