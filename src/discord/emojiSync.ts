import type { Client, Guild } from 'discord.js';
import { APP_SCOPE, emojiResolver, type LiveEmoji } from '../emojis/registry.js';

/**
 * Feed Discord's live emoji list into the resolver (the source of truth for which custom emojis exist
 * and are usable right now). Unavailable emojis and emojis restricted to roles EPOCH lacks are excluded.
 * Returns whether the guild's usable set changed.
 */
export async function syncGuildEmojis(guild: Guild): Promise<boolean> {
  const [emojis, me] = await Promise.all([guild.emojis.fetch(), guild.members.fetchMe()]);
  const live: LiveEmoji[] = [...emojis.values()].map((e) => {
    const roles = [...e.roles.cache.keys()];
    return {
      id: e.id,
      name: e.name ?? '',
      animated: !!e.animated,
      available: e.available !== false,
      restricted: roles.length > 0 && !roles.some((r) => me.roles.cache.has(r)),
    };
  });
  return emojiResolver.syncGuild(guild.id, live);
}

/** Application emojis (usable by EPOCH everywhere; members cannot use them). */
export async function syncAppEmojis(client: Client<true>): Promise<number> {
  const app = await client.application.fetch();
  const emojis = await app.emojis.fetch();
  for (const e of emojis.values()) emojiResolver.set(APP_SCOPE, e.name, e.id, !!e.animated);
  return emojis.size;
}
