-- Annual founder forecasts (first edition: 2027). Predictions themselves live in the packaged, hashed dataset
-- under forecasts/<year>/; only what changes during the year is stored here.
-- Rollback: drop the six annual_* tables. Nothing else references them.
CREATE TABLE annual_baselines (
  year INTEGER PRIMARY KEY,
  sha256 TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
);
-- Every change a member makes is a new row; the newest revision is their standing forecast.
CREATE TABLE annual_forecasts (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  prediction_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  probability REAL NOT NULL CHECK(probability BETWEEN 0 AND 1),
  created_at INTEGER NOT NULL,
  UNIQUE(guild_id, year, prediction_id, user_id, revision)
);
CREATE INDEX annual_forecasts_member ON annual_forecasts(guild_id, year, user_id);
CREATE TRIGGER annual_forecasts_no_update BEFORE UPDATE ON annual_forecasts
BEGIN SELECT RAISE(ABORT, 'annual forecasts are append-only'); END;
CREATE TABLE annual_members (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0 CHECK(anonymous IN (0,1)),
  PRIMARY KEY(guild_id, user_id)
);
-- Public resolution history. The newest row is the current status; no row means Pending.
CREATE TABLE annual_resolutions (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  prediction_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','under_review','yes','no','ambiguous','void')),
  reason TEXT NOT NULL,
  source_url TEXT,
  occurred_at INTEGER,
  actor_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX annual_resolutions_prediction ON annual_resolutions(guild_id, year, prediction_id, id);
CREATE TRIGGER annual_resolutions_no_update BEFORE UPDATE ON annual_resolutions
BEGIN SELECT RAISE(ABORT, 'annual resolutions are append-only'); END;
CREATE TRIGGER annual_resolutions_no_delete BEFORE DELETE ON annual_resolutions
BEGIN SELECT RAISE(ABORT, 'annual resolutions are append-only'); END;
-- 'lead': found automatically, unverified, staff-only. 'evidence': attached by staff, public.
CREATE TABLE annual_evidence (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  prediction_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('lead','evidence')),
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  added_by TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(guild_id, year, prediction_id, url)
);
CREATE TABLE annual_receipts (
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  key TEXT NOT NULL,
  phase TEXT NOT NULL CHECK(phase IN ('sending','sent')),
  channel_id TEXT NOT NULL,
  message_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(guild_id, year, key)
);
