import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits as P,
  ThreadAutoArchiveDuration,
  type Guild,
  type MessageCreateOptions,
} from 'discord.js';
import type { Database } from '../database/db.js';
import { findAssetsDir } from '../emojis/generator.js';
import type { Edition } from './data.js';
import { AnnualStore } from './store.js';
import { pct, siteUrl } from './views.js';

/** The one announcement of an edition, its discussion thread and the opening questions. */
interface Media {
  file: string;
  sha256: string;
  bytes: number;
}
export function announcementMedia(e: Edition, premiumTier: number): Media {
  const all = JSON.parse(
    readFileSync(join(findAssetsDir(), '..', '..', 'forecasts', String(e.year), 'media.json'), 'utf8'),
  ) as { standard: Media; boosted: Media };
  // Discord accepts 50 MB per file from boost level 2, 10 MB below it.
  return premiumTier >= 2 ? all.boosted : all.standard;
}
/** The film is served by the public site and pinned by hash, so exactly the reviewed file is attached. */
export async function fetchMedia(e: Edition, m: Media, get: typeof fetch = fetch): Promise<Buffer> {
  const res = await get(`${e.site}/${e.year}/media/${m.file}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`The film is not available on the site (HTTP ${res.status}).`);
  const data = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== m.sha256)
    throw new Error('The film on the site is not the reviewed file.');
  return data;
}

export const announcementTitle = (e: Edition) => `THE NEXT EPOCH: ${e.year} FORECAST`;
export const threadName = (e: Edition) => `${e.year} Forecast — Predictions & Discussion`;
const VINCENT: [string, string][] = [
  ['VIN-001', 'AI-developed improvements built into a successor model'],
  ['VIN-002', 'A lab confirms internal recursive self-improvement'],
  ['VIN-005', 'A frontier lab declares AGI'],
  ['VIN-007', 'A lab announces artificial superintelligence'],
];
const PALANTIR: [string, string][] = [
  ['PAL-196', 'More than 350 orbital launch attempts'],
  ['PAL-072', 'A 2-gigawatt AI training cluster comes online'],
  ['PAL-022', 'A Russia–Ukraine ceasefire holds for 60 days'],
  ['PAL-026', 'A US recession begins by the end of 2027'],
];

export function announcementRow(e: Edition, threadUrl?: string) {
  const link = (url: string, label: string) =>
    new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(label);
  const act = (action: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`ep:annual:${action}:${e.year}`).setLabel(label).setStyle(style);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    link(siteUrl(e), `Explore All ${e.predictions.length} Predictions`),
    act('start', 'Make Your Predictions', ButtonStyle.Primary),
    act('random', 'Random Forecast'),
    act('stats', 'View Statistics'),
    ...(threadUrl ? [link(threadUrl, 'Join the Discussion')] : []),
  );
}

export function announcementPayload(e: Edition, film: Buffer): MessageCreateOptions {
  const lines = (xs: [string, string][]) =>
    xs.map(([id, text]) => `**${pct(e.byId.get(id)!.probability)}** · ${text}`).join('\n');
  return {
    files: [
      new AttachmentBuilder(film, {
        name: `the-next-epoch-${e.year}-forecast.mp4`,
        description: `One-minute film introducing the ${e.year} forecast`,
      }),
    ],
    embeds: [
      new EmbedBuilder()
        .setColor(0x22d3ee)
        .setTitle(announcementTitle(e))
        .setURL(siteUrl(e))
        .setDescription(
          [
            `**${e.tagline}**`,
            'How different could the world look twelve months from now? What if AI starts to speed up its own development? How quickly will automation change the economy?',
            `Palantir and Vincent have put **${e.predictions.length} predictions for ${e.year}** on the record, from AI and robotics to geopolitics, markets and science.`,
          ].join('\n\n'),
        )
        .addFields(
          { name: 'From Vincent’s forecasts', value: lines(VINCENT) },
          { name: 'From Palantir’s forecasts', value: lines(PALANTIR) },
          {
            name: 'Now it’s your turn',
            value: `Every original probability is locked in. Add your own, see where you disagree with us, and climb the leaderboard as outcomes are verified. On December 31, ${e.year}, we find out how much we got right.\n\n— **Vincent & Palantir**, Founding Members`,
          },
        )
        .setFooter({ text: 'Personal forecasts, not facts, advice or betting odds' }),
    ],
    components: [announcementRow(e)],
    allowedMentions: { parse: [] },
    nonce: `annual-${e.year}-announcement`,
    enforceNonce: true,
  };
}

export const discussionSeed = (e: Edition): MessageCreateOptions => ({
  content: [
    `**Welcome to the ${e.year} forecast discussion.**`,
    '',
    '1. Which of our predictions do you disagree with most?',
    `2. What probability would you give to AGI being publicly announced before the end of ${e.year}?`,
    '3. What is one event you think will happen next year that neither of us predicted?',
    '',
    `Submit your own numbers with \`/forecast predict\`, or browse everything at <${siteUrl(e)}>. Monthly updates will be posted here.`,
  ].join('\n'),
  allowedMentions: { parse: [] },
  nonce: `annual-${e.year}-seed`,
  enforceNonce: true,
});

