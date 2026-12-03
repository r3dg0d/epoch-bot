-- Reading-club members and scheduled discussion meetings. Restore the backup to roll back.
CREATE TABLE research_reading_club_members (
  guild_id TEXT NOT NULL,
  club_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, club_id, user_id)
);
ALTER TABLE research_reading_clubs ADD COLUMN event_id TEXT;
ALTER TABLE research_reading_clubs ADD COLUMN meets_at INTEGER;
