import { waitLine } from '../discord/rateLimits.js';
/**
 * /sticker, /soundboard and /expressions — install and maintain The Next Epoch stickers and
 * soundboard sounds. Administrator-only. Every change is shown as a plan first and runs only after the
 * invoking administrator confirms (single-use token, re-authorised at click time). EPOCH never
 * uploads files supplied by users: only the generated, validated catalogue can be installed.
 */
import {
  AttachmentBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Command } from '../commands/types.js';
import { audit, confirmRow, defer, logTo, ok, reply, replyError, warn } from '../commands/util.js';
import type { AppContext } from '../context.js';
import { expressionGateway } from '../discord/expressionGateway.js';
import { field, relTime, truncate } from '../services/embeds.js';
import { zip } from '../services/zip.js';
import {
  PRESETS,
  type ExpressionAsset,
  type ExpressionCatalog,
  type ExpressionKind,
  type ExpressionPreset,
} from './catalog.js';
import {
  executeExpressionPlan,
  planExpressions,
  reconcileExpressions,
  type DeployReport,
  type EmojiChoice,
  type ExpressionPlan,
  type ExpressionRegistry,
} from './deploy.js';

export interface ExpressionService {
  catalog: ExpressionCatalog;
  registry: ExpressionRegistry;
}

const LABEL: Record<ExpressionKind, { one: string; many: string; cmd: string }> = {
  sticker: { one: 'sticker', many: 'stickers', cmd: 'sticker' },
  sound: { one: 'sound', many: 'soundboard sounds', cmd: 'soundboard' },
};

const presetChoices = [
  { name: 'Essential (fits an unboosted server)', value: 'essential' },
  { name: 'Standard (balanced selection)', value: 'standard' },
  { name: 'Complete (everything, incl. animated)', value: 'complete' },
];

/** Emoji association: EPOCH's own guild emoji when installed (never invented), else Unicode. */
export function emojiResolver(ctx: AppContext, guildId: string): (a: ExpressionAsset) => EmojiChoice {
  const installed = ctx.emoji.registry.installed(guildId);
  return (a) => {
    if (a.kind === 'sticker') return { name: a.tag ?? 'robot' };
    const row = a.emoji ? installed.get(a.emoji) : undefined;
    return row?.emoji_id ? { id: row.emoji_id } : { name: a.unicode };
  };
}

