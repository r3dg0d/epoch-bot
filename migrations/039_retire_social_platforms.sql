-- The Next Epoch now lives on Discord only. The Reddit and Bluesky commands are gone, so switch the
-- integrations off for good and show only the Discord invite. Nothing is deleted.
UPDATE guild_settings
SET data = json_set(data, '$.community.reddit.enabled', json('false'), '$.community.reddit.publishing', json('false')),
    updated_at = unixepoch() * 1000
WHERE json_extract(data, '$.community.reddit') IS NOT NULL;

UPDATE guild_settings
SET data = json_set(data, '$.community.bluesky.enabled', json('false')), updated_at = unixepoch() * 1000
WHERE json_extract(data, '$.community.bluesky') IS NOT NULL;

UPDATE social_platforms SET enabled = 0, updated_at = unixepoch() * 1000 WHERE key != 'discord' AND enabled != 0;

UPDATE community_announcements SET active = 0, updated_at = unixepoch() * 1000 WHERE active = 1;
