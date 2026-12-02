import { ChannelFlagsBitField, ChannelType, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import type { AppContext } from '../context.js';
import { sourceAddress } from '../forecast/communityViews.js';
import { label } from '../research/editorial.js';
import type { ReadingClub } from '../research/readingClub.js';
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
                  `**#${r.id}** · ${truncate(sanitizeInline(r.title), 140)} · ${
                    r.thread_id
                      ? `[Join discussion](https://discord.com/channels/${i.guildId}/${r.thread_id})`
                      : r.selected_by
                        ? 'Thread pending'
                        : 'Nominated'
                  }`,
              )
              .join('\n') || 'Nominate a paper with `/reading-club nominate`.',
          ),
        );
      }
      if (!atLeast(actor.level, 'curator'))
        return replyError(ctx, i, 'Only curators can open a reading club.');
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
