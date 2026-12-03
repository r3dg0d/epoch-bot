-- Evidence Detective cases written by members, reviewed by curators, posted as case of the week.
-- Restore the pre-migration backup to roll back.
CREATE TABLE explore_case_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT,
  skill TEXT NOT NULL,
  headline TEXT NOT NULL,
  url TEXT NOT NULL,
  clues TEXT NOT NULL,
  answers TEXT NOT NULL,
  why TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','rejected')),
  decided_by TEXT,
  decided_at INTEGER,
  posted_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX explore_case_submissions_queue ON explore_case_submissions (guild_id, status, decided_at);
