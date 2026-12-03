import {
  ChannelFlagsBitField,
  ChannelType,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  InteractionContextType,
  SlashCommandBuilder,
  type ThreadChannel,
} from 'discord.js';
import { parseDuration } from '../moderation/cases.js';
import type { AppContext } from '../context.js';
import { sourceAddress } from '../forecast/communityViews.js';
import { label } from '../research/editorial.js';
import { parseMeetingTime, type ReadingClub } from '../research/readingClub.js';
import { atLeast } from '../security/authz.js';
import { field, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';

function threadName(c: ReadingClub): string {
  return truncate(`Reading Club #${c.id} · ${sanitizeInline(c.title).replace(/\s+/g, ' ')}`, 100);
}

export function readingClubEmbed(ctx: AppContext, c: ReadingClub) {
  const e = ok(
    ctx,
    `Research Reading Club #${c.id}`,
    `**${sanitizeInline(c.title)}**\n${sourceAddress(c.url)}`,
  );
  field(
    e,
    'Evidence',
    [label(c.evidence), c.verification ? label(c.verification) : '', c.flagged ?? '']
      .filter(Boolean)
      .join(' · '),
  );
  field(
    e,
    'Reading guide',
    c.guide ??
      'Read the abstract or summary first, then check how the authors gathered evidence. Compare their strongest result with the limitations they acknowledge.',
  );
  field(
    e,
    'Discussion',
    [
      '1. What question did the authors actually answer?',
      '2. Which result supports their main claim, and what is its biggest limitation?',
      '3. What follow-up evidence would change your interpretation?',
    ].join('\n'),
  );
  return e;
}

/** Add joined members to the discussion thread so it shows in their sidebar. Best-effort. */
async function addMembers(ctx: AppContext, guildId: string, id: number, thread: ThreadChannel) {
  for (const user of ctx.readingClubs.members(guildId, id).slice(0, 100))
    await thread.members.add(user).catch(() => undefined);
}

async function clubThread(ctx: AppContext, guildId: string, threadId: string): Promise<ThreadChannel | null> {
  const guild = await ctx.client.guilds.fetch(guildId);
  const t = await guild.channels.fetch(threadId).catch(() => null);
  return t?.isThread() ? t : null;
}

async function openClub(
  ctx: AppContext,
  guildId: string,
  id: number,
  curator: string,
  guide: string | null,
): Promise<string> {
  return ctx.mutex.run(`reading-club:${guildId}:${id}`, async () => {
    const c = ctx.readingClubs.select(guildId, id, curator, guide);
    if (c.thread_id) return `https://discord.com/channels/${guildId}/${c.thread_id}`;
    const channelId = c.channel_id ?? ctx.store.channelId(guildId, 'research-papers');
    if (!channelId) throw new Error('The managed research-papers channel needs to be provisioned.');
    const guild = await ctx.client.guilds.fetch(guildId);
    const ch = await guild.channels.fetch(channelId);
    const name = threadName(c);
    const payload = { embeds: [readingClubEmbed(ctx, c)], allowedMentions: { parse: [] as [] } };
    if (ch?.type === ChannelType.GuildForum || ch?.type === ChannelType.GuildMedia) {
      // Forum threads have no separate parent message. Reuse a thread left by an interrupted open.
      const prefix = `Reading Club #${c.id} · `;
      const find = <T extends { name: string }>(t: T) => t.name.startsWith(prefix);
      const existing =
        (await ch.threads.fetchActive()).threads.find(find) ??
        (await ch.threads.fetchArchived({ limit: 50 })).threads.find(find);
      const tag = ch.flags.has(ChannelFlagsBitField.Flags.RequireTag)
        ? ch.availableTags.find((t) => !t.moderated)
        : null;
      if (!existing && ch.flags.has(ChannelFlagsBitField.Flags.RequireTag) && !tag)
        throw new Error('The research forum requires a tag. Add an available tag to open the club.');
      const thread =
        existing ??
        (await ch.threads.create({
          name,
          message: payload,
          autoArchiveDuration: 10080,
          ...(tag ? { appliedTags: [tag.id] } : {}),
        }));
      ctx.readingClubs.rememberPost(guildId, id, ch.id, thread.id, thread.id);
      await addMembers(ctx, guildId, id, thread);
      return thread.url;
    }
    if (!ch?.isSendable() || !('threads' in ch))
      throw new Error('The research-papers channel cannot open discussion threads.');
    const message = c.message_id
      ? await ch.messages.fetch({ message: c.message_id, force: true })
      : await ch.send({ ...payload, nonce: `reading-${id}`, enforceNonce: true });
    if (!c.message_id) ctx.readingClubs.rememberPost(guildId, id, ch.id, message.id, null);
    const existing = message.thread ?? (message.hasThread ? await guild.channels.fetch(message.id) : null);
    if (message.hasThread && !existing?.isThread())
      throw new Error('The existing reading-club thread is unavailable.');
    const thread = existing?.isThread()
      ? existing
      : await message.startThread({ name, autoArchiveDuration: 10080 });
    ctx.readingClubs.rememberPost(guildId, id, ch.id, message.id, thread.id);
    await addMembers(ctx, guildId, id, thread);
    return thread.url;
  });
}

export const readingClubCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('reading-club')
    .setDescription('Nominate research and join guided paper discussions')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('nominate')
        .setDescription('Nominate a paper from the research library')
        .addIntegerOption((o) =>
          o.setName('item').setDescription('Research library item number').setMinValue(1).setRequired(true),
        ),
    )
    .addSubcommand((s) => s.setName('list').setDescription('See nominations and open reading clubs'))
    .addSubcommand((s) =>
      s
        .setName('join')
        .setDescription('Join a reading club: you are added to its discussion thread')
        .addIntegerOption((o) =>
          o.setName('nomination').setDescription('Reading-club number').setMinValue(1).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('leave')
        .setDescription('Leave a reading club')
        .addIntegerOption((o) =>
          o.setName('nomination').setDescription('Reading-club number').setMinValue(1).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('schedule')
        .setDescription('[Curator] Schedule a discussion as a Discord event')
        .addIntegerOption((o) =>
          o.setName('nomination').setDescription('Reading-club number').setMinValue(1).setRequired(true),
        )
        .addStringOption((o) =>
          o
            .setName('when')
            .setDescription('UTC time like "2026-12-10 18:00", or a delay like "3d"')
            .setMaxLength(30)
            .setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('open')
        .setDescription('[Curator] Open a discussion for a nomination')
        .addIntegerOption((o) =>
          o
            .setName('nomination')
            .setDescription('Reading-club nomination number')
            .setMinValue(1)
            .setRequired(true),
        )
        .addStringOption((o) =>
          o.setName('guide').setDescription('Optional short reading guide').setMaxLength(800),
        ),
    )
    .toJSON(),
  async execute(ctx, i, actor) {
    const sub = i.options.getSubcommand();
    try {
      if (sub === 'nominate') {
        const row = ctx.readingClubs.nominate(i.guildId, i.user.id, i.options.getInteger('item', true));
        return reply(i, ok(ctx, `Reading-club nomination #${row.id}`, sanitizeInline(row.title)));
      }
      if (sub === 'list') {
        const rows = ctx.readingClubs.list(i.guildId);
        return reply(
          i,
          ok(
            ctx,
            'Research reading clubs',
            rows
              .map(
                (r) =>
                  `**#${r.id}** · ${truncate(sanitizeInline(r.title), 140)} · ${r.members} member${r.members === 1 ? '' : 's'}${
                    r.meets_at && r.meets_at > Date.now()
                      ? ` · meets <t:${Math.floor(r.meets_at / 1000)}:R>`
                      : ''
                  } · ${
                    r.thread_id
                      ? `[Join discussion](https://discord.com/channels/${i.guildId}/${r.thread_id})`
                      : r.selected_by
                        ? 'Thread pending'
                        : 'Nominated'
                  }`,
              )
              .join('\n') || 'Nominate a paper with `/reading-club nominate`.',
          ).setFooter({ text: 'Join one with /reading-club join to be added to its discussion thread.' }),
        );
      }
      if (sub === 'join' || sub === 'leave') {
        const id = i.options.getInteger('nomination', true);
        const club = ctx.readingClubs.get(i.guildId, id);
        if (!club) return replyError(ctx, i, 'Unknown reading-club nomination.');
        if (sub === 'leave') {
          const left = ctx.readingClubs.leave(i.guildId, id, i.user.id);
          if (club.thread_id)
            await (
              await clubThread(ctx, i.guildId, club.thread_id)
            )?.members
              .remove(i.user.id)
              .catch(() => undefined);
          return reply(
            i,
            ok(ctx, `Reading club #${id}`, left ? 'You left this reading club.' : 'You were not a member.'),
          );
        }
        const joined = ctx.readingClubs.join(i.guildId, id, i.user.id);
        if (club.thread_id)
          await (
            await clubThread(ctx, i.guildId, club.thread_id)
          )?.members
            .add(i.user.id)
            .catch(() => undefined);
        const where = club.thread_id
          ? `You were added to the [discussion](https://discord.com/channels/${i.guildId}/${club.thread_id}).`
          : 'You will be added to the discussion thread when a curator opens it.';
        const when = club.meets_at
          ? `\nMeeting: <t:${Math.floor(club.meets_at / 1000)}:F>. Mark yourself Interested on the event to get Discord’s reminder.`
          : '';
        return reply(
          i,
          ok(
            ctx,
            `Reading club #${id}`,
            `${joined ? 'Joined.' : 'You are already a member.'} ${where}${when}`,
          ),
        );
      }
      if (!atLeast(actor.level, 'curator'))
        return replyError(ctx, i, 'Only curators can open or schedule a reading club.');
      if (sub === 'schedule') {
        const id = i.options.getInteger('nomination', true);
        const club = ctx.readingClubs.get(i.guildId, id);
        if (!club) return replyError(ctx, i, 'Unknown reading-club nomination.');
        if (!club.thread_id)
          return replyError(ctx, i, `Open the club first with \`/reading-club open nomination:${id}\`.`);
        const at = parseMeetingTime(i.options.getString('when', true), Date.now(), parseDuration);
        if (typeof at === 'string') return replyError(ctx, i, at);
        await defer(i);
        const name = truncate(`Reading Club #${id}: ${sanitizeInline(club.title)}`, 100);
        const location = `https://discord.com/channels/${i.guildId}/${club.thread_id}`;
        const existing = club.event_id
          ? await i.guild.scheduledEvents.fetch(club.event_id).catch(() => null)
          : null;
        const event = existing
          ? await existing.edit({ scheduledStartTime: at, scheduledEndTime: at + 3_600_000 })
          : await i.guild.scheduledEvents.create({
              name,
              description: truncate(
                `Discussion of “${sanitizeInline(club.title)}”. Read it first, then join the thread.`,
                900,
              ),
              scheduledStartTime: at,
              scheduledEndTime: at + 3_600_000,
              privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
              entityType: GuildScheduledEventEntityType.External,
              entityMetadata: { location },
              reason: `EPOCH: reading club #${id} scheduled by ${i.user.id}`,
            });
        ctx.readingClubs.rememberMeeting(i.guildId, id, event.id, at);
        const thread = await clubThread(ctx, i.guildId, club.thread_id);
        await thread
          ?.send({
            content: `📅 Discussion scheduled for <t:${Math.floor(at / 1000)}:F> (<t:${Math.floor(at / 1000)}:R>). Mark yourself Interested on the [event](${event.url}) for a reminder.`,
            allowedMentions: { parse: [] },
          })
          .catch(() => undefined);
        audit(ctx, i.guildId, i.user.id, 'research.reading-club.schedule', { nomination: id, at });
        return reply(
          i,
          ok(
            ctx,
            `Reading club #${id}`,
            `Scheduled for <t:${Math.floor(at / 1000)}:F>. [Event](${event.url})`,
          ),
        );
      }
      const id = i.options.getInteger('nomination', true);
      const guide = i.options.getString('guide');
      await defer(i);
      const url = await openClub(ctx, i.guildId, id, i.user.id, guide ? sanitizeInline(guide) : null);
      audit(ctx, i.guildId, i.user.id, 'research.reading-club.open', { nomination: id });
      return reply(i, ok(ctx, `Reading club #${id}`, `[Open discussion](${url})`));
    } catch (err) {
      return replyError(ctx, i, (err as Error).message);
    }
  },
};
