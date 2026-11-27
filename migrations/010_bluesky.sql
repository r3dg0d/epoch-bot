-- 010: Bluesky drafts. Every post to the official Bluesky account starts as a draft that an administrator
-- approves in a private staff channel; nothing is posted automatically.
--
-- source_ref de-duplicates automatic drafts (one per announcement message, milestone or intelligence item).
-- Rollback: restore the automatic pre-migration backup, or
--   DROP TABLE social_drafts; DELETE FROM schema_migrations WHERE version = 10;

CREATE TABLE social_drafts (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT    NOT NULL,
  platform          TEXT    NOT NULL CHECK (platform IN ('bluesky')),
  kind              TEXT    NOT NULL CHECK (kind IN ('announcement', 'milestone', 'breakthrough', 'manual')),
  source_ref        TEXT,
  text              TEXT    NOT NULL,
  status            TEXT    NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'posting', 'posted', 'discarded', 'failed')),
  review_channel_id TEXT,
  review_message_id TEXT,
  created_by        TEXT,
  decided_by        TEXT,
  post_uri          TEXT,
  post_url          TEXT,
  error             TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX ux_social_drafts_source
  ON social_drafts (guild_id, platform, kind, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX idx_social_drafts_status ON social_drafts (guild_id, status, created_at);
