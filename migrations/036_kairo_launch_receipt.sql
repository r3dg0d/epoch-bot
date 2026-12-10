-- One durable receipt for the two-step, explicitly run Kairo mascot announcement.
CREATE TABLE kairo_launch_receipt (
  guild_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('posting', 'posted', 'notifying', 'done')),
  announcement_id TEXT,
  notification_id TEXT,
  mentioned_everyone INTEGER
);
