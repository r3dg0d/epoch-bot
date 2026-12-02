import {
  AttachmentBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
} from 'discord.js';
import { emoji } from '../emojis/semantic.js';
import type { AppContext } from '../context.js';
import { DiscordGuildGateway } from '../discord/guildGateway.js';
import { enableableKeys } from '../provisioning/presets.js';
import { summarizePlan } from '../provisioning/planner.js';
import type { ExecutionReport } from '../provisioning/executor.js';
import { latestRun } from '../provisioning/executor.js';
import type { Plan } from '../provisioning/types.js';
import { safeFetch } from '../security/net.js';
import { backupDatabase, exportLayout, importLayout } from '../services/backup.js';
import { field, relTime, truncate } from '../services/embeds.js';
import { inviteUrl } from '../services/invite.js';
import { offerAfterSetup } from '../emojis/commands.js';
import { offerExpressionsAfterSetup } from '../expressions/commands.js';
import type { PresetName } from '../emojis/presets.js';
import { offerCommunitySetup } from '../community/setup.js';
import type { Command } from './types.js';
import { audit, confirmRow, defer, logTo, ok, reply, replyError, warn } from './util.js';

const data = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Provision and maintain The Next Epoch server architecture')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('run')
      .setDescription('Inspect the server, preview the provisioning plan, and apply it after confirmation')
      .addBooleanOption((o) =>
        o
          .setName('apply-identity')
          .setDescription('Also set the server name/description from branding (default: no)'),
      )
      .addStringOption((o) =>
        o
          .setName('emojis')
          .setDescription('Afterwards, offer to install the custom emoji collection')
          .addChoices(
            { name: 'Essential (~25)', value: 'essential' },
            { name: 'Standard (~50)', value: 'standard' },
            { name: 'Complete (prioritised to capacity)', value: 'complete' },
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('expressions')
          .setDescription('Afterwards, offer to install the essential stickers and soundboard sounds'),
      ),
  )
  .addSubcommand((s) =>
    s.setName('preview').setDescription('Show what /setup would change, without changing anything'),
  )
  .addSubcommand((s) =>
    s
      .setName('repair')
      .setDescription('Restore missing or drifted channels, roles, permissions and messages'),
  )
  .addSubcommand((s) =>
    s.setName('status').setDescription('Show provisioning status, drift and the last run'),
  )
  .addSubcommand((s) =>
    s
      .setName('update')
      .setDescription('Change preset or enable extra categories/channels, then apply')
      .addStringOption((o) =>
        o
          .setName('preset')
          .setDescription('Provisioning preset')
          .addChoices(
            { name: 'Minimal', value: 'minimal' },
            { name: 'Standard', value: 'standard' },
            { name: 'Full', value: 'full' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('enable')
          .setDescription('Category or channel key to add (e.g. transhumanism, cosmism)')
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('utilities')
      .setDescription('Preview, then provision the UTILITIES category and the whole community system'),
  )
  .addSubcommand((s) =>
    s
      .setName('promotion')
      .setDescription('Preview, then provision #bump, the Bump Reminder role and the dashboard'),
  )
  .addSubcommand((s) =>
    s.setName('assistant').setDescription('Preview, then provision #epoch-assistant and #bot-commands'),
  )
  .addSubcommand((s) =>
    s
      .setName('partnerships')
      .setDescription('Preview, then provision #server-partnerships and its application panel'),
  )
  .addSubcommand((s) =>
    s.setName('growth').setDescription('Preview, then start recruitment tracking and growth reports'),
  )
  .addSubcommand((s) =>
    s
      .setName('backup')
      .setDescription('Download a layout backup (and write a full database snapshot on the host)'),
  )
  .addSubcommand((s) =>
    s
      .setName('restore')
      .setDescription('Restore settings and the managed-resource registry from a layout backup')
      .addAttachmentOption((o) =>
        o.setName('file').setDescription('epoch-layout JSON produced by /setup backup').setRequired(true),
      ),
  )
  .toJSON();

function planEmbed(ctx: AppContext, plan: Plan, title: string) {
  const counts = summarizePlan(plan);
  const e = plan.blockers.length ? warn(ctx, title) : ok(ctx, title);
  e.setDescription(
    `**Preset:** ${plan.preset} · **Mode:** ${plan.mode}\n` +
      (plan.steps.length
        ? Object.entries(counts)
            .map(([k, v]) => `• ${v}× ${k}`)
            .join('\n')
        : '✓ Everything is already provisioned — nothing to do.') +
      `\n${plan.unchanged} resource(s) already match the template.`,
  );
  field(e, '⛔ Blockers', plan.blockers.join('\n'));
  field(
    e,
    'Steps',
    plan.steps
      .slice(0, 25)
      .map((s) => `• ${s.description}${s.changes ? ` (${s.changes.join(', ')})` : ''}`)
      .join('\n') + (plan.steps.length > 25 ? `\n…and ${plan.steps.length - 25} more` : ''),
  );
  field(e, '⚠ Warnings', [...new Set(plan.warnings)].slice(0, 8).join('\n'));
  field(
    e,
    'Not in template (kept, never deleted)',
    plan.orphaned
      .slice(0, 10)
      .map((o) => `• ${o.key}`)
      .join('\n'),
  );
  return e;
}

export function reportEmbed(
  ctx: AppContext,
  report: ExecutionReport,
  remaining: number,
  guildId: string | null = null,
) {
  const success = report.status === 'completed';
  const e = success ? ok(ctx, '◈ PROVISIONING COMPLETE') : warn(ctx, 'Provisioning stopped');
  e.setDescription(
    success
      ? `${emoji.prefix('verification', guildId)}The Next Epoch is operational.\n\n${ctx.cfg.branding.motto}`
      : `Step \`${report.failed?.step}\` failed: ${truncate(report.failed?.error ?? 'unknown error', 500)}\n\nEverything completed so far is recorded. Fix the cause (usually a permission or role-position issue) and run \`/setup repair\` to resume.`,
  );
  field(e, 'Run', `#${report.runId}`, true);
  field(e, 'Steps completed', String(report.completed.length), true);
  field(e, 'Remaining drift', String(remaining), true);
  field(
    e,
    'Actions',
    Object.entries(report.counts)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ') || 'none',
    false,
  );
  field(
    e,
    'Next steps',
    success
      ? '• Move the **EPOCH** role near the top of the role list if you have not already.\n• Assign yourself **Founder** and staff the **Moderator** role.\n• Review `/verification config` and `/intelligence status`.'
      : null,
  );
  return e;
}

async function prepare(ctx: AppContext, guild: Guild, mode: Plan['mode'], applyIdentity = false) {
  return ctx.provisioning.prepare(new DiscordGuildGateway(guild), { mode, applyIdentity });
}

async function offerPlan(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'>,
  mode: Plan['mode'],
  title: string,
  applyIdentity = false,
  emojis: PresetName | null = null,
  expressions = false,
) {
  const { plan } = await prepare(ctx, i.guild, mode, applyIdentity);
  const e = planEmbed(ctx, plan, title);
  if (plan.blockers.length) {
    field(
      e,
      'Fix',
      `Re-invite EPOCH with the required permissions:\n${inviteUrl(ctx.cfg.discord.clientId ?? i.client.user.id, i.guildId)}`,
    );
    return reply(i, e);
  }
  if (!plan.steps.length) {
    if (emojis)
      field(e, 'Emojis', 'Server layout is already complete — run `/emoji setup` for the emoji collection.');
    return reply(i, e);
  }
  const token = ctx.tokens.issue(
    i.guildId,
    i.user.id,
    'setup.apply',
    { mode, applyIdentity, emojis, expressions },
    15 * 60_000,
  );
  e.setFooter({
    text: 'Review the plan. Nothing changes until you confirm. Confirmation expires in 15 minutes.',
  });
  return reply(i, e, { components: [confirmRow(token, `Confirm ${mode}`)] });
}

/** Invoked by the confirm button (components/router.ts). */
export async function applyConfirmedSetup(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  payload: { mode: Plan['mode']; applyIdentity: boolean; emojis?: PresetName | null; expressions?: boolean },
) {
  if (!isSetupAllowed(i.guild, i.user.id)) return void (await replyError(ctx, i, SETUP_OWNER_ONLY));
  await i.update({
    embeds: [
      ok(
        ctx,
        'Provisioning…',
        'Applying the plan. This can take a minute on a fresh server (Discord rate limits apply).',
      ),
    ],
    components: [],
  });
  if (ctx.mutex.isLocked(`setup:${i.guildId}`)) {
    await i.editReply({
      embeds: [warn(ctx, 'Already running', 'Another provisioning run is in progress for this server.')],
    });
    return;
  }
  await ctx.mutex.run(`setup:${i.guildId}`, async () => {
    const gateway = new DiscordGuildGateway(i.guild);
    const result = await ctx.provisioning.converge(gateway, i.user.id, {
      mode: payload.mode,
      applyIdentity: payload.applyIdentity,
    });
    if (!result.report) {
      await i.editReply({ embeds: [planEmbed(ctx, result.plan, 'Provisioning blocked')] });
      return;
    }
    audit(ctx, i.guildId, i.user.id, `setup.${payload.mode}`, {
      runId: result.report.runId,
      status: result.report.status,
    });
    const embed = reportEmbed(ctx, result.report, result.remaining.steps.length, i.guildId);
    await i.editReply({ embeds: [embed] });
    await logTo(ctx, i.guildId, 'bot-status', embed);
    if (ctx.settings.intelligenceEnabled(i.guildId)) ctx.intelligence.enableGuild(i.guildId, ctx.scheduler);
    if (payload.emojis && result.report.status === 'completed')
      await offerAfterSetup(ctx, i, payload.emojis).catch((err: unknown) =>
        ctx.log.warn({ err: (err as Error).message }, 'could not offer emoji installation'),
      );
    if (payload.expressions && result.report.status === 'completed')
      await offerExpressionsAfterSetup(ctx, i).catch((err: unknown) =>
        ctx.log.warn({ err: (err as Error).message }, 'could not offer sticker/soundboard installation'),
      );
  });
}

/** /setup can rebuild the server layout, so only the server owner may run it (not Founders or other admins). */
export const SETUP_OWNER_ONLY =
  'Only the server owner can use `/setup`. Ask them to run it if the server layout needs changing.';
export function isSetupAllowed(guild: { ownerId: string }, userId: string): boolean {
  return guild.ownerId === userId;
}

export const setupCommand: Command = {
  data,
  async autocomplete(_ctx, i) {
    const q = i.options.getFocused().toLowerCase();
    await i.respond(
      enableableKeys()
        .filter((k) => k.includes(q))
        .slice(0, 25)
        .map((k) => ({ name: k, value: k })),
    );
  },
  async execute(ctx, i) {
    if (!isSetupAllowed(i.guild, i.user.id)) return replyError(ctx, i, SETUP_OWNER_ONLY);
    const sub = i.options.getSubcommand();
    await defer(i);
    switch (sub) {
      case 'utilities':
      case 'promotion':
      case 'assistant':
      case 'partnerships':
      case 'growth':
        return offerCommunitySetup(ctx, i, sub);
      case 'run':
        return offerPlan(
          ctx,
          i,
          'setup',
          'PROVISIONING PLAN',
          i.options.getBoolean('apply-identity') ?? false,
          i.options.getString('emojis') as PresetName | null,
          i.options.getBoolean('expressions') ?? false,
        );
      case 'preview': {
        const { plan } = await prepare(ctx, i.guild, 'setup');
        return reply(i, planEmbed(ctx, plan, 'PROVISIONING PREVIEW (read-only)'));
      }
      case 'repair':
        return offerPlan(ctx, i, 'repair', 'REPAIR PLAN');
      case 'update': {
        const preset = i.options.getString('preset') as 'minimal' | 'standard' | 'full' | null;
        const enable = i.options.getString('enable');
        if (enable && !enableableKeys().includes(enable))
          return replyError(ctx, i, `Unknown key \`${enable}\`.`);
        ctx.settings.update(i.guildId, (s) => {
          if (preset) s.preset = preset;
          if (enable && !s.extras.includes(enable)) s.extras.push(enable);
        });
        audit(ctx, i.guildId, i.user.id, 'setup.update', { preset, enable });
        return offerPlan(ctx, i, 'update', 'UPDATE PLAN');
      }
      case 'status': {
        const run = latestRun(ctx.db, i.guildId);
        const managed = [...ctx.store.all(i.guildId).values()];
        const { plan } = await prepare(ctx, i.guild, 'repair');
        const e = ok(ctx, 'PROVISIONING STATUS');
        const by = (k: string) =>
          managed.filter(
            (m) =>
              m.kind === k ||
              (k === 'channel' && ['text', 'voice', 'forum', 'announcement'].includes(m.kind)),
          ).length;
        field(
          e,
          'Managed',
          `${by('role')} roles · ${by('category')} categories · ${by('channel')} channels · ${by('message')} messages · ${by('automod')} AutoMod rules`,
        );
        field(
          e,
          'Preset',
          `${ctx.settings.preset(i.guildId)}${ctx.settings.get(i.guildId).extras.length ? ` + ${ctx.settings.get(i.guildId).extras.join(', ')}` : ''}`,
        );
        field(
          e,
          'Drift',
          plan.steps.length
            ? `${plan.steps.length} change(s) needed — run \`/setup repair\``
            : '✓ In sync with the template',
        );
        field(
          e,
          'Last run',
          run
            ? `#${run.id} · ${run.mode} · **${run.status}** · ${relTime(run.updated_at)}${run.error ? `\n${truncate(run.error, 300)}` : ''}`
            : 'Never run',
        );
        const emojiRows = ctx.emoji.registry.all(i.guildId);
        const installedEmojis = emojiRows.filter((r) => r.status === 'installed').length;
        const missingEmojis = emojiRows.filter((r) => r.status === 'missing').length;
        field(
          e,
          'Custom emojis',
          `${installedEmojis} of ${ctx.emoji.assets.manifest.counts.total} installed${missingEmojis ? ` · ${missingEmojis} missing — run \`/emoji repair\`` : ''}${installedEmojis ? '' : ' — run `/emoji setup`'}`,
        );
        field(e, 'Warnings', [...new Set(plan.warnings)].slice(0, 5).join('\n'));
        return reply(i, e);
      }
      case 'backup': {
        const file = backupDatabase(ctx.db, ctx.cfg.backups.dir);
        const layout = exportLayout(i.guildId, ctx.store, ctx.settings);
        audit(ctx, i.guildId, i.user.id, 'setup.backup', { file });
        const att = new AttachmentBuilder(Buffer.from(JSON.stringify(layout, null, 2)), {
          name: `epoch-layout-${i.guildId}.json`,
        });
        await i.editReply({
          embeds: [
            ok(
              ctx,
              'Backup created',
              `Layout backup attached (settings + managed-resource registry; no member data).\nFull database snapshot written on the host: \`${file}\``,
            ),
          ],
          files: [att],
        });
        return;
      }
      case 'restore': {
        const att = i.options.getAttachment('file', true);
        if (att.size > 1_000_000 || !/\.json$/i.test(att.name))
          return replyError(ctx, i, 'Expected an epoch-layout JSON file under 1 MB.');
        const res = await safeFetch(att.url, { maxBytes: 1_000_000, userAgent: ctx.cfg.http.userAgent });
        let parsed: unknown;
        try {
          parsed = JSON.parse(res.body);
        } catch {
          return replyError(ctx, i, 'The file is not valid JSON.');
        }
        const token = ctx.tokens.issue(i.guildId, i.user.id, 'setup.restore', parsed, 10 * 60_000);
        return reply(
          i,
          warn(
            ctx,
            'Confirm restore',
            'This replaces EPOCH’s settings for this server and re-links managed resources that still exist. Nothing on Discord is deleted. Run `/setup repair` afterwards to re-create anything missing.',
          ),
          {
            components: [confirmRow(token, 'Restore', true)],
          },
        );
      }
    }
    return undefined;
  },
};

export async function applyConfirmedRestore(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  payload: unknown,
) {
  if (!isSetupAllowed(i.guild, i.user.id)) return void (await replyError(ctx, i, SETUP_OWNER_ONLY));
  try {
    const result = await importLayout(payload, i.guildId, ctx.store, ctx.settings, async (kind, id) => {
      if (kind === 'role') return !!(await i.guild.roles.fetch(id).catch(() => null));
      if (kind === 'message') return true;
      if (kind === 'automod') return !!(await i.guild.autoModerationRules.fetch(id).catch(() => null));
      return !!(await i.guild.channels.fetch(id).catch(() => null));
    });
    audit(ctx, i.guildId, i.user.id, 'setup.restore', result);
    await i.update({
      embeds: [
        ok(
          ctx,
          'Restore complete',
          `${result.restored} resource link(s) restored, ${result.missing} missing. Run \`/setup repair\` to re-create missing resources.`,
        ),
      ],
      components: [],
    });
  } catch (err) {
    await i.update({
      embeds: [warn(ctx, 'Restore failed', truncate((err as Error).message, 500))],
      components: [],
    });
  }
}
