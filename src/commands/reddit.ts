/**
 * /reddit (members) and /reddit-admin (administrators). Everything shown comes from the social registry,
 * guild settings, and data EPOCH Bridge actually reported — never invented counts.
 */
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { AppContext } from '../context.js';
import { EVENT_PREFIX, seal } from '../reddit/protocol.js';
import {
  postNotification,
  redditInfo,
  redditLatest,
  redditSchedule,
  redditStats,
  type RedditInfo,
} from '../reddit/render.js';
import { HEARTBEAT_INTERVAL_MS, secretsFromEnv } from '../reddit/service.js';
import { field, relTime, sanitizeInline } from '../services/embeds.js';
import { CATEGORIES } from '../templates/architecture.js';
import type { Command } from './types.js';
import { audit, ok, reply, replyError } from './util.js';

type I = ChatInputCommandInteraction<'cached'>;

function info(ctx: AppContext, gid: string): RedditInfo {
  const c = ctx.settings.get(gid).community.reddit;
  const hub = ctx.community;
  const subs = hub.reddit.latestMetric(gid, 'reddit', 'subscribers');
  return {
    subreddit: c.subreddit,
    subredditUrl: hub.socials.get(gid, 'reddit')?.enabled ? hub.socials.get(gid, 'reddit')!.url : null,
    wikiUrl: hub.socials.get(gid, 'wiki')?.enabled ? hub.socials.get(gid, 'wiki')!.url : null,
    description: hub.socials.get(gid, 'reddit')?.description?.split('\n')[0] ?? null,
    schedule: c.schedule,
    scheduleTime: c.scheduleTime,
    subscribers: subs ? { value: subs.value, observed_at: subs.observed_at } : null,
    state: hub.reddit.bridgeHealth(gid, c.enabled).state,
  };
}

const eph = (p: { embeds: unknown[]; components: unknown[]; allowedMentions: unknown }) => ({
  ...p,
  flags: MessageFlags.Ephemeral as const,
});

export const redditCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('reddit')
    .setDescription('The Next Epoch on Reddit: r/TheNextEpoch')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s.setName('info').setDescription('Subreddit, wiki, weekly discussions and statistics'),
    )
    .addSubcommand((s) => s.setName('latest').setDescription('Recent posts in r/TheNextEpoch'))
    .addSubcommand((s) => s.setName('stats').setDescription('Community statistics with their sources'))
    .addSubcommand((s) => s.setName('schedule').setDescription('The weekly discussion schedule'))
    .toJSON(),
  async execute(ctx, i) {
    const gid = i.guildId;
    const sub = i.options.getSubcommand();
    const inf = info(ctx, gid);
    if (sub === 'schedule') return i.reply(eph(redditSchedule(inf)) as never);
    if (sub === 'latest')
      return i.reply(
        eph(
          redditLatest(
            inf.subreddit,
            ctx.community.reddit.latest(gid, 5),
            ['healthy', 'awaiting-heartbeat', 'degraded'].includes(inf.state),
          ),
        ) as never,
      );
    if (sub === 'stats') {
      const hub = ctx.community;
      const posts7d =
        ctx.db.get<{ n: number }>(
          'SELECT COUNT(*) AS n FROM reddit_posts WHERE guild_id = ? AND created_at >= ?',
          [gid, Date.now() - 7 * 86_400_000],
        )?.n ?? 0;
      return i.reply(
        eph(
          redditStats(inf, {
            weekAgo: hub.reddit.metricWeekAgo(gid, 'reddit', 'subscribers'),
            posts7d,
            lastHeartbeat: hub.reddit.bridgeHealth(gid, true).lastContact,
          }),
        ) as never,
      );
    }
    return i.reply(eph(redditInfo(inf)) as never);
  },
};

// ── /reddit-admin ────────────────────────────────────────────────────────────

const channelChoices = CATEGORIES.flatMap((c) => c.channels)
  .filter((c) => c.kind === 'text')
  .slice(0, 25)
  .map((c) => ({ name: c.name, value: c.key }));

const list = (v: string | null) =>
  v === null
    ? undefined
    : v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);

