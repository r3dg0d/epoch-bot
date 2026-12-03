/**
 * #epoch-assistant: members talk to EPOCH by mentioning it or replying to it (optionally every message,
 * when an administrator enables conversational mode). Threads under the channel keep their own context.
 *
 * Isolation: the model sees only the member's message, the EPOCH message being replied to (same
 * channel), and public Intelligence Network archive records — all wrapped as untrusted data. It has no
 * tools, so prompt injection cannot reach moderation, roles, configuration, private channels or secrets.
 */
import type { Message } from 'discord.js';
import type { AppContext } from '../context.js';
import type { ItemRow } from '../research/repository.js';
import { gather, sourcesList } from '../intelligence/retrieval.js';
import { splitMessage } from '../intelligence/split.js';
import { truncate } from '../services/embeds.js';
import { ADMISSION_MESSAGES } from './assistantGuard.js';
import { CommunityHub } from './hub.js';

const STOP = new Set(
  'a an and are as at be by can could does do explain for from how i in into is it its me of on or please recent summarize tell that the their there these this to what when where which who why will with would you your about between'.split(
    ' ',
  ),
);

/** Keywords for an archive lookup (longest, most specific words first). */
export function keywords(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/<[@#&!:a-z0-9_]+>/g, ' ')
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOP.has(w)),
    ),
  ].sort((a, b) => b.length - a.length);
}

/** Up to `limit` public archive records matching the question (published/archived only). */
export function archiveLookup(
  ctx: Pick<AppContext, 'research'>,
  guildId: string,
  question: string,
  limit = 3,
): ItemRow[] {
  const words = keywords(question);
  for (const n of [4, 3, 2, 1]) {
    if (words.length < n && n > 1) continue;
    const hits = ctx.research
      .search(guildId, words.slice(0, n).join(' '), limit * 2)
      .filter((r) => r.status === 'published' || r.status === 'archived');
    if (hits.length) return hits.slice(0, limit);
  }
  return [];
}

export function archiveContext(items: ItemRow[]): string {
  return items
    .map((r) => {
      const date = r.published_at ? new Date(r.published_at).toISOString().slice(0, 10) : 'undated';
      const evidence = r.evidence ?? r.stage_label ?? 'unclassified';
      return `[EIN-${r.id}] "${r.title}" — ${r.source_name}, ${date}. Evidence: ${evidence}. URL: ${r.url}\nSummary: ${truncate(r.summary ?? r.abstract ?? '', 600)}`;
    })
    .join('\n\n');
}

const REASONS: Record<string, string> = {
  disabled: 'EPOCH Assistant is not enabled on this server.',
  channel: 'EPOCH Assistant is not enabled in this channel.',
  'rate-limited': 'You have reached the hourly limit for EPOCH Assistant. Please try again later.',
  budget: 'The assistant’s usage budget for this period has been reached.',
  unavailable: 'The inference provider is unavailable right now. Please try again later.',
  'too-long': 'That message is too long for one request — try a shorter question.',
  'opted-out': 'You opted out of the assistant (`/si privacy opt-in` to re-enable).',
};

/** Returns true when the message was handled as an assistant request. */
export async function onAssistantMessage(ctx: AppContext, m: Message<true>): Promise<boolean> {
  const botId = ctx.client.user?.id;
  if (!botId) return false;
  const parentId = CommunityHub.parentOf(m.channel);
  if (!ctx.community.isChannel(m.guildId, m.channelId, parentId, 'epoch-assistant')) return false;
  const cfg = ctx.settings.get(m.guildId).community.assistant;
  const mentioned = m.mentions.users.has(botId) && !m.mentions.everyone;
  const repliedToBot = m.mentions.repliedUser?.id === botId;
  if (!mentioned && !repliedToBot && !cfg.conversational) return false;

  const question = m.content.replace(new RegExp(`<@!?${botId}>`, 'g'), '').trim();
  if (!question) {
    await m.reply({
      content: 'Ask me anything about science, technology or the future — or use `/epoch help`.',
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  }
  const admission = ctx.community.guard.admit(m.guildId, m.author.id, cfg, ctx.community.tz);
  if (!admission.ok) {
    await m
      .reply({
        content: ADMISSION_MESSAGES[admission.reason],
        allowedMentions: { parse: [], repliedUser: false },
      })
      .catch(() => undefined);
    return true;
  }
  // Continuity without storing anything: the EPOCH message being replied to (same channel only).
  const contexts: string[] = [];
  if (repliedToBot && m.reference?.messageId && m.reference.channelId === m.channelId) {
    const prev = await m.channel.messages.fetch(m.reference.messageId).catch(() => null);
    if (prev?.author.id === botId && prev.content)
      contexts.push(`Your previous reply in this conversation:\n${truncate(prev.content, 1500)}`);
  }
  // Archive records, the knowledge base, web results and recent chat come from gather() below.
  // Stay inside the assistant's input budget (question first; context is trimmed).
  const budget = Math.max(0, ctx.cfg.si.maxInputChars - question.length - 50);
  const context = contexts.join('\n\n').slice(0, budget);
  await m.channel.sendTyping().catch(() => undefined);
  const recent = await m.channel.messages.fetch({ limit: 25, before: m.id }).catch(() => undefined);
  const queued = await ctx.community.guard
    .queue(m.guildId)
    .run(cfg.maxConcurrent, cfg.maxQueue, async () =>
      ctx.assistant.run(
        'assistant',
        m.guildId,
        m.channelId,
        m.author.id,
        question,
        context || undefined,
        await gather(ctx, { guildId: m.guildId, userId: m.author.id, question, mode: 'assistant', recent }),
      ),
    );
  if (!queued) {
    await m
      .reply({
        content: ADMISSION_MESSAGES['queue-full'],
        allowedMentions: { parse: [], repliedUser: false },
      })
      .catch(() => undefined);
    return true;
  }
  const res = queued.value;
  if (!res.ok) {
    await m
      .reply({
        content: REASONS[res.reason] ?? 'Unavailable right now.',
        allowedMentions: { parse: [], repliedUser: false },
      })
      .catch(() => undefined);
    return true;
  }
  const tail = [
    res.sources.length ? `**Sources**\n${sourcesList(res.sources)}` : '',
    `-# EPOCH · ${res.model} · SI can be wrong — verify important claims`,
  ]
    .filter(Boolean)
    .join('\n');
  // Plain messages hold 2,000 characters: split long answers into consecutive replies.
  const pieces = splitMessage(`${res.text}\n${tail}`, 1950);
  let anchor: Message<true> = m;
  for (const piece of pieces) {
    const sent = await anchor
      .reply({ content: piece, allowedMentions: { parse: [], repliedUser: false } })
      .catch((err: unknown) => {
        ctx.log.warn({ err: (err as Error).message }, 'assistant reply failed');
        return null;
      });
    if (!sent) break;
    anchor = sent;
  }
  return true;
}
