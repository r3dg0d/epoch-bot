-- Restore the pre-migration backup to roll back.
CREATE TABLE feature_switches (
  guild_id TEXT NOT NULL,
  feature TEXT NOT NULL CHECK (feature IN ('research','forecasts','community')),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  PRIMARY KEY (guild_id, feature)
);

CREATE TABLE source_watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  url TEXT NOT NULL,
  anchor TEXT NOT NULL DEFAULT '',
  excerpt TEXT,
  observed_at INTEGER,
  next_check INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  UNIQUE (guild_id, channel_id, url, anchor)
);
CREATE INDEX source_watches_due ON source_watches(next_check);

CREATE TABLE source_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id INTEGER NOT NULL REFERENCES source_watches(id) ON DELETE CASCADE,
  before_text TEXT NOT NULL,
  after_text TEXT NOT NULL,
  before_at INTEGER NOT NULL,
  after_at INTEGER NOT NULL,
  sent_at INTEGER,
  retry_at INTEGER
);
CREATE INDEX source_changes_pending ON source_changes(id) WHERE sent_at IS NULL;

CREATE TABLE research_link_checks (
  guild_id TEXT NOT NULL,
  item_id INTEGER NOT NULL REFERENCES ein_items(id) ON DELETE CASCADE,
  original_url TEXT NOT NULL,
  replacement_url TEXT,
  state TEXT NOT NULL CHECK (state IN ('ok','broken','unavailable','repaired')),
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, item_id, original_url)
);

CREATE TABLE forecast_practice (
  guild_id TEXT NOT NULL,
  question_id INTEGER NOT NULL REFERENCES forecast_questions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  probability REAL NOT NULL CHECK (probability BETWEEN 0.01 AND 0.99),
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, question_id, user_id)
);

CREATE TABLE community_tool_channels (
  guild_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, tool, channel_id)
);

CREATE TABLE channel_catchup (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  through_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, channel_id, user_id)
);

CREATE TABLE community_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  help TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at INTEGER NOT NULL
);
CREATE INDEX community_projects_guild ON community_projects(guild_id, active, id);

CREATE TABLE community_project_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES community_projects(id) ON DELETE CASCADE,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX community_project_milestones_project ON community_project_milestones(project_id, id);

CREATE TABLE community_questions (
  guild_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  answer_id TEXT,
  PRIMARY KEY (guild_id, thread_id)
);
CREATE INDEX community_questions_open ON community_questions(guild_id, created_at) WHERE answer_id IS NULL;

CREATE TABLE community_event_hosts (
  guild_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  host_id TEXT NOT NULL,
  event_channel_id TEXT,
  title TEXT NOT NULL,
  completed_at INTEGER,
  PRIMARY KEY (guild_id, event_id)
);
CREATE TABLE community_event_recaps (
  guild_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, event_id)
);

CREATE TABLE onboarding_paths (
  guild_id TEXT NOT NULL,
  interest TEXT NOT NULL,
  discussion_channel_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  action TEXT NOT NULL,
  PRIMARY KEY (guild_id, interest)
);
CREATE TABLE onboarding_choices (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  interest TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id),
  FOREIGN KEY (guild_id, interest) REFERENCES onboarding_paths(guild_id, interest) ON DELETE CASCADE
);

CREATE TABLE introduction_profiles (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  skills TEXT NOT NULL,
  learning TEXT NOT NULL,
  goal TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE introduction_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
  created_at INTEGER NOT NULL,
  FOREIGN KEY (guild_id, requester_id) REFERENCES introduction_profiles(guild_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (guild_id, recipient_id) REFERENCES introduction_profiles(guild_id, user_id) ON DELETE CASCADE
);
CREATE INDEX introduction_requests_participants ON introduction_requests(guild_id, requester_id, recipient_id, status);

CREATE TABLE community_glossary (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  term TEXT NOT NULL COLLATE NOCASE,
  definition TEXT NOT NULL,
  source TEXT NOT NULL,
  author_id TEXT NOT NULL,
  reviewed_by TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  UNIQUE (guild_id, term)
);

CREATE TABLE followup_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  next_attempt INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','uncertain'))
);
CREATE INDEX followup_reminders_due ON followup_reminders(next_attempt) WHERE status = 'pending';
CREATE INDEX followup_reminders_user ON followup_reminders(guild_id, user_id, id);

CREATE TABLE exchange_partners (
  guild_id TEXT NOT NULL,
  partner_id TEXT NOT NULL,
  share TEXT NOT NULL DEFAULT '[]',
  receive TEXT NOT NULL DEFAULT '[]',
  channel_id TEXT NOT NULL,
  CHECK (guild_id <> partner_id),
  PRIMARY KEY (guild_id, partner_id)
);
CREATE TABLE exchange_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  partner_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reading','forecast','research')),
  subject_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','posted','declined','uncertain')),
  message_id TEXT,
  send_channel_id TEXT,
  payload TEXT NOT NULL,
  FOREIGN KEY (guild_id, partner_id) REFERENCES exchange_partners(guild_id, partner_id) ON DELETE CASCADE
);
CREATE INDEX exchange_pending ON exchange_entries(partner_id, status, id);

ALTER TABLE appeals ADD COLUMN review_started_at INTEGER;
