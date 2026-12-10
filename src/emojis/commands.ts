/**
 * /emoji — install and maintain The Next Epoch custom emoji collection.
 * Every change shows a plan first and runs only after the invoking administrator confirms
 * (single-use token, re-authorised at click time — see components/router.ts).
 */
import {
  AttachmentBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type RepliableInteraction,
  type SlashCommandStringOption,
} from 'discord.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Command } from '../commands/types.js';
import { audit, confirmRow, defer, logTo, ok, reply, replyError, warn } from '../commands/util.js';
import type { AppContext } from '../context.js';
import { DiscordAppEmojiGateway, DiscordGuildEmojiGateway } from '../discord/emojiGateway.js';
import { field, relTime, truncate } from '../services/embeds.js';
import { zip } from '../services/zip.js';
import { BY_NAME, CATEGORIES, COLLECTION, type Category } from './catalog/index.js';
import { EmojiAssets, generateCollection } from './generator.js';
import { presetMembers, recommend, type PresetName } from './presets.js';
import { APP_SCOPE, emojiResolver, type EmojiRegistry } from './registry.js';
import { waitLine } from '../discord/rateLimits.js';
import {
  executeEmojiPlan,
  planEmojis,
  reconcile,
  type EmojiGateway,
  type EmojiPlan,
  type ExecutionReport,
} from './uploader.js';

export interface EmojiService {
  registry: EmojiRegistry;
  /** Active asset set (packaged; replaced in memory by /emoji regenerate when it differs). */
  assets: EmojiAssets;
}

type Target = 'server' | 'bot';

const presetChoices = [
  { name: 'Essential (~25)', value: 'essential' },
  { name: 'Standard (~50)', value: 'standard' },
  { name: 'Complete (everything, incl. animated)', value: 'complete' },
];
const targetOption = (o: SlashCommandStringOption) =>
  o
    .setName('target')
    .setDescription(
      'Server emojis (members can use them) or EPOCH’s own application emojis (bot messages only)',
    )
    .addChoices({ name: 'This server', value: 'server' }, { name: 'EPOCH application', value: 'bot' });
const namesOption = (o: SlashCommandStringOption, desc: string) =>
  o.setName('names').setDescription(desc).setMaxLength(1000);

const data = new SlashCommandBuilder()
  .setName('emoji')
  .setDescription('The Next Epoch custom emoji collection')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('setup')
      .setDescription('Detect capacity, recommend a preset and install it after confirmation')
      .addStringOption((o) =>
        o
          .setName('preset')
          .setDescription('Override the recommendation')
          .addChoices(...presetChoices),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('preview')
      .setDescription('Show the installation plan and the contact sheet, without changing anything')
      .addStringOption((o) =>
        o
          .setName('preset')
          .setDescription('Preset to preview')
          .addChoices(...presetChoices),
      )
      .addStringOption(targetOption),
  )
  .addSubcommand((s) =>
    s
      .setName('install')
      .setDescription('Install a preset or specific emojis')
      .addStringOption((o) =>
        o
          .setName('preset')
          .setDescription('Preset')
          .addChoices(...presetChoices),
      )
      .addStringOption((o) => namesOption(o, 'Comma-separated emoji names (instead of a preset)'))
      .addStringOption(targetOption),
  )
  .addSubcommand((s) =>
    s
      .setName('sync')
      .setDescription('Reconcile with Discord and update EPOCH emojis whose artwork changed')
      .addStringOption(targetOption),
  )
  .addSubcommand((s) =>
    s
      .setName('list')
      .setDescription('List the collection and what is installed')
      .addStringOption((o) =>
        o
          .setName('category')
          .setDescription('Category')
          .addChoices(...CATEGORIES.map((c) => ({ name: c, value: c })), {
            name: 'animated',
            value: 'animated',
          }),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setDescription('Capacity, installed emojis, drift and the last run')
      .addStringOption(targetOption),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setDescription('Remove emojis EPOCH installed (never touches other emojis)')
      .addStringOption((o) =>
        namesOption(o, 'Comma-separated names, or "all" for every EPOCH-installed emoji').setRequired(true),
      )
      .addStringOption(targetOption),
  )
  .addSubcommand((s) =>
    s
      .setName('regenerate')
      .setDescription('Re-render the collection from source and verify the packaged assets'),
  )
  .addSubcommand((s) =>
    s
      .setName('repair')
      .setDescription('Re-upload deleted EPOCH emojis, finish interrupted uploads, restore renamed ones')
      .addStringOption(targetOption),
  )
  .addSubcommand((s) =>
    s.setName('export').setDescription('Download the collection with a manifest of this server’s emoji IDs'),
  )
  .toJSON();

function gatewayFor(ctx: AppContext, guild: Guild, target: Target): EmojiGateway {
  return target === 'bot' ? new DiscordAppEmojiGateway(guild.client) : new DiscordGuildEmojiGateway(guild);
}

function parseNames(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  return [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((n) => n.replace(/^:|:$/g, '').trim())
        .filter(Boolean),
    ),
  ];
}

