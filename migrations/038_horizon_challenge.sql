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
-- Work in progress for the guided form. Private to its author; deleted on submission or finalization.
CREATE TABLE horizon_drafts (
  guild_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  author_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(guild_id,year,author_id),
  FOREIGN KEY(guild_id,year) REFERENCES horizon_editions(guild_id,year)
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

-- History is enforced by the database, not only by the application.
CREATE TRIGGER horizon_revisions_no_update BEFORE UPDATE ON horizon_revisions
BEGIN SELECT RAISE(ABORT,'Horizon revisions are append-only'); END;
CREATE TRIGGER horizon_revisions_no_delete BEFORE DELETE ON horizon_revisions
BEGIN SELECT RAISE(ABORT,'Horizon revisions are append-only'); END;
CREATE TRIGGER horizon_assessments_no_update BEFORE UPDATE ON horizon_assessments
BEGIN SELECT RAISE(ABORT,'Horizon assessments are append-only'); END;
CREATE TRIGGER horizon_assessments_no_delete BEFORE DELETE ON horizon_assessments
BEGIN SELECT RAISE(ABORT,'Horizon assessments are append-only'); END;
CREATE TRIGGER horizon_results_immutable BEFORE UPDATE OF results_json,finalized_at ON horizon_editions
WHEN OLD.finalized_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'Horizon results are final'); END;
CREATE TRIGGER horizon_entries_frozen
BEFORE UPDATE OF payload,revision,author_id,created_at,revised_at,excluded_at,exclusion_reason ON horizon_entries
WHEN EXISTS(SELECT 1 FROM horizon_editions e
  WHERE e.guild_id=OLD.guild_id AND e.year=OLD.year AND e.finalized_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'Horizon edition is final'); END;
CREATE TRIGGER horizon_ballots_frozen_insert BEFORE INSERT ON horizon_ballots
WHEN EXISTS(SELECT 1 FROM horizon_entries n JOIN horizon_editions e USING(guild_id,year)
  WHERE n.id=NEW.entry_id AND e.finalized_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'Horizon edition is final'); END;
CREATE TRIGGER horizon_ballots_frozen_update BEFORE UPDATE ON horizon_ballots
WHEN EXISTS(SELECT 1 FROM horizon_entries n JOIN horizon_editions e USING(guild_id,year)
  WHERE n.id=OLD.entry_id AND e.finalized_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'Horizon edition is final'); END;
CREATE TRIGGER horizon_ballots_no_self_vote BEFORE INSERT ON horizon_ballots
WHEN EXISTS(SELECT 1 FROM horizon_entries n WHERE n.id=NEW.entry_id AND n.author_id=NEW.voter_id)
BEGIN SELECT RAISE(ABORT,'Horizon self-votes are not allowed'); END;
