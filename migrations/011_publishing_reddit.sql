-- 011: Unified cross-platform publishing, Reddit (EPOCH Bridge) ingestion, platform metrics, integration state.
--
-- publication_drafts      one draft, many target platforms. `version` increases on every edit; an approval is
--                         valid only for the version it was given for (approved_version = version).
-- publication_deliveries  one row per (draft, platform): the idempotency record. A delivered row is never sent
--                         again, so retrying a partly failed draft cannot duplicate a successful post.
-- reddit_events           receipts for signed events from EPOCH Bridge (dedupe, replay protection, dead letters).
--                         Stores the event id, type, status and minimal object ids — never raw payloads.
-- reddit_posts            small cache of r/TheNextEpoch posts for /reddit latest and notifications (no bodies).
-- platform_metrics        aggregate statistics per platform with source and observation time (no user data).
-- integration_state       last known health per integration (enabled/disabled/not-installed/ok/error/stale).
--
-- Rollback: restore the automatic pre-migration backup, or drop these six tables and
--   DELETE FROM schema_migrations WHERE version = 11;
-- Rolling back can lose delivery receipts; adapters therefore also check the platform itself before re-sending
-- (deterministic Bluesky record keys, Bridge-side idempotency keys), so a restored database cannot double-post.

CREATE TABLE publication_drafts (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT    NOT NULL,
  source_kind       TEXT    NOT NULL
                            CHECK (source_kind IN ('announcement', 'milestone', 'breakthrough', 'research', 'event', 'report', 'manual')),
  source_ref        TEXT,
  title             TEXT,
  body              TEXT    NOT NULL,
  links             TEXT    NOT NULL DEFAULT '[]',
  variants          TEXT    NOT NULL DEFAULT '{}',
  targets           TEXT    NOT NULL,
  version           INTEGER NOT NULL DEFAULT 1,
  status            TEXT    NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'publishing', 'published', 'partial', 'failed', 'discarded')),
  approved_version  INTEGER,
  approved_by       TEXT,
  approved_at       INTEGER,
  created_by        TEXT,
  review_channel_id TEXT,
  review_message_id TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX ux_publication_drafts_source
  ON publication_drafts (guild_id, source_kind, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX idx_publication_drafts_status ON publication_drafts (guild_id, status, id);

CREATE TABLE publication_deliveries (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_id        INTEGER NOT NULL REFERENCES publication_drafts (id) ON DELETE CASCADE,
  platform        TEXT    NOT NULL CHECK (platform IN ('discord', 'bluesky', 'reddit', 'x', 'grivio')),
  draft_version   INTEGER NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'queued'
                          CHECK (status IN ('queued', 'sending', 'delivered', 'failed', 'awaiting-bridge', 'unsupported')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  external_id     TEXT,
  external_url    TEXT,
  error           TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (draft_id, platform)
);

CREATE TABLE reddit_events (
  event_id     TEXT    PRIMARY KEY,
  guild_id     TEXT    NOT NULL,
  type         TEXT    NOT NULL,
  object_id    TEXT,
  status       TEXT    NOT NULL CHECK (status IN ('processed', 'ignored', 'rejected', 'failed')),
  reason       TEXT,
  attempts     INTEGER NOT NULL DEFAULT 1,
  event_ts     INTEGER,
  received_at  INTEGER NOT NULL
);
CREATE INDEX idx_reddit_events_received ON reddit_events (guild_id, received_at);

CREATE TABLE reddit_posts (
  guild_id            TEXT    NOT NULL,
  post_id             TEXT    NOT NULL,
  title               TEXT    NOT NULL,
  author              TEXT,
  flair               TEXT,
  permalink           TEXT    NOT NULL,
  created_at          INTEGER NOT NULL,
  removed             INTEGER NOT NULL DEFAULT 0,
  notify_channel_id   TEXT,
  notify_message_id   TEXT,
  updated_at          INTEGER NOT NULL,
  PRIMARY KEY (guild_id, post_id)
);
CREATE INDEX idx_reddit_posts_recent ON reddit_posts (guild_id, created_at);

CREATE TABLE platform_metrics (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT    NOT NULL,
  platform    TEXT    NOT NULL,
  metric      TEXT    NOT NULL,
  value       REAL    NOT NULL,
  source      TEXT    NOT NULL,
  observed_at INTEGER NOT NULL
);
CREATE INDEX idx_platform_metrics_lookup ON platform_metrics (guild_id, platform, metric, observed_at);

CREATE TABLE integration_state (
  guild_id   TEXT    NOT NULL,
  platform   TEXT    NOT NULL,
  state      TEXT    NOT NULL
             CHECK (state IN ('disabled', 'not-configured', 'not-installed', 'awaiting-authorization', 'ok', 'error', 'stale')),
  detail     TEXT,
  last_ok_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, platform)
);