const KIND_LABEL: Record<string, string> = {
  create: 'Upload',
  recreate: 'Re-upload',
  replace: 'Replace',
  rename: 'Rename back',
  adopt: 'Re-link',
  remove: 'Delete',
};

export function planEmbed(ctx: AppContext, plan: EmojiPlan, title: string, extra?: string) {
  const e = plan.blockers.length ? warn(ctx, title) : ok(ctx, title);
  const c = plan.capacity;
  const counts = new Map<string, number>();
  for (const s of plan.steps) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
  e.setDescription(
    [
      extra,
      `**Target:** ${plan.scope === APP_SCOPE ? 'EPOCH application emojis' : 'this server'}${plan.preset ? ` · **Preset:** ${plan.preset}` : ''}`,
      `**Capacity:** static ${c.used.static}/${c.total.static} used (${c.free.static} free) · animated ${c.used.animated}/${c.total.animated} used (${c.free.animated} free)`,
      plan.steps.length
        ? [...counts].map(([k, v]) => `• ${KIND_LABEL[k]}: **${v}**`).join('\n')
        : '✓ Nothing to do — everything selected is installed and current.',
      plan.upToDate.length ? `${plan.upToDate.length} already installed and current.` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  field(e, '⛔ Blockers', plan.blockers.join('\n'));
  const stepText = plan.steps.map((s) => `\`:${s.name}:\`${s.animated ? ' (animated)' : ''}`).join(' ');
  field(e, 'Emojis', truncate(stepText, 1000));
  const groups = new Map<string, string[]>();
  for (const s of plan.skipped) groups.set(s.reason, [...(groups.get(s.reason) ?? []), s.name]);
  const label: Record<string, string> = {
    capacity: 'Not installed — no free slots (optional, lower priority)',
    conflict: 'Skipped — name used by an unrelated emoji (left untouched)',
    managed: 'Skipped — name used by an integration emoji',
    unknown: 'Skipped — unknown',
    installed: 'Installed',
  };
  for (const [reason, names] of groups)
    field(e, label[reason] ?? reason, truncate(names.map((n) => `\`${n}\``).join(' '), 1000));
  return e;
}

async function offerPlan(
  ctx: AppContext,
  i: RepliableInteraction<'cached'>,
  gw: EmojiGateway,
  plan: EmojiPlan,
  title: string,
  action: string,
  extra?: string,
  danger = false,
) {
  const e = planEmbed(ctx, plan, title, extra);
  if (plan.blockers.length || !plan.steps.length) return reply(i, e);
  const target: Target = gw.scope === APP_SCOPE ? 'bot' : 'server';
  const token = ctx.tokens.issue(
    i.guildId,
    i.user.id,
    'emoji.apply',
    {
      action,
      target,
      preset: plan.preset,
      names: plan.steps.map((s) => s.name),
      mode: action === 'remove' ? 'remove' : action === 'repair' ? 'repair' : 'install',
      replaceOutdated: action === 'sync',
    },
    15 * 60_000,
  );
  e.setFooter({ text: 'Nothing changes until you confirm. Confirmation expires in 15 minutes.' });
  return reply(i, e, {
    components: [
      confirmRow(token, `${KIND_LABEL[plan.steps[0]!.kind] ?? 'Apply'} ${plan.steps.length}`, danger),
    ],
  });
}

export function reportEmbedFor(ctx: AppContext, report: ExecutionReport, scope: string) {
  const e =
    report.status === 'completed'
      ? ok(ctx, '◈ EMOJI INSTALLATION COMPLETE')
      : warn(ctx, `Emoji run ${report.status}`);
  const shown = report.done
    .filter((d) => d.step.kind !== 'remove')
    .map((d) => emojiResolver.get(d.step.name, scope === APP_SCOPE ? null : scope) ?? `\`${d.step.name}\``)
    .join(' ');
  e.setDescription(
    `Run #${report.runId} · ${report.done.length} done · ${report.failed.length} failed · ${report.notAttempted.length} not attempted`,
  );
  field(e, 'Installed', truncate(shown, 1024));
  field(
    e,
    'Failures',
    truncate(report.failed.map((f) => `• \`${f.step.name}\`: ${truncate(f.error, 120)}`).join('\n'), 1024),
  );
  field(
    e,
    'Not attempted',
    report.notAttempted.length
      ? `${report.notAttempted.map((s) => `\`${s.name}\``).join(' ')}\nRun \`/emoji repair\` after fixing the cause.`
      : null,
  );
  return e;
}

