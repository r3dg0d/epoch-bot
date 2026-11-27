-- Community growth & utilities: promotion directories, manual bump tracking, reminders, dashboards,
-- recruitment attribution, growth analytics, and partnerships.
--
-- Mapping to existing tables (reused, not duplicated):
--   assistant usage / budgets  → si_usage (ledger) + guild_settings.community.assistant (limits)
--   assistant sessions         → si_history (keyed by channel, so each thread has its own context)
--   utility channel registry   → managed_resources (channels/roles) + init_messages (channel messages)
--   community contributions    → derived from promotion_events (attributed rows), never stored twice
--   audit                      → audit_log (+ partnership_audit_log for partnership history)
--
-- Recovery: EPOCH writes a full database backup before applying any pending migration. To roll this
-- migration back, stop EPOCH and restore that backup (see docs/community.md → "Database").

-- Directory providers. Built-ins are seeded per guild; administrators can add custom providers.
CREATE TABLE promotion_providers (
  guild_id          TEXT NOT NULL,
  key               TEXT NOT NULL CHECK (length(key) BETWEEN 2 AND 32),
  name              TEXT NOT NULL,
  website           TEXT,
  -- slash-command: members run a command of the directory's bot in Discord · website-bump · website-vote · listing-only
  method            TEXT NOT NULL CHECK (method IN ('slash-command','website-bump','website-vote','listing-only')),
  bot_id            TEXT,              -- the directory's official bot user ID (detection authenticity)
  command           TEXT,              -- e.g. 'bump' — informational, EPOCH never executes it
  cooldown_seconds  INTEGER CHECK (cooldown_seconds IS NULL OR cooldown_seconds BETWEEN 60 AND 2592000),
  -- bot-message: success replies of bot_id are observed · manual: staff record promotions · none
  verification      TEXT NOT NULL CHECK (verification IN ('bot-message','manual','none')),
  -- verified: rules checked against official documentation · unverified: provider-specific features stay off
  policy_status     TEXT NOT NULL CHECK (policy_status IN ('verified','unverified')),
  policy_notes      TEXT,
  policy_checked_at INTEGER,
  instructions      TEXT,
  reminders         INTEGER NOT NULL DEFAULT 0,
  enabled           INTEGER NOT NULL DEFAULT 0,
  builtin           INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (guild_id, key)
);

-- One listing per provider per guild (the official Next Epoch entry on that directory).
CREATE TABLE promotion_listings (
  guild_id            TEXT NOT NULL,
  provider_key        TEXT NOT NULL,
  listing_url         TEXT,
  listing_id          TEXT,
  status              TEXT NOT NULL DEFAULT 'draft'
                      CHECK (status IN ('draft','submitted','pending-review','approved','rejected','suspended','inactive')),
  submitted_at        INTEGER,
  approved_at         INTEGER,
  status_set_by       TEXT,            -- admin who last changed the status (approval is never assumed)
  last_promotion_at   INTEGER,
  recruitment_source  TEXT,
  features            TEXT NOT NULL DEFAULT '[]',
  notes               TEXT,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  PRIMARY KEY (guild_id, provider_key),
  FOREIGN KEY (guild_id, provider_key) REFERENCES promotion_providers (guild_id, key) ON DELETE CASCADE
);

-- Every successful promotion. event_id is the Discord message ID (detected) or a generated ID (manual):
-- the UNIQUE constraint is what makes duplicate gateway events, edits and restarts count once.
CREATE TABLE promotion_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  provider_key  TEXT NOT NULL,
  event_id      TEXT NOT NULL,
  user_id       TEXT,                  -- NULL when attribution is unavailable (never guessed)
  source        TEXT NOT NULL CHECK (source IN ('detected','manual')),
  recorded_by   TEXT,
  channel_id    TEXT,
  note          TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE (guild_id, provider_key, event_id),
  FOREIGN KEY (guild_id, provider_key) REFERENCES promotion_providers (guild_id, key) ON DELETE CASCADE
);
CREATE INDEX promotion_events_time ON promotion_events (guild_id, provider_key, created_at);
CREATE INDEX promotion_events_user ON promotion_events (guild_id, user_id, created_at);

-- One reminder cycle per successful promotion (cycle = the promotion event that started the cooldown).
CREATE TABLE promotion_reminders (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  provider_key    TEXT NOT NULL,
  cycle_event     INTEGER NOT NULL REFERENCES promotion_events (id) ON DELETE CASCADE,
  due_at          INTEGER NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('scheduled','sent','superseded','cancelled')),
  sent_at         INTEGER,
  message_id      TEXT,
  channel_id      TEXT,
  followups_sent  INTEGER NOT NULL DEFAULT 0,
  next_followup_at INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (guild_id, provider_key, cycle_event)
);
CREATE INDEX promotion_reminders_due ON promotion_reminders (status, due_at);

-- Voluntary reminder subscriptions (the Bump Reminder role is the source of truth; this is the history).
CREATE TABLE promotion_subscriptions (
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  subscribed  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

-- Persistent dashboards (edited in place; recreated when deleted).
CREATE TABLE promotion_dashboards (
  guild_id      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('bump')),
  channel_id    TEXT NOT NULL,
  message_id    TEXT,
  content_hash  TEXT,
  status        TEXT NOT NULL CHECK (status IN ('active','missing')),
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (guild_id, kind)
);

-- Honorary contribution roles actually awarded (awarding is disabled by default).
CREATE TABLE contribution_milestones (
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  tier        TEXT NOT NULL CHECK (tier IN ('community-supporter','community-advocate','epoch-ambassador')),
  bumps       INTEGER NOT NULL,
  awarded_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, tier)
);