export const redditAdminCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('reddit-admin')
    .setDescription('[Admin] EPOCH Bridge (r/TheNextEpoch) integration')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) => s.setName('status').setDescription('Integration state, heartbeat and event counts'))
    .addSubcommand((s) =>
      s
        .setName('configure')
        .setDescription('Integration settings')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Accept events from EPOCH Bridge'))
        .addBooleanOption((o) =>
          o.setName('publishing').setDescription('Allow approved drafts to target Reddit'),
        )
        .addStringOption((o) =>
          o
            .setName('feed-channel')
            .setDescription('Channel for new-post notifications')
            .setAutocomplete(false)
            .addChoices(...channelChoices),
        )
        .addStringOption((o) =>
          o
            .setName('flairs')
            .setDescription('Only these flairs (comma-separated; "none" = all)')
            .setMaxLength(500),
        )
        .addStringOption((o) =>
          o.setName('ignore').setDescription('Ignored accounts (comma-separated)').setMaxLength(500),
        )
        .addIntegerOption((o) =>
          o
            .setName('min-interval')
            .setDescription('Seconds between notifications')
            .setMinValue(0)
            .setMaxValue(3600),
        )
        .addStringOption((o) =>
          o
            .setName('breakthrough-flair')
            .setDescription('Existing flair for research posts ("none" to clear)')
            .setMaxLength(64),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('notifications')
        .setDescription('Which Reddit events produce notifications')
        .addBooleanOption((o) => o.setName('posts').setDescription('New posts (default on)'))
        .addBooleanOption((o) =>
          o.setName('comments').setDescription('New comments (default off — can be noisy)'),
        )
        .addBooleanOption((o) =>
          o.setName('removals').setDescription('Take notifications down when a post is removed'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('test')
        .setDescription('Verify the signing secret and preview a notification (nothing is posted)'),
    )
    .addSubcommand((s) =>
      s
        .setName('diagnostics')
        .setDescription('Recent event receipts and rejections (no payloads)')
        .addStringOption((o) =>
          o
            .setName('filter')
            .setDescription('Only these receipts')
            .addChoices(
              { name: 'pending', value: 'pending' },
              { name: 'processed', value: 'processed' },
              { name: 'ignored (incl. duplicates)', value: 'ignored' },
              { name: 'rejected', value: 'rejected' },
              { name: 'failed', value: 'failed' },
            ),
        ),
    )
    .addSubcommand((s) =>
      s.setName('refresh').setDescription('Read Bridge events that arrived while EPOCH was offline'),
    )
    .addSubcommand((s) =>
      s
        .setName('draft')
        .setDescription('Create a Reddit publication draft for approval')
        .addStringOption((o) =>
          o.setName('title').setDescription('Post title').setRequired(true).setMaxLength(300),
        )
        .addStringOption((o) =>
          o.setName('body').setDescription('Post text (Markdown)').setRequired(true).setMaxLength(3000),
        )
        .addStringOption((o) => o.setName('flair').setDescription('Existing post flair').setMaxLength(64)),
    )
    .toJSON(),
  async execute(ctx, i) {
    const gid = i.guildId;
    const hub = ctx.community;
    const sub = i.options.getSubcommand();
    const o = i.options;
    if (sub === 'configure' || sub === 'notifications') {
      const changes: string[] = [];
      ctx.settings.update(gid, (s) => {
        const r = s.community.reddit;
        const set = <T>(name: string, v: T | null | undefined, apply: (v: T) => void) => {
          if (v === null || v === undefined) return;
          apply(v);
          changes.push(name);
        };
        set('enabled', o.getBoolean('enabled'), (v) => (r.enabled = v));
        set('publishing', o.getBoolean('publishing'), (v) => (r.publishing = v));
        set('posts', o.getBoolean('posts'), (v) => (r.events.posts = v));
        set('comments', o.getBoolean('comments'), (v) => (r.events.comments = v));
        set('removals', o.getBoolean('removals'), (v) => (r.events.removals = v));
        set('feed-channel', o.getString('feed-channel'), (v) => (r.feedChannel = v));
        set('flairs', list(o.getString('flairs')), (v) => {
          r.flairs = v.length === 1 && v[0]!.toLowerCase() === 'none' ? [] : v.slice(0, 50);
        });
        set('ignore', list(o.getString('ignore')), (v) => {
          r.ignoredAuthors = v.map((x) => x.replace(/^u\//i, '')).slice(0, 100);
        });
        set('min-interval', o.getInteger('min-interval'), (v) => (r.minIntervalSeconds = v));
        set('breakthrough-flair', o.getString('breakthrough-flair'), (v) => {
          r.breakthroughFlair = v.toLowerCase() === 'none' ? null : sanitizeInline(v);
        });
      });
      if (changes.length) audit(ctx, gid, i.user.id, 'reddit.configure', { changes });
      // Turning the integration on: read Bridge messages from the last minutes right away.
      if (o.getBoolean('enabled') === true) await hub.backfillBridge(gid).catch(() => 0);
    }
    if (sub === 'refresh') {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const n = await hub.backfillBridge(gid);
      const sent = await hub.flushRedditNotifications(gid);
      return reply(
        i,
        ok(ctx, 'EPOCH Bridge refreshed', `${n} queued event(s) read · ${sent} notification(s) sent`),
      );
    }
    if (sub === 'test') return test(ctx, i);
    if (sub === 'diagnostics') {
      const filter = o.getString('filter');
      const rows = hub.reddit
        .receipts(gid, 40)
        .filter((r) => !filter || r.status === filter)
        .slice(0, 15);
      return reply(
        i,
        ok(
          ctx,
          'EPOCH Bridge diagnostics',
          rows.length
            ? rows
                .map(
                  (r) =>
                    `${relTime(r.received_at)} · \`${r.type}\` · **${r.status}**${r.reason ? ` — ${sanitizeInline(r.reason)}` : ''}${r.attempts > 1 ? ` (×${r.attempts})` : ''}`,
                )
                .join('\n')
            : 'No events received yet.',
        ),
      );
    }
    if (sub === 'draft') {
      const r = await hub.publishing.create(gid, {
        sourceKind: 'manual',
        title: o.getString('title', true),
        body: sanitizeInline(o.getString('body', true)),
        targets: ['reddit'],
        variants: o.getString('flair') ? { reddit: { flair: o.getString('flair')! } } : {},
        createdBy: i.user.id,
      });
      if ('error' in r)
        return replyError(
          ctx,
          i,
          r.error === 'none'
            ? `Reddit publishing is not available: ${hub.adapters.reddit.explain(gid)}`
            : r.error === 'invalid'
              ? r.problems.join('\n')
              : 'That draft already exists.',
        );
      audit(ctx, gid, i.user.id, 'reddit.draft', { draft: r.draft.id });
      return reply(i, ok(ctx, `Draft #${r.draft.id} created`, 'Review and approve it in the staff channel.'));
    }
    // status (also the reply for configure/notifications)
    const c = ctx.settings.get(gid).community.reddit;
    const feed = ctx.store.channelId(gid, c.feedChannel);
    const h = hub.reddit.bridgeHealth(gid, c.enabled, { feedChannel: !!feed });
    const t = (ms: number | null) => (ms ? relTime(ms) : 'never');
    const subs = hub.reddit.latestMetric(gid, 'reddit', 'subscribers');
    const secrets = secretsFromEnv().length;
    const signing = hub.reddit.signingKey(gid);
    const e = ok(ctx, sub === 'status' ? 'EPOCH Bridge' : 'EPOCH Bridge settings updated');
    field(e, 'Connection', `**${h.state}** — ${sanitizeInline(h.detail)}`);
    field(
      e,
      'Contact',
      [
        `Last heartbeat: ${t(h.lastHeartbeat)} · expected every ${HEARTBEAT_INTERVAL_MS / 60_000} min`,
        `Last authenticated event: ${t(h.lastEvent)}`,
        `Last publishing acknowledgment: ${t(h.lastReceipt)}`,
        `First contact: ${t(h.firstContact)}${h.appVersion ? ` · ${sanitizeInline(h.appVersion)}` : ''}`,
        `Members: ${subs ? `**${subs.value.toLocaleString('en-US')}** (${relTime(subs.observed_at)})` : 'not reported yet'}`,
      ].join('\n'),
    );
    field(
      e,
      'Configuration',
      [
        `Integration: ${c.enabled ? 'on' : 'off'} · r/${c.subreddit} only`,
        `Signing: ${secrets ? `${secrets} secret(s) active${secrets > 1 ? ' (rotation in progress)' : ''}` : '**not configured**'}${signing ? ` · Bridge signs with the **${signing.key}** secret (${relTime(signing.at)})` : ''}${secrets > 1 && signing?.key === 'current' ? ' — safe to remove REDDIT_BRIDGE_SECRET_PREVIOUS' : secrets > 1 && signing?.key === 'previous' ? ' — set the new secret in Devvit before removing the previous one' : ''}`,
        `Ingest: #${c.ingestChannel}${ctx.store.channelId(gid, c.ingestChannel) ? '' : ' (**missing**)'} · feed: #${c.feedChannel}${feed ? '' : ' (**missing** — `/setup update enable:reddit-feed`)'}`,
        `Publishing: ${c.publishing ? 'allowed' : 'off'} · ${hub.adapters.reddit.explain(gid)}`,
      ].join('\n'),
    );
    field(
      e,
      'Notifications',
      `posts ${c.events.posts ? 'on' : 'off'} · comments ${c.events.comments ? 'on' : 'off'} · removals ${c.events.removals ? 'on' : 'off'} · min interval ${c.minIntervalSeconds}s\nflairs: ${c.flairs.length ? c.flairs.map(sanitizeInline).join(', ') : 'all'} · ignored: ${c.ignoredAuthors.map(sanitizeInline).join(', ') || 'none'} · queued: ${hub.reddit.pendingNotifications(gid).length}`,
    );
    const k = h.counts24h;
    field(
      e,
      'Events (24 h)',
      `pending ${k.pending} · processed ${k.processed} · ignored ${k.ignored} · duplicates ${k.duplicates} · rejected ${k.rejected} · failed ${k.failed}${h.lastRejection ? `\nLast rejection: ${sanitizeInline(h.lastRejection.reason)} ${relTime(h.lastRejection.at)}` : ''}`,
    );
    return reply(i, e);
  },
};

/** Round-trips a synthetic event through the real verifier with the configured secret; posts nothing. */
async function test(ctx: AppContext, i: I) {
  const gid = i.guildId;
  const c = ctx.settings.get(gid).community.reddit;
  const secret = secretsFromEnv()[0];
  if (!secret) return replyError(ctx, i, 'REDDIT_BRIDGE_SECRET is not configured on the server.');
  const now = Date.now();
  const env = await seal(
    EVENT_PREFIX,
    secret,
    {
      v: 1,
      id: `test.event:${now}`,
      type: 'reddit.bridge.heartbeat',
      subreddit: { id: 't5_test', name: c.subreddit },
      object: null,
      ts: now,
      data: { appVersion: 'self-test', publishing: 'n/a' },
    },
    now,
  );
  const r = await ctx.community.reddit.ingest(gid, env, { ...c, enabled: true });
  ctx.db.run('DELETE FROM reddit_events WHERE guild_id = ? AND event_id = ?', [gid, `test.event:${now}`]);
  const sample = postNotification({
    subreddit: c.subreddit,
    title: 'Example: a new discussion in the subreddit',
    author: 'example_user',
    flair: c.flairs[0] ?? 'Discussion',
    preview: 'This is how a new post will appear in Discord. Removed or spam-filtered posts are never shown.',
    url: `https://www.reddit.com/r/${c.subreddit}/`,
    createdAt: now,
    thumbnail: null,
    spoiler: false,
    nsfw: false,
  });
  return i.reply({
    content: `Signature round-trip: **${r.status === 'queued' ? 'ok' : `failed (${r.reason})`}**. Preview of a notification (not posted):`,
    embeds: sample.embeds,
    components: sample.components,
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  } as never);
}
