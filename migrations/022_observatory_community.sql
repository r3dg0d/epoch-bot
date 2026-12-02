-- 022: Forecast evidence, member proposals, personal Observatory feeds and reading clubs.
-- Restore the pre-migration backup to roll back.
CREATE TABLE forecast_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES forecast_questions(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES ein_items(id) ON DELETE CASCADE,
  rationale TEXT NOT NULL,
  added_by TEXT,
  attached_at INTEGER NOT NULL,
  next_send_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  thread_message_id TEXT,
  UNIQUE (question_id, item_id)
);
CREATE INDEX forecast_evidence_due ON forecast_evidence(next_send_at)
  WHERE thread_message_id IS NULL AND attempts < 5;

CREATE TABLE forecast_proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  proposed_by TEXT,
  title TEXT NOT NULL,
  criteria TEXT NOT NULL,
  source TEXT NOT NULL,
  close_at INTEGER NOT NULL,
  tracker_slug TEXT,
  created_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  reviewed_by TEXT,
  question_id INTEGER REFERENCES forecast_questions(id) ON DELETE SET NULL,
  review_channel_id TEXT,
  review_message_id TEXT
);
CREATE INDEX forecast_proposals_pending ON forecast_proposals(guild_id, status, id);

CREATE TABLE observatory_follows (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('technology','question')),
  subject TEXT NOT NULL,
  followed_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, kind, subject)
);

CREATE TABLE observatory_preferences (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  viewed_at INTEGER,
  follow_digest INTEGER NOT NULL DEFAULT 0 CHECK (follow_digest IN (0,1)),
  correction_digest INTEGER NOT NULL DEFAULT 0 CHECK (correction_digest IN (0,1)),
  follow_since INTEGER NOT NULL DEFAULT 0,
  correction_since INTEGER NOT NULL DEFAULT 0,
  digest_due_at INTEGER,
  digest_retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX observatory_digest_due ON observatory_preferences(digest_due_at) WHERE digest_due_at IS NOT NULL;

CREATE TABLE research_reading_clubs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES ein_items(id) ON DELETE CASCADE,
  nominated_by TEXT,
  nominated_at INTEGER NOT NULL,
  selected_by TEXT,
  guide TEXT,
  channel_id TEXT,
  message_id TEXT,
  thread_id TEXT,
  UNIQUE (guild_id, item_id)
);
CREATE INDEX research_reading_clubs_guild ON research_reading_clubs(guild_id, id);
CREATE INDEX ein_tracker_milestones_item ON ein_tracker_milestones(item_id, tracker_id);

ALTER TABLE forecast_questions ADD COLUMN criteria_source TEXT;
ALTER TABLE forecast_evidence ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0,1));

-- Add the new controls to public forecast cards already posted by older versions.
UPDATE forecast_questions
SET card_revision = card_revision + 1, card_retry_at = 0,
    card_pending_since = COALESCE(card_pending_since, unixepoch() * 1000)
WHERE message_id IS NOT NULL AND status IN ('open', 'resolved');
