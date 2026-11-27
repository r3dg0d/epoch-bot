/**
 * EPOCH Core side of the Reddit integration. EPOCH Bridge (a Devvit app inside r/TheNextEpoch) posts
 * signed events through a Discord webhook into a private staff channel; this service verifies them,
 * de-duplicates, records receipts (never raw payloads), and turns new posts into notifications.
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
  | { status: 'processed'; event: BridgeEvent }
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
}

/** Heartbeats are sent every 30 minutes; after 2 hours without one the Bridge counts as stale. */
export const HEARTBEAT_STALE_MS = 2 * 3_600_000;

export function secretsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return [env.REDDIT_BRIDGE_SECRET, env.REDDIT_BRIDGE_SECRET_PREVIOUS].filter(
    (s): s is string => typeof s === 'string' && s.length >= 32,
  );
}

/** Only links into the configured subreddit's comment pages are accepted. */
export function safePermalink(permalink: string, subreddit: string): string | null {
  const re = new RegExp(`^/r/${subreddit}/comments/[a-z0-9]{1,16}/[A-Za-z0-9_%-]{0,120}/?$`, 'i');
  return re.test(permalink) ? `https://www.reddit.com${permalink}` : null;
}

export class RedditService {
  constructor(
    private readonly db: Database,
    private readonly secrets: () => string[] = () => secretsFromEnv(),
    private readonly clock: () => number = Date.now,
  ) {}

  /** Verify, validate and de-duplicate one envelope. Side effects beyond the receipt are the caller's. */
  async ingest(guildId: string, envelope: string, cfg: RedditConfig): Promise<IngestOutcome> {
    const now = this.clock();
    const opened = await open(EVENT_PREFIX, envelope, this.secrets(), {
      now,
      windowMs: EVENT_WINDOW_MS,
      maxLength: MAX_ENVELOPE,
    });
    if (!opened.ok) return this.reject(guildId, envelope, opened.reason);
    const v = validateEvent(opened.value);
    if (!v.ok) return this.reject(guildId, envelope, `schema: ${v.reason}`);
    const ev = v.event;
    if (ev.subreddit.name.toLowerCase() !== cfg.subreddit.toLowerCase())
      return this.reject(guildId, envelope, `wrong subreddit r/${ev.subreddit.name}`);
    const fresh =
      this.db.run(
        'INSERT OR IGNORE INTO reddit_events (event_id, guild_id, type, object_id, status, event_ts, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [ev.id, guildId, ev.type, ev.object, 'processed', ev.ts, now],
      ).changes > 0;
    if (!fresh) {
      this.db.run('UPDATE reddit_events SET attempts = attempts + 1 WHERE event_id = ?', [ev.id]);
      return { status: 'ignored', reason: 'duplicate', event: ev };
    }
    const why = this.filter(ev, cfg);
    if (why) {
      this.mark(ev.id, 'ignored', why);
      return { status: 'ignored', reason: why, event: ev };
    }
    return { status: 'processed', event: ev };
  }

  private reject(guildId: string, envelope: string, reason: string): IngestOutcome {
    // The receipt keeps only a hash of the rejected content, never the content itself.
    const id = `rejected:${createHash('sha256').update(envelope).digest('hex').slice(0, 32)}`;
    this.db.run(
      `INSERT INTO reddit_events (event_id, guild_id, type, status, reason, received_at) VALUES (?, ?, 'invalid', 'rejected', ?, ?)
       ON CONFLICT (event_id) DO UPDATE SET attempts = attempts + 1`,
      [id, guildId, reason, this.clock()],
    );
    return { status: 'rejected', reason };
  }

  mark(eventId: string, status: 'processed' | 'ignored' | 'failed', reason: string | null = null): void {
    this.db.run('UPDATE reddit_events SET status = ?, reason = ? WHERE event_id = ?', [
      status,
      reason,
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
    this.db.run('UPDATE reddit_posts SET removed = 1, updated_at = ? WHERE guild_id = ? AND post_id = ?', [
      this.clock(),
      guildId,
      postId,
    ]);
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
      `SELECT p.* FROM reddit_posts p JOIN reddit_events e ON e.event_id = 'post.created:' || p.post_id
       WHERE p.guild_id = ? AND p.removed = 0 AND p.notify_message_id IS NULL AND e.status IN ('processed', 'failed')
         AND p.created_at > ? ORDER BY p.created_at ASC LIMIT 10`,
      [guildId, this.clock() - 24 * 3_600_000],
    );
  }

  // ── metrics and health ────────────────────────────────────────────────────────

  recordMetric(guildId: string, platform: string, metric: string, value: number, source: string): void {
    this.db.run(
      'INSERT INTO platform_metrics (guild_id, platform, metric, value, source, observed_at) VALUES (?, ?, ?, ?, ?, ?)',
      [guildId, platform, metric, value, source, this.clock()],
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
   * The Reddit integration's real state: deliberately off, not configured, configured but never heard from
   * (not installed / awaiting approval), healthy, or stale.
   */
  bridgeState(guildId: string, enabled: boolean): { state: IntegrationState; detail: string } {
    if (!enabled) return { state: 'disabled', detail: 'Reddit integration is turned off.' };
    if (!this.secrets().length)
      return { state: 'not-configured', detail: 'REDDIT_BRIDGE_SECRET is not set on the server.' };
    const s = this.getState(guildId, 'reddit');
    if (!s?.last_ok_at)
      return {
        state: 'not-installed',
        detail: 'No heartbeat from EPOCH Bridge yet (not installed or awaiting Reddit approval).',
      };
    const age = this.clock() - s.last_ok_at;
    if (age > HEARTBEAT_STALE_MS)
      return { state: 'stale', detail: `Last heartbeat ${Math.round(age / 60_000)} min ago.` };
    return { state: 'ok', detail: s.detail ?? 'heartbeat received' };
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
      this.db.run('DELETE FROM platform_metrics WHERE observed_at < ?', [this.clock() - 400 * 86_400_000])
        .changes
    );
  }
}
