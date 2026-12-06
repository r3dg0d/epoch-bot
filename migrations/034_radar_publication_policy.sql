ALTER TABLE radar_guilds ADD COLUMN publication_mode TEXT NOT NULL DEFAULT 'manual'
  CHECK (publication_mode IN ('disabled','manual','hybrid','confirmed-only'));
ALTER TABLE radar_guilds ADD COLUMN auto_publish_threshold INTEGER NOT NULL DEFAULT 85
  CHECK (auto_publish_threshold BETWEEN 85 AND 100);
ALTER TABLE radar_guilds ADD COLUMN flash_threshold INTEGER NOT NULL DEFAULT 90
  CHECK (flash_threshold BETWEEN 85 AND 100);
ALTER TABLE radar_guilds ADD COLUMN flash_channel_id TEXT;
ALTER TABLE radar_guilds ADD COLUMN notifications INTEGER NOT NULL DEFAULT 0 CHECK (notifications IN (0,1));

ALTER TABLE radar_publications ADD COLUMN approval_kind TEXT NOT NULL DEFAULT 'manual'
  CHECK (approval_kind IN ('manual','technical','official'));
ALTER TABLE radar_publications ADD COLUMN is_flash INTEGER NOT NULL DEFAULT 0 CHECK (is_flash IN (0,1));
ALTER TABLE radar_publications ADD COLUMN follow_up INTEGER NOT NULL DEFAULT 0 CHECK (follow_up IN (0,1));

CREATE TABLE radar_policy_decisions (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES radar_guilds(guild_id),
  event_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  action TEXT NOT NULL,
  gates TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (event_id, revision) REFERENCES radar_revisions(event_id, revision)
) STRICT;
CREATE INDEX radar_policy_lookup ON radar_policy_decisions(guild_id,event_id,revision);

CREATE TABLE radar_review_boards (
  guild_id TEXT NOT NULL REFERENCES radar_guilds(guild_id),
  channel_id TEXT NOT NULL,
  message_id TEXT,
  started_at INTEGER NOT NULL,
  fingerprint TEXT,
  PRIMARY KEY(guild_id,channel_id)
) STRICT;

CREATE TABLE radar_official_sources (
  id TEXT PRIMARY KEY,
  seen TEXT NOT NULL,
  checked_at INTEGER NOT NULL
) STRICT;