/** Everything the announcement promises must already work: pages, film and the live slash command. */
export async function preflight(e: Edition, guild: Guild, get: typeof fetch = fetch): Promise<string[]> {
  const issues: string[] = [];
  for (const url of [siteUrl(e), siteUrl(e, 'VIN-001'), siteUrl(e, 'PAL-300')]) {
    const res = await get(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!res?.ok || !(await res.text()).includes(e.baselineSha256.slice(0, 12)))
      issues.push(`${url} is not serving this edition.`);
  }
  const commands = [
    ...(await guild.commands.fetch()).values(),
    ...((await guild.client.application?.commands.fetch())?.values() ?? []),
  ];
  const live = commands.find((c) => c.name === 'forecast');
  if (!live?.options.some((o) => o.name === 'predict'))
    issues.push('The deployed bot does not offer /forecast predict yet.');
  return issues;
}

/**
 * Publish once. Each step is claimed first; a claim whose send was never confirmed stops everything until a
 * person has looked, because the message may have reached Discord.
 */
export async function publishAnnouncement(
  db: Database,
  guild: Guild,
  channelId: string,
  e: Edition,
  film: Buffer,
) {
  const s = new AnnualStore(db);
  s.verifyBaseline(e);
  const steps = ['announcement', 'thread', 'thread-seed'] as const;
  for (const k of steps)
    if (s.receipt(guild.id, e.year, k)?.phase === 'sending')
      throw new Error(
        `An earlier "${k}" step was never confirmed. Check #announcements before going further.`,
      );
  const channel = await guild.channels.fetch(channelId);
  if (
    !channel ||
    (channel.type !== ChannelType.GuildAnnouncement && channel.type !== ChannelType.GuildText) ||
    channel.name !== 'announcements'
  )
    throw new Error('The configured #announcements channel is not available.');
  const me = await guild.members.fetchMe();
  const need = [
    P.ViewChannel,
    P.ReadMessageHistory,
    P.SendMessages,
    P.EmbedLinks,
    P.AttachFiles,
    P.CreatePublicThreads,
    P.SendMessagesInThreads,
  ];
  const missing = channel.permissionsFor(me).missing(need);
  if (missing.length)
    throw new Error(`EPOCH is missing permissions in #announcements: ${missing.join(', ')}.`);

  let id = s.receipt(guild.id, e.year, 'announcement')?.message_id;
  if (!id) {
    const recent = await channel.messages.fetch({ limit: 100, cache: false });
    if (recent.some((m) => m.embeds.some((x) => x.title === announcementTitle(e))))
      throw new Error('This announcement already appears in #announcements.');
    if (!s.claim(guild.id, e.year, 'announcement', channelId))
      throw new Error('Another run already claimed this.');
    id = (await channel.send(announcementPayload(e, film))).id;
    s.sent(guild.id, e.year, 'announcement', id);
  }
  const message = await channel.messages.fetch(id);
  let threadId = s.receipt(guild.id, e.year, 'thread')?.message_id;
  if (!threadId) {
    if (!s.claim(guild.id, e.year, 'thread', channelId))
      throw new Error('Another run already claimed the thread.');
    threadId = (
      await message.startThread({
        name: threadName(e),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      })
    ).id;
    s.sent(guild.id, e.year, 'thread', threadId);
  }
  const threadUrl = `https://discord.com/channels/${guild.id}/${threadId}`;
  await message.edit({ components: [announcementRow(e, threadUrl)] });
  if (!s.receipt(guild.id, e.year, 'thread-seed')) {
    const thread = await guild.channels.fetch(threadId);
    if (!thread?.isSendable()) throw new Error('The discussion thread is not available.');
    if (!s.claim(guild.id, e.year, 'thread-seed', threadId))
      throw new Error('Another run already claimed the seed.');
    s.sent(guild.id, e.year, 'thread-seed', (await thread.send(discussionSeed(e))).id);
  }
  return { announcement: `https://discord.com/channels/${guild.id}/${channelId}/${id}`, thread: threadUrl };
}
