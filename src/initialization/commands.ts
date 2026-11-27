/**
 * /initialize — publish and maintain the introductory message, panel or guide of every channel.
 */
import {
  AttachmentBuilder,
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
} from 'discord.js';
import type { Command } from '../commands/types.js';
import { audit, confirmRow, defer, logTo, ok, reply, replyError, warn } from '../commands/util.js';
import type { AppContext } from '../context.js';
import { DiscordInitGateway } from '../discord/initGateway.js';
import { syncGuildEmojis } from '../discord/emojiSync.js';
import { emoji } from '../emojis/semantic.js';
import { field, relTime, truncate } from '../services/embeds.js';
import type { InitPlan, InitReport, PlanMode } from './service.js';

const data = new SlashCommandBuilder()
  .setName('initialize')
  .setDescription('Publish and maintain the introductory message of every channel')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s.setName('all').setDescription('Initialize every applicable channel (preview, then confirm)'),
  )
  .addSubcommand((s) =>
    s.setName('preview').setDescription('Preview all initialization content without changing anything'),
  )
  .addSubcommand((s) =>
    s
      .setName('channel')
      .setDescription('Initialize one channel')
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setDescription('Channel')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('refresh').setDescription('Update existing initialization messages that changed'),
  )
  .addSubcommand((s) =>
    s.setName('repair').setDescription('Restore missing initialization messages and pins'),
  )
  .addSubcommand((s) => s.setName('status').setDescription('Initialization statistics'))
  .addSubcommand((s) =>
    s
      .setName('emojis')
      .setDescription('Re-read the server’s custom emojis and refresh messages that use them'),
  )
  .addSubcommand((s) =>
    s.setName('reset').setDescription('Remove initialization messages (after confirmation)'),
  )
  .toJSON();

const ACTION_LABEL: Record<string, string> = {
  create: 'Create',
  update: 'Update',
  adopt: 'Take over',
  unchanged: 'Unchanged',
};

function counts(plan: InitPlan) {
  const c = { create: 0, update: 0, adopt: 0, unchanged: 0, pin: 0 };
  for (const i of plan.items) {
    c[i.action]++;
    if (i.pin) c.pin++;
  }
  return c;
}

export function planEmbed(ctx: AppContext, plan: InitPlan, title: string): EmbedBuilder {
  const c = counts(plan);
  const invalid = plan.items.filter((i) => i.errors.length);
  const e = plan.blocked.length || invalid.length ? warn(ctx, title) : ok(ctx, title);
  const missing = [...new Set(plan.items.flatMap((i) => i.missingConcepts))];
  e.setDescription(
    [
      `${emoji.prefix('epoch', plan.guildId)}**${plan.discovery.channels.filter((x) => x.type !== 'category').length}** channels discovered · **${plan.items.length}** messages planned · **${plan.emojisAvailable}** custom emojis available`,
      [
        c.create && `Create **${c.create}**`,
        c.update && `Update **${c.update}**`,
        c.adopt && `Take over **${c.adopt}** (existing /setup panels, edited in place)`,
        c.unchanged && `Unchanged **${c.unchanged}**`,
        c.pin && `Pin **${c.pin}**`,
      ]
        .filter(Boolean)
        .join(' · ') || 'Nothing to change.',
    ].join('\n'),
  );
  const changing = plan.items.filter((i) => i.action !== 'unchanged');
  field(
    e,
    'Messages',
    truncate(
      changing
        .map((i) => `${ACTION_LABEL[i.action]} · <#${i.channel.id}> — ${i.title}${i.pin ? ' · 📌' : ''}`)
        .join('\n') || 'All messages are current.',
      1024,
    ),
  );
  field(
    e,
    '⛔ Missing permissions',
    plan.blocked.map((b) => `<#${b.channel.id}>: ${b.missing.join(', ')}`).join('\n'),
  );
  field(
    e,
    '⚠ Invalid messages (not sent)',
    invalid.map((i) => `${i.template.key}: ${i.errors.join('; ')}`).join('\n'),
  );
  field(
    e,
    'Skipped channels',
    truncate(plan.skipped.map((s) => `<#${s.channel.id}> — ${s.reason}`).join('\n'), 1024),
  );
  field(
    e,
    'Concepts without an installed emoji (text fallback used)',
    missing.length ? missing.map((m) => `\`${m}\``).join(' ') : null,
  );
  return e;
}

