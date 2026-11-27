-- 009: Official platforms (social registry), managed community announcements, richer listing records.
--
-- social_platforms        one row per official platform (Reddit, X, Bluesky, …) per guild; edited only through
--                         /socials-admin. Nothing in the code base hard-codes these URLs.
-- social_registry         per-guild registry version, bumped on every platform or listing change so a managed
--                         announcement knows which registry state it was rendered from.
-- community_announcements managed announcement messages (e.g. the community-expansion announcement). At most one
--                         active row per (guild, kind) — the guard against accidental duplicates.
-- promotion_listings      + vote_url, description and public (shown by /listings, /support and announcements).
--
-- Rollback: restore the automatic pre-migration backup in backups/, or
--   DROP TABLE community_announcements; DROP TABLE social_registry; DROP TABLE social_platforms;
--   ALTER TABLE promotion_listings DROP COLUMN public; … DROP COLUMN description; … DROP COLUMN vote_url;
--   DELETE FROM schema_migrations WHERE version = 9;

CREATE TABLE social_platforms (
  guild_id     TEXT    NOT NULL,
  key          TEXT    NOT NULL CHECK (length(key) BETWEEN 1 AND 32),
  name         TEXT    NOT NULL,
  url          TEXT    NOT NULL,
  button_label TEXT,
  description  TEXT,
  emoji        TEXT,
  category     TEXT    NOT NULL DEFAULT 'social'
                       CHECK (category IN ('community', 'social', 'directory', 'resource')),
  position     INTEGER NOT NULL DEFAULT 100,
  enabled      INTEGER NOT NULL DEFAULT 1,
  updated_by   TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (guild_id, key)
);
CREATE INDEX idx_social_platforms_order ON social_platforms (guild_id, enabled, position);

CREATE TABLE social_registry (
  guild_id   TEXT    PRIMARY KEY,
  version    INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE community_announcements (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT    NOT NULL,
  kind             TEXT    NOT NULL,
  channel_id       TEXT    NOT NULL,
  message_id       TEXT    NOT NULL,
  template_version INTEGER NOT NULL,
  registry_version INTEGER NOT NULL,
  content_hash     TEXT    NOT NULL,
  active           INTEGER NOT NULL DEFAULT 1,
  published_by     TEXT,
  published_at     INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE UNIQUE INDEX ux_community_announcements_active
  ON community_announcements (guild_id, kind) WHERE active = 1;
CREATE INDEX idx_community_announcements_message ON community_announcements (message_id);

ALTER TABLE promotion_listings ADD COLUMN vote_url TEXT;
ALTER TABLE promotion_listings ADD COLUMN description TEXT;
ALTER TABLE promotion_listings ADD COLUMN public INTEGER NOT NULL DEFAULT 0;