function parseNames(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  return [
    ...new Set(
      raw
        .split(/[,\n]+/)
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ];
}

const list = (items: Array<{ name: string }>, max = 25) =>
  items.length
    ? truncate(
        items
          .slice(0, max)
          .map((i) => `\`${i.name}\``)
          .join(' ') + (items.length > max ? ` … +${items.length - max}` : ''),
        1000,
      )
    : '—';

export function planEmbed(ctx: AppContext, plan: ExpressionPlan, title: string, extra?: string) {
  const L = LABEL[plan.kind];
  const e = plan.blockers.length ? warn(ctx, title) : ok(ctx, title);
  e.setDescription(
    [
      extra,
      `**Capacity:** ${plan.used}/${plan.capacity} ${L.many} slots used · ${plan.free} free`,
      plan.blockers.length ? `**Blocked:** ${plan.blockers.join(' ')}` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  const by = (a: string) => plan.steps.filter((s) => s.action === a).map((s) => s.asset);
  if (by('create').length) field(e, `Upload (${by('create').length})`, list(by('create')));
  if (by('replace').length)
    field(e, `Replace outdated EPOCH ${L.many} (${by('replace').length})`, list(by('replace')));
  if (by('remove').length) field(e, `Delete EPOCH ${L.many} (${by('remove').length})`, list(by('remove')));
  if (plan.upToDate.length) field(e, `Already installed (${plan.upToDate.length})`, list(plan.upToDate, 15));
  if (plan.deferred.length)
    field(
      e,
      `Deferred — no free slots (${plan.deferred.length})`,
      `${list(plan.deferred, 15)}\nKept in the repository; boost the server or free slots to install more.`,
    );
  if (plan.conflicts.length)
    field(
      e,
      `Skipped — name used by another ${L.one} (${plan.conflicts.length})`,
      `${list(
        plan.conflicts.map((c) => c.asset),
        10,
      )}\nEPOCH never modifies ${L.many} it did not create.`,
    );
  if (!plan.steps.length && !plan.blockers.length) e.setFooter({ text: 'Nothing to change.' });
  return e;
}

function reportEmbed(ctx: AppContext, kind: ExpressionKind, r: DeployReport) {
  const L = LABEL[kind];
  const e = (r.status === 'completed' ? ok : warn)(ctx, `${L.many.toUpperCase()} DEPLOYMENT REPORT`);
  e.setDescription(
    `Run #${r.runId} · **${r.status}** · verification ${r.verified ? 'passed' : '**failed**'}`,
  );
  if (r.done.length) field(e, `Completed (${r.done.length})`, list(r.done));
  if (r.failed.length)
    field(
      e,
      `Failed (${r.failed.length})`,
      truncate(r.failed.map((f) => `\`${f.name}\` — ${f.error}`).join('\n'), 1000),
    );
  if (r.deferred.length) field(e, `Deferred (${r.deferred.length})`, list(r.deferred, 15));
  if (r.skipped.length) field(e, `Skipped (${r.skipped.length})`, list(r.skipped, 10));
  if (r.failed.length) e.setFooter({ text: `Run /${L.cmd} repair after fixing the cause.` });
  return e;
}

function previewFiles(ctx: AppContext, kind: ExpressionKind): AttachmentBuilder[] {
  const first = ctx.expressions.catalog.of('sticker')[0];
  if (!first) return [];
  const root = join(first.path, '..', '..');
  const files: AttachmentBuilder[] = [];
  if (kind === 'sticker')
    for (const c of ['branding', 'si', 'futurism', 'reaction', 'animated']) {
      const p = join(root, 'previews', `sheet-${c}.png`);
      if (existsSync(p))
        files.push(new AttachmentBuilder(readFileSync(p), { name: `epoch-stickers-${c}.png` }));
    }
  return files.slice(0, 10);
}

async function runPlan(
  ctx: AppContext,
  guild: Guild,
  actorId: string,
  kind: ExpressionKind,
  payload: ApplyPayload,
  onProgress?: (d: number, t: number) => Promise<void>,
): Promise<{ plan: ExpressionPlan; report: DeployReport | null }> {
  const gw = expressionGateway(guild, kind);
  await reconcileExpressions(gw, ctx.expressions.registry, ctx.expressions.catalog);
  const plan = await planExpressions(gw, ctx.expressions.registry, ctx.expressions.catalog, {
    mode: payload.mode,
    ...(payload.preset ? { preset: payload.preset } : {}),
    ...(payload.slugs?.length ? { slugs: payload.slugs } : {}),
    replaceOutdated: payload.mode === 'repair',
  });
  if (plan.blockers.length) return { plan, report: null };
  // Never act beyond what the administrator approved.
  const approved = new Set(payload.approved);
  plan.steps = plan.steps.filter((s) => approved.has(`${s.action}:${s.asset.slug}`));
  const report = await executeExpressionPlan(gw, ctx.expressions.registry, plan, {
    actorId,
    action: payload.mode,
    preset: payload.preset ?? null,
    reason: `EPOCH /${LABEL[kind].cmd} ${payload.mode} by ${actorId}`,
    resolveEmoji: emojiResolver(ctx, guild.id),
    ...(onProgress ? { onProgress } : {}),
  });
  audit(ctx, guild.id, actorId, `${kind}.${payload.mode}`, {
    runId: report.runId,
    status: report.status,
    done: report.done.length,
    failed: report.failed.length,
    deferred: report.deferred.length,
  });
  return { plan, report };
}

interface ApplyPayload {
  kinds: ExpressionKind[];
  mode: 'install' | 'repair' | 'remove';
  preset?: ExpressionPreset | null;
  slugs?: string[];
  /** `${action}:${slug}` entries shown to (and approved by) the administrator. */
  approved: string[];
}

/** Confirm-button handler (dispatched by components/router.ts as 'expr.apply'). */
export async function applyConfirmedExpressions(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  payload: ApplyPayload,
) {
  const lock = `expressions:${i.guildId}`;
  if (ctx.mutex.isLocked(lock)) {
    await i.update({
      embeds: [warn(ctx, 'Already running', 'Another sticker/soundboard operation is in progress.')],
      components: [],
    });
    return;
  }
  await i.update({
    embeds: [
      ok(ctx, 'Working…', 'Uploading through the Discord API. Rate limits can make this take a minute.'),
    ],
    components: [],
  });
  const started = Date.now();
  await ctx.mutex.run(lock, async () => {
    const embeds = [];
    for (const kind of payload.kinds) {
      let last = 0;
      const { plan, report } = await runPlan(ctx, i.guild, i.user.id, kind, payload, async (d, t) => {
        if (Date.now() - last < 5000 || Date.now() - started > 13 * 60_000) return;
        last = Date.now();
        await i
          .editReply({ embeds: [ok(ctx, 'Working…', `${LABEL[kind].many}: ${d}/${t}`)] })
          .catch(() => undefined);
      });
      const e = report ? reportEmbed(ctx, kind, report) : planEmbed(ctx, plan, 'Blocked');
      embeds.push(e);
      await logTo(ctx, i.guildId, 'bot-status', e);
    }
    if (Date.now() - started < 14 * 60_000) await i.editReply({ embeds }).catch(() => undefined);
  });
}

async function offerPlan(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'>,
  kinds: ExpressionKind[],
  mode: ApplyPayload['mode'],
  preset: ExpressionPreset | null,
  slugs: string[] | undefined,
  title: string,
  extra?: string,
  readOnly = false,
  followUp = false,
) {
  const plans: ExpressionPlan[] = [];
  for (const kind of kinds) {
    const gw = expressionGateway(i.guild, kind);
    await reconcileExpressions(gw, ctx.expressions.registry, ctx.expressions.catalog);
    plans.push(
      await planExpressions(gw, ctx.expressions.registry, ctx.expressions.catalog, {
        mode,
        ...(preset ? { preset } : {}),
        ...(slugs ? { slugs } : {}),
        replaceOutdated: mode === 'repair',
      }),
    );
  }
  const embeds = plans.map((p) => planEmbed(ctx, p, `${LABEL[p.kind].many.toUpperCase()} — ${title}`, extra));
  const steps = plans.flatMap((p) => (p.blockers.length ? [] : p.steps));
  const files = readOnly && kinds.includes('sticker') ? previewFiles(ctx, 'sticker') : [];
  const base = { embeds, ...(files.length ? { files } : {}), ephemeral: true } as const;
  if (readOnly || !steps.length)
    return followUp
      ? (i as ButtonInteraction<'cached'>).followUp(base)
      : i.editReply({ embeds, ...(files.length ? { files } : {}) });
  const token = ctx.tokens.issue(
    i.guildId,
    i.user.id,
    'expr.apply',
    {
      kinds,
      mode,
      preset,
      slugs,
      approved: steps.map((s) => `${s.action}:${s.asset.slug}`),
    } satisfies ApplyPayload,
    15 * 60_000,
  );
  const label =
    mode === 'remove'
      ? `Delete ${steps.length}`
      : `Upload ${steps.filter((s) => s.action !== 'remove').length}`;
  const components = [confirmRow(token, label, mode === 'remove')];
  return followUp
    ? (i as ButtonInteraction<'cached'>).followUp({ ...base, components })
    : i.editReply({ embeds, components });
}

/** Offer expressions after /setup (called from the setup flow). */
export async function offerExpressionsAfterSetup(ctx: AppContext, i: ButtonInteraction<'cached'>) {
  await offerPlan(
    ctx,
    i,
    ['sticker', 'sound'],
    'install',
    'essential',
    undefined,
    'INSTALLATION PLAN',
    'Server provisioning is done. Install the essential stickers and soundboard sounds as well? Sounds are only ever played by members.',
    false,
    true,
  );
}

function statusEmbed(ctx: AppContext, guildId: string, kinds: ExpressionKind[]) {
  const e = ok(ctx, 'EXPRESSION STATUS');
  for (const kind of kinds) {
    const rows = ctx.expressions.registry.rows(guildId, kind);
    const installed = rows.filter((r) => r.status === 'installed');
    const missing = rows.filter((r) => r.status === 'missing');
    const last = ctx.expressions.registry.lastRun(guildId, kind);
    const outdated = installed.filter((r) => {
      const a = ctx.expressions.catalog.get(kind, r.slug);
      return a && r.asset_hash !== 'adopted' && r.asset_hash !== a.sha256;
    });
    field(
      e,
      LABEL[kind].many,
      [
        `${installed.length} installed · ${ctx.expressions.catalog.of(kind).length} in the collection`,
        missing.length ? `${missing.length} missing (deleted on Discord): ${list(missing, 8)}` : null,
        outdated.length ? `${outdated.length} outdated — run /${LABEL[kind].cmd} repair` : null,
        last
          ? `Last run: ${last.action} · ${last.status} · ${last.completed}/${last.planned}${last.deferred ? ` (${last.deferred} deferred)` : ''} · ${relTime(last.created_at)}`
          : 'No runs yet.',
        last?.status === 'running' && ctx.rateLimits?.current(guildId, kind)
          ? waitLine(ctx.rateLimits.current(guildId, kind)!)
          : null,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }
  const emojis = ctx.emoji.registry.installed(guildId).size;
  field(e, 'Custom emojis', `${emojis} EPOCH emojis installed (manage with /emoji)`);
  return e;
}

function exportFor(ctx: AppContext, guildId: string, kind: ExpressionKind): AttachmentBuilder {
  const entries: Array<{ name: string; data: Buffer }> = [];
  const installed = ctx.expressions.registry.installed(guildId, kind);
  const manifest = ctx.expressions.catalog.of(kind).map((a) => ({
    slug: a.slug,
    name: a.name,
    description: a.description,
    category: a.category,
    priority: a.priority,
    file: a.file,
    bytes: a.bytes,
    sha256: a.sha256,
    durationMs: a.durationMs,
    discordId: installed.get(a.slug)?.discord_id ?? null,
  }));
  for (const a of ctx.expressions.catalog.of(kind))
    if (existsSync(a.path)) entries.push({ name: a.file, data: readFileSync(a.path) });
  entries.push({
    name: 'manifest.json',
    data: Buffer.from(
      JSON.stringify(
        { kind, guild: guildId, exportedAt: new Date().toISOString(), assets: manifest },
        null,
        2,
      ),
    ),
  });
  return new AttachmentBuilder(zip(entries), { name: `epoch-${LABEL[kind].cmd}.zip` });
}

function kindCommand(kind: ExpressionKind): Command {
  const L = LABEL[kind];
  const presetOpt = (s: SlashCommandSubcommandBuilder) =>
    s.addStringOption((o) =>
      o
        .setName('preset')
        .setDescription('Collection preset')
        .addChoices(...presetChoices),
    );
  const namesOpt = (s: SlashCommandSubcommandBuilder, req = false) =>
    s.addStringOption((o) =>
      o
        .setName('names')
        .setDescription(`Comma-separated ${L.one} names or slugs (from /${L.cmd} list)`)
        .setMaxLength(1000)
        .setRequired(req),
    );
  const data = new SlashCommandBuilder()
    .setName(L.cmd)
    .setDescription(`Manage The Next Epoch ${L.many}`)
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      presetOpt(s.setName('setup').setDescription(`Check capacity and install the recommended ${L.many}`)),
    )
    .addSubcommand((s) =>
      presetOpt(s.setName('preview').setDescription('Show the plan and previews without changing anything')),
    )
    .addSubcommand((s) =>
      s
        .setName('list')
        .setDescription(`List the ${L.many} collection`)
        .addStringOption((o) => o.setName('category').setDescription('Category').setMaxLength(30)),
    )
    .addSubcommand((s) =>
      namesOpt(presetOpt(s.setName('install').setDescription(`Install a preset or chosen ${L.many}`))),
    )
    .addSubcommand((s) =>
      namesOpt(
        s.setName('remove').setDescription(`Delete EPOCH-installed ${L.many} (never anyone else’s)`),
        true,
      ),
    )
    .addSubcommand((s) =>
      s.setName('sync').setDescription('Reconcile the registry with Discord (no uploads)'),
    )
    .addSubcommand((s) =>
      s.setName('repair').setDescription(`Re-install missing or outdated EPOCH ${L.many}`),
    )
    .addSubcommand((s) => s.setName('export').setDescription(`Download the ${L.many} with this server’s IDs`))
    .addSubcommand((s) => s.setName('status').setDescription('Installed, missing and outdated assets'))
    .toJSON();
  return {
    data,
    async execute(ctx, i: ChatInputCommandInteraction<'cached'>) {
      const sub = i.options.getSubcommand();
      await defer(i);
      const preset = i.options.getString('preset') as ExpressionPreset | null;
      const names = parseNames(i.options.getString('names'));
      if (names) {
        const unknown = names.filter((n) => !ctx.expressions.catalog.find(kind, n));
        if (unknown.length)
          return replyError(
            ctx,
            i,
            `Unknown ${L.one}(s): ${unknown.map((u) => `\`${truncate(u, 40)}\``).join(', ')}. See /${L.cmd} list.`,
          );
      }
      const slugs = names?.map((n) => ctx.expressions.catalog.find(kind, n)!.slug);
      switch (sub) {
        case 'setup':
          return offerPlan(
            ctx,
            i,
            [kind],
            'install',
            preset ?? 'essential',
            undefined,
            'SETUP PLAN',
            `Preset **${preset ?? 'essential'}**. Only assets that fit the free slots are uploaded; the rest stay in the repository.`,
          );
        case 'preview':
          return offerPlan(
            ctx,
            i,
            [kind],
            'install',
            preset ?? 'essential',
            undefined,
            'PREVIEW (read-only)',
            undefined,
            true,
          );
        case 'install':
          return offerPlan(ctx, i, [kind], 'install', preset, slugs, 'INSTALL PLAN');
        case 'remove':
          return offerPlan(ctx, i, [kind], 'remove', null, slugs, 'REMOVAL PLAN');
        case 'repair':
          return offerPlan(
            ctx,
            i,
            [kind],
            'repair',
            'complete',
            ctx.expressions.registry
              .rows(i.guildId, kind)
              .filter((r) => r.status !== 'removed')
              .map((r) => r.slug),
            'REPAIR PLAN',
          );
        case 'sync': {
          const r = await reconcileExpressions(
            expressionGateway(i.guild, kind),
            ctx.expressions.registry,
            ctx.expressions.catalog,
          );
          audit(ctx, i.guildId, i.user.id, `${kind}.sync`, r);
          return reply(
            i,
            ok(
              ctx,
              'Registry synchronised',
              `Missing: ${r.missing.length} · recovered interrupted uploads: ${r.recovered.length} · adopted: ${r.adopted.length}. Nothing was changed on Discord.`,
            ),
          );
        }
        case 'status':
          return reply(i, statusEmbed(ctx, i.guildId, [kind]));
        case 'export': {
          const file = exportFor(ctx, i.guildId, kind);
          audit(ctx, i.guildId, i.user.id, `${kind}.export`, {});
          return i.editReply({
            embeds: [ok(ctx, `${L.many} export`, 'Files plus a manifest with this server’s Discord IDs.')],
            files: [file],
          });
        }
        case 'list': {
          const cat = i.options.getString('category')?.toLowerCase();
          const installed = ctx.expressions.registry.installed(i.guildId, kind);
          const items = ctx.expressions.catalog.of(kind).filter((a) => !cat || a.category === cat);
          const e = ok(ctx, `${L.many.toUpperCase()} COLLECTION (${items.length})`);
          const cats = [...new Set(items.map((a) => a.category))];
          for (const c of cats.slice(0, 20))
            field(
              e,
              c,
              truncate(
                items
                  .filter((a) => a.category === c)
                  .map(
                    (a) =>
                      `${installed.has(a.slug) ? '◈' : '·'} ${a.unicode} \`${a.name}\`${a.animated ? ' (animated)' : ''} P${a.priority}`,
                  )
                  .join('\n'),
                1024,
              ),
            );
          e.setFooter({ text: '◈ installed · P1 essential, P2 standard, P3 complete' });
          return reply(i, e);
        }
      }
      return replyError(ctx, i, 'Unknown subcommand.');
    },
  };
}

