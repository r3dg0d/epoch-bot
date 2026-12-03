-- Saved copy of a detention thread, captured when the member is released.
-- Restore the pre-migration backup to roll back.
CREATE TABLE moderation_transcripts (
  guild_id TEXT NOT NULL,
  case_number INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  message_count INTEGER NOT NULL,
  truncated INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, case_number)
);
