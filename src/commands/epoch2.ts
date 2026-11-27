/**
 * EPOCH 2.0 commands. New subcommands are appended to existing commands (/briefing, /research,
 * /source, /epoch) without changing their existing subcommands; /intel is new.
 * Heavy or network-bound subcommands are rate-limited per user and bounded in time.
 */
import {
  AttachmentBuilder,
  EmbedBuilder,
  InteractionContextType,
  SlashCommandBuilder,
  type SlashCommandStringOption,
  SlashCommandSubcommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { parseJson } from '../database/db.js';
import { renderEdition } from '../discord/editionRender.js';
import { emoji } from '../emojis/semantic.js';
import { BAND_LABEL, label } from '../research/editorial.js';
import { fmtDate, type EditionKind } from '../research/editions.js';
import { identifiersOf } from '../research/events.js';
import { safeFetch } from '../security/net.js';
import { field, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError, warn } from './util.js';

type Sub = (b: SlashCommandSubcommandBuilder) => SlashCommandSubcommandBuilder;
type Handler = (ctx: AppContext, i: ChatInputCommandInteraction<'cached'>) => Promise<unknown>;

/** Append subcommands to an existing command; new subcommands get the handler, others the original. */
export function extend(cmd: Command, subs: Array<[Sub, Handler]>): Command {
  const extra = subs.map(([b]) => b(new SlashCommandSubcommandBuilder()).toJSON());
  const names = new Map(extra.map((x, n) => [x.name, subs[n]![1]]));
  const existing = (cmd.data.options ?? []).filter((o) => !names.has(o.name));
  return {
    ...cmd,
    data: { ...cmd.data, options: [...existing, ...extra] },
    async execute(ctx, i, who) {
      const h = names.get(i.options.getSubcommand(false) ?? '');
      return h ? h(ctx, i) : cmd.execute(ctx, i, who);
    },
  };
}

const kindChoices = [
  { name: 'The Daily Signal', value: 'daily' },
  { name: 'State of Civilization (weekly)', value: 'weekly' },
  { name: 'The Frontier Report (monthly)', value: 'monthly' },
  { name: 'The Human Epoch (annual)', value: 'annual' },
];

function limited(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'>,
  key: string,
  max: number,
  windowMs: number,
): boolean {
  const r = ctx.limiter.hit(`${key}:${i.guildId}:${i.user.id}`, max, windowMs);
  return r.ok;
}

// ── /briefing ──────────────────────────────────────────────────────────────────

async function briefingShow(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'>,
  kind: EditionKind,
  publish: boolean,
) {
  await defer(i);
  if (publish) {
    const res = await ctx.intelligence.briefings.publish(i.guildId, kind, Date.now(), true);
    audit(ctx, i.guildId, i.user.id, `briefing.${kind}`, {
      messageId: res.messageId,
      edition: res.report.edition,
    });
    return reply(
      i,
      res.messageId
        ? ok(
            ctx,
            'Edition published',
            `${res.report.title} · edition ${res.report.edition} posted to <#${ctx.store.channelId(i.guildId, 'daily-intelligence')}>.`,
          )
        : warn(
            ctx,
            'Not published',
            res.skipped
              ? 'Quiet day: no qualifying developments (skipped by configuration).'
              : 'No `daily-intelligence` channel is provisioned.',
          ),
    );
  }
  const e = await ctx.intelligence.briefings.build(i.guildId, kind);
  const r = renderEdition(e, i.guildId);
  return i.editReply({
    content: '-# Preview only — nothing has been posted. Full edition attached as Markdown.',
    embeds: r.messages[0] ?? [],
    files: [new AttachmentBuilder(Buffer.from(r.markdown), { name: `${kind}-preview.md` })],
    allowedMentions: { parse: [] },
  });
}

const briefingSubs: Array<[Sub, Handler]> = [
  ...(['daily', 'weekly', 'monthly', 'annual'] as const).map((k): [Sub, Handler] => [
    (b) =>
      b
        .setName(k)
        .setDescription(`${kindChoices.find((c) => c.value === k)!.name}: preview, or publish now`)
        .addBooleanOption((o) =>
          o.setName('publish').setDescription('Post to #daily-intelligence (default: preview only)'),
        ),
    (ctx, i) => briefingShow(ctx, i, k, i.options.getBoolean('publish') ?? false),
  ]),
  [
    (b) =>
      b
        .setName('preview')
        .setDescription('Preview an edition privately (never posts)')
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Edition')
            .addChoices(...kindChoices),
        ),
    (ctx, i) => briefingShow(ctx, i, (i.options.getString('kind') as EditionKind | null) ?? 'daily', false),
  ],
  [
    (b) =>
      b
        .setName('latest')
        .setDescription('Show the most recent published edition')
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Edition')
            .addChoices(...kindChoices),
        ),
    async (ctx, i) => {
      await defer(i);
      const e = ctx.intelligence.briefings.latest(
        i.guildId,
        (i.options.getString('kind') as EditionKind | null) ?? undefined,
      );
      if (!e) return reply(i, ok(ctx, 'No editions yet', 'Nothing has been published so far.'));
      const r = renderEdition(e, i.guildId);
      return i.editReply({
        embeds: r.messages[0] ?? [],
        files: [
          new AttachmentBuilder(Buffer.from(r.markdown), { name: `${e.kind}-edition-${e.edition}.md` }),
        ],
        allowedMentions: { parse: [] },
      });
    },
  ],
  [
    (b) => b.setName('schedule').setDescription('Publication schedule and next editions'),
    async (ctx, i) => {
      await defer(i);
      const rows = ctx.db.all<{
        name: string;
        cron: string;
        timezone: string;
        enabled: number;
        next_run_at: number;
      }>(
        "SELECT name, cron, timezone, enabled, next_run_at FROM schedules WHERE guild_id = ? AND name LIKE 'ein:%' ORDER BY next_run_at",
        [i.guildId],
      );
      const names: Record<string, string> = {
        'ein:daily': 'The Daily Signal',
        'ein:weekly': 'State of Civilization',
        'ein:monthly': 'The Frontier Report',
        'ein:annual': 'The Human Epoch',
        'ein:corrections': 'Correction monitoring',
      };
      const e = ok(ctx, 'PUBLICATION SCHEDULE');
      e.setDescription(
        rows.length
          ? rows
              .map(
                (r) =>
                  `${r.enabled ? '◈' : '·'} **${names[r.name] ?? r.name}** — \`${r.cron}\` (${r.timezone}) · next ${relTime(r.next_run_at)}`,
              )
              .join('\n')
          : 'The Intelligence Network is not enabled on this server.',
      );
      return reply(i, e);
    },
  ],
];