export const stickerCommand = kindCommand('sticker');
export const soundboardCommand = kindCommand('sound');

export const expressionsCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('expressions')
    .setDescription('Coordinate emojis, stickers and soundboard sounds')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      s
        .setName('setup')
        .setDescription('Plan stickers + sounds for this server (emojis via /emoji setup)')
        .addStringOption((o) =>
          o
            .setName('preset')
            .setDescription('Collection preset')
            .addChoices(...presetChoices),
        ),
    )
    .addSubcommand((s) =>
      s.setName('preview').setDescription('Read-only plan and previews for stickers and sounds'),
    )
    .addSubcommand((s) => s.setName('status').setDescription('Emojis, stickers and sounds at a glance'))
    .addSubcommand((s) =>
      s.setName('sync').setDescription('Reconcile sticker and sound registries with Discord'),
    )
    .addSubcommand((s) =>
      s.setName('repair').setDescription('Re-install missing or outdated EPOCH stickers and sounds'),
    )
    .toJSON(),
  async execute(ctx, i: ChatInputCommandInteraction<'cached'>) {
    const sub = i.options.getSubcommand();
    await defer(i);
    const both: ExpressionKind[] = ['sticker', 'sound'];
    const preset = (i.options.getString('preset') as ExpressionPreset | null) ?? 'essential';
    switch (sub) {
      case 'setup': {
        const emojiPlanned = ctx.emoji.registry.installed(i.guildId).size;
        return offerPlan(
          ctx,
          i,
          both,
          'install',
          preset,
          undefined,
          'SETUP PLAN',
          `Preset **${preset}** · ${emojiPlanned} custom emojis already installed (manage with /emoji setup). Sounds are never played automatically.`,
        );
      }
      case 'preview':
        return offerPlan(ctx, i, both, 'install', preset, undefined, 'PREVIEW (read-only)', undefined, true);
      case 'status':
        return reply(i, statusEmbed(ctx, i.guildId, both));
      case 'sync': {
        const out: string[] = [];
        for (const k of both) {
          const r = await reconcileExpressions(
            expressionGateway(i.guild, k),
            ctx.expressions.registry,
            ctx.expressions.catalog,
          );
          out.push(
            `**${LABEL[k].many}:** missing ${r.missing.length} · recovered ${r.recovered.length} · adopted ${r.adopted.length}`,
          );
        }
        audit(ctx, i.guildId, i.user.id, 'expressions.sync', {});
        return reply(i, ok(ctx, 'Registries synchronised', out.join('\n')));
      }
      case 'repair': {
        const slugs = both.flatMap((k) =>
          ctx.expressions.registry
            .rows(i.guildId, k)
            .filter((r) => r.status !== 'removed')
            .map((r) => r.slug),
        );
        return offerPlan(
          ctx,
          i,
          both,
          'repair',
          'complete',
          slugs.length ? slugs : ['__none__'],
          'REPAIR PLAN',
        );
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};

export const expressionCommands: Command[] = [stickerCommand, soundboardCommand, expressionsCommand];
export { PRESETS };
