import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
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
      const queued = await ctx.community.guard
        .queue(i.guildId)
        .run(guardCfg.maxConcurrent, guardCfg.maxQueue, () =>
          ctx.assistant.run(name, i.guildId, i.channelId, i.user.id, input, context),
        );
      if (!queued) return replyError(ctx, i, ADMISSION_MESSAGES['queue-full']);
      const res = queued.value;
      if (!res.ok) return replyError(ctx, i, REASONS[res.reason] ?? 'Unavailable.');
      return reply(
        i,
        ok(ctx, `◈ ${name.toUpperCase()}`, res.text).setFooter({
          text: `EPOCH Intelligence · ${res.model} · SI output can be wrong — verify important claims`,
        }),
        { ephemeral: false },
      );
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
              .setDescription('Stop the assistant from processing your requests and delete your history'),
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