/** Confirm-button handler (dispatched by components/router.ts). */
export async function applyConfirmedEmoji(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  payload: {
    action: string;
    target: Target;
    preset: PresetName | null;
    names: string[];
    mode: 'install' | 'repair' | 'remove';
    replaceOutdated: boolean;
  },
) {
  const gw = gatewayFor(ctx, i.guild, payload.target);
  const lock = `emoji:${gw.scope}`;
  if (ctx.mutex.isLocked(lock)) {
    await i.update({
      embeds: [warn(ctx, 'Already running', 'Another emoji operation is in progress.')],
      components: [],
    });
    return;
  }
  await i.update({
    embeds: [
      ok(
        ctx,
        'Working…',
        `Applying ${payload.names.length} change(s). Discord rate-limits emoji uploads per server, so this can take a few minutes.`,
      ),
    ],
    components: [],
  });
  const started = Date.now();
  await ctx.mutex.run(lock, async () => {
    // Re-plan from live state: things may have changed since the preview.
    const plan = await planEmojis(gw, ctx.emoji.registry, ctx.emoji.assets, COLLECTION, {
      mode: payload.mode,
      names: payload.names,
      replaceOutdated: payload.replaceOutdated,
      ...(payload.preset ? { preset: payload.preset } : {}),
    });
    if (plan.blockers.length) {
      await i.editReply({ embeds: [planEmbed(ctx, plan, 'Blocked')] });
      return;
    }
    let lastEdit = 0;
    let progress = { done: 0, total: plan.steps.length };
    const working = () => {
      const wait = waitFor(ctx, gw.scope);
      return ok(ctx, 'Working…', `${progress.done}/${progress.total} complete.${wait ? `\n${wait}` : ''}`);
    };
    // While Discord holds uploads back, no step completes; refresh the message so the wait is visible.
    // Interaction tokens last 15 minutes, so editing stops well before that.
    const ticker = setInterval(() => {
      if (Date.now() - started > 13 * 60_000) return clearInterval(ticker);
      if (!waitFor(ctx, gw.scope) || Date.now() - lastEdit < 15_000) return;
      lastEdit = Date.now();
      void i.editReply({ embeds: [working()] }).catch(() => undefined);
    }, 20_000);
    ticker.unref?.();
    const report = await executeEmojiPlan(gw, ctx.emoji.registry, ctx.emoji.assets, plan, {
      actorId: i.user.id,
      action: payload.action,
      reason: `EPOCH /emoji ${payload.action} by ${i.user.id}`,
      onProgress: async (done, total) => {
        progress = { done, total };
        if (Date.now() - lastEdit < 5000 || Date.now() - started > 13 * 60_000) return;
        lastEdit = Date.now();
        await i.editReply({ embeds: [working()] }).catch(() => undefined);
      },
    }).finally(() => clearInterval(ticker));
    audit(ctx, i.guildId, i.user.id, `emoji.${payload.action}`, {
      target: payload.target,
      runId: report.runId,
      status: report.status,
      done: report.done.length,
      failed: report.failed.length,
    });
    const embed = reportEmbedFor(ctx, report, gw.scope);
    if (Date.now() - started < 14 * 60_000) await i.editReply({ embeds: [embed] }).catch(() => undefined);
    await logTo(ctx, i.guildId, 'bot-status', embed);
  });
}

