-- The Horizon Challenge: annual forecasts, append-only revisions and evaluations, private ballots.
CREATE TABLE horizon_editions (
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL CHECK(year >= 2027),
  paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1)),
  created_at INTEGER NOT NULL,
  finalized_at INTEGER,
  results_json TEXT,
  PRIMARY KEY(guild_id,year)
);
CREATE TABLE horizon_entries (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  author_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revised_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  payload TEXT NOT NULL,
  thread_id TEXT,
  synced_revision INTEGER NOT NULL DEFAULT 0,
  excluded_at INTEGER,
  exclusion_reason TEXT,
  UNIQUE(guild_id,year,author_id),
  FOREIGN KEY(guild_id,year) REFERENCES horizon_editions(guild_id,year)
);
CREATE INDEX horizon_entries_edition ON horizon_entries(guild_id,year,id);
CREATE TABLE horizon_revisions (
  entry_id INTEGER NOT NULL REFERENCES horizon_entries(id),
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY(entry_id,revision)
);
CREATE TABLE horizon_ballots (
  entry_id INTEGER NOT NULL REFERENCES horizon_entries(id),
  voter_id TEXT NOT NULL,
  impact INTEGER NOT NULL CHECK(impact BETWEEN 1 AND 5),
  plausibility INTEGER NOT NULL CHECK(plausibility BETWEEN 1 AND 5),
  originality INTEGER NOT NULL CHECK(originality BETWEEN 1 AND 5),
  research INTEGER NOT NULL CHECK(research BETWEEN 1 AND 5),
  explanation INTEGER NOT NULL CHECK(explanation BETWEEN 1 AND 5),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(entry_id,voter_id)
);
CREATE TABLE horizon_excluded_voters (
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  voter_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(guild_id,year,voter_id),
  FOREIGN KEY(guild_id,year) REFERENCES horizon_editions(guild_id,year)
);
CREATE TABLE horizon_assessments (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES horizon_entries(id),
  assessed_year INTEGER NOT NULL,
  reviewer_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('Achieved','Ahead of Schedule','On Track','Behind Schedule','Disproven','Insufficient Evidence')),
  evidence TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX horizon_assessments_entry ON horizon_assessments(entry_id,assessed_year,id);
CREATE TABLE horizon_deliveries (
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  key TEXT NOT NULL,
  discord_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(guild_id,year,key),
  FOREIGN KEY(guild_id,year) REFERENCES horizon_editions(guild_id,year)
);