/** Full readable preview of every planned message (attached as Markdown). */
export function previewMarkdown(plan: InitPlan): string {
  const out: string[] = [`# EPOCH initialization preview\n`];
  for (const i of plan.items) {
    out.push(`## #${i.channel.name} — ${i.title}`);
    out.push(
      `Action: ${ACTION_LABEL[i.action]}${i.pin ? ' · pinned' : ''} · template \`${i.template.key}\` v${i.template.version}`,
    );
    out.push(
      `Emojis: ${i.emojiIds.map((x) => `:${x.split(':')[0]}:`).join(' ') || 'none'}${i.missingConcepts.length ? ` · fallback for ${i.missingConcepts.join(', ')}` : ''}`,
    );
    for (const em of i.rendered.embeds) {
      if (em !== i.rendered.embeds[0] && em.title) out.push(`### ${em.title}`);
      out.push(
        (em.description ?? '')
          .replace(/<(a?):(\w+):\d+>/g, ':$2:')
          .replace(
            /<#(\d+)>/g,
            (_, id: string) => `#${plan.discovery.channels.find((c) => c.id === id)?.name ?? id}`,
          ),
      );
      for (const f of em.fields ?? []) out.push(`**${f.name}**\n${f.value}`);
    }
    const comps = i.rendered.components.flatMap((r) =>
      r.components.map((c) =>
        'label' in c && c.label
          ? `[${c.label}]`
          : 'options' in c
            ? `[menu: ${c.options.map((o) => o.label).join(', ')}]`
            : '',
      ),
    );
    if (comps.length) out.push(`Components: ${comps.join(' ')}`);
    if (i.errors.length) out.push(`**INVALID:** ${i.errors.join('; ')}`);
    out.push('');
  }
  if (plan.skipped.length)
    out.push('## Skipped', ...plan.skipped.map((s) => `- #${s.channel.name}: ${s.reason}`));
  if (plan.unplaced.length)
    out.push('', '## Templates with no matching channel', ...plan.unplaced.map((k) => `- ${k}`));
  return out.join('\n');
}

export function reportEmbed(ctx: AppContext, guildId: string, plan: InitPlan, r: InitReport): EmbedBuilder {
  const okRun = !r.failed.length;
  const e = okRun ? ok(ctx, 'INITIALIZATION COMPLETE') : warn(ctx, 'INITIALIZATION FINISHED WITH ERRORS');
  e.setDescription(
    `${emoji.prefix(okRun ? 'verification' : 'warning', guildId)}${okRun ? 'Every planned message is in place.' : 'Some operations failed — everything else is in place and recorded.'}`,
  );
  const missing = [...new Set(plan.items.flatMap((i) => i.missingConcepts))];
  field(
    e,
    'Channels discovered',
    String(plan.discovery.channels.filter((c) => c.type !== 'category').length),
    true,
  );
  field(e, 'Channels initialized', String(new Set(plan.items.map((i) => i.channel.id)).size), true);
  field(e, 'Duration', `${(r.durationMs / 1000).toFixed(1)} s`, true);
  field(
    e,
    'Messages',
    `${r.created} created · ${r.updated} updated · ${r.adopted} taken over · ${r.unchanged} unchanged`,
    true,
  );
  field(e, 'Pinned', String(r.pinned), true);
  field(e, 'Components', String(r.componentsConfigured), true);
  field(e, 'Custom emojis', `${plan.emojisAvailable} available · ${r.emojisIntegrated} integrated`, true);
  field(e, 'Missing emoji mappings', missing.length ? missing.join(', ') : 'none', true);
  field(e, 'Skipped channels', String(plan.skipped.length), true);
  field(
    e,
    'Failed operations',
    truncate(
      r.failed.map((f) => `• \`${f.key}\` <#${f.channelId}>: ${truncate(f.error, 120)}`).join('\n'),
      1024,
    ),
  );
  return e;
}

async function offer(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'>,
  mode: PlanMode,
  title: string,
  channelId?: string,
) {
  const gw = new DiscordInitGateway(i.guild);
  const plan = await ctx.init.plan(gw, mode, channelId ? { channelId } : {});
  const e = planEmbed(ctx, plan, title);
  const file = new AttachmentBuilder(Buffer.from(previewMarkdown(plan)), {
    name: 'initialization-preview.md',
  });
  const changes = plan.items.filter((x) => x.action !== 'unchanged' || x.pin).length;
  if (!changes) return i.editReply({ embeds: [e], files: [file], components: [] });
  const token = ctx.tokens.issue(
    i.guildId,
    i.user.id,
    'init.apply',
    { mode, channelId: channelId ?? null },
    15 * 60_000,
  );
  e.setFooter({
    text: 'Review the plan and the attached preview. Nothing changes until you confirm (expires in 15 minutes).',
  });
  return i.editReply({ embeds: [e], files: [file], components: [confirmRow(token, `Publish ${changes}`)] });
}