/** Offer the emoji plan after /setup (called from the setup flow). */
/** The upload rate-limit wait for this registry scope, as a status line. */
function waitFor(ctx: AppContext, scope: string): string | null {
  const key = scope === APP_SCOPE ? (ctx.client.application?.id ?? scope) : scope;
  const wait = ctx.rateLimits?.current(key, 'emoji');
  return wait ? waitLine(wait) : null;
}

export async function offerAfterSetup(ctx: AppContext, i: ButtonInteraction<'cached'>, preset: PresetName) {
  const gw = new DiscordGuildEmojiGateway(i.guild);
  const plan = await planEmojis(gw, ctx.emoji.registry, ctx.emoji.assets, COLLECTION, {
    mode: 'install',
    preset,
  });
  const e = planEmbed(
    ctx,
    plan,
    'EMOJI INSTALLATION PLAN',
    'Server provisioning is done. Install the custom emoji collection as well?',
  );
  if (plan.blockers.length || !plan.steps.length) return i.followUp({ embeds: [e], ephemeral: true });
  const token = ctx.tokens.issue(
    i.guildId,
    i.user.id,
    'emoji.apply',
    {
      action: 'install',
      target: 'server',
      preset,
      names: plan.steps.map((s) => s.name),
      mode: 'install',
      replaceOutdated: false,
    },
    15 * 60_000,
  );
  return i.followUp({
    embeds: [e],
    components: [confirmRow(token, `Upload ${plan.steps.length}`)],
    ephemeral: true,
  });
}

function contactSheet(ctx: AppContext): AttachmentBuilder | null {
  const p = join(ctx.emoji.assets.dir, 'previews', 'contact-sheet.png');
  if (!existsSync(p)) return null;
  return new AttachmentBuilder(readFileSync(p), { name: 'epoch-emoji-contact-sheet.png' });
}

