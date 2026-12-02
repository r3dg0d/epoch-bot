import { ChannelType, type AnyThreadChannel, type ForumChannel, type GuildForumTagData } from 'discord.js';
import type { AppContext } from '../context.js';

/** Tags EPOCH manages on forum posts. Names are what members see in the forum's tag filter. */
export const FORUM_TAGS = {
  unanswered: { name: 'Unanswered', emoji: '❓' },
  answered: { name: 'Answered', emoji: '✅' },
  project: { name: 'Project', emoji: '🛠️' },
  help: { name: 'Looking for help', emoji: '🤝' },
  update: { name: 'Recent update', emoji: '📈' },
  archived: { name: 'Archived', emoji: '📦' },
} as const;
export type ForumTagKey = keyof typeof FORUM_TAGS;

/** Make sure the forum has these tags, creating any that are missing. Returns name → tag id. */
export async function ensureTags(
  forum: ForumChannel,
  keys: readonly ForumTagKey[],
): Promise<Map<string, string>> {
  const names: string[] = keys.map((k) => FORUM_TAGS[k].name);
  const missing = names.filter((n) => !forum.availableTags.some((t) => t.name === n));
  if (missing.length && forum.availableTags.length + missing.length <= 20) {
    const tags: GuildForumTagData[] = [
      ...forum.availableTags,
      ...keys
        .filter((k) => missing.includes(FORUM_TAGS[k].name))
        .map((k) => ({
          name: FORUM_TAGS[k].name,
          emoji: { id: null, name: FORUM_TAGS[k].emoji },
          moderated: true,
        })),
    ];
    forum = await forum.setAvailableTags(tags, 'EPOCH: forum tags for tracked posts');
  }
  return new Map(forum.availableTags.filter((t) => names.includes(t.name)).map((t) => [t.name, t.id]));
}

/**
 * Add and remove EPOCH's tags on a forum post, keeping any tags members chose themselves.
 * Does nothing for ordinary threads. Failures are ignored: tags are a convenience.
 */
export async function retag(
  thread: AnyThreadChannel,
  add: readonly ForumTagKey[],
  remove: readonly ForumTagKey[] = [],
): Promise<boolean> {
  const forum = thread.parent;
  if (forum?.type !== ChannelType.GuildForum) return false;
  try {
    const ids = await ensureTags(forum, [...add, ...remove]);
    const drop = new Set(remove.map((k) => ids.get(FORUM_TAGS[k].name)));
    const next = [
      ...thread.appliedTags.filter((t) => !drop.has(t)),
      ...add.map((k) => ids.get(FORUM_TAGS[k].name)).filter((t): t is string => !!t),
    ];
    const unique = [...new Set(next)].slice(0, 5);
    if (unique.join() !== thread.appliedTags.join()) await thread.setAppliedTags(unique, 'EPOCH: forum tags');
    return true;
  } catch {
    return false;
  }
}

/** Open a tagged post for a new project in #project-showcase when it is a forum. Returns the thread id. */
export async function postProjectThread(
  ctx: AppContext,
  guildId: string,
  project: { id: number; ownerId: string; title: string; description: string; help: string },
): Promise<string | null> {
  const id = ctx.store.channelId(guildId, 'project-showcase');
  if (!id) return null;
  try {
    const guild = await ctx.client.guilds.fetch(guildId);
    const forum = await guild.channels.fetch(id);
    if (forum?.type !== ChannelType.GuildForum) return null;
    const tags = await ensureTags(forum, ['project', 'help']);
    const thread = await forum.threads.create({
      name: project.title.slice(0, 100),
      message: {
        content: `**${project.title}** · by <@${project.ownerId}>\n\n${project.description}\n\n**Looking for help with:** ${project.help}\n\n*Project #${project.id}. The owner posts updates with \`/project milestone\`.*`,
        allowedMentions: { parse: [] },
      },
      appliedTags: [tags.get(FORUM_TAGS.project.name), tags.get(FORUM_TAGS.help.name)].filter(
        (t): t is string => !!t,
      ),
      reason: `EPOCH: project #${project.id}`,
    });
    return thread.id;
  } catch (err) {
    ctx.log.warn({ err: (err as Error).message, guildId }, 'project forum post failed');
    return null;
  }
}

export async function projectThread(ctx: AppContext, guildId: string, threadId: string | null) {
  if (!threadId) return null;
  const guild = await ctx.client.guilds.fetch(guildId).catch(() => null);
  const thread = await guild?.channels.fetch(threadId).catch(() => null);
  return thread?.isThread() ? thread : null;
}