-- Recruitment sources (DISBOARD, Reddit, …) and the invite codes assigned to them.
CREATE TABLE recruitment_sources (
  guild_id    TEXT NOT NULL,
  key         TEXT NOT NULL CHECK (length(key) BETWEEN 2 AND 32),
  label       TEXT NOT NULL,
  builtin     INTEGER NOT NULL DEFAULT 0,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, key)
);

-- Every invite of the guild EPOCH has seen. source_key NULL = untracked invite (still diffed for attribution).
CREATE TABLE recruitment_invites (
  guild_id      TEXT NOT NULL,
  code          TEXT NOT NULL,
  source_key    TEXT,
  channel_id    TEXT,
  inviter_id    TEXT,
  created_by_epoch INTEGER NOT NULL DEFAULT 0,
  uses          INTEGER NOT NULL DEFAULT 0,
  max_uses      INTEGER,
  expires_at    INTEGER,
  status        TEXT NOT NULL CHECK (status IN ('active','disabled','deleted')),
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (guild_id, code),
  FOREIGN KEY (guild_id, source_key) REFERENCES recruitment_sources (guild_id, key) ON DELETE SET NULL
);
CREATE INDEX recruitment_invites_source ON recruitment_invites (guild_id, source_key);

-- One row per join. Minimal data: times and the attributed invite; pruned by retention.community.
CREATE TABLE recruitment_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  joined_at     INTEGER NOT NULL,
  invite_code   TEXT,
  source_key    TEXT,
  -- exact: exactly one invite's use count rose by one · vanity · unknown: ambiguous (never guessed)
  confidence    TEXT NOT NULL CHECK (confidence IN ('exact','vanity','unknown')),
  reason        TEXT,
  verified_at   INTEGER,
  left_at       INTEGER
);
CREATE INDEX recruitment_events_guild ON recruitment_events (guild_id, joined_at);
CREATE INDEX recruitment_events_user ON recruitment_events (guild_id, user_id, joined_at);

-- Daily aggregate snapshots (no per-member data).
CREATE TABLE growth_snapshots (
  guild_id      TEXT NOT NULL,
  day           TEXT NOT NULL,         -- YYYY-MM-DD in the community time zone
  members       INTEGER NOT NULL,
  verified      INTEGER,
  joins         INTEGER NOT NULL DEFAULT 0,
  leaves        INTEGER NOT NULL DEFAULT 0,
  verifications INTEGER NOT NULL DEFAULT 0,
  bumps         INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (guild_id, day)
);

-- Published reports (UNIQUE prevents a restart from posting the same report twice).
CREATE TABLE growth_reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id      TEXT NOT NULL,
  period        TEXT NOT NULL CHECK (period IN ('daily','weekly','monthly')),
  period_start  TEXT NOT NULL,
  channel_id    TEXT,
  message_id    TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE (guild_id, period, period_start)
);

CREATE TABLE community_milestones (
  guild_id      TEXT NOT NULL,
  threshold     INTEGER NOT NULL,
  member_count  INTEGER NOT NULL,
  reached_at    INTEGER NOT NULL,
  announced     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, threshold)
);

-- Partnership applications (submitted through the panel modal or /partnership apply).
CREATE TABLE partnership_applications (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT NOT NULL,
  applicant_id      TEXT NOT NULL,
  community_name    TEXT NOT NULL,
  description       TEXT NOT NULL,
  invite_code       TEXT NOT NULL,
  invite_guild_id   TEXT,              -- resolved through Discord's invite API (EPOCH never joins)
  invite_guild_name TEXT,
  member_count      INTEGER,           -- as stated by the applicant
  live_member_count INTEGER,           -- approximate count reported by Discord for the invite
  topics            TEXT NOT NULL,
  contact           TEXT NOT NULL,
  reason            TEXT NOT NULL,
  collaboration     TEXT,
  additional        TEXT,
  status            TEXT NOT NULL CHECK (status IN ('pending','under-review','approved','rejected','active','suspended','terminated')),
  reviewer_id       TEXT,
  decision_note     TEXT,
  review_channel_id TEXT,
  review_message_id TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE INDEX partnership_applications_status ON partnership_applications (guild_id, status, created_at);
CREATE INDEX partnership_applications_user ON partnership_applications (guild_id, applicant_id, created_at);

CREATE TABLE partnerships (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT NOT NULL,
  application_id    INTEGER NOT NULL REFERENCES partnership_applications (id) ON DELETE RESTRICT,
  name              TEXT NOT NULL,
  description       TEXT NOT NULL,
  topics            TEXT NOT NULL,
  collaboration     TEXT,
  invite_url        TEXT NOT NULL,
  partner_guild_id  TEXT,
  status            TEXT NOT NULL CHECK (status IN ('active','suspended','terminated')),
  channel_id        TEXT,
  message_id        TEXT,
  content_hash      TEXT,
  partnered_at      INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (guild_id, application_id)
);
CREATE INDEX partnerships_status ON partnerships (guild_id, status);

CREATE TABLE partnership_audit_log (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id        TEXT NOT NULL,
  application_id  INTEGER REFERENCES partnership_applications (id) ON DELETE CASCADE,
  partnership_id  INTEGER REFERENCES partnerships (id) ON DELETE CASCADE,
  actor_id        TEXT NOT NULL,
  action          TEXT NOT NULL,
  detail          TEXT NOT NULL DEFAULT '{}',
  created_at      INTEGER NOT NULL
);
CREATE INDEX partnership_audit_guild ON partnership_audit_log (guild_id, created_at);