export const emojiCommand: Command = {
  data,
  async execute(ctx, i: ChatInputCommandInteraction<'cached'>) {
    const sub = i.options.getSubcommand();
    const target = (i.options.getString('target') as Target | null) ?? 'server';
    await defer(i);
    const gw = gatewayFor(ctx, i.guild, target);
    const { registry, assets } = ctx.emoji;

    switch (sub) {
      case 'setup':
      case 'preview': {
        await reconcile(gw, registry);
        const installed = new Set(registry.installed(gw.scope).keys());
        const remote = await gw.list();
        const slots = await gw.slots();
        const free = {
          static: Math.max(0, slots.static - remote.filter((r) => !r.animated).length),
          animated: Math.max(0, slots.animated - remote.filter((r) => r.animated).length),
        };
        const rec = recommend(free, installed);
        const preset = (i.options.getString('preset') as PresetName | null) ?? rec.preset;
        const plan = await planEmojis(gw, registry, assets, COLLECTION, { mode: 'install', preset });
        const extra = `**Recommended preset:** ${rec.preset}${rec.fits ? '' : ' (prioritised to capacity)'} — ${rec.reason}`;
        if (sub === 'preview') {
          const sheet = contactSheet(ctx);
          await i.editReply({
            embeds: [planEmbed(ctx, plan, 'EMOJI PREVIEW (read-only)', extra)],
            ...(sheet ? { files: [sheet] } : {}),
          });
          return;
        }
        return offerPlan(ctx, i, gw, plan, 'EMOJI INSTALLATION PLAN', 'setup', extra);
      }
      case 'install': {
        const preset = i.options.getString('preset') as PresetName | null;
        const names = parseNames(i.options.getString('names'));
        if (!preset && !names) return replyError(ctx, i, 'Choose a `preset` or give `names`.');
        const plan = await planEmojis(gw, registry, assets, COLLECTION, {
          mode: 'install',
          ...(names ? { names } : { preset: preset! }),
        });
        return offerPlan(ctx, i, gw, plan, 'EMOJI INSTALLATION PLAN', 'install');
      }
      case 'sync': {
        const rec = await reconcile(gw, registry);
        const plan = await planEmojis(gw, registry, assets, COLLECTION, {
          mode: 'repair',
          replaceOutdated: true,
        });
        const extra = `Reconciled: ${rec.missing.length} missing (deleted on Discord), ${rec.recovered.length} interrupted upload(s) recovered.`;
        return offerPlan(ctx, i, gw, plan, 'EMOJI SYNC PLAN', 'sync', extra);
      }
      case 'repair': {
        const rec = await reconcile(gw, registry);
        const plan = await planEmojis(gw, registry, assets, COLLECTION, { mode: 'repair' });
        const extra = `Reconciled: ${rec.missing.length} missing, ${rec.recovered.length} interrupted upload(s) recovered.`;
        return offerPlan(ctx, i, gw, plan, 'EMOJI REPAIR PLAN', 'repair', extra);
      }
      case 'remove': {
        const raw = i.options.getString('names', true);
        const names = raw.trim().toLowerCase() === 'all' ? undefined : parseNames(raw);
        const plan = await planEmojis(gw, registry, assets, COLLECTION, {
          mode: 'remove',
          ...(names ? { names } : {}),
        });
        return offerPlan(
          ctx,
          i,
          gw,
          plan,
          'EMOJI REMOVAL PLAN',
          'remove',
          'Only emojis EPOCH installed can be removed. Other emojis are never touched.',
          true,
        );
      }
      case 'list': {
        const cat = i.options.getString('category') as Category | 'animated' | null;
        const installed = registry.installed(i.guildId);
        const app = registry.installed(APP_SCOPE);
        const defs = COLLECTION.filter((d) =>
          cat === 'animated' ? d.animated : cat ? d.category === cat && !d.animated : true,
        );
        const e = ok(ctx, `EMOJI COLLECTION${cat ? ` · ${cat}` : ''}`);
        e.setDescription(
          `${COLLECTION.length} emojis (${COLLECTION.filter((d) => !d.animated).length} static, ${COLLECTION.filter((d) => d.animated).length} animated) · ${installed.size} installed here${app.size ? ` · ${app.size} as EPOCH application emojis` : ''}.`,
        );
        const groups = cat ? [cat] : [...CATEGORIES, 'animated'];
        for (const g of groups) {
          const items = defs.filter((d) => (g === 'animated' ? d.animated : d.category === g && !d.animated));
          if (!items.length) continue;
          field(
            e,
            `${g} (${items.filter((d) => installed.has(d.name)).length}/${items.length})`,
            items
              .map((d) => {
                const m = emojiResolver.get(d.name, i.guildId);
                return installed.has(d.name) && m ? m : `\`${d.name}\``;
              })
              .join(' '),
          );
        }
        return reply(i, e);
      }
      case 'status': {
        const rec = await reconcile(gw, registry);
        const remote = await gw.list();
        const slots = await gw.slots();
        const rows = registry.all(gw.scope);
        const installedRows = rows.filter((r) => r.status === 'installed');
        const outdated = installedRows.filter(
          (r) => r.asset_hash !== 'adopted' && assets.entry(r.name)?.hash !== r.asset_hash,
        );
        const e = ok(ctx, 'EMOJI STATUS');
        field(e, 'Target', gw.scope === APP_SCOPE ? 'EPOCH application' : 'This server', true);
        field(
          e,
          'Capacity',
          `static ${remote.filter((r) => !r.animated).length}/${slots.static} · animated ${remote.filter((r) => r.animated).length}/${slots.animated}`,
          true,
        );
        field(e, 'EPOCH-installed', `${installedRows.length} of ${COLLECTION.length}`, true);
        field(
          e,
          'Other emojis on the server (never touched)',
          String(remote.filter((r) => !installedRows.some((x) => x.emoji_id === r.id)).length),
          true,
        );
        field(
          e,
          'Missing (deleted on Discord)',
          rows
            .filter((r) => r.status === 'missing')
            .map((r) => `\`${r.name}\``)
            .join(' ') || (rec.missing.length ? rec.missing.join(' ') : null),
        );
        field(e, 'Artwork updated since upload', outdated.map((r) => `\`${r.name}\``).join(' ') || null);
        const essential = presetMembers('essential').static.filter(
          (d) => !installedRows.some((r) => r.name === d.name),
        );
        field(e, 'Essential not yet installed', essential.map((d) => `\`${d.name}\``).join(' ') || null);
        const last = registry.lastRun(gw.scope);
        field(
          e,
          'Last run',
          last
            ? [
                `#${last.id} · ${last.action}${last.preset ? ` (${last.preset})` : ''} · **${last.status}** · ${last.completed}/${last.planned} · ${relTime(last.updated_at)}`,
                last.status === 'running' ? waitFor(ctx, gw.scope) : null,
              ]
                .filter(Boolean)
                .join('\n')
            : 'Never',
        );
        field(
          e,
          'Next',
          rows.some((r) => r.status === 'missing')
            ? 'Run `/emoji repair`.'
            : outdated.length
              ? 'Run `/emoji sync` to upload updated artwork.'
              : null,
        );
        return reply(i, e);
      }
      case 'regenerate': {
        const t0 = Date.now();
        const result = generateCollection();
        const errors = result.issues.filter((x) => x.level === 'error');
        const changed = result.manifest.emojis
          .filter((m) => assets.entry(m.name)?.hash !== m.hash)
          .map((m) => m.name);
        if (!errors.length && changed.length) {
          ctx.emoji.assets = EmojiAssets.fromGeneration(result, assets.dir);
        }
        audit(ctx, i.guildId, i.user.id, 'emoji.regenerate', {
          changed: changed.length,
          errors: errors.length,
        });
        const e = (errors.length ? warn : ok)(ctx, 'EMOJI REGENERATION');
        e.setDescription(
          `Rendered ${result.manifest.counts.total} emojis (${result.manifest.counts.static} static, ${result.manifest.counts.animated} animated) from their vector sources in ${Date.now() - t0} ms.`,
        );
        field(
          e,
          'Validation',
          errors.length
            ? errors
                .slice(0, 10)
                .map((x) => `• \`${x.name}\`: ${x.message}`)
                .join('\n')
            : `✓ All assets valid (128×128, transparent, ≤ 256 KiB, no flashing, no near-duplicates).`,
        );
        field(
          e,
          'Packaged assets',
          changed.length
            ? `${changed.length} differ from the packaged files — the regenerated versions are now active for this process. Run \`/emoji sync\` to upload them.\n${changed
                .slice(0, 20)
                .map((n) => `\`${n}\``)
                .join(' ')}`
            : '✓ Byte-identical to the packaged files.',
        );
        return reply(i, e);
      }
      case 'export': {
        const installed = registry.installed(i.guildId);
        const manifest = {
          ...assets.manifest,
          guildId: i.guildId,
          emojis: assets.manifest.emojis.map((m) => ({
            ...m,
            discordEmojiId: installed.get(m.name)?.emoji_id ?? null,
          })),
        };
        const files = [
          { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) },
          ...assets.manifest.emojis.map((m) => ({ name: m.assetPath, data: assets.data(m.name) })),
        ];
        const buf = zip(files);
        audit(ctx, i.guildId, i.user.id, 'emoji.export', { bytes: buf.length });
        await i.editReply({
          embeds: [
            ok(
              ctx,
              'Emoji export',
              `${assets.manifest.emojis.length} assets and a manifest with this server’s ${installed.size} installed emoji IDs. Vector sources are in the EPOCH repository (\`assets/emojis/source\`).`,
            ),
          ],
          files: [new AttachmentBuilder(buf, { name: `epoch-emojis-${i.guildId}.zip` })],
        });
        return;
      }
    }
    return undefined;
  },
};

/** Known emoji names for other modules (e.g. validation of config). */
export const isCollectionEmoji = (name: string) => BY_NAME.has(name);
