-- Update only the official The Next Epoch guild, not other EPOCH installations.
-- Keep the old entry for history; disabling it removes its text and button.
-- The registry bump makes the bot's existing announcement refresh detect the change.
INSERT INTO social_registry (guild_id, version, updated_at)
VALUES ('1575022906973356113', 1, unixepoch() * 1000)
ON CONFLICT (guild_id) DO UPDATE SET version = version + 1, updated_at = excluded.updated_at;

UPDATE social_platforms
SET enabled = 0, updated_at = unixepoch() * 1000, updated_by = NULL
WHERE guild_id = '1575022906973356113' AND key = 'grivio' AND enabled != 0;

INSERT INTO social_platforms
  (guild_id, key, name, url, button_label, description, emoji, category, position, enabled,
   created_at, updated_at)
VALUES
  ('1575022906973356113', 'youtube', 'YouTube — The Next Epoch',
   'https://www.youtube.com/@TheNextEpochHQ', 'Watch on YouTube',
   'Original cinematic films exploring artificial intelligence, futurism, transhumanism, emerging technologies, and humanity''s technological future.',
   '🎬', 'social', 35, 1, unixepoch() * 1000, unixepoch() * 1000)
ON CONFLICT (guild_id, key) DO UPDATE SET
  name = excluded.name, url = excluded.url, button_label = excluded.button_label,
  description = excluded.description, emoji = excluded.emoji, category = excluded.category,
  position = excluded.position, enabled = excluded.enabled, updated_at = excluded.updated_at,
  updated_by = NULL;
