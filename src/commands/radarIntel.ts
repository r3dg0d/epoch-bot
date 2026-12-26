import {
  InteractionContextType,
  SlashCommandBuilder,
  type ButtonInteraction,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { confidenceLabel } from '../radar/intel/lifecycle.js';
import { KnownModels } from '../radar/known.js';
import { normalizeName } from '../radar/intel/extract.js';
import { PERMISSIONS } from '../radar/intel/permissions.js';
import { codenameEmbed, releaseLine, researcherLine } from '../radar/intel/publish.js';
import { atLeast } from '../security/authz.js';
import { relTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { defer, freshActor, ok, reply, replyError } from './util.js';

const codename = (s: SlashCommandSubcommandBuilder) =>
  s.addStringOption((o) =>
    o
      .setName('codename')
      .setDescription('Model, codename or alias')
      .setAutocomplete(true)
      .setRequired(true)
      .setMaxLength(80),
  );
const researcher = (s: SlashCommandSubcommandBuilder) =>
  s.addStringOption((o) =>
    o
      .setName('researcher')
      .setDescription('Researcher')
      .setAutocomplete(true)
      .setRequired(true)
      .setMaxLength(40),
  );
const source = (s: SlashCommandSubcommandBuilder) =>
  s.addStringOption((o) =>
    o
      .setName('source')
      .setDescription('Intel source')
      .setAutocomplete(true)
      .setRequired(true)
      .setMaxLength(60),
  );
const page = (s: SlashCommandSubcommandBuilder) =>
  s.addIntegerOption((o) => o.setName('page').setDescription('Page').setMinValue(1).setMaxValue(50));

const data = new SlashCommandBuilder()
  .setName('radar-intel')
  .setDescription('Radar Intel: researcher findings, codenames and their lifecycle')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    page(s.setName('latest').setDescription('Latest tracked codenames and models')).addBooleanOption((o) =>
      o.setName('released').setDescription('Include released models'),
    ),
  )
  .addSubcommand((s) => codename(s.setName('codename').setDescription('Lifecycle, evidence and attribution')))
  .addSubcommand((s) =>
    s
      .setName('researchers')
      .setDescription('Tracked researchers and reliability')
      .addStringOption((o) =>
        o
          .setName('status')
          .setDescription('Filter')
          .addChoices(
            { name: 'active', value: 'active' },
            { name: 'candidate', value: 'candidate' },
            { name: 'retired', value: 'retired' },
          ),
      ),
  )
  .addSubcommand((s) => page(s.setName('sources').setDescription('Monitored sources and their health')))
  .addSubcommand((s) =>
    s.setName('permissions').setDescription('Per-provider, per-technique permissions registry'),
  )
  .addSubcommand((s) =>
    s
      .setName('check')
      .setDescription('Look up on the web whether a model is already released (staff)')
      .addStringOption((o) =>
        o
          .setName('codename')
          .setDescription('Any model name, tracked or not')
          .setAutocomplete(true)
          .setRequired(true)
          .setMaxLength(80),
      ),
  )
  .addSubcommand((s) => s.setName('review').setDescription('Pending community reports (staff)'))
  .addSubcommand((s) =>
    s
      .setName('add-researcher')
      .setDescription('Track a researcher (staff)')
      .addStringOption((o) =>
        o.setName('id').setDescription('Short id, e.g. an X handle').setRequired(true).setMaxLength(30),
      )
      .addStringOption((o) =>
        o.setName('name').setDescription('Display name').setRequired(true).setMaxLength(60),
      )
      .addStringOption((o) =>
        o.setName('url').setDescription('Profile or site URL (https)').setRequired(true).setMaxLength(200),
      )
      .addStringOption((o) => o.setName('x-handle').setDescription('Follow this X account').setMaxLength(16)),
  )
  .addSubcommand((s) =>
    researcher(
      s.setName('researcher-status').setDescription('Activate, demote or retire a researcher (staff)'),
    ).addStringOption((o) =>
      o
        .setName('status')
        .setDescription('New status')
        .setRequired(true)
        .addChoices(
          { name: 'active', value: 'active' },
          { name: 'candidate', value: 'candidate' },
          { name: 'retired', value: 'retired' },
        ),
    ),
  )
  .addSubcommand((s) =>
    codename(s.setName('alias').setDescription('Link an alias or official name to a codename (staff)'))
      .addStringOption((o) =>
        o.setName('alias').setDescription('Alias or official name').setRequired(true).setMaxLength(80),
      )
      .addBooleanOption((o) => o.setName('official').setDescription('This is the official release name')),
  )
  .addSubcommand((s) =>
    codename(s.setName('debunk').setDescription('Mark a codename debunked (staff)')).addStringOption((o) =>
      o.setName('reason').setDescription('Audit reason').setRequired(true).setMaxLength(300),
    ),
  )
  .addSubcommand((s) => source(s.setName('scan').setDescription('Poll a source now (staff)')))
  .addSubcommand((s) =>
    source(s.setName('source-toggle').setDescription('Pause or resume a source (staff)')).addBooleanOption(
      (o) => o.setName('enabled').setDescription('Enabled').setRequired(true),
    ),
  )
  .toJSON();

const clean = (s: string, n: number) => truncate(sanitizeInline(s), n);

export const radarIntelCommand: Command = {
  data,
  async autocomplete(ctx, i) {
    const intel = ctx.radarIntel;
    if (!intel) return i.respond([]);
    const focused = i.options.getFocused(true);
    const q = String(focused.value).toLowerCase();
    let names: string[] = [];
    if (focused.name === 'codename')
      names = intel.repo.db
        .all<{ alias: string }>(
          `SELECT a.alias FROM intel_aliases a JOIN intel_codenames c ON c.id = a.codename_id
           WHERE a.alias LIKE ? ESCAPE '\\' ORDER BY c.last_seen DESC LIMIT 25`,
          [`%${q.replace(/[\\%_]/g, '\\$&')}%`],
        )
        .map((r) => r.alias);
    else if (focused.name === 'researcher') names = intel.repo.researchers().map((r) => r.id);
    else if (focused.name === 'source') names = intel.repo.sources().map((s) => s.id);
    await i.respond(
      names
        .filter((n) => n.includes(q))
        .slice(0, 25)
        .map((n) => ({ name: n, value: n })),
    );
  },
  async execute(ctx, i) {
    const intel = ctx.radarIntel;
    if (!intel?.enabled) return replyError(ctx, i, 'Radar Intel is disabled in the bot configuration.');
    const { repo } = intel;
    const sub = i.options.getSubcommand();
    await defer(i);
    const p = (i.options.getInteger('page') ?? 1) - 1;
    const find = () => {
      const c = repo.findCodename(i.options.getString('codename', true));
      return c;
    };
    switch (sub) {
      case 'latest': {
        const rows = repo.latest(10, p * 10, i.options.getBoolean('released') ?? false);
        const counts = repo.counts();
        const e = ok(
          ctx,
          'Radar Intel · latest',
          rows
            .map(
              (c) =>
                `• **${clean(c.official_name ?? c.canonical, 60)}**${c.lab ? ` · ${clean(c.lab, 30)}` : ''} · ${c.stage} · ${c.score}/100 (${confidenceLabel(c.score)}) · ${relTime(c.stage_changed)}`,
            )
            .join('\n') || 'Nothing tracked yet.',
        );
        e.setFooter({
          text: `${counts.codenames} tracked · ${counts.items} findings · ${counts.researchers} researchers · ${counts.sources} active sources · community reports are unverified until a provider lists or announces a model`,
        });
        return reply(i, e);
      }
      case 'codename': {
        const c = find();
        if (!c) return replyError(ctx, i, 'No tracked model or codename matches that name.');
        return reply(i, codenameEmbed(ctx.cfg, repo, c));
      }
      case 'check': {
        const name = normalizeName(i.options.getString('codename', true));
        if (!/^[a-z0-9][a-z0-9.-]{2,59}$/.test(name)) return replyError(ctx, i, 'Enter a model name or id.');
        const known = KnownModels.load(repo.db).reason(name, Date.now());
        const check = await intel.releases.check(name);
        const e = ok(
          ctx,
          `Release check · ${clean(name, 80)}`,
          `${known ? `**Already public**: ${clean(known, 200)}.\n` : ''}${releaseLine(check)}`,
        );
        e.setFooter({
          text: 'No result does not prove a model is unreleased; it means these sources do not name it.',
        });
        return reply(i, e);
      }
      case 'researchers': {
        const status = i.options.getString('status') as 'active' | 'candidate' | 'retired' | null;
        const rows = repo.researchers(status ?? undefined).slice(0, 30);
        return reply(
          i,
          ok(
            ctx,
            'Radar Intel · researchers',
            `${rows.map(researcherLine).join('\n') || 'None.'}\n-# Reliability is the share of a researcher's original findings later announced or released (with a starting prior). Reposts never count toward corroboration.`,
          ),
        );
      }
      case 'sources': {
        const rows = repo.sources().slice(p * 15, p * 15 + 15);
        return reply(
          i,
          ok(
            ctx,
            'Radar Intel · sources',
            rows
              .map((s) => {
                const state = !s.enabled
                  ? `idle — ${clean(s.gate ?? 'disabled', 140)}`
                  : s.staff_disabled
                    ? 'paused by staff'
                    : s.failures
                      ? `failing ×${s.failures} (${clean(s.last_error ?? '', 60)})`
                      : s.last_success
                        ? `ok ${relTime(s.last_success)}`
                        : 'waiting for first poll';
                return `• \`${s.id}\` ${s.class} · ${s.technique} · ${state}${s.credit ? ` · ${clean(s.credit, 50)}` : ''}`;
              })
              .join('\n') || 'No sources on this page.',
          ),
        );
      }
      case 'permissions': {
        const lines = PERMISSIONS.map(
          (x) =>
            `• **${x.provider}** · ${x.technique} · **${x.status}** — ${clean(x.basis, 150)}${x.url ? ` ([source](${x.url}))` : ''}`,
        );
        return reply(
          i,
          ok(
            ctx,
            'Radar Intel · permissions registry',
            `${lines.join('\n')}\n-# "unverified" means the terms could not be read; it is not treated as a prohibition, and only public reads run under it. Checked ${PERMISSIONS[0]?.checked ?? ''}; not legal advice.`,
          ),
        );
      }
      case 'review': {
        const rows = repo.publications('pending', 15, i.guildId);
        return reply(
          i,
          ok(
            ctx,
            'Radar Intel · pending community reports',
            rows
              .map((r) => {
                const c = repo.codename(r.codename_id);
                return `• report ${r.id} · INTEL-${r.codename_id} ${clean(c?.canonical ?? '?', 60)} → ${r.stage} (${r.score}/100) ${relTime(r.created_at)}`;
              })
              .join('\n') || 'No pending reports.',
          ),
        );
      }
      case 'add-researcher': {
        const id = i.options.getString('id', true).toLowerCase().replace(/^@/, '');
        const url = i.options.getString('url', true);
        const handle = i.options.getString('x-handle')?.replace(/^@/, '');
        if (!/^[a-z0-9_-]{2,30}$/.test(id))
          return replyError(ctx, i, 'Use letters, digits, - or _ for the id.');
        if (!/^https:\/\/[^\s]+$/.test(url)) return replyError(ctx, i, 'Enter an https URL.');
        if (handle && !/^[A-Za-z0-9_]{1,15}$/.test(handle))
          return replyError(ctx, i, 'Enter a valid X handle.');
        repo.addResearcher(id, i.options.getString('name', true), url, handle);
        intel.kick();
        return reply(
          i,
          ok(
            ctx,
            'Researcher tracked',
            `${clean(id, 30)} is active${handle ? ` and @${handle} is followed` : ''}.`,
          ),
        );
      }
      case 'researcher-status': {
        const id = i.options.getString('researcher', true);
        const status = i.options.getString('status', true) as 'active' | 'candidate' | 'retired';
        return repo.setResearcherStatus(id, status)
          ? reply(i, ok(ctx, 'Researcher updated', `${clean(id, 30)} is now ${status}.`))
          : replyError(ctx, i, 'Unknown researcher.');
      }
      case 'alias': {
        const c = find();
        if (!c) return replyError(ctx, i, 'No tracked model or codename matches that name.');
        const official = i.options.getBoolean('official') ?? false;
        if (!repo.addAlias(c.id, i.options.getString('alias', true), official))
          return replyError(ctx, i, 'That alias could not be added.');
        repo.reassess(c.id, null);
        return reply(i, codenameEmbed(ctx.cfg, repo, repo.codename(c.id)!));
      }
      case 'debunk': {
        const c = find();
        if (!c) return replyError(ctx, i, 'No tracked model or codename matches that name.');
        repo.reassess(c.id, null, 'debunked');
        repo.db.run(
          'UPDATE intel_stage_history SET note = ? WHERE rowid = (SELECT max(rowid) FROM intel_stage_history WHERE codename_id = ?)',
          [`Debunked by staff: ${i.options.getString('reason', true).slice(0, 300)}`, c.id],
        );
        return reply(
          i,
          ok(
            ctx,
            'Marked debunked',
            `INTEL-${c.id} ${clean(c.canonical, 60)} is debunked; reporting researchers are marked refuted.`,
          ),
        );
      }
      case 'scan': {
        const id = i.options.getString('source', true);
        if (!repo.requestScan(id)) return replyError(ctx, i, 'Unknown or idle source.');
        intel.kick();
        return reply(
          i,
          ok(
            ctx,
            'Scan queued',
            `\`${clean(id, 60)}\` will be polled on the next pass (host pacing applies).`,
          ),
        );
      }
      case 'source-toggle': {
        const id = i.options.getString('source', true);
        const enabled = i.options.getBoolean('enabled', true);
        return repo.setStaffDisabled(id, !enabled)
          ? reply(i, ok(ctx, 'Source updated', `\`${clean(id, 60)}\` is ${enabled ? 'resumed' : 'paused'}.`))
          : replyError(ctx, i, 'Unknown source.');
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};

/** Staff decisions on a community report (button on the staff card or /review). */
export async function decideIntelReport(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  publication: number,
  approve: boolean,
) {
  const intel = ctx.radarIntel;
  if (!intel?.enabled) return replyError(ctx, i, 'Radar Intel is disabled.');
  const who = await freshActor(ctx, i);
  if (!atLeast(who.level, 'moderator')) return replyError(ctx, i, 'This requires **moderator** access.');
  const row = intel.repo.decide(publication, i.guildId, i.user.id, approve);
  if (!row) return replyError(ctx, i, 'Already decided, or not a report for this server.');
  if (approve) intel.publishNow();
  return reply(
    i,
    ok(
      ctx,
      approve ? 'Community report approved' : 'Community report rejected',
      approve
        ? `Report ${publication} will be posted to the Radar channel.`
        : `Report ${publication} will not be published.`,
    ),
  );
}

export async function intelButton(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  action: string,
  id: number | null,
) {
  if (id === null) return replyError(ctx, i, 'Invalid Radar Intel item.');
  if (action === 'approve' || action === 'reject') return decideIntelReport(ctx, i, id, action === 'approve');
  if (action === 'evidence') {
    const intel = ctx.radarIntel;
    const c = intel?.repo.codename(id);
    if (!intel || !c) return replyError(ctx, i, 'That Radar Intel entry is unavailable.');
    return reply(i, codenameEmbed(ctx.cfg, intel.repo, c));
  }
  return replyError(ctx, i, 'Unknown action.');
}