/** Confirm-button handler (components/router.ts). */
export async function applyConfirmedInit(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  payload: { mode: PlanMode; channelId: string | null },
) {
  const lock = `init:${i.guildId}`;
  if (ctx.mutex.isLocked(lock)) {
    await i.update({
      embeds: [warn(ctx, 'Already running', 'Another initialization is in progress.')],
      components: [],
      files: [],
    });
    return;
  }
  await i.update({
    embeds: [ok(ctx, 'Initializing…', 'Publishing channel messages. Discord rate limits apply.')],
    components: [],
    files: [],
  });
  await ctx.mutex.run(lock, async () => {
    const gw = new DiscordInitGateway(i.guild);
    // Re-plan from live state: the server may have changed since the preview.
    const plan = await ctx.init.plan(
      gw,
      payload.mode,
      payload.channelId ? { channelId: payload.channelId } : {},
    );
    let last = 0;
    const report = await ctx.init.execute(gw, plan, i.user.id, async (done, total) => {
      if (Date.now() - last < 4000) return;
      last = Date.now();
      await i
        .editReply({ embeds: [ok(ctx, 'Initializing…', `${done}/${total} messages processed.`)] })
        .catch(() => undefined);
    });
    audit(ctx, i.guildId, i.user.id, `initialize.${payload.mode}`, {
      runId: report.runId,
      created: report.created,
      updated: report.updated,
      failed: report.failed.length,
    });
    const e = reportEmbed(ctx, i.guildId, plan, report);
    const retry = report.failed.length
      ? [
          confirmRow(
            ctx.tokens.issue(
              i.guildId,
              i.user.id,
              'init.apply',
              { mode: 'repair', channelId: null },
              60 * 60_000,
            ),
            'Retry failed operations',
          ),
        ]
      : [];
    await i.editReply({ embeds: [e], components: retry }).catch(() => undefined);
    await logTo(ctx, i.guildId, 'bot-status', e);
  });
}

export async function applyConfirmedReset(ctx: AppContext, i: ButtonInteraction<'cached'>) {
  await i.update({ embeds: [ok(ctx, 'Removing initialization messages…')], components: [], files: [] });
  const res = await ctx.init.reset(new DiscordInitGateway(i.guild));
  audit(ctx, i.guildId, i.user.id, 'initialize.reset', res);
  const e = ok(ctx, 'Initialization messages removed', `${res.removed} message(s) removed.`);
  field(e, 'Kept (managed by /setup)', res.kept.map((k) => `\`${k}\``).join(' '));
  field(e, 'Failed', res.failed.join('\n'));
  await i.editReply({ embeds: [e] });
}

export const initializeCommand: Command = {
  data,
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    await defer(i);
    switch (sub) {
      case 'all':
        return offer(ctx, i, 'all', 'INITIALIZATION PLAN');
      case 'preview': {
        const plan = await ctx.init.plan(new DiscordInitGateway(i.guild), 'all');
        const file = new AttachmentBuilder(Buffer.from(previewMarkdown(plan)), {
          name: 'initialization-preview.md',
        });
        return i.editReply({
          embeds: [planEmbed(ctx, plan, 'INITIALIZATION PREVIEW (read-only)')],
          files: [file],
        });
      }
      case 'channel':
        return offer(
          ctx,
          i,
          'channel',
          'CHANNEL INITIALIZATION PLAN',
          i.options.getChannel('channel', true).id,
        );
      case 'refresh':
        return offer(ctx, i, 'refresh', 'REFRESH PLAN');
      case 'repair':
        return offer(ctx, i, 'repair', 'REPAIR PLAN');
      case 'emojis': {
        const changed = await syncGuildEmojis(i.guild);
        await i.editReply({
          embeds: [
            ok(
              ctx,
              'Emoji mappings refreshed',
              changed
                ? 'The server’s emoji collection changed — checking messages…'
                : 'No emoji changes — checking messages…',
            ),
          ],
        });
        return offer(ctx, i, 'emojis', 'EMOJI REFRESH PLAN');
      }
      case 'status': {
        const s = ctx.init.status(i.guildId);
        const e = ok(ctx, 'INITIALIZATION STATUS');
        e.setDescription(
          `${emoji.prefix('status', i.guildId)}${s.active ? `${s.active} managed messages are active.` : 'Not initialized yet — run `/initialize all`.'}`,
        );
        field(e, 'Active messages', String(s.active), true);
        field(e, 'Pinned', String(s.pinned), true);
        field(e, 'Custom emojis in use', String(s.emojis), true);
        field(e, 'Interrupted (finish with /initialize repair)', s.pending.map((k) => `\`${k}\``).join(' '));
        field(
          e,
          'Newer template available (run /initialize refresh)',
          s.outdated.map((k) => `\`${k}\``).join(' '),
        );
        field(
          e,
          'Last run',
          s.lastRun
            ? `#${s.lastRun.id} · ${s.lastRun.action} · **${s.lastRun.status}**${s.lastRun.finished_at ? ` · ${relTime(s.lastRun.finished_at)}` : ''}${s.lastRun.report ? ` · ${s.lastRun.report.created} created, ${s.lastRun.report.updated} updated, ${s.lastRun.report.failed.length} failed` : ''}`
            : 'Never',
        );
        return reply(i, e);
      }
      case 'reset': {
        const token = ctx.tokens.issue(i.guildId, i.user.id, 'init.reset', {}, 10 * 60_000);
        return reply(
          i,
          warn(
            ctx,
            'Confirm reset',
            'This deletes the introductory messages EPOCH published with /initialize. /setup’s welcome, rules, verification, guide and role panels are kept, and no other message is touched.',
          ),
          { components: [confirmRow(token, 'Remove messages', true)] },
        );
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};
