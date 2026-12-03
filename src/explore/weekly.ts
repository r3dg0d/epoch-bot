import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { CID } from '../components/ids.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';
import { toolChannels } from '../features/communityTools.js';
import { featureEnabled } from '../features/permissions.js';
import { CASES } from './evidence/cases.js';
import { SKILLS } from './evidence/types.js';
import { EXHIBITS } from './museum/exhibits.js';
import { GALLERIES } from './museum/types.js';
import { palette, source } from './page.js';
import {
  getSubmission,
  markPosted,
  nextApproved,
  submissionIdFromPage,
  submissionPage,
  submissionPrompt,
  submissionReveal,
} from './submissions.js';

/** Case of the week: one public Evidence Detective case or museum exhibit, answered a few days later. */
export const WEEKLY_TOOL = 'case-of-the-week';
export const REVEAL_AFTER_MS = 3 * 864e5;
const MIN_GAP_MS = 6 * 864e5;
const LETTERS = ['A', 'B', 'C'] as const;

/** Alternate between the two catalogs, oldest-unposted first, starting again once all have run. */
export const WEEKLY_POOL: readonly string[] = (() => {
  const cases = CASES.map((c) => `e1-${c.key}`);
  const exhibits = EXHIBITS.map((e) => `m1-${e.key}`);
  const out: string[] = [];
  for (let n = 0; n < Math.max(cases.length, exhibits.length); n++) {
    if (cases[n]) out.push(cases[n]!);
    if (exhibits[n]) out.push(exhibits[n]!);
  }
  return out;
})();

export function nextWeeklyPage(db: Database, guildId: string): string {
  const used = new Map(
    db
      .all<{ entry_page: string; posted_at: number }>(
        'SELECT entry_page, MAX(posted_at) AS posted_at FROM explore_weekly WHERE guild_id = ? GROUP BY entry_page',
        [guildId],
      )
      .map((r) => [r.entry_page, r.posted_at]),
  );
  const fresh = WEEKLY_POOL.find((p) => !used.has(p));
  if (fresh) return fresh;
  return [...WEEKLY_POOL].sort((a, b) => used.get(a)! - used.get(b)!)[0]!;
}

/** The public teaser: everything needed to think about it, nothing that gives the answer away. */
export function weeklyPrompt(page: string): EmbedBuilder | undefined {
  const evidence = CASES.find((c) => page === `e1-${c.key}`);
  if (evidence)
    return new EmbedBuilder()
      .setColor(palette.evidence)
      .setAuthor({ name: `Case of the week · ${SKILLS[evidence.skill].title}` })
      .setTitle(evidence.title)
      .setDescription(
        [
          `**The real headline** · ${evidence.headline.outlet}\n${source(evidence.headline.text, evidence.headline.url)}`,
          `**Practice claim** · written by EPOCH\n“${evidence.claim}”`,
          `**Evidence**\n${evidence.clues.map((c, i) => `**${i + 1}.** ${c}`).join('\n')}`,
          `**Which conclusion holds up?**\n${evidence.answers.map((a, i) => `**${LETTERS[i]}.** ${a.text}`).join('\n')}`,
        ].join('\n\n'),
      )
      .setFooter({ text: 'Argue your answer in the thread. The answer is revealed in 3 days.' });
  const exhibit = EXHIBITS.find((e) => page === `m1-${e.key}`);
  if (exhibit)
    return new EmbedBuilder()
      .setColor(palette.museum)
      .setAuthor({ name: `Exhibit of the week · ${GALLERIES[exhibit.gallery].title}` })
      .setTitle(exhibit.title)
      .setDescription(
        [
          `**${exhibit.artifact.name}**\n${exhibit.artifact.creator} · ${exhibit.artifact.date}`,
          exhibit.vision,
          `**Question**\n${exhibit.question.prompt}\n**A.** ${exhibit.question.options[0]}\n**B.** ${exhibit.question.options[1]}`,
          exhibit.artifact.record,
        ].join('\n\n'),
      )
      .setFooter({ text: 'Make your case in the thread. The reveal comes in 3 days.' });
  return undefined;
}

export function weeklyReveal(page: string): EmbedBuilder | undefined {
  const evidence = CASES.find((c) => page === `e1-${c.key}`);
  if (evidence) {
    const best = evidence.answers[evidence.correct];
    return new EmbedBuilder()
      .setColor(palette.evidence)
      .setTitle(`Answer · ${evidence.title}`)
      .setDescription(
        [
          `**${LETTERS[evidence.correct]}. ${best.text}**\n${best.right}`,
          `**The deciding evidence**\n${evidence.decisive}`,
          `**A better headline**\n“${evidence.corrected}”`,
          evidence.sources.join('\n'),
        ].join('\n\n'),
      );
  }
  const exhibit = EXHIBITS.find((e) => page === `m1-${e.key}`);
  if (exhibit) {
    const q = exhibit.question;
    return new EmbedBuilder()
      .setColor(palette.museum)
      .setTitle(`The reveal · ${exhibit.title}`)
      .setDescription(
        [
          `**${'AB'[q.answer]}. ${q.options[q.answer]}** ${q.explain}`,
          `**What arrived**\n${exhibit.arrived}`,
          `**What arrived differently**\n${exhibit.different}`,
          `**The assumption that aged poorly**\n${exhibit.assumption}`,
          exhibit.outcome.join('\n'),
        ].join('\n\n'),
      );
  }
  return undefined;
}

