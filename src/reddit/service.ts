/**
 * EPOCH Core side of the Reddit integration. EPOCH Bridge (a Devvit app inside r/TheNextEpoch) posts
 * signed events through a Discord webhook into a private staff channel; this service verifies them,
 * deduplicates, queues validated events until they finish, and turns new posts into notifications.
 *
 * Reddit content is untrusted: it is escaped for display, never executed, never sent to a language
 * model (Devvit rules forbid using Reddit data to train models, and free remote models may train on input).
 */
import { createHash } from 'node:crypto';
import type { Database } from '../database/db.js';
import {
  EVENT_PREFIX,
  EVENT_WINDOW_MS,
  MAX_ENVELOPE,
  open,
  validateEvent,
  type BridgeEvent,
} from './protocol.js';

export type IntegrationState =
  'disabled' | 'not-configured' | 'not-installed' | 'awaiting-authorization' | 'ok' | 'error' | 'stale';

export interface RedditConfig {
  enabled: boolean;
  subreddit: string;
  events: { posts: boolean; comments: boolean; removals: boolean };
  flairs: string[];
  ignoredAuthors: string[];
  minIntervalSeconds: number;
}

export type IngestOutcome =
  | { status: 'queued'; event: BridgeEvent }
  | { status: 'ignored'; reason: string; event?: BridgeEvent }
  | { status: 'rejected'; reason: string };

export interface CachedPost {
  post_id: string;
  title: string;
  author: string | null;
  flair: string | null;
  permalink: string;
  created_at: number;
  removed: number;
  notify_channel_id: string | null;
  notify_message_id: string | null;
  notify_attempts: number;
  next_notify_at: number | null;
}

/** EPOCH Bridge sends a heartbeat every 30 minutes (plus one on install/upgrade and with late events). */
export const HEARTBEAT_INTERVAL_MS = 30 * 60_000;
/** One missed beat is tolerated: healthy while the last heartbeat is younger than interval + grace. */
export const HEARTBEAT_GRACE_MS = 15 * 60_000;
/** No signed contact at all for this long = offline (kept as HEARTBEAT_STALE_MS for compatibility). */
export const HEARTBEAT_STALE_MS = 2 * 3_600_000;
export const OFFLINE_MS = HEARTBEAT_STALE_MS;
/** Bridge messages waiting in the ingest channel longer than this are discarded, not processed. */
export const MAX_BACKLOG_MS = 7 * 86_400_000;

export type BridgeHealthState =
  | 'disabled'
  | 'config-error'
  | 'awaiting-first-contact'
  | 'awaiting-heartbeat'
  | 'healthy'
  | 'degraded'
  | 'offline';

export interface BridgeHealth {
  state: BridgeHealthState;
  detail: string;
  lastHeartbeat: number | null;
  lastEvent: number | null;
  lastReceipt: number | null;
  firstContact: number | null;
  lastContact: number | null;
  counts24h: {
    pending: number;
    processed: number;
    ignored: number;
    duplicates: number;
    rejected: number;
    failed: number;
  };
  lastRejection: { reason: string; at: number } | null;
  appVersion: string | null;
}

export function secretsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return [env.REDDIT_BRIDGE_SECRET, env.REDDIT_BRIDGE_SECRET_PREVIOUS].filter(
    (s): s is string => typeof s === 'string' && s.length >= 32,
  );
}

/**
 * Only links into the configured subreddit's comment pages are accepted: a post
 * (`/r/<sub>/comments/<id>/<slug>/`) or one comment in it (`…/<slug>/<commentId>/`).
 */
export function safePermalink(permalink: string, subreddit: string): string | null {
  if (!/^[A-Za-z0-9_]{2,21}$/.test(subreddit)) return null;
  const re = new RegExp(
    `^/r/${subreddit}/comments/[a-z0-9]{1,16}/[A-Za-z0-9_%-]{0,120}/(?:[a-z0-9]{1,16}/?)?$`,
    'i',
  );
  return re.test(permalink) ? `https://www.reddit.com${permalink}` : null;
}

