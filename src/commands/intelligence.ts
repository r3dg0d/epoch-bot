import type { SlashCommandStringOption } from 'discord.js';
import { DISCUSSION_TOPICS, TOPIC_CATEGORIES, type TopicCategory } from '../templates/content.js';
import { emojiResolver } from '../emojis/registry.js';
import {
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  type RepliableInteraction,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { parseJson } from '../database/db.js';
import { reportEmbeds } from '../discord/publisher.js';
import { EVIDENCE_LABELS, type Evidence } from '../research/evidence.js';
import type { ItemRow } from '../research/repository.js';
import { xHandle } from '../integrations/xearch.js';
import { X_SOURCE_KIND, X_STARTER_ACCOUNTS } from '../research/sources/x.js';
import { adapterFor, ADAPTERS } from '../research/sources/index.js';
import { DEFAULT_TOPICS, FAMILY_LABELS, TIER_INTERVALS, type TopicFamily } from '../research/topics.js';
import { validateUrl } from '../security/net.js';
import { field, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import { allChannelKeys } from '../templates/architecture.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError, warn } from './util.js';

const g = (name: string, desc: string) =>
  new SlashCommandBuilder().setName(name).setDescription(desc).setContexts(InteractionContextType.Guild);

export function itemLine(r: ItemRow): string {
  const ev = EVIDENCE_LABELS[(r.evidence as Evidence) ?? 'unverified'] ?? '';
  return `**#${r.id}** [${sanitizeInline(r.title).slice(0, 110)}](${r.url})\n-# ${r.source_name} · ${ev}${r.score !== null ? ` · ${r.score}/100` : ''}${r.flagged ? ` · ⚠ ${r.flagged}` : ''}`;
}

export function relatedLines(ctx: AppContext, item: ItemRow): string {
  return (
    ctx.research
      .relatedMatches(item.guild_id, item)
      .map(({ item: match, reason }) => `${itemLine(match)} · ${reason}`)
      .join('\n') || 'No related items in this server’s library yet.'
  );
}

function requireEnabled(ctx: AppContext, guildId: string): string | null {
  if (!ctx.settings.intelligenceEnabled(guildId) && !ctx.cfg.research.enabled)
    return 'The research intelligence network is disabled. An operator can enable it with `INTELLIGENCE_ENABLED=true`.';
  return null;
}

const topicChoices = (ctx: AppContext, guildId: string, q: string) =>
  ctx.research
    .topics(guildId, false)
    .filter((t) => t.slug.includes(q) || t.name.toLowerCase().includes(q))
    .slice(0, 25)
    .map((t) => ({ name: t.name, value: t.slug }));

// ── /intelligence ──────────────────────────────────────────────────────
export const intelligenceCommand: Command = {
  data: g('intelligence', 'EPOCH Intelligence Network')
    .addSubcommand((s) => s.setName('status').setDescription('Operational dashboard'))
    .addSubcommand((s) => s.setName('latest').setDescription('Latest published developments'))
    .addSubcommand((s) =>
      s
        .setName('scan')
        .setDescription('Poll sources now')
        .addIntegerOption((o) => o.setName('source-id').setDescription('Only this source')),
    )
    .addSubcommand((s) => s.setName('pause').setDescription('Pause polling and publishing'))
    .addSubcommand((s) => s.setName('resume').setDescription('Resume polling and publishing'))
    .addSubcommand((s) =>
      s
        .setName('config')
        .setDescription('View or change intelligence settings')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Enable EIN for this server'))
        .addIntegerOption((o) =>
          o
            .setName('publish-threshold')
            .setDescription('Minimum score to publish (0–100)')
            .setMinValue(0)
            .setMaxValue(100),
        )
        .addIntegerOption((o) =>
          o
            .setName('max-posts-per-hour')
            .setDescription('Posting rate limit')
            .setMinValue(1)
            .setMaxValue(200),
        )
        .addBooleanOption((o) =>
          o.setName('cross-reference').setDescription('Post short cross-references in secondary channels'),
        )
        .addBooleanOption((o) =>
          o
            .setName('breakthrough-mentions')
            .setDescription('Ping opted-in notification roles for major breakthroughs (admin approval)'),
        ),
    )
    .addSubcommand((s) => s.setName('budget').setDescription('Model usage, token consumption and spend'))
    .addSubcommand((s) => s.setName('sources').setDescription('Source health'))
    .addSubcommand((s) =>
      s
        .setName('history')
        .setDescription('Past briefings and reports')
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Report type')
            .addChoices(
              { name: 'daily', value: 'daily' },
              { name: 'weekly', value: 'weekly' },
              { name: 'monthly', value: 'monthly' },
            ),
        ),
    )
    .addSubcommand((s) => s.setName('review').setDescription('Items awaiting staff verification'))
    .addSubcommand((s) =>
      s
        .setName('correct')
        .setDescription('Flag an archived item as retracted/corrected and update its announcements')
        .addIntegerOption((o) => o.setName('item').setDescription('Item #').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Type')
            .setRequired(true)
            .addChoices(
              ...['retraction', 'correction', 'contradiction', 'clarification'].map((k) => ({
                name: k,
                value: k,
              })),
            ),
        )
        .addStringOption((o) =>
          o
            .setName('note')
            .setDescription('What changed (shown publicly)')
            .setRequired(true)
            .setMaxLength(800),
        )
        .addBooleanOption((o) =>
          o.setName('significant').setDescription('Publish a visible correction notice'),
        ),
    )
    .toJSON(),
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    await defer(i, sub !== 'latest');
    const gid = i.guildId;
    switch (sub) {
      case 'status': {
        const d = ctx.intelligence.dashboard(gid);
        const e = ok(
          ctx,
          'INTELLIGENCE NETWORK — STATUS',
          `${ctx.settings.intelligenceEnabled(gid) ? (d.paused ? `${emojiResolver.e('ein_offline', gid, '◇')}**Paused**` : `${emojiResolver.e('ein_online', gid, '◈')}**Operational**`) : `${emojiResolver.e('ein_offline', gid, '◆')}**Disabled**`} · uptime ${Math.round(d.uptimeMs / 3_600_000)}h`,
        );
        field(e, 'Sources', `${d.sourcesActive} active · ${d.sourcesFailing.length} failing`, true);
        field(
          e,
          'Last successful scan',
          d.lastSuccessfulScan ? relTime(d.lastSuccessfulScan) : 'never',
          true,
        );
        field(
          e,
          'Last 24h',
          `discovered ${d.discovered24h} · processed ${d.processed24h} · published ${d.published24h} · duplicates prevented ${d.duplicates24h} · pending review ${d.pendingReview}`,
        );
        field(
          e,
          'Queue',
          Object.entries(d.queue)
            .map(([k, v]) => `${k}: ${v}`)
            .join(' · ') || 'empty',
        );
        if (d.budget)
          field(
            e,
            'Spend',
            `today $${d.budget.day.spent.toFixed(4)} / $${d.budget.day.limit} · month $${d.budget.month.spent.toFixed(4)} / $${d.budget.month.limit}`,
          );
        field(
          e,
          'Failing sources',
          d.sourcesFailing
            .slice(0, 6)
            .map((s) => `• ${s.name} ×${s.failures}: ${truncate(s.error ?? '', 80)}`)
            .join('\n'),
        );
        field(
          e,
          'Upcoming tasks',
          ctx.scheduler
            .list(gid)
            .slice(0, 5)
            .map(
              (s) =>
                `• ${s.name} ${relTime(s.next_run_at)}${s.last_status ? ` (last: ${s.last_status})` : ''}`,
            )
            .join('\n'),
        );
        return reply(i, e);
      }
      case 'latest': {
        const items = ctx.research.latest(gid, { limit: 8 });
        return reply(
          i,
          ok(ctx, 'Latest developments', items.map(itemLine).join('\n') || 'Nothing published yet.'),
          { ephemeral: false },
        );
      }
      case 'scan': {
        const err = requireEnabled(ctx, gid);
        if (err) return replyError(ctx, i, err);
        const results = await ctx.intelligence.scan(gid, i.options.getInteger('source-id') ?? undefined);
        audit(ctx, gid, i.user.id, 'intelligence.scan', { sources: results.length });
        return reply(
          i,
          ok(
            ctx,
            'Scan complete',
            results
              .map(
                (r) =>
                  `• ${r.name}: ${r.error ? `⚠ ${truncate(r.error, 80)}` : `${r.fetched} fetched, ${r.created} new, ${r.duplicates} duplicates`}`,
              )
              .join('\n')
              .slice(0, 4000) || 'No enabled sources.',
          ),
        );
      }
      case 'pause':
      case 'resume':
        ctx.settings.update(gid, (s) => (s.intelligence.paused = sub === 'pause'));
        audit(ctx, gid, i.user.id, `intelligence.${sub}`);
        return reply(
          i,
          ok(
            ctx,
            sub === 'pause' ? 'Intelligence paused' : 'Intelligence resumed',
            sub === 'pause'
              ? 'Polling and publishing are paused. Pending work is kept and resumes later.'
              : 'Polling and publishing resumed.',
          ),
        );
      case 'config': {
        const o = i.options;
        const changed: string[] = [];
        ctx.settings.update(gid, (s) => {
          const en = o.getBoolean('enabled');
          if (en !== null) {
            s.intelligence.enabled = en;
            changed.push(`enabled=${en}`);
          }
          const th = o.getInteger('publish-threshold');
          if (th !== null) {
            s.intelligence.publishThreshold = th;
            changed.push(`threshold=${th}`);
          }
          const mp = o.getInteger('max-posts-per-hour');
          if (mp !== null) {
            s.intelligence.maxPostsPerHour = mp;
            changed.push(`maxPostsPerHour=${mp}`);
          }
          const cr = o.getBoolean('cross-reference');
          if (cr !== null) {
            s.intelligence.crossReference = cr;
            changed.push(`crossReference=${cr}`);
          }
          const bm = o.getBoolean('breakthrough-mentions');
          if (bm !== null) {
            s.intelligence.breakthroughMentions = bm;
            changed.push(`breakthroughMentions=${bm}`);
          }
        });
        if (changed.length) audit(ctx, gid, i.user.id, 'intelligence.config', { changed });
        if (ctx.settings.intelligenceEnabled(gid)) ctx.intelligence.enableGuild(gid, ctx.scheduler);
        const s = ctx.settings.get(gid).intelligence;
        const e = ok(
          ctx,
          changed.length ? 'Intelligence settings updated' : 'Intelligence settings',
          '```json\n' + JSON.stringify(s, null, 2) + '\n```',
        );
        if (!ctx.cfg.intelligence.enabled)
          field(
            e,
            'Note',
            'The operator has not enabled EIN (`INTELLIGENCE_ENABLED=true`); guild settings take effect once it is.',
          );
        return reply(i, e);
      }
      case 'budget': {
        const b = ctx.gateway.budgetStatus();
        const usage = ctx.gateway.usage(gid, Date.now() - 30 * 864e5);
        const e = ok(
          ctx,
          'Model usage (30 days)',
          usage
            .map(
              (u) =>
                `• **${u.purpose}** · ${u.provider}/${u.model}: ${u.calls} calls (${u.failures} failed) · ${u.prompt + u.completion} tokens · $${u.cost.toFixed(4)}`,
            )
            .join('\n') || 'No model calls yet.',
        );
        field(
          e,
          'Budget',
          `today $${b.day.spent.toFixed(4)} of $${b.day.limit} · month $${b.month.spent.toFixed(4)} of $${b.month.limit}\nLimits are enforced before every call; when reached, analysis falls back to local or deterministic processing.`,
        );
        return reply(i, e);
      }
      case 'sources': {
        const list = ctx.research.sources(gid);
        return reply(
          i,
          ok(
            ctx,
            `Sources (${list.length})`,
            list
              .map(
                (s) =>
                  `${s.enabled ? (s.consecutive_failures ? '◇' : '◈') : '·'} **${s.id}** ${s.name} · ${s.kind} · every ${s.interval_minutes}m · prio ${s.priority}${s.last_success_at ? ` · ok ${relTime(s.last_success_at)}` : ''}${s.consecutive_failures ? ` · ⚠ ${s.consecutive_failures} failures` : ''}`,
              )
              .join('\n')
              .slice(0, 4000),
          ),
        );
      }
      case 'history': {
        const kind = i.options.getString('kind') as 'daily' | 'weekly' | 'monthly' | null;
        const rows = ctx.intelligence.briefings.history(gid, kind ?? undefined, 15);
        return reply(
          i,
          ok(
            ctx,
            'Report archive',
            rows
              .map(
                (r) =>
                  `• **${r.kind}** ${new Date(r.period_start).toISOString().slice(0, 10)} → ${new Date(r.period_end).toISOString().slice(0, 10)}${r.message_id && ctx.store.channelId(gid, 'daily-intelligence') ? ` · [open](https://discord.com/channels/${gid}/${ctx.store.channelId(gid, 'daily-intelligence')}/${r.message_id})` : ''}`,
              )
              .join('\n') || 'No reports yet.',
          ),
        );
      }
      case 'review': {
        const items = ctx.reviews.list(gid, 'intelligence', 10);
        return reply(
          i,
          ok(
            ctx,
            'Intelligence review queue',
            items.map((r) => `**#${r.id}** ${r.summary}`).join('\n\n') || 'Nothing awaiting review.',
          ),
        );
      }
      case 'correct': {
        const res = await ctx.intelligence.corrections.apply(
          gid,
          i.options.getInteger('item', true),
          i.options.getString('kind', true) as 'retraction',
          i.options.getString('note', true),
          i.user.id,
          i.options.getBoolean('significant') ?? false,
        );
        if (!res.ok) return replyError(ctx, i, 'No such item.');
        audit(ctx, gid, i.user.id, 'intelligence.correct', res);
        ctx.reviews.resolveSubject(
          gid,
          'intelligence',
          `correction:${i.options.getInteger('item', true)}`,
          'approved',
          i.user.id,
        );
        return reply(
          i,
          ok(
            ctx,
            'Correction recorded',
            `${res.edited} announcement(s) updated${res.noticeId ? ', correction notice published' : ''}. Audit trail kept.`,
          ),
        );
      }
    }
    return undefined;
  },
};

// ── /research ──
const NOTIFY_CHOICES = [
  { name: 'Research Updates', value: 'notify-research-updates' },
  { name: 'SI Announcements', value: 'notify-si-announcements' },
  { name: 'Longevity Updates', value: 'notify-longevity-updates' },
  { name: 'Weekly Briefing', value: 'notify-weekly-briefing' },
];

// ──────────────────────────────────────────────────────────
export const researchCommand: Command = {
  data: g('research', 'Search and explore the research library')
    .addSubcommand((s) =>
      s
        .setName('latest')
        .setDescription('Latest research')
        .addStringOption((o) => o.setName('topic').setDescription('Topic').setAutocomplete(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('search')
        .setDescription('Full-text search of the library')
        .addStringOption((o) =>
          o.setName('query').setDescription('Search terms').setRequired(true).setMaxLength(200),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('analyze')
        .setDescription('Detailed SI analysis of a library item')
        .addIntegerOption((o) => o.setName('item').setDescription('Item #').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('related')
        .setDescription('Related items')
        .addIntegerOption((o) => o.setName('item').setDescription('Item #').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('digest')
        .setDescription('Digest of recent developments')
        .addStringOption((o) =>
          o
            .setName('period')
            .setDescription('Period')
            .addChoices(
              { name: 'today', value: 'daily' },
              { name: 'this week', value: 'weekly' },
              { name: 'this month', value: 'monthly' },
            ),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('subscribe')
        .setDescription('Opt in to a research notification role')
        .addStringOption((o) =>
          o
            .setName('role')
            .setDescription('Notification')
            .setRequired(true)
            .addChoices(...NOTIFY_CHOICES),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('unsubscribe')
        .setDescription('Opt out of a research notification role')
        .addStringOption((o) =>
          o
            .setName('role')
            .setDescription('Notification')
            .setRequired(true)
            .addChoices(...NOTIFY_CHOICES),
        ),
    )
    .addSubcommand((s) => s.setName('sources').setDescription('Where EPOCH’s research comes from'))
    .addSubcommand((s) =>
      s
        .setName('saved')
        .setDescription('Your saved research library and correction flags')
        .addIntegerOption((o) =>
          o.setName('page').setDescription('Page of saved items').setMinValue(1).setMaxValue(100),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('alerts')
        .setDescription('Set weekly correction alerts for saved research')
        .addBooleanOption((o) =>
          o
            .setName('enabled')
            .setDescription('Include saved research corrections in a weekly DM')
            .setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('config')
        .setDescription('Admin: research settings (alias of /intelligence config)')
        .addIntegerOption((o) =>
          o
            .setName('publish-threshold')
            .setDescription('Minimum score to publish')
            .setMinValue(0)
            .setMaxValue(100),
        ),
    )
    .toJSON(),
  async autocomplete(ctx, i) {
    await i.respond(topicChoices(ctx, i.guildId, i.options.getFocused().toLowerCase()));
  },
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const gid = i.guildId;
    const publicReply = ['latest', 'search', 'related', 'digest', 'analyze'].includes(sub);
    await defer(i, !publicReply);
    switch (sub) {
      case 'latest': {
        const topic = i.options.getString('topic') ?? undefined;
        const items = ctx.research.latest(gid, {
          ...(topic ? { topic } : {}),
          limit: 8,
          statuses: ['published', 'archived'],
          minScore: ctx.cfg.intelligence.thresholds.publish,
        });
        return reply(
          i,
          ok(
            ctx,
            `Latest research${topic ? ` · ${topic}` : ''}`,
            items.map(itemLine).join('\n') || 'No items yet.',
          ),
          { ephemeral: false },
        );
      }
      case 'search': {
        const rows = ctx.research.search(gid, i.options.getString('query', true), 8);
        return reply(
          i,
          ok(
            ctx,
            `Search: ${truncate(i.options.getString('query', true), 80)}`,
            rows.map(itemLine).join('\n') || 'No matches in the library.',
          ),
          { ephemeral: false },
        );
      }
      case 'related': {
        const item = ctx.research.item(gid, i.options.getInteger('item', true));
        if (!item || !ctx.research.itemAvailable(item))
          return replyError(ctx, i, 'No such item in the library.');
        return reply(i, ok(ctx, `Related to #${item.id}`, relatedLines(ctx, item)), { ephemeral: false });
      }
      case 'analyze':
        return analyzeItem(ctx, i, i.options.getInteger('item', true));
      case 'digest': {
        const kind = (i.options.getString('period') ?? 'daily') as 'daily' | 'weekly' | 'monthly';
        const report = await ctx.intelligence.briefings.build(gid, kind);
        return i.editReply({ embeds: reportEmbeds(ctx.cfg, report, gid), allowedMentions: { parse: [] } });
      }
      case 'subscribe':
      case 'unsubscribe': {
        const key = i.options.getString('role', true);
        const roleId = ctx.store.roleId(gid, key);
        if (!roleId)
          return replyError(
            ctx,
            i,
            'That notification role has not been provisioned. Ask an admin to run `/setup repair`.',
          );
        if (sub === 'subscribe') await i.member.roles.add(roleId, 'EPOCH: research subscription');
        else await i.member.roles.remove(roleId, 'EPOCH: research unsubscribe');
        return reply(i, ok(ctx, sub === 'subscribe' ? 'Subscribed' : 'Unsubscribed', `<@&${roleId}>`));
      }
      case 'sources': {
        const list = ctx.research.sources(gid).filter((s) => s.enabled === 1);
        return reply(
          i,
          ok(
            ctx,
            'Research sources',
            `EPOCH monitors public sources through official APIs and feeds, stores metadata and links (never full articles), and labels evidence (peer-reviewed, preprint, press release…).\n\n${list.map((s) => `• ${s.name} (${s.kind})`).join('\n')}`.slice(
              0,
              4000,
            ),
          ),
        );
      }
      case 'alerts': {
        const enabled = i.options.getBoolean('enabled', true);
        ctx.following.setDigest(gid, i.user.id, 'correction', enabled);
        return reply(
          i,
          ok(
            ctx,
            'Saved research correction alerts',
            enabled ? 'On. Corrections to saved items are included in your weekly DM.' : 'Off.',
          ),
        );
      }
      case 'saved': {
        const page = i.options.getInteger('page') ?? 1;
        const rows = ctx.following.saved(gid, i.user.id, (page - 1) * 15);
        const content = rows
          .map((row) =>
            itemLine({
              ...row,
              flagged:
                [row.flagged ?? row.correction, row.link_broken ? 'source link broken' : null]
                  .filter(Boolean)
                  .join(' · ') || null,
            }),
          )
          .join('\n');
        const e = ok(
          ctx,
          'Your research library',
          content || 'Nothing saved yet. Use **Save to Research Library** on a research announcement.',
        );
        e.setFooter({ text: `Page ${page} · use /research saved page to browse more.` });
        field(
          e,
          'Weekly correction alerts',
          ctx.following.preference(gid, i.user.id)?.correction_digest
            ? 'On'
            : 'Off · enable with `/research alerts`.',
        );
        return reply(i, e);
      }
      case 'config': {
        const th = i.options.getInteger('publish-threshold');
        if (th !== null) ctx.settings.update(gid, (s) => (s.intelligence.publishThreshold = th));
        return reply(
          i,
          ok(
            ctx,
            'Research settings',
            `Publish threshold: ${ctx.settings.get(gid).intelligence.publishThreshold ?? ctx.cfg.intelligence.thresholds.publish}`,
          ),
        );
      }
    }
    return undefined;
  },
};

/** Shared by /research analyze and the "Request Detailed Analysis" button. */
export async function analyzeItem(ctx: AppContext, i: RepliableInteraction<'cached'>, itemId: number) {
  const item = ctx.research.item(i.guildId, itemId);
  if (!item) return replyError(ctx, i, 'No such item.');
  const analysis = parseJson<{
    method?: string;
    keyFindings?: string[];
    limitations?: string[];
    methodology?: string | null;
    implications?: string | null;
    claims?: string[];
  }>(item.analysis, {});
  if (analysis.method !== 'si' && ctx.gateway.available) {
    const res = await ctx.assistant.run(
      'research',
      i.guildId,
      i.channelId ?? '',
      i.user.id,
      `Provide a detailed analysis of item #${item.id}.`,
      JSON.stringify({
        title: item.title,
        source: item.source_name,
        evidence: item.evidence,
        published: item.published_at,
        abstract: item.abstract,
      }),
    );
    if (res.ok)
      return reply(
        i,
        ok(ctx, `Analysis · #${item.id}`, res.text)
          .setURL(item.url)
          .setFooter({
            text: `SI-generated (${res.model}). Based only on the abstract/metadata — read the original.`,
          }),
        { ephemeral: false },
      );
  }
  const e = ok(
    ctx,
    `Analysis · #${item.id}: ${truncate(sanitizeInline(item.title), 200)}`,
    item.summary ?? 'No summary available.',
  ).setURL(item.url);
  field(e, 'Evidence', EVIDENCE_LABELS[(item.evidence as Evidence) ?? 'unverified'], true);
  field(e, 'Significance', item.score !== null ? `${item.score}/100 (editorial)` : '—', true);
  field(e, 'Claims', analysis.claims?.map((c) => `• ${sanitizeInline(c)}`).join('\n'));
  field(e, 'Methodology', analysis.methodology ? sanitizeInline(analysis.methodology) : null);
  field(e, 'Limitations', analysis.limitations?.map((c) => `• ${sanitizeInline(c)}`).join('\n'));
  field(e, 'Implications', analysis.implications ? sanitizeInline(analysis.implications) : null);
  return reply(i, e, { ephemeral: false });
}

// ── /source ────────────────────────────────────────────────────────────
const searxCategories = (o: SlashCommandStringOption) =>
  o.setName('categories').setDescription('SearXNG categories, such as news or science').setMaxLength(100);
const searxRange = (o: SlashCommandStringOption) =>
  o
    .setName('time-range')
    .setDescription('SearXNG result age (default day)')
    .addChoices(
      { name: 'day', value: 'day' },
      { name: 'week', value: 'week' },
      { name: 'month', value: 'month' },
    );

export const sourceCommand: Command = {
  data: g('source', 'Admin: manage intelligence sources')
    .setDefaultMemberPermissions(P.ManageGuild)
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Add a source')
        .addStringOption((o) =>
          o.setName('name').setDescription('Display name').setRequired(true).setMaxLength(80),
        )
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Adapter')
            .setRequired(true)
            .addChoices(
              ...Object.values(ADAPTERS).map((a) => ({
                name: `${a.kind} — ${a.description}`.slice(0, 100),
                value: a.kind,
              })),
            ),
        )
        .addStringOption((o) => o.setName('url').setDescription('Feed/page/instance URL').setMaxLength(500))
        .addStringOption((o) =>
          o.setName('query').setDescription('Search query, or @handle for an X account').setMaxLength(500),
        )
        .addStringOption((o) =>
          o.setName('repo').setDescription('owner/name (github-releases)').setMaxLength(100),
        )
        .addStringOption(searxCategories)
        .addStringOption(searxRange)
        .addStringOption((o) =>
          o
            .setName('tier')
            .setDescription('Polling tier')
            .addChoices(
              { name: 'priority (15m)', value: 'priority' },
              { name: 'general (30m)', value: 'general' },
              { name: 'database (2h)', value: 'database' },
              { name: 'long-form (6h)', value: 'longform' },
            ),
        )
        .addNumberOption((o) =>
          o
            .setName('credibility')
            .setDescription('0–1 source credibility (default 0.6)')
            .setMinValue(0)
            .setMaxValue(1),
        )
        .addIntegerOption((o) =>
          o.setName('priority').setDescription('0–100').setMinValue(0).setMaxValue(100),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Remove a source')
        .addIntegerOption((o) => o.setName('id').setDescription('Source ID').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('toggle')
        .setDescription('Enable/disable a source')
        .addIntegerOption((o) => o.setName('id').setDescription('Source ID').setRequired(true))
        .addBooleanOption((o) => o.setName('enabled').setDescription('Enabled').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('priority')
        .setDescription('Change source priority')
        .addIntegerOption((o) => o.setName('id').setDescription('Source ID').setRequired(true))
        .addIntegerOption((o) =>
          o.setName('value').setDescription('0–100').setRequired(true).setMinValue(0).setMaxValue(100),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('test')
        .setDescription('Fetch a source definition without saving it')
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Adapter')
            .setRequired(true)
            .addChoices(...Object.values(ADAPTERS).map((a) => ({ name: a.kind, value: a.kind }))),
        )
        .addStringOption((o) => o.setName('url').setDescription('URL').setMaxLength(500))
        .addStringOption((o) => o.setName('query').setDescription('Query').setMaxLength(500))
        .addStringOption((o) => o.setName('repo').setDescription('owner/name').setMaxLength(100))
        .addStringOption(searxCategories)
        .addStringOption(searxRange),
    )
    .addSubcommand((s) =>
      s
        .setName('watch-x')
        .setDescription('Import a batch of X accounts, or the starter watchlist')
        .addStringOption((o) =>
          o.setName('accounts').setDescription('X handles separated by spaces or commas').setMaxLength(1500),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('list')
        .setDescription('List sources')
        .addIntegerOption((o) => o.setName('page').setDescription('Page number').setMinValue(1))
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Filter by source adapter')
            .addChoices(...Object.values(ADAPTERS).map((a) => ({ name: a.kind, value: a.kind }))),
        ),
    )
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const sub = i.options.getSubcommand();
    const gid = i.guildId;
    const o = i.options;
    const def = () => {
      const kind = o.getString('kind', true);
      const adapter = adapterFor(kind);
      if (!adapter) throw new Error('Unknown source adapter.');
      const url = o.getString('url');
      const query = o.getString('query');
      const repo = o.getString('repo');
      if (adapter.needs === 'url' && !url) throw new Error('This adapter needs a `url`.');
      if (adapter.needs === 'query' && !query) throw new Error('This adapter needs a `query`.');
      if (url) validateUrl(url, { allowHttp: false });
      if (kind === X_SOURCE_KIND && !xHandle(query ?? ''))
        throw new Error('Enter an X handle in query, for example @OpenAI.');
      if (kind === 'searxng' && !url && !ctx.cfg.si.webSearch.searxngUrl)
        throw new Error('Provide your SearXNG URL, or configure SEARXNG_URL on the host.');
      return {
        kind,
        url,
        query,
        config:
          kind === 'searxng'
            ? {
                categories: o.getString('categories') ?? 'news',
                timeRange: o.getString('time-range') ?? 'day',
              }
            : repo
              ? { repo }
              : kind === 'biorxiv'
                ? { server: 'biorxiv', categories: [] }
                : {},
      };
    };
    switch (sub) {
      case 'list': {
        const page = o.getInteger('page') ?? 1;
        const kind = o.getString('kind');
        const rows = ctx.research.sources(gid).filter((s) => !kind || s.kind === kind);
        const shown = rows.slice((page - 1) * 20, page * 20);
        const embed = ok(
          ctx,
          kind ? `Sources · ${kind}` : 'Sources',
          shown
            .map(
              (s) =>
                `${s.enabled ? '◈' : '·'} **${s.id}** ${sanitizeInline(s.name)} · ${s.kind} · ${s.tier} · cred ${s.credibility} · prio ${s.priority}`,
            )
            .join('\n') || 'No sources on this page.',
        );
        embed.setFooter({
          text: `Page ${page} of ${Math.max(1, Math.ceil(rows.length / 20))} · ${rows.length} sources`,
        });
        return reply(i, embed);
      }
      case 'watch-x': {
        if (!ctx.xearch || !ctx.cfg.xearch.monitoring)
          return replyError(ctx, i, 'X monitoring needs XEARCH_COMMAND and must be enabled on the host.');
        const raw = o.getString('accounts')?.trim();
        const inputs = raw ? raw.split(/[\s,]+/).filter(Boolean) : X_STARTER_ACCOUNTS;
        const handles = new Set<string>();
        for (const input of inputs) {
          const handle = xHandle(input);
          if (!handle) return replyError(ctx, i, `Invalid X handle: ${sanitizeInline(truncate(input, 30))}`);
          handles.add(handle);
        }
        let added = 0;
        ctx.db.tx(() => {
          for (const handle of handles)
            added += Number(
              ctx.research.addSource(gid, {
                name: `X · @${handle}`,
                kind: X_SOURCE_KIND,
                query: handle,
                tier: 'database',
                credibility: 0.6,
                priority: 50,
              }),
            );
          audit(ctx, gid, i.user.id, 'source.watch_x', { added, requested: handles.size });
        });
        return reply(
          i,
          ok(
            ctx,
            'X watchlist updated',
            `Added **${added}** of **${handles.size}** accounts. Use \`/source list kind:x-account\` to manage them.`,
          ),
        );
      }
      case 'test': {
        let d;
        try {
          d = def();
        } catch (e) {
          return replyError(ctx, i, (e as Error).message);
        }
        const r = await ctx.intelligence.testSource(gid, d);
        if (!r.ok) return replyError(ctx, i, `Source test failed: ${truncate(r.error, 300)}`);
        return reply(
          i,
          ok(
            ctx,
            `Source test: ${r.count} item(s)`,
            r.sample
              .map(
                (s) =>
                  `• [${sanitizeInline(s.title).slice(0, 100)}](${s.url})${s.topics.length ? ` → ${s.topics.join(', ')}` : ' → (no topic match)'}`,
              )
              .join('\n') || 'Reachable, but no items returned.',
          ),
        );
      }
      case 'add': {
        let d;
        try {
          d = def();
        } catch (e) {
          return replyError(ctx, i, (e as Error).message);
        }
        if (d.kind === X_SOURCE_KIND && (!ctx.xearch || !ctx.cfg.xearch.monitoring))
          return replyError(ctx, i, 'X monitoring needs XEARCH_COMMAND and must be enabled on the host.');
        const tier = (o.getString('tier') ?? 'general') as keyof typeof TIER_INTERVALS;
        const added = ctx.research.addSource(gid, {
          name: o.getString('name', true),
          kind: d.kind,
          ...(d.url ? { url: d.url } : {}),
          ...(d.query ? { query: d.query } : {}),
          config: d.config,
          tier,
          credibility: o.getNumber('credibility') ?? 0.6,
          priority: o.getInteger('priority') ?? 50,
        });
        if (!added) return replyError(ctx, i, 'A source with that name or X account already exists.');
        audit(ctx, gid, i.user.id, 'source.add', { name: o.getString('name', true), kind: d.kind });
        return reply(
          i,
          ok(
            ctx,
            'Source added',
            `It will be polled every ${TIER_INTERVALS[tier]} minutes. Use \`/source test\` to preview results.`,
          ),
        );
      }
      case 'remove': {
        const done = ctx.research.removeSource(gid, o.getInteger('id', true));
        if (done) audit(ctx, gid, i.user.id, 'source.remove', { id: o.getInteger('id', true) });
        return done
          ? reply(i, ok(ctx, 'Source removed', 'Archived items from it are kept.'))
          : replyError(ctx, i, 'No such source.');
      }
      case 'toggle':
        return ctx.research.setSourceEnabled(gid, o.getInteger('id', true), o.getBoolean('enabled', true))
          ? reply(i, ok(ctx, 'Source updated'))
          : replyError(ctx, i, 'No such source.');
      case 'priority':
        return ctx.research.setSourcePriority(gid, o.getInteger('id', true), o.getInteger('value', true))
          ? reply(i, ok(ctx, 'Priority updated'))
          : replyError(ctx, i, 'No such source.');
    }
    return undefined;
  },
};

// ── /topic ─────────────────────────────────────────────────────────────
const FAMILIES = Object.keys(FAMILY_LABELS) as TopicFamily[];
const splitList = (s: string | null) =>
  s
    ? s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 40)
    : null;

export const topicCommand: Command = {
  data: g('topic', 'Discussion prompts and intelligence topics')
    .addSubcommand((s) =>
      s
        .setName('random')
        .setDescription('Post a discussion question')
        .addStringOption((o) =>
          o
            .setName('category')
            .setDescription('Only questions from this area')
            .addChoices(...Object.entries(TOPIC_CATEGORIES).map(([value, name]) => ({ name, value }))),
        ),
    )
    .addSubcommand((s) => s.setName('list').setDescription('Monitored intelligence topics'))
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Admin: add a monitored topic')
        .addStringOption((o) =>
          o.setName('slug').setDescription('id, e.g. xenobots').setRequired(true).setMaxLength(40),
        )
        .addStringOption((o) =>
          o.setName('name').setDescription('Display name').setRequired(true).setMaxLength(80),
        )
        .addStringOption((o) =>
          o
            .setName('keywords')
            .setDescription('Comma-separated keywords')
            .setRequired(true)
            .setMaxLength(1000),
        )
        .addChannelOption((o) =>
          o
            .setName('channel')
            .setDescription('Destination channel')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum),
        )
        .addStringOption((o) =>
          o
            .setName('family')
            .setDescription('Colour family')
            .addChoices(...FAMILIES.map((f) => ({ name: FAMILY_LABELS[f], value: f }))),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Admin: remove a topic')
        .addStringOption((o) =>
          o.setName('slug').setDescription('Topic').setRequired(true).setAutocomplete(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('configure')
        .setDescription('Admin: change keywords, exclusions or destinations')
        .addStringOption((o) =>
          o.setName('slug').setDescription('Topic').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((o) =>
          o.setName('keywords').setDescription('Replace keywords (comma-separated)').setMaxLength(1000),
        )
        .addStringOption((o) =>
          o.setName('exclusions').setDescription('Replace exclusions (comma-separated)').setMaxLength(1000),
        )
        .addStringOption((o) =>
          o
            .setName('channels')
            .setDescription('Replace destinations: channel keys or IDs, comma-separated, first = canonical')
            .setMaxLength(500),
        )
        .addBooleanOption((o) => o.setName('enabled').setDescription('Enabled')),
    )
    .toJSON(),
  async autocomplete(ctx, i) {
    await i.respond(topicChoices(ctx, i.guildId, i.options.getFocused().toLowerCase()));
  },
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const gid = i.guildId;
    if (sub === 'random') {
      const rl = ctx.limiter.hit(`topic:${i.channelId}`, 2, 10 * 60_000);
      if (!rl.ok)
        return replyError(ctx, i, 'A topic was posted here recently. Give the conversation some time.');
      const t = ctx.engagement.pickTopic(
        gid,
        (i.options.getString('category') as TopicCategory | null) ?? undefined,
      );
      return i.reply({
        embeds: [
          ok(ctx, '◈ DISCUSSION', t.q).setFooter({
            text: `${TOPIC_CATEGORIES[t.c]} · ${DISCUSSION_TOPICS.length} questions · /topic random`,
          }),
        ],
        allowedMentions: { parse: [] },
      });
    }
    await defer(i);
    switch (sub) {
      case 'list': {
        const topics = ctx.research.topics(gid, false);
        if (!topics.length)
          return reply(
            i,
            ok(
              ctx,
              'Topics',
              'No topics configured. They are created when the intelligence network is enabled.',
            ),
          );
        return reply(
          i,
          ok(
            ctx,
            `Monitored topics (${topics.length})`,
            topics
              .map(
                (t) =>
                  `${t.enabled ? '◈' : '·'} \`${t.slug}\` ${t.name} → ${t.channels.map((c) => (/^\d+$/.test(c) ? `<#${c}>` : `#${c}`)).join(', ')}`,
              )
              .join('\n')
              .slice(0, 4000),
          ),
        );
      }
      case 'add': {
        const slug = i.options
          .getString('slug', true)
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '-');
        ctx.research.upsertTopic(gid, {
          slug,
          name: i.options.getString('name', true),
          family: (i.options.getString('family') ?? 'emerging') as TopicFamily,
          keywords: splitList(i.options.getString('keywords', true)) ?? [],
          exclusions: [],
          channels: [i.options.getChannel('channel', true).id],
        });
        audit(ctx, gid, i.user.id, 'topic.add', { slug });
        return reply(i, ok(ctx, 'Topic added', `\`${slug}\``));
      }
      case 'remove': {
        const slug = i.options.getString('slug', true);
        const isDefault = DEFAULT_TOPICS.some((t) => t.slug === slug);
        const done = isDefault
          ? (ctx.research.upsertTopic(gid, { ...ctx.research.topic(gid, slug)!, enabled: false }), true)
          : ctx.research.removeTopic(gid, slug);
        return done
          ? reply(i, ok(ctx, isDefault ? 'Default topic disabled' : 'Topic removed', `\`${slug}\``))
          : replyError(ctx, i, 'No such topic.');
      }
      case 'configure': {
        const t = ctx.research.topic(gid, i.options.getString('slug', true));
        if (!t) return replyError(ctx, i, 'No such topic.');
        const channels = splitList(i.options.getString('channels'));
        if (channels) {
          const keys = new Set(allChannelKeys());
          const bad = channels.filter((c) => !keys.has(c) && !/^\d{17,20}$/.test(c.replace(/[<#>]/g, '')));
          if (bad.length) return replyError(ctx, i, `Unknown channel(s): ${bad.join(', ')}`);
        }
        ctx.research.upsertTopic(gid, {
          ...t,
          keywords: splitList(i.options.getString('keywords')) ?? t.keywords,
          exclusions: splitList(i.options.getString('exclusions')) ?? t.exclusions,
          channels: channels?.map((c) => c.replace(/[<#>]/g, '')) ?? t.channels,
          enabled: i.options.getBoolean('enabled') ?? t.enabled,
        });
        audit(ctx, gid, i.user.id, 'topic.configure', { slug: t.slug });
        return reply(i, ok(ctx, 'Topic updated', `\`${t.slug}\``));
      }
    }
    return undefined;
  },
};

// ── /briefing ──────────────────────────────────────────────────────────
export const briefingCommand: Command = {
  data: g('briefing', 'Generate and publish intelligence briefings')
    .addSubcommand((s) =>
      s
        .setName('daily')
        .setDescription('Daily intelligence briefing')
        .addBooleanOption((o) =>
          o.setName('publish').setDescription('Post to #daily-intelligence (default: preview only)'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('weekly')
        .setDescription('THE NEXT EPOCH — STATE OF CIVILIZATION')
        .addBooleanOption((o) => o.setName('publish').setDescription('Post to #daily-intelligence')),
    )
    .addSubcommand((s) =>
      s
        .setName('monthly')
        .setDescription('Monthly technological progress report')
        .addBooleanOption((o) => o.setName('publish').setDescription('Post to #daily-intelligence')),
    )
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const kind = i.options.getSubcommand() as 'daily' | 'weekly' | 'monthly';
    if (i.options.getBoolean('publish')) {
      const res = await ctx.intelligence.briefings.publish(i.guildId, kind, Date.now(), true);
      audit(ctx, i.guildId, i.user.id, `briefing.${kind}`, { messageId: res.messageId });
      return reply(
        i,
        res.messageId
          ? ok(
              ctx,
              'Briefing published',
              `Posted to <#${ctx.store.channelId(i.guildId, 'daily-intelligence')}>.`,
            )
          : warn(
              ctx,
              'Not published',
              'No `daily-intelligence` channel is provisioned. Run `/setup update enable:intelligence-network`.',
            ),
      );
    }
    const report = await ctx.intelligence.briefings.build(i.guildId, kind);
    return i.editReply({
      embeds: reportEmbeds(ctx.cfg, report, i.guildId).slice(0, 10),
      allowedMentions: { parse: [] },
    });
  },
};

export const intelligenceCommands: Command[] = [
  intelligenceCommand,
  researchCommand,
  sourceCommand,
  topicCommand,
  briefingCommand,
];
