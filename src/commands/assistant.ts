import {
  InteractionContextType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
} from 'discord.js';
import type { AppContext } from '../context.js';
import type { AssistantResult } from '../intelligence/assistant.js';
import { gather, sourcesList } from '../intelligence/retrieval.js';
import { splitMessage } from '../intelligence/split.js';
import { field, truncate } from '../services/embeds.js';
import type { AssistantMode } from '../intelligence/assistant.js';
import { ADMISSION_MESSAGES } from '../community/assistantGuard.js';
import type { Command } from './types.js';
import { defer, ok, reply, replyError } from './util.js';

const REASONS: Record<string, string> = {
  disabled: 'EPOCH Intelligence (the SI assistant) is not enabled on this server.',
  channel: 'The SI assistant is not enabled in this channel.',
  'rate-limited': 'You have reached the hourly limit for SI requests. Please try again later.',
  budget:
    'The SI usage budget for this period has been reached. The assistant will be available again when the budget resets.',
  unavailable: 'The SI provider is unavailable right now. Please try again later.',
  'too-long': 'That input is too long.',
  'opted-out': 'You have opted out of the SI assistant. Use `/si privacy opt-in` to re-enable it.',
};

const USED_LABELS = {
  chat: 'recent chat',
  web: 'web search',
  x: 'X search',
  knowledge: 'knowledge base',
  archive: 'research archive',
};

/** Post an answer as one or more embeds (4,000 characters each), with cited sources at the end. */
async function sendAnswer(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'>,
  title: string,
  res: Extract<AssistantResult, { ok: true }>,
) {
  const pieces = splitMessage(res.text, 4000);
  const used = res.used.map((u) => USED_LABELS[u]).join(', ');
  const footer = `EPOCH Intelligence · ${res.model}${used ? ` · used ${used}` : ''} · SI can be wrong — verify important claims`;
  const embeds = pieces.map((p, n) => ok(ctx, n === 0 ? title : `${title} (continued)`, p));
  const last = embeds.at(-1)!;
  if (res.sources.length) field(last, 'Sources', truncate(sourcesList(res.sources), 1024));
  last.setFooter({ text: truncate(footer, 2000) });
  // Up to 6,000 characters fit in one message; send the rest as follow-ups.
  const batches: EmbedBuilder[][] = [];
  let size = 0;
  for (const e of embeds) {
    const len = (e.data.description?.length ?? 0) + (e.data.title?.length ?? 0) + 1100;
    if (!batches.length || size + len > 5800) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1)!.push(e);
    size += len;
  }
  await reply(i, batches[0]!, { ephemeral: false });
  for (const b of batches.slice(1))
    await i
      .followUp({ embeds: b, allowedMentions: { parse: [] } })
      .catch((err: unknown) => ctx.log.warn({ err: (err as Error).message }, 'answer follow-up failed'));
}

function make(
  name: AssistantMode,
  description: string,
  optName: string,
  optDesc: string,
  extra?: { name: string; desc: string },
): Command {
  const b = new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName(optName).setDescription(optDesc).setRequired(true).setMaxLength(1500));
  if (extra) b.addStringOption((o) => o.setName(extra.name).setDescription(extra.desc).setMaxLength(3000));
  return {
    data: b.toJSON(),
    async execute(ctx, i) {
      const guardCfg = ctx.settings.get(i.guildId).community.assistant;
      const admission = ctx.community.guard.admit(i.guildId, i.user.id, guardCfg, ctx.community.tz);
      if (!admission.ok) return replyError(ctx, i, ADMISSION_MESSAGES[admission.reason]);
      await defer(i, false);
      const input = i.options.getString(optName, true);
      const context = extra ? (i.options.getString(extra.name) ?? undefined) : undefined;
      // Recent messages in this channel, so EPOCH knows what the conversation is about.
      const recent =
        name === 'summarize' || !i.channel
          ? undefined
          : await i.channel.messages.fetch({ limit: 25 }).catch(() => undefined);
      const queued = await ctx.community.guard
        .queue(i.guildId)
        .run(guardCfg.maxConcurrent, guardCfg.maxQueue, async () =>
          ctx.assistant.run(
            name,
            i.guildId,
            i.channelId,
            i.user.id,
            input,
            context,
            await gather(ctx, { guildId: i.guildId, userId: i.user.id, question: input, mode: name, recent }),
          ),
        );
      if (!queued) return replyError(ctx, i, ADMISSION_MESSAGES['queue-full']);
      const res = queued.value;
      if (!res.ok) return replyError(ctx, i, REASONS[res.reason] ?? 'Unavailable.');
      return sendAnswer(ctx, i, `◈ ${name.toUpperCase()}`, res);
    },
  };
}

export const assistantCommands: Command[] = [
  make('ask', 'Ask EPOCH Intelligence a question', 'question', 'Your question'),
  make('explain', 'Explain a concept clearly', 'concept', 'What should be explained?'),
  make('summarize', 'Summarize text you provide', 'text', 'Text to summarize (only what you paste is used)'),
  make(
    'debate',
    'Steel-man both sides of a proposition',
    'proposition',
    'e.g. “AGI will arrive before 2035”',
  ),
  make(
    'forecast',
    'Structured forecast with scenarios (clearly labelled as speculation)',
    'question',
    'What should be forecast?',
  ),
  {
    data: new SlashCommandBuilder()
      .setName('si')
      .setDescription('Your EPOCH Intelligence privacy controls')
      .setContexts(InteractionContextType.Guild)
      .addSubcommandGroup((g) =>
        g
          .setName('privacy')
          .setDescription('Privacy controls')
          .addSubcommand((s) =>
            s
              .setName('opt-out')
              .setDescription('Stop the assistant using your requests or messages, and delete your history'),
          )
          .addSubcommand((s) => s.setName('opt-in').setDescription('Allow the assistant again'))
          .addSubcommand((s) =>
            s.setName('clear-history').setDescription('Delete your stored conversation history'),
          ),
      )
      .toJSON(),
    async execute(ctx, i) {
      const sub = i.options.getSubcommand();
      if (sub === 'opt-out') ctx.assistant.setOptOut(i.guildId, i.user.id, true);
      if (sub === 'opt-in') ctx.assistant.setOptOut(i.guildId, i.user.id, false);
      const n = sub === 'clear-history' ? ctx.assistant.clearHistory(i.guildId, i.user.id) : 0;
      return reply(
        i,
        ok(
          ctx,
          'Privacy updated',
          sub === 'clear-history'
            ? `Deleted ${n} stored message(s).`
            : sub === 'opt-out'
              ? 'You are opted out; your history was deleted.'
              : 'You are opted in.',
        ),
      );
    },
  },
];
