/**
 * Builds minimal, signed EPOCH Bridge events and delivers them to EPOCH Core through a Discord webhook.
 * Pure helpers here; Devvit-specific I/O is injected so the logic is unit-testable without Reddit.
 *
 * Only what a notification needs is sent: title, author name, flair, a ≤300-character preview,
 * permalink, Reddit-hosted thumbnail, NSFW/spoiler flags. No votes, no user histories, no profiles.
 */
import { EVENT_PREFIX, MAX_ENVELOPE, seal, type BridgeEvent, type EventType } from './protocol.ts';

export const APP_VERSION = '0.0.2';
/** Scheduled heartbeat interval; a late heartbeat is also sent with any event once this much time has passed. */
export const HEARTBEAT_INTERVAL_MS = 30 * 60_000;

/** The only acceptable webhook destination: Discord's webhook API over HTTPS. */
export const WEBHOOK_RE = /^https:\/\/discord\.com\/api\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{30,100}$/;

export interface PostLike {
  id: string;
  title: string;
  selftext?: string;
  permalink: string;
  thumbnail?: string;
  nsfw?: boolean;
  isSpoiler?: boolean;
  spam?: boolean;
  deleted?: boolean;
  createdAt?: number;
  linkFlair?: { text?: string } | undefined;
}

const t3 = (id: string) => (id.startsWith('t3_') ? id : `t3_${id}`);
const t1 = (id: string) => (id.startsWith('t1_') ? id : `t1_${id}`);
const ms = (t: number | undefined, now: number) => (!t ? now : t < 1e12 ? t * 1000 : t);
const preview = (s: string | undefined) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t ? (t.length > 300 ? `${t.slice(0, 299)}…` : t) : null;
};
const redditImage = (u: string | undefined) =>
  u &&
  /^https:\/\/(b\.thumbs\.redditmedia\.com|i\.redd\.it|preview\.redd\.it|external-preview\.redd\.it)\//.test(
    u,
  )
    ? u.slice(0, 500)
    : null;

export function base(
  type: EventType,
  id: string,
  sub: { id: string; name: string },
  object: string | null,
  now: number,
  data: BridgeEvent['data'],
): BridgeEvent {
  return { v: 1, id, type, subreddit: sub, object, ts: now, data };
}

/** A safety-verified new post (onPostCreate). Spam-flagged or deleted posts produce no event. */
export function postCreated(
  post: PostLike,
  author: string | null,
  sub: { id: string; name: string },
  now: number,
) {
  if (post.spam || post.deleted) return null;
  const id = t3(post.id);
  return base('reddit.post.created', `post.created:${id}`, sub, id, now, {
    title: post.title.slice(0, 300),
    author: author ? author.slice(0, 32) : null,
    flair: post.linkFlair?.text ? post.linkFlair.text.slice(0, 64) : null,
    preview: post.nsfw || post.isSpoiler ? null : preview(post.selftext),
    permalink: post.permalink,
    thumbnail: post.nsfw || post.isSpoiler ? null : redditImage(post.thumbnail),
    nsfw: !!post.nsfw,
    spoiler: !!post.isSpoiler,
    createdAt: ms(post.createdAt, now),
  });
}

export function postRemoved(postId: string, sub: { id: string; name: string }, now: number) {
  const id = t3(postId);
  return base('reddit.post.removed', `post.removed:${id}`, sub, id, now, { reason: null });
}

export function commentCreated(
  c: { id: string; postId: string; body?: string; permalink: string; spam?: boolean; deleted?: boolean },
  author: string | null,
  sub: { id: string; name: string },
  now: number,
) {
  if (c.spam || c.deleted) return null;
  const id = t1(c.id);
  return base('reddit.comment.created', `comment.created:${id}`, sub, id, now, {
    postId: t3(c.postId),
    author: author ? author.slice(0, 32) : null,
    preview: preview(c.body),
    permalink: c.permalink,
  });
}

export function commentRemoved(
  commentId: string,
  postId: string | null,
  sub: { id: string; name: string },
  now: number,
) {
  const id = t1(commentId);
  return base('reddit.comment.removed', `comment.removed:${id}`, sub, id, now, {
    postId: postId ? t3(postId) : null,
  });
}

/** Whether a heartbeat is due, given when the last one was delivered (null = never). */
export const heartbeatDue = (last: number | null, now: number) =>
  last === null || now - last >= HEARTBEAT_INTERVAL_MS;

export const heartbeat = (sub: { id: string; name: string }, now: number, publishing: string) =>
  base('reddit.bridge.heartbeat', `bridge.heartbeat:${Math.floor(now / 60_000)}`, sub, null, now, {
    appVersion: APP_VERSION,
    publishing,
  });

export const snapshot = (sub: { id: string; name: string }, now: number, subscribers: number | null) =>
  base('reddit.community.snapshot', `community.snapshot:${Math.floor(now / 60_000)}`, sub, null, now, {
    subscribers,
    posts24h: null,
  });

export const receipt = (
  sub: { id: string; name: string },
  now: number,
  key: string,
  postId: string,
  permalink: string,
) =>
  base('reddit.publication.receipt', `publication.receipt:${key.replace(/:/g, '.')}`, sub, t3(postId), now, {
    key,
    permalink,
  });

export const publishFailed = (
  sub: { id: string; name: string },
  now: number,
  key: string,
  error: string,
  outcomeUnknown = false,
) =>
  base('reddit.publication.failed', `publication.failed:${key.replace(/:/g, '.')}.${now}`, sub, null, now, {
    key,
    error: error.slice(0, 300),
    ...(outcomeUnknown ? { outcomeUnknown } : {}),
  });

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type DeliveryResult = { ok: true } | { ok: false; retryable: boolean; error: string };

/**
 * Sign and POST one event to the webhook. Mentions are disabled at the API level. Retries rate limits
 * and server errors a few times within the request (Devvit's fetch timeout is 30 s); the caller queues
 * anything still failing for the scheduler.
 */
export async function deliver(
  ev: BridgeEvent,
  cfg: { webhookUrl: string; secret: string },
  http: Fetch,
  wait: (ms: number) => Promise<void> = (m) => new Promise((r) => setTimeout(r, m)),
): Promise<DeliveryResult> {
  if (!WEBHOOK_RE.test(cfg.webhookUrl))
    return { ok: false, retryable: false, error: 'webhook URL is not a Discord webhook' };
  const envelope = await seal(EVENT_PREFIX, cfg.secret, ev, ev.ts);
  if (envelope.length > MAX_ENVELOPE) return { ok: false, retryable: false, error: 'event too large' };
  const body = JSON.stringify({
    content: envelope,
    username: 'EPOCH Bridge',
    allowed_mentions: { parse: [] },
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await http(`${cfg.webhookUrl}?wait=true`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    } catch (err) {
      if (attempt === 2) return { ok: false, retryable: true, error: `network: ${(err as Error).name}` };
      await wait(1000 * 2 ** attempt);
      continue;
    }
    if (res.ok) return { ok: true };
    if (res.status === 429 || res.status >= 500) {
      const j = (await res.json().catch(() => ({}))) as { retry_after?: number };
      if (attempt === 2) return { ok: false, retryable: true, error: `HTTP ${res.status}` };
      await wait(Math.min(10_000, Math.max(500, (j.retry_after ?? 2 ** attempt) * 1000)));
      continue;
    }
    // 4xx other than 429: a bad or deleted webhook — retrying will not help.
    return { ok: false, retryable: false, error: `HTTP ${res.status}` };
  }
  return { ok: false, retryable: true, error: 'exhausted' };
}