/** Where the post goes: a channel staff chose with /staff-tools channel, else #debates, else #general. */
function destination(ctx: AppContext, guildId: string): string | undefined {
  return (
    toolChannels(ctx.db, guildId, WEEKLY_TOOL)[0] ??
    ctx.store.channelId(guildId, 'debates') ??
    ctx.store.channelId(guildId, 'general')
  );
}

export async function postWeekly(ctx: AppContext, guildId: string, at: number): Promise<boolean> {
  if (!featureEnabled(ctx.db, guildId, 'community')) return false;
  const last = ctx.db.get<{ posted_at: number }>(
    'SELECT MAX(posted_at) AS posted_at FROM explore_weekly WHERE guild_id = ?',
    [guildId],
  )?.posted_at;
  if (last && at - last < MIN_GAP_MS) return false;
  const channelId = destination(ctx, guildId);
  if (!channelId) return false;
  const guild = await ctx.client.guilds.fetch(guildId);
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.isSendable() || !('threads' in channel)) return false;
  // A member-written case runs at most every other week, oldest approved first.
  const lastPage = ctx.db.get<{ entry_page: string }>(
    'SELECT entry_page FROM explore_weekly WHERE guild_id = ? ORDER BY posted_at DESC LIMIT 1',
    [guildId],
  )?.entry_page;
  const member = lastPage?.startsWith('s1-') ? undefined : nextApproved(ctx.db, guildId);
  const page = member ? submissionPage(member.id) : nextWeeklyPage(ctx.db, guildId);
  const embed = member ? submissionPrompt(member) : weeklyPrompt(page)!;
  const components = member
    ? []
    : [
        new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(CID.exploreOpen(page))
            .setLabel(page.startsWith('e1-') ? 'Solve it privately' : 'Explore it privately')
            .setStyle(ButtonStyle.Primary),
        ),
      ];
  const message = await channel.send({ embeds: [embed], components, allowedMentions: { parse: [] } });
  if (member) markPosted(ctx.db, guildId, member.id, at);
  const thread = await message
    .startThread({
      name: `${embed.data.title ?? 'Case of the week'}`.slice(0, 90),
      autoArchiveDuration: 10080,
    })
    .catch(() => null);
  ctx.db.run(
    `INSERT INTO explore_weekly (guild_id, entry_page, channel_id, message_id, thread_id, posted_at, reveal_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [guildId, page, channel.id, message.id, thread?.id ?? null, at, at + REVEAL_AFTER_MS],
  );
  return true;
}

export async function revealDueWeekly(ctx: AppContext, at: number): Promise<number> {
  const due = ctx.db.all<{
    guild_id: string;
    entry_page: string;
    channel_id: string;
    message_id: string;
    thread_id: string | null;
    posted_at: number;
  }>(
    'SELECT guild_id, entry_page, channel_id, message_id, thread_id, posted_at FROM explore_weekly WHERE revealed_at IS NULL AND reveal_at <= ? LIMIT 10',
    [at],
  );
  let revealed = 0;
  for (const row of due) {
    // Mark first so a failure never posts the answer twice.
    ctx.db.run('UPDATE explore_weekly SET revealed_at = ? WHERE guild_id = ? AND posted_at = ?', [
      at,
      row.guild_id,
      row.posted_at,
    ]);
    const submissionId = submissionIdFromPage(row.entry_page);
    const submission = submissionId ? getSubmission(ctx.db, row.guild_id, submissionId) : undefined;
    const embed = submission ? submissionReveal(submission) : weeklyReveal(row.entry_page);
    if (!embed) continue;
    try {
      const guild = await ctx.client.guilds.fetch(row.guild_id);
      const target = await guild.channels.fetch(row.thread_id ?? row.channel_id).catch(() => null);
      if (target?.isThread() && target.archived) await target.setArchived(false).catch(() => undefined);
      if (target?.isSendable()) {
        await target.send({ embeds: [embed], allowedMentions: { parse: [] } });
        revealed++;
      }
    } catch (err) {
      ctx.log.warn({ err: (err as Error).message, guildId: row.guild_id }, 'weekly reveal failed');
    }
  }
  return revealed;
}
