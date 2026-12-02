-- Detention (moderation) and per-member explore progress.
-- Restore the pre-migration backup to roll back.

-- A detained member loses their roles (saved here) and talks to staff only in a private thread.
CREATE TABLE moderation_detentions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  case_number INTEGER NOT NULL,
  thread_id TEXT,
  saved_roles TEXT NOT NULL DEFAULT '[]',
  reason TEXT,
  detained_by TEXT NOT NULL,
  detained_at INTEGER NOT NULL,
  released_at INTEGER,
  released_by TEXT,
  release_reason TEXT
);
CREATE UNIQUE INDEX moderation_detentions_active
  ON moderation_detentions (guild_id, user_id) WHERE released_at IS NULL;

-- What a member has completed in /evidence-detective, /lineage, /futures-museum and /future-fork.
-- kind: case | tree | node | exhibit | ending. entry_key is the stable catalog key.
CREATE TABLE explore_progress (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('case','tree','node','exhibit','ending')),
  entry_key TEXT NOT NULL,
  detail TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, kind, entry_key)
);
CREATE INDEX explore_progress_recent ON explore_progress (guild_id, user_id, updated_at);

-- The public "case of the week" posts and when their answers are revealed.
CREATE TABLE explore_weekly (
  guild_id TEXT NOT NULL,
  entry_page TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT,
  posted_at INTEGER NOT NULL,
  reveal_at INTEGER NOT NULL,
  revealed_at INTEGER,
  PRIMARY KEY (guild_id, posted_at)
);
CREATE INDEX explore_weekly_due ON explore_weekly (reveal_at) WHERE revealed_at IS NULL;

-- Opt-in for the "Shared interests" user command.
CREATE TABLE shared_interest_optin (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  opted_in_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

-- Discord scheduled events EPOCH created, so it can update or cancel them instead of duplicating.
CREATE TABLE scheduled_event_links (
  guild_id TEXT NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, source, source_id)
);

-- Forum post for a community project in #project-showcase (when that channel is a forum).
ALTER TABLE community_projects ADD COLUMN thread_id TEXT;