// ── /research additions ─────────────────────────────────────────────────────────

function parseIdentifier(raw: string) {
  const t = raw.trim();
  const ids = identifiersOf({ url: t, title: t, abstract: t });
  if (!ids.doi && /^10\.\d{4,9}\//.test(t)) ids.doi = t.toLowerCase();
  if (!ids.pmid && /^(pmid:?\s*)?\d{6,9}$/i.test(t)) ids.pmid = t.replace(/\D/g, '');
  if (!ids.arxiv && /^(arxiv:?\s*)?\d{4}\.\d{4,5}(v\d+)?$/i.test(t))
    ids.arxiv = t.replace(/^arxiv:?\s*/i, '').replace(/v\d+$/, '');
  return ids;
}

async function registryEmbed(
  ctx: AppContext,
  i: ChatInputCommandInteraction<'cached'>,
  raw: string,
  title: string,
) {
  const ids = parseIdentifier(raw);
  if (!Object.keys(ids).length)
    return replyError(ctx, i, 'No DOI, PMID, arXiv ID or NCT trial ID found in that input.');
  const v = await ctx.intelligence.pipeline.verifier.verify(ids);
  const e = (v.retracted ? warn : ok)(ctx, title);
  const lines = v.records.map((r) => {
    if (r.error) return `**${r.registry}** \`${r.id}\` — lookup failed (${r.error})`;
    if (!r.found) return `**${r.registry}** \`${r.id}\` — **not found** in the registry`;
    const bits = [
      `**${r.registry}** \`${r.id}\` — ${truncate(sanitizeInline(r.title ?? ''), 200)}`,
      [r.venue, r.date, r.type].filter(Boolean).join(' · '),
      r.trial
        ? `Trial: ${r.trial.status ?? '?'} · ${r.trial.phases?.join('/') ?? 'phase n/a'} · enrolment ${r.trial.enrollment ?? '?'} · results posted: ${r.trial.hasResults ? 'yes' : 'no'}`
        : '',
      ...r.notices.map(
        (n) =>
          `${emoji.prefix('warning', i.guildId)}**${n.kind.replace(/-/g, ' ')}**${n.ref ? ` — ${n.ref}` : ''}${n.source ? ` (${n.source})` : ''}`,
      ),
    ];
    return bits.filter(Boolean).join('\n');
  });
  e.setDescription(truncate(lines.join('\n\n'), 4000));
  field(
    e,
    'Verification',
    v.retracted
      ? 'This work has been **retracted or withdrawn**. Do not rely on its findings.'
      : v.primaryLocated
        ? `Primary record located${v.corrected ? ' — a correction has been published' : ''}${v.concern ? ' — an expression of concern exists' : ''}. A registry record shows the work exists; it does not show the claims are correct.`
        : 'No primary record could be located. Treat related claims as unverified.',
  );
  const known = ctx.db.get<{
    id: number;
    band: string | null;
    verification: string | null;
    source_class: string | null;
  }>(
    "SELECT id, band, verification, source_class FROM ein_items WHERE guild_id = ? AND (json_extract(identifiers,'$.doi') = ? OR json_extract(identifiers,'$.arxiv') = ? OR json_extract(identifiers,'$.nct') = ? OR json_extract(identifiers,'$.pmid') = ?) ORDER BY id DESC LIMIT 1",
    [i.guildId, ids.doi ?? '', ids.arxiv ?? '', ids.nct ?? '', ids.pmid ?? ''],
  );
  if (known)
    field(
      e,
      'In the EPOCH library',
      `EIN-${known.id} · ${label(known.source_class)} · ${label(known.verification)} · ${known.band ? BAND_LABEL[known.band as keyof typeof BAND_LABEL] : 'unscored'}`,
    );
  return reply(i, e);
}

const researchSubs: Array<[Sub, Handler]> = [
  [
    (b) =>
      b
        .setName('query')
        .setDescription('Search the library and OpenAlex for research (bounded)')
        .addStringOption((o) =>
          o.setName('text').setDescription('What to look for').setRequired(true).setMaxLength(200),
        ),
    async (ctx, i) => {
      if (!limited(ctx, i, 'research-query', 4, 10 * 60_000))
        return replyError(ctx, i, 'Research queries are limited to 4 per 10 minutes.');
      await defer(i);
      const q = i.options.getString('text', true);
      const lib = ctx.research.search(i.guildId, q, 5);
      let external: Array<{ title: string; doi?: string; year?: number; venue?: string; cited?: number }> =
        [];
      try {
        const res = await safeFetch(
          `https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=5&sort=relevance_score:desc${ctx.cfg.intelligence.contactEmail ? `&mailto=${encodeURIComponent(ctx.cfg.intelligence.contactEmail)}` : ''}`,
          { userAgent: ctx.cfg.http.userAgent, timeoutMs: 15_000, maxBytes: 2_000_000 },
        );
        const j = JSON.parse(res.body) as {
          results?: Array<{
            display_name?: string;
            doi?: string;
            publication_year?: number;
            cited_by_count?: number;
            primary_location?: { source?: { display_name?: string } };
          }>;
        };
        external = (j.results ?? []).map((w) => ({
          title: w.display_name ?? '(untitled)',
          ...(w.doi ? { doi: w.doi.replace('https://doi.org/', '') } : {}),
          ...(w.publication_year ? { year: w.publication_year } : {}),
          ...(w.primary_location?.source?.display_name
            ? { venue: w.primary_location.source.display_name }
            : {}),
          ...(w.cited_by_count !== undefined ? { cited: w.cited_by_count } : {}),
        }));
      } catch {
        /* external search is best-effort */
      }
      const e = ok(ctx, `RESEARCH · “${truncate(q, 80)}”`);
      field(
        e,
        'EPOCH library',
        lib
          .map(
            (r) =>
              `• [${truncate(sanitizeInline(r.title), 120)}](${r.url}) — ${label(r.source_class)}, ${label(r.verification).toLowerCase()}`,
          )
          .join('\n') || 'No matches in the library.',
      );
      field(
        e,
        'OpenAlex (scholarly index)',
        external
          .map(
            (w) =>
              `• ${truncate(sanitizeInline(w.title), 120)}${w.doi ? ` — [DOI](https://doi.org/${w.doi})` : ''}${w.venue ? ` · ${truncate(w.venue, 40)}` : ''}${w.year ? ` · ${w.year}` : ''}${w.cited !== undefined ? ` · cited ${w.cited}` : ''}`,
          )
          .join('\n') || 'No results (or OpenAlex unavailable).',
      );
      e.setFooter({
        text: 'Index results are leads, not endorsements. Use /research verify to check a work.',
      });
      return reply(i, e);
    },
  ],
  [
    (b) =>
      b
        .setName('paper')
        .setDescription('Look up a paper or trial by DOI, PMID, arXiv ID or NCT ID')
        .addStringOption((o) =>
          o
            .setName('id')
            .setDescription('e.g. 10.1038/…, 2401.01234, NCT01234567')
            .setRequired(true)
            .setMaxLength(300),
        ),
    async (ctx, i) => {
      if (!limited(ctx, i, 'research-paper', 8, 10 * 60_000))
        return replyError(ctx, i, 'Please wait a few minutes between lookups.');
      await defer(i);
      return registryEmbed(ctx, i, i.options.getString('id', true), 'REGISTRY RECORD');
    },
  ],
  [
    (b) =>
      b
        .setName('verify')
        .setDescription('Check a link or identifier against primary registries (retractions included)')
        .addStringOption((o) =>
          o
            .setName('source')
            .setDescription('URL, DOI, PMID, arXiv ID or NCT ID')
            .setRequired(true)
            .setMaxLength(500),
        ),
    async (ctx, i) => {
      if (!limited(ctx, i, 'research-verify', 8, 10 * 60_000))
        return replyError(ctx, i, 'Please wait a few minutes between verifications.');
      await defer(i);
      return registryEmbed(ctx, i, i.options.getString('source', true), 'VERIFICATION');
    },
  ],
];

// ── /source additions ───────────────────────────────────────────────────────────

const sourceSubs: Array<[Sub, Handler]> = [
  [
    (b) => b.setName('status').setDescription('Source health: failing sources, last success, errors'),
    async (ctx, i) => {
      await defer(i);
      const rows = ctx.research.sources(i.guildId);
      const failing = rows.filter((s) => s.enabled && s.consecutive_failures > 0);
      const e = ok(ctx, 'SOURCE HEALTH');
      e.setDescription(
        `${rows.filter((s) => s.enabled).length} enabled · ${rows.length - rows.filter((s) => s.enabled).length} disabled · ${failing.length} failing`,
      );
      field(
        e,
        'Failing',
        failing
          .map(
            (s) =>
              `• **${s.id}** ${s.name} — ${s.consecutive_failures}× · ${truncate(s.last_error ?? '', 80)}`,
          )
          .join('\n') || 'None.',
      );
      const stale = rows
        .filter((s) => s.enabled && (!s.last_success_at || Date.now() - s.last_success_at > 2 * 864e5))
        .slice(0, 10);
      field(
        e,
        'No success in 48 h',
        stale
          .map(
            (s) =>
              `• **${s.id}** ${s.name}${s.last_success_at ? ` — last ${relTime(s.last_success_at)}` : ' — never'}`,
          )
          .join('\n') || 'None.',
      );
      return reply(i, e);
    },
  ],
  ...(['enable', 'disable'] as const).map((verb): [Sub, Handler] => [
    (b) =>
      b
        .setName(verb)
        .setDescription(`${verb === 'enable' ? 'Enable' : 'Disable'} a source`)
        .addIntegerOption((o) =>
          o.setName('id').setDescription('Source ID (see /source list)').setRequired(true),
        ),
    async (ctx, i) => {
      await defer(i);
      const id = i.options.getInteger('id', true);
      const done = ctx.research.setSourceEnabled(i.guildId, id, verb === 'enable');
      audit(ctx, i.guildId, i.user.id, `source.${verb}`, { id });
      return reply(
        i,
        done ? ok(ctx, `Source ${verb}d`, `Source ${id}.`) : warn(ctx, 'Not found', `No source ${id}.`),
      );
    },
  ]),
];

// ── /epoch additions ────────────────────────────────────────────────────────────

const DAY = 864e5;

async function openRouterUsage(ctx: AppContext): Promise<string | null> {
  if (ctx.cfg.si.provider !== 'openrouter' || !ctx.cfg.si.apiKey) return null;
  try {
    const res = await safeFetch('https://openrouter.ai/api/v1/key', {
      userAgent: ctx.cfg.http.userAgent,
      timeoutMs: 10_000,
      maxBytes: 100_000,
      headers: { authorization: `Bearer ${ctx.cfg.si.apiKey}` },
    });
    const d = (JSON.parse(res.body) as { data?: { usage?: number; limit?: number | null } }).data;
    if (!d) return null;
    return `$${(d.usage ?? 0).toFixed(4)} reported by OpenRouter · key limit ${d.limit === null || d.limit === undefined ? '**none set**' : `$${d.limit}`}`;
  } catch {
    return null;
  }
}

const epochSubs: Array<[Sub, Handler]> = [
  [
    (b) => b.setName('statistics').setDescription('Intelligence Network coverage statistics'),
    async (ctx, i) => {
      await defer(i);
      const g = i.guildId;
      const n = (sql: string, args: unknown[] = []) =>
        ctx.db.get<{ n: number }>(sql, [g, ...args] as never)?.n ?? 0;
      const since = Date.now() - 7 * DAY;
      const e = ok(ctx, 'EPOCH STATISTICS');
      field(
        e,
        'Items analysed',
        `${n('SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ?')} total · ${n('SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND created_at >= ?', [since])} this week`,
        true,
      );
      field(
        e,
        'Canonical events',
        `${n('SELECT COUNT(*) AS n FROM ein_events WHERE guild_id = ?')} · reports merged ${n("SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND status = 'duplicate'")}`,
        true,
      );
      field(
        e,
        'Published',
        `${n('SELECT COUNT(DISTINCT item_id) AS n FROM ein_publications WHERE guild_id = ? AND message_id IS NOT NULL')}`,
        true,
      );
      const bands = ctx.db.all<{ band: string; n: number }>(
        'SELECT band, COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND band IS NOT NULL GROUP BY band',
        [g],
      );
      field(
        e,
        'Score distribution (calibration)',
        bands.map((b) => `${BAND_LABEL[b.band as keyof typeof BAND_LABEL] ?? b.band}: ${b.n}`).join(' · ') ||
          'No scored items yet.',
      );
      field(
        e,
        'Corrections',
        String(n('SELECT COUNT(*) AS n FROM ein_corrections WHERE guild_id = ?')),
        true,
      );
      e.setFooter({ text: 'EPOCH coverage statistics — not measurements of global scientific progress.' });
      return reply(i, e);
    },
  ],
  [
    (b) => b.setName('queue').setDescription('Pipeline queue state'),
    async (ctx, i) => {
      await defer(i);
      const q = ctx.intelligence.pipeline.queueStats();
      const awaiting =
        ctx.db.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND status = 'awaiting-analysis'",
          [i.guildId],
        )?.n ?? 0;
      const e = ok(ctx, 'PIPELINE QUEUE');
      e.setDescription(
        Object.entries(q)
          .map(([k, v]) => `\`${k}\` ${v}`)
          .join('\n') || 'Queue empty.',
      );
      field(e, 'Awaiting model analysis (spaced retries)', String(awaiting), true);
      return reply(i, e);
    },
  ],
  [
    (b) => b.setName('models').setDescription('Model routes, free-tier verification and circuit state'),
    async (ctx, i) => {
      await defer(i);
      const rows = ctx.gateway.routeStatus('analysis');
      const cat = ctx.gateway.catalog;
      const e = ok(ctx, 'MODEL ROUTING');
      e.setDescription(
        rows
          .map(
            (r, n) =>
              `${n + 1}. \`${r.model}\` (${r.provider}${r.local ? ', local' : ''}) — ${r.verdict ? (r.verdict.allowed ? 'verified **free**' : `**blocked: ${r.verdict.reason}**`) : r.local ? 'local, $0' : 'no catalog'}${r.contextLength ? ` · ctx ${r.contextLength.toLocaleString('en')}` : ''} · ${r.requestsToday} requests today${r.block ? ` · ⚠ ${r.block}` : ''}`,
          )
          .join('\n') || 'No model configured.',
      );
      field(
        e,
        'Catalog',
        cat
          ? `${cat.size} models · refreshed ${cat.lastFetched ? relTime(cat.lastFetched) : 'never'} · unknown pricing fails closed`
          : 'not attached',
      );
      field(e, 'Local model use', `Only for: ${ctx.cfg.si.localPurposes.join(', ')}`);
      return reply(i, e);
    },
  ],
  [
    (b) => b.setName('budget').setDescription('Spend ledger, request budgets and provider-reported usage'),
    async (ctx, i) => {
      await defer(i);
      const b = ctx.gateway.budgetStatus();
      const e = ok(ctx, 'ZERO-COST BUDGET');
      field(
        e,
        'Estimated spend (EPOCH ledger)',
        `today $${b.day.spent.toFixed(4)} of $${b.day.limit} · month $${b.month.spent.toFixed(4)} of $${b.month.limit}`,
      );
      field(e, 'Actual (provider-reported)', (await openRouterUsage(ctx)) ?? 'Unavailable.');
      const rb = ctx.cfg.si.requestBudgets;
      field(
        e,
        'Request budgets (today, UTC)',
        `${ctx.gateway.requestsToday('openrouter')} of ${rb.perProviderPerDay} OpenRouter requests · ${rb.perModelPerDay} per model`,
      );
      const ev = ctx.gateway.routeEvents(Date.now() - DAY);
      field(
        e,
        'Route events (24 h)',
        ev
          .slice(0, 8)
          .map((x) => `\`${x.model}\` ${x.event} ×${x.n}`)
          .join('\n') || 'None.',
      );
      e.setFooter({
        text: 'Application guards complement — but do not replace — a $0 limit set on the provider account.',
      });
      return reply(i, e);
    },
  ],
  [
    (b) => b.setName('health').setDescription('Intelligence Network health dashboard'),
    async (ctx, i) => {
      await defer(i);
      const g = i.guildId;
      const since = Date.now() - DAY;
      const st = ctx.db.all<{ status: string; n: number }>(
        'SELECT status, COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND created_at >= ? GROUP BY status',
        [g, since],
      );
      const by = (k: string) => st.find((x) => x.status === k)?.n ?? 0;
      const sources = ctx.research.sources(g);
      const failing = sources.filter((s) => s.enabled && s.consecutive_failures > 0);
      const q = ctx.intelligence.pipeline.queueStats();
      const pending = Object.values(q).reduce((a, n) => a + n, 0);
      const routes = ctx.gateway.routeStatus('analysis');
      const rate = ctx.gateway
        .routeEvents(since)
        .filter((x) => /rate-limited|circuit/.test(x.event))
        .reduce((a, x) => a + x.n, 0);
      const next = ctx.db.get<{ name: string; next_run_at: number }>(
        "SELECT name, next_run_at FROM schedules WHERE guild_id = ? AND name IN ('ein:daily','ein:weekly','ein:monthly','ein:annual') AND enabled = 1 ORDER BY next_run_at LIMIT 1",
        [g],
      );
      const lastEdition = ctx.db.get<{ kind: string; created_at: number; message_id: string | null }>(
        'SELECT kind, created_at, message_id FROM ein_reports WHERE guild_id = ? ORDER BY id DESC LIMIT 1',
        [g],
      );
      const e = ok(ctx, 'EPOCH HEALTH');
      e.setDescription(
        `${emoji.prefix(failing.length > sources.length / 4 ? 'warning' : 'status', g)}${failing.length ? `${failing.length} source(s) failing — briefings will disclose the coverage gap.` : 'All enabled sources healthy.'}`,
      );
      field(
        e,
        'Sources',
        `${sources.filter((s) => s.enabled).length} enabled · ${sources.filter((s) => s.enabled).length - failing.length} healthy · ${failing.length} failing`,
        true,
      );
      field(
        e,
        'Last 24 h',
        `${st.reduce((a, x) => a + x.n, 0)} discovered · ${by('duplicate')} merged · ${by('rejected')} rejected · ${by('archived')} archived · ${by('published')} published`,
        true,
      );
      field(e, 'Queue', `${pending} pending · ${by('awaiting-analysis')} awaiting analysis`, true);
      field(
        e,
        'Models',
        routes.map((r) => `\`${r.model.split('/').pop()}\` ${r.block ? `⚠ ${r.block}` : 'ok'}`).join(' · ') ||
          'none',
        false,
      );
      field(e, 'Rate-limit / circuit events (24 h)', String(rate), true);
      field(e, 'Spend', `$${ctx.gateway.budgetStatus().day.spent.toFixed(4)} estimated today`, true);
      field(
        e,
        'Briefings',
        `${lastEdition ? `last: ${lastEdition.kind} ${relTime(lastEdition.created_at)}${lastEdition.message_id ? '' : ' (not posted)'}` : 'none yet'}${next ? ` · next ${next.name.slice(4)} ${relTime(next.next_run_at)}` : ''}`,
        false,
      );
      field(
        e,
        'Corrections',
        String(
          ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ein_corrections WHERE guild_id = ?', [g])?.n ??
            0,
        ),
        true,
      );
      return reply(i, e);
    },
  ],
  [
    (b) =>
      b
        .setName('corrections')
        .setDescription('Searchable correction log')
        .addStringOption((o) => o.setName('search').setDescription('Filter by text').setMaxLength(100)),
    async (ctx, i) => {
      await defer(i);
      const q = i.options.getString('search');
      const rows = ctx.db.all<{
        id: number;
        kind: string;
        note: string;
        created_at: number;
        title: string;
        url: string;
        actor_id: string | null;
      }>(
        `SELECT c.id, c.kind, c.note, c.created_at, i.title, i.url, c.actor_id FROM ein_corrections c JOIN ein_items i ON i.id = c.item_id
         WHERE c.guild_id = ? ${q ? 'AND (i.title LIKE ? OR c.note LIKE ?)' : ''} ORDER BY c.created_at DESC LIMIT 10`,
        q ? [i.guildId, `%${q}%`, `%${q}%`] : [i.guildId],
      );
      const e = ok(ctx, 'CORRECTION LOG');
      e.setDescription(
        rows
          .map(
            (r) =>
              `${emoji.prefix(r.kind === 'retraction' ? 'retraction' : 'correction', i.guildId)}**${r.kind.toUpperCase()}** ${relTime(r.created_at)} — [${truncate(sanitizeInline(r.title), 100)}](${r.url})\n${truncate(sanitizeInline(r.note), 200)}${r.actor_id === 'epoch-monitor' ? '\n-# Detected automatically from registry records' : ''}`,
          )
          .join('\n\n') ||
          'No corrections recorded. EPOCH corrects its own publications publicly; nothing is silently deleted.',
      );
      return reply(i, e);
    },
  ],
];

// ── /intel ─────────────────────────────────────────────────────────────────────

const trackerOption = (name: string, desc: string) => (o: SlashCommandStringOption) =>
  o.setName(name).setDescription(desc).setRequired(true).setAutocomplete(true);

const intelData = new SlashCommandBuilder()
  .setName('intel')
  .setDescription('EPOCH intelligence: trackers, events, timelines and trends')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('topic')
      .setDescription('Current documented status of a research tracker')
      .addStringOption(trackerOption('tracker', 'Tracker')),
  )
  .addSubcommand((s) =>
    s
      .setName('search')
      .setDescription('Search canonical events')
      .addStringOption((o) =>
        o.setName('query').setDescription('Keywords').setRequired(true).setMaxLength(100),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('timeline')
      .setDescription('What changed over time in a tracker')
      .addStringOption(trackerOption('tracker', 'Tracker')),
  )
  .addSubcommand((s) =>
    s
      .setName('compare')
      .setDescription('Compare two trackers')
      .addStringOption(trackerOption('a', 'First tracker'))
      .addStringOption(trackerOption('b', 'Second tracker')),
  )
  .addSubcommand((s) =>
    s.setName('watchlist').setDescription('Scheduled milestones and documented next steps'),
  )
  .addSubcommand((s) =>
    s.setName('trending').setDescription('Topics with the most qualifying developments this week'),
  )
  .toJSON();

export const intelCommand: Command = {
  data: intelData,
  async autocomplete(ctx, i) {
    const q = i.options.getFocused().toLowerCase();
    ctx.intelligence.pipeline.trackers.ensure(i.guildId);
    await i.respond(
      ctx.intelligence.pipeline.trackers
        .list(i.guildId)
        .filter((t) => t.name.toLowerCase().includes(q) || t.slug.includes(q))
        .slice(0, 25)
        .map((t) => ({ name: t.name, value: t.slug })),
    );
  },
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    await defer(i, false);
    const tr = ctx.intelligence.pipeline.trackers;
    tr.ensure(i.guildId);
    switch (sub) {
      case 'topic': {
        if (!limited(ctx, i, 'intel-topic', 6, 10 * 60_000))
          return replyError(ctx, i, 'Please wait a few minutes.');
        const a = await tr.assess(
          ctx.gateway.available ? ctx.gateway : null,
          i.guildId,
          i.options.getString('tracker', true),
        );
        if (!a) return replyError(ctx, i, 'Unknown tracker.');
        const t = a.tracker;
        const e = new EmbedBuilder().setColor(0x3b5b8c).setTitle(`TRACKER · ${t.name.toUpperCase()}`);
        e.setDescription(
          truncate(
            `${a.assessment ? `${sanitizeInline(a.assessment)}\n-# Model summary of the recorded milestones below.` : sanitizeInline(t.status)}`,
            1500,
          ),
        );
        field(
          e,
          'Recorded milestones',
          a.milestones
            .map(
              (m) =>
                `• ${fmtDate(m.occurred_at, ctx.cfg.intelligence.briefingTimezone)} — [${truncate(sanitizeInline(m.headline), 110)}](${m.url}) · ${m.kind} · ${label(m.evidence)}`,
            )
            .join('\n') || 'None yet — EPOCH records milestones as it publishes qualifying developments.',
        );
        field(
          e,
          'Known limitations',
          parseJson<string[]>(t.limitations, [])
            .map((l) => `• ${l}`)
            .join('\n'),
        );
        if (a.uncertainties.length)
          field(e, 'Open questions', a.uncertainties.map((u) => `• ${sanitizeInline(u)}`).join('\n'));
        field(e, 'Next documented milestone', t.next_milestone ?? 'None documented.', true);
        field(e, 'Last verified', t.last_verified ? relTime(t.last_verified) : 'Never', true);
        e.setFooter({
          text: `Version ${t.version} · no completion percentages are estimated for open-ended goals`,
        });
        return i.editReply({ embeds: [e], allowedMentions: { parse: [] } });
      }
      case 'timeline': {
        const t = tr.get(i.guildId, i.options.getString('tracker', true));
        if (!t) return replyError(ctx, i, 'Unknown tracker.');
        const vs = tr.versions(t.id, 15);
        const e = ok(ctx, `TIMELINE · ${t.name.toUpperCase()}`);
        e.setDescription(
          vs
            .map(
              (v) =>
                `**v${v.version}** ${fmtDate(v.created_at, ctx.cfg.intelligence.briefingTimezone)} — ${truncate(sanitizeInline(v.change), 180)}`,
            )
            .join('\n') || 'No changes recorded yet.',
        );
        return reply(i, e);
      }
      case 'compare': {
        const [a, b] = [
          tr.get(i.guildId, i.options.getString('a', true)),
          tr.get(i.guildId, i.options.getString('b', true)),
        ];
        if (!a || !b) return replyError(ctx, i, 'Unknown tracker.');
        const e = ok(ctx, `${a.name} vs ${b.name}`);
        for (const t of [a, b]) {
          const ms = tr.milestones(t.id, 3);
          field(
            e,
            t.name,
            `${truncate(sanitizeInline(t.status), 400)}\n${ms.map((m) => `• ${truncate(sanitizeInline(m.headline), 90)} (${m.kind})`).join('\n')}\n-# ${tr.milestones(t.id, 1000).length} recorded milestones · v${t.version}`,
          );
        }
        return reply(i, e);
      }
      case 'search': {
        const q = i.options.getString('query', true);
        const items = ctx.research.search(i.guildId, q, 25);
        const seen = new Set<number>();
        const lines: string[] = [];
        for (const r of items) {
          const key = r.event_id ?? -r.id;
          if (seen.has(key)) continue;
          seen.add(key);
          const ev = r.event_id
            ? ctx.db.get<{ total_reports: number; independent_sources: number }>(
                'SELECT total_reports, independent_sources FROM ein_events WHERE id = ?',
                [r.event_id],
              )
            : undefined;
          lines.push(
            `• [${truncate(sanitizeInline(r.title), 110)}](${r.url}) — ${label(r.verification)}${ev ? ` · ${ev.total_reports} report(s), ${ev.independent_sources} independent` : ''}`,
          );
          if (lines.length >= 10) break;
        }
        return reply(i, ok(ctx, `EVENTS · “${truncate(q, 60)}”`, lines.join('\n') || 'No matching events.'));
      }
      case 'watchlist': {
        const e = ok(ctx, 'WATCHLIST');
        const ed = await ctx.intelligence.briefings.build(i.guildId, 'weekly');
        e.setDescription(
          ed.watch
            .map(
              (w) =>
                `**Scheduled ${fmtDate(w.date, ctx.cfg.intelligence.briefingTimezone)}** — [${truncate(sanitizeInline(w.title), 120)}](${w.url})`,
            )
            .join('\n') || 'No scheduled milestones in registry records.',
        );
        field(
          e,
          'Tracker next steps',
          tr
            .list(i.guildId)
            .filter((t) => t.next_milestone)
            .map((t) => `• ${t.name}: ${t.next_milestone}`)
            .join('\n'),
        );
        e.setFooter({
          text: 'Only dates documented by registries or official sources are listed as scheduled.',
        });
        return reply(i, e);
      }
      case 'trending': {
        const now = Date.now();
        const count = (from: number, to: number) =>
          new Map(
            ctx.db
              .all<{ t: string; n: number }>(
                `SELECT j.value AS t, COUNT(DISTINCT COALESCE(i.event_id, -i.id)) AS n FROM ein_items i, json_each(i.topics) j
                 WHERE i.guild_id = ? AND i.band IN ('topic','daily','major','flash') AND i.created_at >= ? AND i.created_at < ? GROUP BY j.value`,
                [i.guildId, from, to],
              )
              .map((r) => [r.t, r.n]),
          );
        const cur = count(now - 7 * DAY, now);
        const prev = count(now - 14 * DAY, now - 7 * DAY);
        const rows = [...cur].sort((a, b) => b[1] - a[1]).slice(0, 10);
        const e = ok(ctx, 'TRENDING THIS WEEK');
        e.setDescription(
          rows
            .map(([t, n]) => `• **${t}** — ${n} qualifying event(s) (previous week: ${prev.get(t) ?? 0})`)
            .join('\n') || 'Not enough data yet.',
        );
        e.setFooter({
          text: 'Counts of qualifying developments EPOCH covered — not popularity or social-media volume.',
        });
        return reply(i, e);
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};

export const EPOCH2_SUBS = { briefingSubs, researchSubs, sourceSubs, epochSubs };