/** Retry schedule for a notification Discord did not accept: 1, 2, 4 … 60 minutes, at most 8 tries. */
export const MAX_NOTIFY_ATTEMPTS = 8;
export const notifyBackoffMs = (attempts: number) => Math.min(60, 2 ** Math.max(0, attempts - 1)) * 60_000;

export class RedditService {
  constructor(
    private readonly db: Database,
    private readonly secrets: () => string[] = () => secretsFromEnv(),
    private readonly clock: () => number = Date.now,
  ) {}

  /**
   * Verify, validate and de-duplicate one envelope. Side effects beyond the receipt are the caller's.
   *
   * `postedAt` is when Discord received the webhook message (its snowflake timestamp, set by Discord and not
   * forgeable by the sender). The replay window is checked against it, so messages delivered while EPOCH was
   * offline (host asleep, restart, network loss) are still valid when read later, while an old envelope
   * re-posted now still fails. Messages older than MAX_BACKLOG_MS are not processed.
   */
  async ingest(
    guildId: string,
    envelope: string,
    cfg: RedditConfig,
    opts: { postedAt?: number } = {},
  ): Promise<IngestOutcome> {
    const now = this.clock();
    if (opts.postedAt !== undefined && now - opts.postedAt > MAX_BACKLOG_MS)
      return this.reject(guildId, envelope, 'backlog too old');
    const opened = await open(EVENT_PREFIX, envelope, this.secrets(), {
      now: opts.postedAt !== undefined ? Math.min(now, opts.postedAt) : now,
      windowMs: EVENT_WINDOW_MS,
      maxLength: MAX_ENVELOPE,
    });
    if (!opened.ok) return this.reject(guildId, envelope, opened.reason);
    const v = validateEvent(opened.value);
    if (!v.ok) return this.reject(guildId, envelope, `schema: ${v.reason}`);
    const ev = v.event;
    if (ev.subreddit.name.toLowerCase() !== cfg.subreddit.toLowerCase())
      return this.reject(guildId, envelope, `wrong subreddit r/${ev.subreddit.name}`);
    return this.db.tx(() => {
      const fresh =
        this.db.run(
          `INSERT OR IGNORE INTO reddit_events (event_id, guild_id, type, object_id, status, event_ts, received_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
          [ev.id, guildId, ev.type, ev.object, ev.ts, now],
        ).changes > 0;
      if (!fresh) {
        this.db.run('UPDATE reddit_events SET attempts = attempts + 1 WHERE guild_id = ? AND event_id = ?', [
          guildId,
          ev.id,
        ]);
        return { status: 'ignored', reason: 'duplicate', event: ev };
      }
      this.db.run(
        `INSERT INTO integration_state (guild_id, platform, state, detail, updated_at) VALUES (?, 'reddit-signing', 'ok', ?, ?)
         ON CONFLICT (guild_id, platform) DO UPDATE SET detail = excluded.detail, updated_at = excluded.updated_at`,
        [guildId, opened.keyIndex === 0 ? 'current' : 'previous', now],
      );
      const why = !cfg.enabled ? 'integration disabled' : this.filter(ev, cfg);
      if (why) {
        this.mark(guildId, ev.id, 'ignored', why);
        return { status: 'ignored', reason: why, event: ev };
      }
      this.db.run(
        'INSERT INTO reddit_event_inbox (guild_id, event_id, payload, available_at) VALUES (?, ?, ?, ?)',
        [guildId, ev.id, JSON.stringify(ev), now],
      );
      return { status: 'queued', event: ev };
    });
  }

  dueEvents(guildId: string, limit = 25): string[] {
    return this.db
      .all<{ event_id: string }>(
        'SELECT event_id FROM reddit_event_inbox WHERE guild_id = ? AND available_at <= ? ORDER BY available_at, rowid LIMIT ?',
        [guildId, this.clock(), limit],
      )
      .map((row) => row.event_id);
  }

  queuedEvent(guildId: string, eventId: string): BridgeEvent | undefined {
    const row = this.db.get<{ payload: string }>(
      'SELECT payload FROM reddit_event_inbox WHERE guild_id = ? AND event_id = ? AND available_at <= ?',
      [guildId, eventId, this.clock()],
    );
    return row ? (JSON.parse(row.payload) as BridgeEvent) : undefined;
  }

  finishEvent(
    guildId: string,
    eventId: string,
    status: 'processed' | 'ignored' | 'failed',
    reason?: string,
  ): void {
    this.db.tx(() => {
      this.db.run(
        `UPDATE reddit_events SET status = ?, reason = COALESCE(?, reason) WHERE guild_id = ? AND event_id = ?`,
        [status, reason, guildId, eventId],
      );
      this.db.run('DELETE FROM reddit_event_inbox WHERE guild_id = ? AND event_id = ?', [guildId, eventId]);
    });
  }

  retryEvent(guildId: string, eventId: string): void {
    this.db.tx(() => {
      const attempts = this.db.get<{ failures: number }>(
        'SELECT failures FROM reddit_event_inbox WHERE guild_id = ? AND event_id = ?',
        [guildId, eventId],
      );
      if (!attempts) return;
      const failures = attempts.failures + 1;
      if (failures >= 8) {
        this.finishEvent(guildId, eventId, 'failed', 'event application exhausted its retries');
        return;
      }
      this.db.run(
        'UPDATE reddit_event_inbox SET failures = ?, available_at = ? WHERE guild_id = ? AND event_id = ?',
        [failures, this.clock() + notifyBackoffMs(failures), guildId, eventId],
      );
    });
  }

  backfillCursor(guildId: string, channelId: string): string | undefined {
    return this.db.get<{ message_id: string }>(
      'SELECT message_id FROM reddit_backfill_cursors WHERE guild_id = ? AND channel_id = ?',
      [guildId, channelId],
    )?.message_id;
  }

  advanceBackfillCursor(guildId: string, channelId: string, messageId: string): void {
    this.db.run(
      `INSERT INTO reddit_backfill_cursors (guild_id, channel_id, message_id) VALUES (?, ?, ?)
       ON CONFLICT (guild_id, channel_id) DO UPDATE SET message_id = excluded.message_id
       WHERE CAST(excluded.message_id AS INTEGER) > CAST(reddit_backfill_cursors.message_id AS INTEGER)`,
      [guildId, channelId, messageId],
    );
  }

  private reject(guildId: string, envelope: string, reason: string): IngestOutcome {
    // The receipt keeps only a hash of the rejected content, never the content itself.
    const id = `rejected:${createHash('sha256').update(envelope).digest('hex').slice(0, 32)}`;
    this.db.run(
      `INSERT INTO reddit_events (event_id, guild_id, type, status, reason, received_at) VALUES (?, ?, 'invalid', 'rejected', ?, ?)
       ON CONFLICT (guild_id, event_id) DO UPDATE SET attempts = attempts + 1`,
      [id, guildId, reason, this.clock()],
    );
    return { status: 'rejected', reason };
  }

  mark(
    guildId: string,
    eventId: string,
    status: 'processed' | 'ignored' | 'failed',
    reason: string | null = null,
  ): void {
    this.db.run('UPDATE reddit_events SET status = ?, reason = ? WHERE guild_id = ? AND event_id = ?', [
      status,
      reason,
      guildId,
      eventId,
    ]);
  }

  /** Why an event should not produce a notification (null = notify). */
  filter(ev: BridgeEvent, cfg: RedditConfig): string | null {
    const author = typeof ev.data.author === 'string' ? ev.data.author.toLowerCase() : null;
    switch (ev.type) {
      case 'reddit.post.created': {
        if (!cfg.events.posts) return 'post notifications are off';
        if (author && cfg.ignoredAuthors.some((a) => a.toLowerCase() === author)) return 'ignored author';
        const flair = typeof ev.data.flair === 'string' ? ev.data.flair : null;
        if (cfg.flairs.length && !(flair && cfg.flairs.some((f) => f.toLowerCase() === flair.toLowerCase())))
          return 'flair not selected';
        return null;
      }
      case 'reddit.comment.created':
        if (!cfg.events.comments) return 'comment notifications are off';
        if (author && cfg.ignoredAuthors.some((a) => a.toLowerCase() === author)) return 'ignored author';
        return null;
      case 'reddit.post.removed':
        return cfg.events.removals ? null : 'removal handling is off';
      default:
        return null;
    }
  }

  // ── posts cache and notification queue ────────────────────────────────────────

  cachePost(guildId: string, ev: BridgeEvent, subreddit: string): CachedPost | null {
    const link = safePermalink(String(ev.data.permalink), subreddit);
    if (!link || !ev.object) return null;
    this.db.run(
      `INSERT INTO reddit_posts (guild_id, post_id, title, author, flair, permalink, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, post_id) DO UPDATE SET title = excluded.title, flair = excluded.flair, updated_at = excluded.updated_at`,
      [
        guildId,
        ev.object,
        String(ev.data.title).slice(0, 300),
        typeof ev.data.author === 'string' ? ev.data.author.slice(0, 32) : null,
        typeof ev.data.flair === 'string' ? ev.data.flair.slice(0, 64) : null,
        String(ev.data.permalink),
        typeof ev.data.createdAt === 'number' ? ev.data.createdAt : ev.ts,
        this.clock(),
      ],
    );
    return this.post(guildId, ev.object)!;
  }

  post(guildId: string, postId: string): CachedPost | undefined {
    return this.db.get<CachedPost>('SELECT * FROM reddit_posts WHERE guild_id = ? AND post_id = ?', [
      guildId,
      postId,
    ]);
  }

  latest(guildId: string, limit = 5): CachedPost[] {
    return this.db.all<CachedPost>(
      'SELECT * FROM reddit_posts WHERE guild_id = ? AND removed = 0 ORDER BY created_at DESC LIMIT ?',
      [guildId, limit],
    );
  }

  /** Mark removed; returns the notification to take down, if there was one. */
  markRemoved(guildId: string, postId: string): { channelId: string; messageId: string } | null {
    const p = this.post(guildId, postId);
    // A removal can arrive before the creation (events are not ordered): keep a tombstone so the post is
    // never announced later.
    this.db.run(
      `INSERT INTO reddit_posts (guild_id, post_id, title, permalink, created_at, removed, updated_at) VALUES (?, ?, '', '', ?, 1, ?)
       ON CONFLICT (guild_id, post_id) DO UPDATE SET removed = 1, updated_at = excluded.updated_at`,
      [guildId, postId, this.clock(), this.clock()],
    );
    return p?.notify_channel_id && p.notify_message_id
      ? { channelId: p.notify_channel_id, messageId: p.notify_message_id }
      : null;
  }

  setNotified(guildId: string, postId: string, channelId: string, messageId: string): void {
    this.db.run(
      'UPDATE reddit_posts SET notify_channel_id = ?, notify_message_id = ?, updated_at = ? WHERE guild_id = ? AND post_id = ?',
      [channelId, messageId, this.clock(), guildId, postId],
    );
  }

  lastNotifiedAt(guildId: string): number {
    return (
      this.db.get<{ t: number | null }>(
        'SELECT MAX(updated_at) AS t FROM reddit_posts WHERE guild_id = ? AND notify_message_id IS NOT NULL',
        [guildId],
      )?.t ?? 0
    );
  }

  /** Posts waiting for a notification (oldest first), within the last day. */
  pendingNotifications(guildId: string): CachedPost[] {
    return this.db.all<CachedPost>(
      `SELECT p.* FROM reddit_posts p JOIN reddit_events e ON e.guild_id = p.guild_id AND e.event_id = 'post.created:' || p.post_id
       WHERE p.guild_id = ? AND p.removed = 0 AND p.notify_message_id IS NULL AND e.status IN ('processed', 'failed')
         AND p.created_at > ? AND p.notify_attempts < ? AND (p.next_notify_at IS NULL OR p.next_notify_at <= ?)
       ORDER BY p.created_at ASC LIMIT 10`,
      [guildId, this.clock() - 24 * 3_600_000, MAX_NOTIFY_ATTEMPTS, this.clock()],
    );
  }

  /** Discord did not accept the notification: back off before the next attempt (bounded). */
  notifyFailed(guildId: string, postId: string): number {
    this.db.run(
      'UPDATE reddit_posts SET notify_attempts = notify_attempts + 1, next_notify_at = ?, updated_at = ? WHERE guild_id = ? AND post_id = ?',
      [
        this.clock() + notifyBackoffMs((this.post(guildId, postId)?.notify_attempts ?? 0) + 1),
        this.clock(),
        guildId,
        postId,
      ],
    );
    return this.post(guildId, postId)?.notify_attempts ?? 0;
  }

  // ── comments (opt-in) ─────────────────────────────────────────────────────────

  /** Record a comment; an unsent, unremoved comment is eligible for delivery. */
  recordComment(guildId: string, commentId: string, postId: string): boolean {
    this.db.run(
      'INSERT OR IGNORE INTO reddit_comments (guild_id, comment_id, post_id, created_at) VALUES (?, ?, ?, ?)',
      [guildId, commentId, postId, this.clock()],
    );
    return !!this.db.get(
      'SELECT 1 FROM reddit_comments WHERE guild_id = ? AND comment_id = ? AND removed = 0 AND notify_message_id IS NULL',
      [guildId, commentId],
    );
  }

  setCommentNotified(guildId: string, commentId: string, channelId: string, messageId: string): void {
    this.db.run(
      'UPDATE reddit_comments SET notify_channel_id = ?, notify_message_id = ? WHERE guild_id = ? AND comment_id = ?',
      [channelId, messageId, guildId, commentId],
    );
  }

  commentRemoved(
    guildId: string,
    commentId: string,
    postId: string | null,
  ): { channelId: string; messageId: string } | null {
    const c = this.db.get<{ notify_channel_id: string | null; notify_message_id: string | null }>(
      'SELECT notify_channel_id, notify_message_id FROM reddit_comments WHERE guild_id = ? AND comment_id = ?',
      [guildId, commentId],
    );
    this.db.run(
      `INSERT INTO reddit_comments (guild_id, comment_id, post_id, removed, created_at) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT (guild_id, comment_id) DO UPDATE SET removed = 1`,
      [guildId, commentId, postId ?? '', this.clock()],
    );
    return c?.notify_channel_id && c.notify_message_id
      ? { channelId: c.notify_channel_id, messageId: c.notify_message_id }
      : null;
  }

  commentNotificationsSince(guildId: string, sinceMs: number): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM reddit_comments WHERE guild_id = ? AND notify_message_id IS NOT NULL AND created_at >= ?',
        [guildId, sinceMs],
      )?.n ?? 0
    );
  }

  // ── metrics and health ────────────────────────────────────────────────────────

  recordMetric(guildId: string, platform: string, metric: string, value: number, source: string): void {
    this.db.run(
      'INSERT INTO platform_metrics (guild_id, platform, metric, value, source, observed_at) VALUES (?, ?, ?, ?, ?, ?)',
      [guildId, platform, metric, value, source, this.clock()],
    );
  }

  recordBridgeSnapshot(guildId: string, value: number, observedAt: number): void {
    this.db.run(
      `INSERT INTO platform_metrics (guild_id, platform, metric, value, source, observed_at)
       SELECT ?, 'reddit', 'subscribers', ?, 'epoch-bridge', ?
       WHERE NOT EXISTS (SELECT 1 FROM platform_metrics WHERE guild_id = ? AND platform = 'reddit'
         AND metric = 'subscribers' AND source = 'epoch-bridge' AND observed_at = ?)`,
      [guildId, value, observedAt, guildId, observedAt],
    );
  }

  latestMetric(
    guildId: string,
    platform: string,
    metric: string,
  ): { value: number; source: string; observed_at: number } | undefined {
    return this.db.get(
      'SELECT value, source, observed_at FROM platform_metrics WHERE guild_id = ? AND platform = ? AND metric = ? ORDER BY observed_at DESC LIMIT 1',
      [guildId, platform, metric],
    );
  }

  /** The value one week before the latest observation (null if no history that old). */
  metricWeekAgo(guildId: string, platform: string, metric: string): number | null {
    return (
      this.db.get<{ value: number }>(
        'SELECT value FROM platform_metrics WHERE guild_id = ? AND platform = ? AND metric = ? AND observed_at <= ? ORDER BY observed_at DESC LIMIT 1',
        [guildId, platform, metric, this.clock() - 7 * 86_400_000],
      )?.value ?? null
    );
  }

  setState(guildId: string, platform: string, state: IntegrationState, detail: string | null): void {
    const t = this.clock();
    this.db.run(
      `INSERT INTO integration_state (guild_id, platform, state, detail, last_ok_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, platform) DO UPDATE SET state = excluded.state, detail = excluded.detail,
         last_ok_at = COALESCE(excluded.last_ok_at, integration_state.last_ok_at), updated_at = excluded.updated_at`,
      [guildId, platform, state, detail, state === 'ok' ? t : null, t],
    );
  }

  getState(
    guildId: string,
    platform: string,
  ):
    | { state: IntegrationState; detail: string | null; last_ok_at: number | null; updated_at: number }
    | undefined {
    return this.db.get(
      'SELECT state, detail, last_ok_at, updated_at FROM integration_state WHERE guild_id = ? AND platform = ?',
      [guildId, platform],
    );
  }

  /**
   * The Bridge's real connection state, from signed traffic actually received (any authenticated event is
   * evidence of connectivity — the first heartbeat is not required to call it connected):
   *
   *   disabled → config-error → awaiting-first-contact → awaiting-heartbeat → healthy / degraded / offline
   */
  bridgeHealth(guildId: string, enabled: boolean, opts: { feedChannel?: boolean } = {}): BridgeHealth {
    const now = this.clock();
    const max = (where: string) =>
      this.db.get<{ t: number | null }>(
        `SELECT MAX(received_at) AS t FROM reddit_events WHERE guild_id = ? AND status != 'rejected' AND ${where}`,
        [guildId],
      )?.t ?? null;
    const lastHeartbeat = max("type = 'reddit.bridge.heartbeat'");
    const lastEvent = max("type NOT IN ('reddit.bridge.heartbeat', 'reddit.community.snapshot')");
    const lastReceipt = max("type IN ('reddit.publication.receipt', 'reddit.publication.failed')");
    const lastSnapshot = max("type = 'reddit.community.snapshot'");
    const firstContact =
      this.db.get<{ t: number | null }>(
        "SELECT MIN(received_at) AS t FROM reddit_events WHERE guild_id = ? AND status != 'rejected'",
        [guildId],
      )?.t ?? null;
    const contacts = [lastHeartbeat, lastEvent, lastSnapshot].filter((x): x is number => x !== null);
    const lastContact = contacts.length ? Math.max(...contacts) : null;
    const rows = this.db.all<{ status: string; n: number; dup: number }>(
      'SELECT status, COUNT(*) AS n, SUM(attempts - 1) AS dup FROM reddit_events WHERE guild_id = ? AND received_at >= ? GROUP BY status',
      [guildId, now - 86_400_000],
    );
    const n = (st: string) => rows.find((r) => r.status === st)?.n ?? 0;
    const counts24h = {
      pending: n('pending'),
      processed: n('processed'),
      ignored: n('ignored'),
      duplicates: rows.reduce((a, r) => a + (r.status === 'rejected' ? 0 : (r.dup ?? 0)), 0),
      rejected: n('rejected'),
      failed: n('failed'),
    };
    const rej = this.db.get<{ reason: string | null; received_at: number }>(
      "SELECT reason, received_at FROM reddit_events WHERE guild_id = ? AND status = 'rejected' ORDER BY received_at DESC LIMIT 1",
      [guildId],
    );
    const lastRejection = rej ? { reason: rej.reason ?? 'unknown', at: rej.received_at } : null;
    const appVersion = this.getState(guildId, 'reddit')?.detail ?? null;
    const base = {
      lastHeartbeat,
      lastEvent,
      lastReceipt,
      firstContact,
      lastContact,
      counts24h,
      lastRejection,
      appVersion,
    };
    const mins = (ms: number) => `${Math.round(ms / 60_000)} min`;

    if (!enabled) return { ...base, state: 'disabled', detail: 'Reddit integration is turned off.' };
    if (!this.secrets().length)
      return { ...base, state: 'config-error', detail: 'REDDIT_BRIDGE_SECRET is not set on the server.' };
    const signatureFailures = this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM reddit_events WHERE guild_id = ? AND status = 'rejected' AND reason = 'bad signature' AND received_at >= ?",
      [guildId, now - 86_400_000],
    )!.n;
    if (signatureFailures && (lastContact === null || (lastRejection && lastRejection.at > lastContact)))
      return {
        ...base,
        state: 'config-error',
        detail: `${signatureFailures} event(s) with a bad signature in 24 h and nothing valid since — the Bridge's signingSecret does not match REDDIT_BRIDGE_SECRET.`,
      };
    if (lastContact === null)
      return {
        ...base,
        state: 'awaiting-first-contact',
        detail:
          'Nothing received from EPOCH Bridge yet (not installed, not configured, or awaiting Reddit approval).',
      };
    const sinceContact = now - lastContact;
    if (sinceContact > OFFLINE_MS)
      return {
        ...base,
        state: 'offline',
        detail: `No signed contact for ${mins(sinceContact)} (heartbeats are expected every ${mins(HEARTBEAT_INTERVAL_MS)}).`,
      };
    if (lastHeartbeat === null) {
      const since = now - (firstContact ?? now);
      return since <= HEARTBEAT_INTERVAL_MS + HEARTBEAT_GRACE_MS
        ? {
            ...base,
            state: 'awaiting-heartbeat',
            detail: `Connected (signed events received); first heartbeat expected within ${mins(HEARTBEAT_INTERVAL_MS + HEARTBEAT_GRACE_MS - since)}.`,
          }
        : {
            ...base,
            state: 'degraded',
            detail: `Events arrive but no heartbeat in ${mins(since)} — the Bridge's scheduler may not be running (upgrade the app to send one now).`,
          };
    }
    const hbAge = now - lastHeartbeat;
    if (hbAge > HEARTBEAT_INTERVAL_MS + HEARTBEAT_GRACE_MS)
      return {
        ...base,
        state: 'degraded',
        detail: `Last heartbeat ${mins(hbAge)} ago (expected every ${mins(HEARTBEAT_INTERVAL_MS)}).`,
      };
    if (opts.feedChannel === false)
      return {
        ...base,
        state: 'degraded',
        detail: 'Connected, but the notification channel does not exist.',
      };
    if (counts24h.failed)
      return {
        ...base,
        state: 'degraded',
        detail: `Connected; ${counts24h.failed} event(s) failed to process in 24 h (see diagnostics).`,
      };
    return { ...base, state: 'healthy', detail: `Heartbeat ${mins(hbAge)} ago.` };
  }

  /** Which configured secret the Bridge's most recent valid event was signed with. */
  signingKey(guildId: string): { key: 'current' | 'previous'; at: number } | null {
    const r = this.getState(guildId, 'reddit-signing');
    return r?.detail === 'current' || r?.detail === 'previous' ? { key: r.detail, at: r.updated_at } : null;
  }

  /** Compatibility wrapper: just the state and a one-line detail. */
  bridgeState(guildId: string, enabled: boolean): { state: BridgeHealthState; detail: string } {
    const h = this.bridgeHealth(guildId, enabled);
    return { state: h.state, detail: h.detail };
  }

  receipts(guildId: string, limit = 10) {
    return this.db.all<{
      event_id: string;
      type: string;
      status: string;
      reason: string | null;
      received_at: number;
      attempts: number;
    }>(
      'SELECT event_id, type, status, reason, received_at, attempts FROM reddit_events WHERE guild_id = ? ORDER BY received_at DESC LIMIT ?',
      [guildId, limit],
    );
  }

  counts(guildId: string, sinceMs: number) {
    return this.db.all<{ status: string; n: number }>(
      'SELECT status, COUNT(*) AS n FROM reddit_events WHERE guild_id = ? AND received_at >= ? GROUP BY status',
      [guildId, sinceMs],
    );
  }

  /** Retention: receipts and cached posts older than `days` are deleted. */
  prune(days = 90): number {
    const cutoff = this.clock() - days * 86_400_000;
    return (
      this.db.run('DELETE FROM reddit_events WHERE received_at < ?', [cutoff]).changes +
      this.db.run('DELETE FROM reddit_posts WHERE created_at < ?', [cutoff]).changes +
      this.db.run('DELETE FROM reddit_comments WHERE created_at < ?', [cutoff]).changes +
      this.db.run('DELETE FROM platform_metrics WHERE observed_at < ?', [this.clock() - 400 * 86_400_000])
        .changes
    );
  }
}
