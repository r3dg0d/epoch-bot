-- Explore badges a member has earned (private; shown only to them). Restore the backup to roll back.
CREATE TABLE explore_badges (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  badge TEXT NOT NULL,
  earned_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, badge)
);
