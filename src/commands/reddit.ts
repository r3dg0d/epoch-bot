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
import { secretsFromEnv } from '../reddit/service.js';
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
    state: hub.reddit.bridgeState(gid, c.enabled).state,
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
        eph(redditLatest(inf.subreddit, ctx.community.reddit.latest(gid, 5), inf.state === 'ok')) as never,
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
            lastHeartbeat: hub.reddit.getState(gid, 'reddit')?.last_ok_at ?? null,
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
    .addSubcommand((s) => s.setName('diagnostics').setDescription('Recent event receipts and rejections'))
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
      const rows = hub.reddit.receipts(gid, 15);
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
    const st = hub.reddit.bridgeState(gid, c.enabled);
    const counts = hub.reddit.counts(gid, Date.now() - 7 * 86_400_000);
    const e = ok(ctx, sub === 'status' ? 'EPOCH Bridge' : 'EPOCH Bridge settings updated');
    field(
      e,
      'State',
      [
        `**${st.state}** — ${sanitizeInline(st.detail)}`,
        `Signing secret: ${secretsFromEnv().length ? `configured (${secretsFromEnv().length} active)` : 'not configured'}`,
        `Publishing: ${c.publishing ? 'allowed' : 'off'} · ${hub.adapters.reddit.explain(gid)}`,
      ].join('\n'),
    );
    field(
      e,
      'Notifications',
      `posts ${c.events.posts ? 'on' : 'off'} · comments ${c.events.comments ? 'on' : 'off'} · removals ${c.events.removals ? 'on' : 'off'}\n→ #${c.feedChannel}${ctx.store.channelId(gid, c.feedChannel) ? '' : ' (**channel does not exist** — `/setup update enable:reddit-feed`)'} · min interval ${c.minIntervalSeconds}s\nflairs: ${c.flairs.length ? c.flairs.join(', ') : 'all'} · ignored: ${c.ignoredAuthors.join(', ') || 'none'}`,
    );
    field(e, 'Events (7 days)', counts.length ? counts.map((x) => `${x.status} ${x.n}`).join(' · ') : 'none');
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
  ctx.db.run("DELETE FROM reddit_events WHERE event_id LIKE 'test.event:%'");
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
    content: `Signature round-trip: **${r.status === 'processed' ? 'ok' : `failed (${r.reason})`}**. Preview of a notification (not posted):`,
    embeds: sample.embeds,
    components: sample.components,
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  } as never);
}
