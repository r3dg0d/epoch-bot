-- Community engagement: suggestions, feedback, member statistics, discussion topics.

CREATE TABLE suggestions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  -- Keyed HMAC of the author's ID: lets staff rate-limit abuse without revealing authorship.
  author_hash   TEXT NOT NULL,
  anonymous     INTEGER NOT NULL DEFAULT 1,
  author_id     TEXT,
  content       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','planned','done','declined')),
  message_id    TEXT,
  created_at    INTEGER NOT NULL
);

CREATE TABLE feedback (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  user_id     TEXT,
  category    TEXT NOT NULL,
  content     TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

-- Aggregate counters only; message content is never stored.
CREATE TABLE member_stats (
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  messages         INTEGER NOT NULL DEFAULT 0,
  first_seen_at    INTEGER NOT NULL,
  last_message_at  INTEGER,
  milestones       TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE daily_stats (
  guild_id  TEXT NOT NULL,
  day       TEXT NOT NULL,
  messages  INTEGER NOT NULL DEFAULT 0,
  joins     INTEGER NOT NULL DEFAULT 0,
  leaves    INTEGER NOT NULL DEFAULT 0,
  verified  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, day)
);

CREATE TABLE topic_history (
  guild_id   TEXT NOT NULL,
  topic_idx  INTEGER NOT NULL,
  posted_at  INTEGER NOT NULL
);
