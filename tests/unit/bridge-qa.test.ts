/**
 * EPOCH Bridge QA suite: health model, Reddit → Discord, comments, Discord → Reddit publishing, security
 * regressions and recovery. Contract tests import the Bridge's real event builders and publish handler
 * (apps/epoch-bridge/src/server) so both sides are tested against each other, not against copies.
 *
 * MOCKED: in-memory SQLite, fake Discord client, fake Reddit client. Deterministic clock. No live calls.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SnowflakeUtil } from 'discord.js';
import { CommunityHub } from '../../src/community/hub.js';
import { readMigrations } from '../../src/database/db.js';
import { handoffCode, publishKey, redditAdapter } from '../../src/publishing/adapters.js';
import type { Draft } from '../../src/publishing/store.js';
import { ProvisioningService } from '../../src/provisioning/service.js';
import {
  EVENT_PREFIX,
  MAX_ENVELOPE,
  PUBLISH_WINDOW_MS,
  seal,
  type BridgeEvent,
} from '../../src/reddit/protocol.js';
import {
  HEARTBEAT_GRACE_MS,
  HEARTBEAT_INTERVAL_MS,
  MAX_NOTIFY_ATTEMPTS,
  OFFLINE_MS,
  notifyBackoffMs,
  safePermalink,
} from '../../src/reddit/service.js';
import { nullLogger } from '../../src/services/logger.js';
import { KeyedMutex } from '../../src/services/retry.js';
import { testEnv } from '../helpers/env.js';

// The Bridge is a separate package (Devvit, .ts-extension imports), loaded at runtime. The interface below
// mirrors the functions under test; a mismatch fails at runtime in these contract tests.
type Sub = { id: string; name: string };
interface PostIn {
  id: string;
  title: string;
  selftext?: string | undefined;
  permalink: string;
  thumbnail?: string;
  nsfw?: boolean;
  isSpoiler?: boolean;
  spam?: boolean;
  deleted?: boolean;
  createdAt?: number;
  linkFlair?: { text?: string } | undefined;
}
interface BridgeEvents {
  postCreated(p: PostIn, author: string | null, sub: Sub, now: number): BridgeEvent | null;
  postRemoved(postId: string, sub: Sub, now: number): BridgeEvent;
  commentCreated(
    c: { id: string; postId: string; body?: string; permalink: string; spam?: boolean; deleted?: boolean },
    author: string | null,
    sub: Sub,
    now: number,
  ): BridgeEvent | null;
  commentRemoved(commentId: string, postId: string | null, sub: Sub, now: number): BridgeEvent;
  heartbeat(sub: Sub, now: number, publishing: string): BridgeEvent;
  receipt(sub: Sub, now: number, key: string, postId: string, permalink: string): BridgeEvent;
  publishFailed(sub: Sub, now: number, key: string, error: string, outcomeUnknown?: boolean): BridgeEvent;
  heartbeatDue(last: number | null, now: number): boolean;
  HEARTBEAT_INTERVAL_MS: number;
}
type PublishResult =
  | { status: 'published' | 'existing'; postId: string; permalink: string; req: { key: string } }
  | { status: 'rejected'; reason: string }
  | { status: 'busy'; req: { key: string } }
  | { status: 'failed'; error: string; req: { key: string } };
interface BridgePublish {
  publishEnvelope(
    envelope: string,
    deps: ReturnType<ReturnType<typeof fakeReddit>['deps']>,
  ): Promise<PublishResult>;
}
const bridgeEventsUrl = new URL('../../apps/epoch-bridge/src/server/events.ts', import.meta.url).href;
const bridgePublishUrl = new URL('../../apps/epoch-bridge/src/server/publish.ts', import.meta.url).href;
const B = (await import(bridgeEventsUrl)) as BridgeEvents;
const BP = (await import(bridgePublishUrl)) as BridgePublish;

const G = '600000000000000006';
const ADMIN = '700000000000000001';
const SECRET = 'qa-signing-secret-0123456789abcdef-QA!';
const PREV = 'qa-previous-secret-0123456789abcdef-QA';
const SUB = { id: 't5_abc12', name: 'TheNextEpoch' };
const T0 = Date.UTC(2026, 10, 27, 9, 0);
const MIN = 60_000;

// ── harness ─────────────────────────────────────────────────────────────────

interface Sent {
  channelId: string;
  id: string;
  payload: { content?: string; embeds?: unknown[]; components?: unknown[]; allowedMentions?: unknown };
}

interface HistoryMessage {
  id: string;
  guildId: string;
  channelId: string;
  webhookId: string | null;
  createdTimestamp: number;
  content: string;
  delete: () => Promise<void>;
}

function harness(opts: { comments?: boolean; feed?: boolean; secrets?: string; minInterval?: number } = {}) {
  process.env.REDDIT_BRIDGE_SECRET = opts.secrets ?? SECRET;
  delete process.env.REDDIT_BRIDGE_SECRET_PREVIOUS;
  const env = testEnv();
  let now = T0;
  const clock = () => now;
  const sent: Sent[] = [];
  const deleted: string[] = [];
  const alive = new Set<string>();
  const fail = { send: 0, sendNull: false, historyAt: 0 };
  const history: HistoryMessage[] = [];
  const historyRequests: string[] = [];
  const channel = (id: string) => ({
    id,
    isSendable: () => true,
    isTextBased: () => true,
    send: (payload: Sent['payload']) => {
      if (fail.send > 0) {
        fail.send--;
        return Promise.reject(Object.assign(new Error('Discord 503'), { status: 503 }));
      }
      const mid = `msg-${sent.length + 1}`;
      sent.push({ channelId: id, payload, id: mid });
      alive.add(mid);
      return Promise.resolve({ id: mid, pin: () => Promise.resolve() });
    },
    messages: {
      fetch: (q: string | { limit: number; after?: string }) =>
        typeof q === 'string'
          ? alive.has(q)
            ? Promise.resolve({
                id: q,
                author: { id: '999999999999999999' },
                edit: () => Promise.resolve(),
                delete: () => {
                  deleted.push(q);
                  alive.delete(q);
                  return Promise.resolve();
                },
              })
            : Promise.reject(Object.assign(new Error('Unknown Message'), { code: 10008 }))
          : (() => {
              if (!q.after) return Promise.resolve(new Map<string, HistoryMessage>());
              const after = BigInt(q.after);
              historyRequests.push(q.after);
              if (fail.historyAt === historyRequests.length)
                return Promise.reject(new Error('Discord history unavailable'));
              const page = history
                .filter((m) => BigInt(m.id) > after)
                .slice(0, q.limit)
                .reverse();
              return Promise.resolve(new Map(page.map((m) => [m.id, m])));
            })(),
    },
  });
  const guild = {
    id: G,
    channels: { fetch: (id: string) => Promise.resolve(fail.sendNull ? null : channel(id)) },
    roles: { cache: new Map() },
    iconURL: () => null,
    bannerURL: () => null,
  };
  const client = {
    user: { id: '999999999999999999' },
    guilds: { fetch: () => Promise.resolve(guild), cache: new Map([[G, guild]]) },
  };
  const prov = new ProvisioningService(env.db, env.cfg, env.settings, nullLogger, () => ({}));
  const keys = ['bot-status', 'announcements', ...(opts.feed === false ? [] : ['reddit-feed'])];
  for (const k of keys) prov.store.set(G, `channel:${k}`, 'text', k.toUpperCase());
  const hub = new CommunityHub(
    env.db,
    env.cfg,
    env.settings,
    prov.store,
    client as never,
    nullLogger,
    new KeyedMutex(),
    clock,
  );
  hub.seed(G);
  env.settings.update(G, (s) => {
    s.community.reddit.enabled = true;
    s.community.reddit.publishing = true;
    s.community.reddit.minIntervalSeconds = opts.minInterval ?? 0;
    s.community.reddit.events.comments = opts.comments ?? false;
  });
  /** Deliver one Bridge event the way production does: sealed with the Bridge secret at the current time. */
  const deliver = async (ev: BridgeEvent | null, secret = SECRET) => {
    if (!ev) return 'not-sent';
    const content = await seal(EVENT_PREFIX, secret, { ...ev, ts: now }, now);
    let gone = false;
    const r = await hub.onBridgeMessage({
      guildId: G,
      channelId: 'BOT-STATUS',
      id: `m-${ev.id}`,
      content,
      delete: () => {
        gone = true;
        return Promise.resolve();
      },
    });
    return gone ? r : `${r} (kept)`;
  };
  return {
    env,
    hub,
    sent,
    deleted,
    fail,
    history,
    historyRequests,
    deliver,
    tick: (ms: number) => (now += ms),
    now: () => now,
    feed: () => sent.filter((s) => s.channelId === 'REDDIT-FEED'),
  };
}

const post = (over: Partial<PostIn> = {}): PostIn => ({
  id: 'abc123',
  title: 'Partial reprogramming extends healthspan in aged mice',
  selftext: 'A preprint reports…',
  permalink: '/r/TheNextEpoch/comments/abc123/partial_reprogramming/',
  thumbnail: 'self',
  nsfw: false,
  isSpoiler: false,
  spam: false,
  deleted: false,
  createdAt: T0 / 1000,
  linkFlair: { text: 'Research' },
  ...over,
});
const created = (p = post(), author: string | null = 'futurist42') => B.postCreated(p, author, SUB, T0);

// ── 1. Health model (the reported "not-installed" bug) ───────────────────────

describe('bridge health: connection states', () => {
  it('reports a connected Bridge after an authenticated event even before the first heartbeat', async () => {
    const h = harness();
    expect(h.hub.reddit.bridgeHealth(G, true).state).toBe('awaiting-first-contact');
    await h.deliver(created());
    const s = h.hub.reddit.bridgeHealth(G, true);
    expect(s.state).toBe('awaiting-heartbeat'); // previously: "not-installed"
    expect(s.lastEvent).toBe(T0);
    expect(s.detail).toMatch(/Connected/);
  });

  it('records (and removes) Bridge messages while the integration is off, so enabling shows the true state', async () => {
    // Root cause of the reported issue: the install-time heartbeat arrived while the integration was off,
    // was silently ignored and left in #bot-status, and nothing counted as contact until the next cron run.
    const h = harness();
    h.env.settings.update(G, (s) => (s.community.reddit.enabled = false));
    expect(await h.deliver(B.heartbeat(SUB, T0, 'moderator-handoff'))).toBe('disabled'); // deleted, not kept
    expect(await h.deliver(created())).toBe('disabled');
    expect(h.feed()).toHaveLength(0); // never acts while off
    h.env.settings.update(G, (s) => (s.community.reddit.enabled = true));
    const s = h.hub.reddit.bridgeHealth(G, true);
    expect(s.state).toBe('healthy');
    expect(s.lastHeartbeat).toBe(T0);
  });

  it('turns healthy on a heartbeat and degraded/offline as contact ages', async () => {
    const h = harness();
    await h.deliver(B.heartbeat(SUB, T0, 'moderator-handoff'));
    expect(h.hub.reddit.bridgeHealth(G, true).state).toBe('healthy');
    h.tick(HEARTBEAT_INTERVAL_MS + HEARTBEAT_GRACE_MS + MIN);
    expect(h.hub.reddit.bridgeHealth(G, true).state).toBe('degraded');
    h.tick(OFFLINE_MS);
    expect(h.hub.reddit.bridgeHealth(G, true).state).toBe('offline');
    await h.deliver(B.heartbeat(SUB, h.now(), 'moderator-handoff'));
    expect(h.hub.reddit.bridgeHealth(G, true).state).toBe('healthy');
  });

  it('flags a missing scheduler: events but no heartbeat for longer than one interval', async () => {
    const h = harness();
    await h.deliver(created());
    h.tick(HEARTBEAT_INTERVAL_MS + HEARTBEAT_GRACE_MS + MIN);
    await h.deliver(created(post({ id: 'def456', permalink: '/r/TheNextEpoch/comments/def456/x/' })));
    const s = h.hub.reddit.bridgeHealth(G, true);
    expect(s.state).toBe('degraded');
    expect(s.detail).toMatch(/scheduler/);
  });

  it('distinguishes disabled and configuration errors (missing or mismatched secret)', async () => {
    const h = harness();
    expect(h.hub.reddit.bridgeHealth(G, false).state).toBe('disabled');
    await h.deliver(B.heartbeat(SUB, T0, 'x'), 'a-different-secret-that-is-long-enough!!');
    const ce = h.hub.reddit.bridgeHealth(G, true);
    expect(ce.state).toBe('config-error');
    expect(ce.detail).toMatch(/does not match/);
    delete process.env.REDDIT_BRIDGE_SECRET;
    expect(h.hub.reddit.bridgeHealth(G, true).state).toBe('config-error');
  });

  it('is degraded when connected but the feed channel is missing, and counts duplicates', async () => {
    const h = harness({ feed: false });
    await h.deliver(B.heartbeat(SUB, T0, 'x'));
    const ev = created();
    await h.deliver(ev);
    await h.deliver(ev);
    const s = h.hub.reddit.bridgeHealth(G, true, { feedChannel: false });
    expect(s.state).toBe('degraded');
    expect(s.counts24h).toMatchObject({ processed: 2, duplicates: 1, rejected: 0 });
  });

  it('feeds the watchdog via the heartbeat file states (no secrets)', async () => {
    const h = harness();
    await h.deliver(created());
    const health = JSON.stringify(h.hub.integrationHealth(G));
    expect(health).toContain('awaiting-heartbeat');
    expect(health).not.toContain(SECRET);
  });
});

// ── 2. Reddit → Discord ─────────────────────────────────────────────────────

describe('Reddit → Discord notifications (Bridge builders → EPOCH)', () => {
  const shapes: Array<[string, ReturnType<typeof post>, (s: Sent) => void]> = [
    ['text post', post(), (s) => expect(JSON.stringify(s.payload)).toContain('A preprint reports')],
    [
      'link post',
      post({ selftext: '', thumbnail: 'https://external-preview.redd.it/x.jpg' }),
      (s) => expect(JSON.stringify(s.payload)).toContain('external-preview.redd.it'),
    ],
    [
      'image post',
      post({ selftext: '', thumbnail: 'https://i.redd.it/img.png' }),
      (s) => expect(JSON.stringify(s.payload)).toContain('i.redd.it/img.png'),
    ],
    [
      'video post',
      post({ selftext: '', thumbnail: 'https://b.thumbs.redditmedia.com/v.jpg' }),
      (s) => expect(JSON.stringify(s.payload)).toContain('b.thumbs.redditmedia.com'),
    ],
    [
      'unicode/emoji',
      post({ title: 'Ψ-states & 🧠 uploads — 量子 ✨' }),
      (s) => expect(JSON.stringify(s.payload)).toContain('Ψ-states & 🧠 uploads — 量子 ✨'),
    ],
    [
      'long title',
      post({ title: 'L'.repeat(300) }),
      (s) => expect((s.payload.embeds![0] as { title: string }).title.length).toBeLessThanOrEqual(256),
    ],
    [
      'markdown',
      post({ title: '**bold** [link](https://evil.example) `code`' }),
      (s) => expect(JSON.stringify(s.payload)).not.toContain('](https://evil.example)'),
    ],
  ];
  for (const [name, p, check] of shapes)
    it(`notifies a ${name} with a working "View Discussion" link`, async () => {
      const h = harness();
      expect(await h.deliver(created(p))).toBe('post');
      expect(h.feed()).toHaveLength(1);
      const s = h.feed()[0]!;
      const btn = (s.payload.components![0] as { components: Array<{ url: string; label: string }> })
        .components[0]!;
      expect(btn).toMatchObject({ label: 'View Discussion', url: `https://www.reddit.com${p.permalink}` });
      expect(s.payload.allowedMentions).toEqual({ parse: [] });
      check(s);
    });

  it('handles missing optional fields (no author, no flair, no text)', async () => {
    const h = harness();
    expect(await h.deliver(created(post({ linkFlair: undefined, selftext: undefined }), null))).toBe('post');
    expect(h.feed()).toHaveLength(1);
  });

  it('applies flair filters, ignored accounts and AutoModerator exclusion', async () => {
    const h = harness();
    h.env.settings.update(G, (s) => (s.community.reddit.flairs = ['Discussion']));
    expect(await h.deliver(created())).toBe('ignored');
    h.env.settings.update(G, (s) => {
      s.community.reddit.flairs = [];
      s.community.reddit.ignoredAuthors = ['AutoModerator', 'spammy_bot'];
    });
    expect(
      await h.deliver(
        created(post({ id: 'b1', permalink: '/r/TheNextEpoch/comments/b1/x/' }), 'AutoModerator'),
      ),
    ).toBe('ignored');
    expect(
      await h.deliver(created(post({ id: 'b2', permalink: '/r/TheNextEpoch/comments/b2/x/' }), 'Spammy_Bot')),
    ).toBe('ignored');
    expect(h.feed()).toHaveLength(0);
  });

  it('never sends spam-flagged or deleted posts (filtered in the Bridge)', () => {
    expect(created(post({ spam: true }))).toBeNull();
    expect(created(post({ deleted: true }))).toBeNull();
  });

  it('removes the notification when a moderator removes/disapproves the post', async () => {
    const h = harness();
    await h.deliver(created());
    const note = h.feed()[0]!;
    expect(await h.deliver(B.postRemoved('abc123', SUB, T0))).toBe('removed');
    expect(h.deleted).toContain(note.id);
  });

  it('never announces a post whose removal arrived first (out-of-order events)', async () => {
    const h = harness();
    await h.deliver(B.postRemoved('abc123', SUB, T0));
    expect(await h.deliver(created())).toBe('post');
    expect(h.feed()).toHaveLength(0);
    expect(h.hub.reddit.latest(G)).toHaveLength(0);
  });

  it('ignores duplicate deliveries of the same event (and the same post via edits)', async () => {
    const h = harness();
    const ev = created();
    await h.deliver(ev);
    expect(await h.deliver(ev)).toBe('ignored');
    expect(h.feed()).toHaveLength(1);
  });

  it('paces bursts with the minimum interval and delivers the rest later, in order', async () => {
    const h = harness({ minInterval: 60 });
    for (const id of ['p1', 'p2', 'p3'])
      await h.deliver(created(post({ id, title: id, permalink: `/r/TheNextEpoch/comments/${id}/t/` })));
    expect(h.feed()).toHaveLength(1);
    h.tick(61_000);
    await h.hub.flushRedditNotifications(G);
    h.tick(61_000);
    await h.hub.flushRedditNotifications(G);
    expect(h.feed().map((s) => (s.payload.embeds![0] as { title: string }).title)).toEqual([
      'p1',
      'p2',
      'p3',
    ]);
  });

  it('retries a notification after Discord errors with bounded back-off and sends it exactly once', async () => {
    const h = harness();
    h.fail.send = 2;
    await h.deliver(created());
    expect(h.feed()).toHaveLength(0);
    await h.hub.flushRedditNotifications(G); // still inside the back-off window: no attempt
    expect(h.hub.reddit.post(G, 't3_abc123')!.notify_attempts).toBe(1);
    h.tick(notifyBackoffMs(1) + 1);
    await h.hub.flushRedditNotifications(G); // second failure
    h.tick(notifyBackoffMs(2) + 1);
    await h.hub.flushRedditNotifications(G);
    await h.hub.flushRedditNotifications(G);
    expect(h.feed()).toHaveLength(1);
    expect(notifyBackoffMs(20)).toBe(60 * MIN);
    expect(MAX_NOTIFY_ATTEMPTS).toBeGreaterThan(2);
  });

  it('waits (does not drop) when the feed channel is unreachable', async () => {
    const h = harness();
    h.fail.sendNull = true;
    await h.deliver(created());
    expect(h.hub.reddit.pendingNotifications(G)).toHaveLength(0); // in back-off
    h.fail.sendNull = false;
    h.tick(notifyBackoffMs(1) + 1);
    await h.hub.flushRedditNotifications(G);
    expect(h.feed()).toHaveLength(1);
  });

  it('keeps the webhook message for a later retry when the database fails mid-ingest', async () => {
    const h = harness();
    const ingest = h.hub.reddit.ingest.bind(h.hub.reddit);
    h.hub.reddit.ingest = () => Promise.reject(new Error('SQLITE_BUSY'));
    await expect(h.deliver(created())).rejects.toThrow('SQLITE_BUSY');
    h.hub.reddit.ingest = ingest;
    expect(await h.deliver(created())).toBe('post'); // backfill/redelivery succeeds once the DB is back
  });

  it('serializes overlapping flushes and removes a notification if removal arrives during send', async () => {
    const h = harness();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const realSend = h.hub.send.bind(h.hub);
    h.hub.send = async (...args) => {
      started.resolve();
      await release.promise;
      return realSend(...args);
    };
    const live = h.deliver(created());
    await started.promise;
    const scheduled = h.hub.flushRedditNotifications(G);
    await h.deliver(B.postRemoved('abc123', SUB, h.now()));
    release.resolve();
    expect(await live).toBe('post');
    expect(await scheduled).toBe(0);
    expect(h.feed()).toHaveLength(1);
    expect(h.deleted).toContain(h.feed()[0]!.id);
    expect(h.hub.reddit.post(G, 't3_abc123')).toMatchObject({ removed: 1 });
  });

  it('resumes after a failed history page and processes bounded pages oldest first', async () => {
    const h = harness();
    const at = h.now() - 2 * MIN;
    for (let i = 0; i < 104; i++) {
      const signed = [1, 99, 100, 101, 103].includes(i);
      const postId = `history${i}`;
      const ev = created(post({ id: postId, permalink: `/r/TheNextEpoch/comments/${postId}/t/` }));
      const id = SnowflakeUtil.generate({ timestamp: at, increment: BigInt(i) }).toString();
      h.history.push({
        id,
        guildId: G,
        channelId: 'BOT-STATUS',
        webhookId: signed ? 'webhook' : null,
        createdTimestamp: at,
        content: signed ? await seal(EVENT_PREFIX, SECRET, { ...ev, ts: at }, at) : 'staff message',
        delete: () => Promise.resolve(),
      });
    }
    h.fail.historyAt = 2;
    await expect(h.hub.backfillBridge(G)).rejects.toThrow('Discord history unavailable');
    const saved = h.history[99]!.id;
    expect(h.hub.reddit.backfillCursor(G, 'BOT-STATUS')).toBe(saved);
    expect(await h.hub.backfillBridge(G, 2)).toBe(2);
    expect(h.historyRequests[2]).toBe(saved);
    expect(await h.hub.backfillBridge(G)).toBe(1);
    expect(await h.hub.backfillBridge(G)).toBe(0);
    expect(h.feed().map((m) => /comments\/(history\d+)/.exec(JSON.stringify(m.payload))?.[1])).toEqual([
      'history1',
      'history99',
      'history100',
      'history101',
      'history103',
    ]);
  });

  it('retries accepted Bridge events independently of the deleted webhook message', async () => {
    const h = harness();
    const cache = h.hub.reddit.cachePost.bind(h.hub.reddit);
    h.hub.reddit.cachePost = () => {
      throw new Error('SQLite temporarily unavailable');
    };
    expect(await h.deliver(created())).toBe('pending');
    expect(h.hub.reddit.receipts(G)[0]).toMatchObject({ status: 'pending' });
    expect(await h.deliver(created())).toBe('ignored');
    await h.hub.drainBridgeInbox(G);
    expect(h.feed()).toHaveLength(0);
    h.tick(MIN);
    h.hub.reddit.cachePost = cache;
    await h.hub.drainBridgeInbox(G);
    await h.hub.drainBridgeInbox(G);
    expect(h.feed()).toHaveLength(1);
    expect(h.hub.reddit.receipts(G)[0]).toMatchObject({ status: 'processed' });
    expect(h.env.db.get('SELECT payload FROM reddit_event_inbox')).toBeUndefined();
  });

  it('does not exhaust the durable inbox until the bounded retry attempts are used', async () => {
    const h = harness();
    h.hub.reddit.cachePost = () => {
      throw new Error('persistent failure');
    };
    await h.deliver(created());
    for (let attempt = 1; attempt < 8; attempt++) {
      h.tick(notifyBackoffMs(attempt));
      await h.hub.drainBridgeInbox(G);
    }
    expect(h.hub.reddit.receipts(G)[0]).toMatchObject({ status: 'failed', reason: /exhausted/ });
    expect(h.env.db.get('SELECT payload FROM reddit_event_inbox')).toBeUndefined();
  });

  it('survives a bot restart: queued notifications are sent by a new process from the same database', async () => {
    const h = harness({ minInterval: 3600 });
    await h.deliver(created(post({ id: 'r1', permalink: '/r/TheNextEpoch/comments/r1/t/' })));
    await h.deliver(created(post({ id: 'r2', permalink: '/r/TheNextEpoch/comments/r2/t/' })));
    expect(h.feed()).toHaveLength(1);
    h.tick(3601_000);
    // "Restart": a new hub over the same database and settings.
    const again = new CommunityHub(
      h.env.db,
      h.env.cfg,
      h.env.settings,
      (h.hub as unknown as { store: never }).store,
      (h.hub as unknown as { client: never }).client,
      nullLogger,
      new KeyedMutex(),
      () => h.now(),
    );
    expect(await again.flushRedditNotifications(G)).toBe(1);
  });
});

// ── 3. Optional comment notifications (isolated; production stays off) ───────

describe('comment notifications (opt-in)', () => {
  const comment = (id: string, over: Record<string, unknown> = {}) =>
    B.commentCreated(
      {
        id,
        postId: 'abc123',
        body: 'Great find!',
        permalink: `/r/TheNextEpoch/comments/abc123/partial_reprogramming/${id}/`,
        ...over,
      },
      'commenter',
      SUB,
      T0,
    );

  it('are off by default on both sides', async () => {
    const h = harness();
    await h.deliver(created());
    expect(await h.deliver(comment('c1'))).toBe('ignored');
    expect(h.feed()).toHaveLength(1);
  });

  it('link to the individual comment, de-duplicate, and disappear when the comment is removed', async () => {
    const h = harness({ comments: true });
    await h.deliver(created());
    expect(await h.deliver(comment('c1'))).toBe('comment');
    expect(await h.deliver(comment('c1'))).toBe('ignored');
    const note = h.feed()[1]!;
    const url = (note.payload.components![0] as { components: Array<{ url: string }> }).components[0]!.url;
    expect(url).toBe('https://www.reddit.com/r/TheNextEpoch/comments/abc123/partial_reprogramming/c1/');
    expect(await h.deliver(B.commentRemoved('c1', 'abc123', SUB, T0))).toBe('comment-removed');
    expect(h.deleted).toContain(note.id);
  });

  it('respect ignored accounts, spam flags, unknown/removed posts and a burst limit', async () => {
    const h = harness({ comments: true });
    await h.deliver(created());
    expect(
      B.commentCreated(
        { id: 's1', postId: 'abc123', permalink: '/r/TheNextEpoch/comments/abc123/x/s1/', spam: true },
        'x',
        SUB,
        T0,
      ),
    ).toBeNull();
    h.env.settings.update(G, (s) => (s.community.reddit.ignoredAuthors = ['commenter']));
    expect(await h.deliver(comment('i1'))).toBe('ignored');
    h.env.settings.update(G, (s) => (s.community.reddit.ignoredAuthors = []));
    expect(
      await h.deliver(
        B.commentCreated(
          { id: 'u1', postId: 'zzz999', permalink: '/r/TheNextEpoch/comments/zzz999/x/u1/' },
          'a',
          SUB,
          T0,
        ),
      ),
    ).toBe('ignored');
    for (let n = 0; n < 7; n++) await h.deliver(comment(`b${n}`));
    expect(h.feed().filter((s) => s.payload.content?.startsWith('💬'))).toHaveLength(5);
  });

  it('never ping from comment content or author names', async () => {
    const h = harness({ comments: true });
    await h.deliver(created(post({ title: '@everyone look' })));
    await h.deliver(
      B.commentCreated(
        { id: 'c9', postId: 'abc123', permalink: '/r/TheNextEpoch/comments/abc123/x/c9/' },
        '<@123>here',
        SUB,
        T0,
      ),
    );
    const c = h.feed()[1]!;
    expect(c.payload.allowedMentions).toEqual({ parse: [] });
    expect(c.payload.content).not.toMatch(/@everyone|<@/);
  });
});

// ── 4. Discord → Reddit publishing (EPOCH → hand-off code → Bridge → receipt) ──

function fakeReddit() {
  const store = new Map<string, string>();
  const locks = new Set<string>();
  const posts: Array<{ title: string; text: string; flairId?: string }> = [];
  let failNext = false;
  const deps = (now: number, subredditName = 'TheNextEpoch', secrets = [SECRET]) => ({
    secrets,
    subredditName,
    now,
    getKey: (k: string) => Promise.resolve(store.get(k) ?? null),
    setKey: (k: string, v: string, expected: string) =>
      Promise.resolve(store.get(k) === expected && !!store.set(k, v)),
    beginSubmit: (k: string, v: string) => Promise.resolve(!store.has(k) && !!store.set(k, v)),
    clearSubmit: (k: string, expected: string) =>
      Promise.resolve(store.get(k) === expected && store.delete(k)),
    claim: (k: string) => Promise.resolve(locks.has(k) ? false : (locks.add(k), true)),
    release: (k: string) => Promise.resolve(void locks.delete(k)),
    flairId: (t: string) => Promise.resolve(t === 'Research' ? 'flair-research' : null),
    submit: (o: { title: string; text: string; flairId?: string }) => {
      if (failNext) {
        failNext = false;
        return Promise.reject(new Error('RATELIMIT: try again in 9 minutes'));
      }
      posts.push(o);
      const n = posts.length;
      return Promise.resolve({ id: `t3_pub${n}`, permalink: `/r/TheNextEpoch/comments/pub${n}/test_post/` });
    },
  });
  return { deps, posts, locks, failOnce: () => (failNext = true) };
}

async function approvedRedditDraft(
  h: ReturnType<typeof harness>,
  over: { title?: string; body?: string; flair?: string } = {},
) {
  const r = await h.hub.publishing.create(G, {
    sourceKind: 'research',
    title: over.title ?? '[TEST] EPOCH Bridge QA — please ignore',
    body: over.body ?? 'Controlled test research draft. **Markdown** and Unicode ✓ Ψ.',
    targets: ['reddit'],
    variants: { reddit: { flair: over.flair ?? 'Research' } },
    createdBy: ADMIN,
  });
  if (!('draft' in r)) throw new Error(`draft not created: ${JSON.stringify(r)}`);
  const res = await h.hub.publishing.approve(r.draft.id, r.draft.version, ADMIN);
  expect(res.status).toBe('partial');
  expect(h.hub.publishing.store.delivery(r.draft.id, 'reddit')!.status).toBe('awaiting-bridge');
  return h.hub.publishing.store.get(r.draft.id)!;
}

describe('Discord → Reddit publishing (end to end, mocked Reddit)', () => {
  it('publishes an approved draft once, records the receipt, and refuses to post the code again', async () => {
    const h = harness();
    const rd = fakeReddit();
    const d = await approvedRedditDraft(h);
    const code = await handoffCode(d, 'TheNextEpoch', SECRET, h.now());
    const first = await BP.publishEnvelope(code, rd.deps(h.now()));
    expect(first.status).toBe('published');
    if (first.status !== 'published') throw new Error('unreachable');
    expect(rd.posts).toEqual([
      {
        subredditName: 'TheNextEpoch',
        title: d.title,
        text: `${d.body}`,
        flairId: 'flair-research',
      },
    ]);
    // Bridge → EPOCH acknowledgment
    expect(await h.deliver(B.receipt(SUB, h.now(), first.req.key, first.postId, first.permalink))).toBe(
      'receipt',
    );
    const dl = h.hub.publishing.store.delivery(d.id, 'reddit')!;
    expect(dl).toMatchObject({
      status: 'delivered',
      externalId: 't3_pub1',
      externalUrl: 'https://www.reddit.com/r/TheNextEpoch/comments/pub1/test_post/',
    });
    expect(h.hub.publishing.store.get(d.id)!.status).toBe('published');
    expect(h.hub.reddit.bridgeHealth(G, true).lastReceipt).toBe(h.now());
    // Replay: same code → existing post, no second post; duplicate receipt does nothing.
    const again = await BP.publishEnvelope(code, rd.deps(h.now() + MIN));
    expect(again.status).toBe('existing');
    expect(rd.posts).toHaveLength(1);
    expect(await h.deliver(B.receipt(SUB, h.now(), first.req.key, first.postId, first.permalink))).toBe(
      'ignored',
    );
  });

  it('rejects expired, malformed, forged and foreign-subreddit codes without posting', async () => {
    const h = harness();
    const rd = fakeReddit();
    const d = await approvedRedditDraft(h);
    const code = await handoffCode(d, 'TheNextEpoch', SECRET, h.now());
    expect(await BP.publishEnvelope(code, rd.deps(h.now() + 24 * 3_600_000 + 1))).toMatchObject({
      status: 'rejected',
      reason: 'outside time window',
    });
    expect(await BP.publishEnvelope(code.slice(0, -2), rd.deps(h.now()))).toMatchObject({
      status: 'rejected',
    });
    expect(await BP.publishEnvelope('EPOCHPUB1.not.a.code', rd.deps(h.now()))).toMatchObject({
      status: 'rejected',
    });
    const forged = await handoffCode(d, 'TheNextEpoch', 'attacker-secret-attacker-secret-123456', h.now());
    expect(await BP.publishEnvelope(forged, rd.deps(h.now()))).toMatchObject({
      status: 'rejected',
      reason: 'bad signature',
    });
    expect(await BP.publishEnvelope(code, rd.deps(h.now(), 'SomeOtherSub'))).toMatchObject({
      status: 'rejected',
    });
    expect(rd.posts).toHaveLength(0);
  });

  it('accepts codes signed with the previous secret during rotation only', async () => {
    const h = harness();
    const rd = fakeReddit();
    const d = await approvedRedditDraft(h);
    const old = await handoffCode(d, 'TheNextEpoch', PREV, h.now());
    expect((await BP.publishEnvelope(old, rd.deps(h.now(), 'TheNextEpoch', [SECRET]))).status).toBe(
      'rejected',
    );
    expect((await BP.publishEnvelope(old, rd.deps(h.now(), 'TheNextEpoch', [SECRET, PREV]))).status).toBe(
      'published',
    );
  });

  it('never offers a hand-off code for unapproved or discarded drafts', async () => {
    const h = harness();
    const r = await h.hub.publishing.create(G, {
      sourceKind: 'manual',
      title: 'T',
      body: 'B',
      targets: ['reddit'],
      createdBy: ADMIN,
    });
    if (!('draft' in r)) throw new Error('no draft');
    expect(h.hub.publishing.store.delivery(r.draft.id, 'reddit')!.status).toBe('queued'); // no code without approval
    await h.hub.publishing.discard(r.draft.id);
    expect(await h.hub.publishing.approve(r.draft.id, 1, ADMIN)).toEqual({ status: 'gone' });
  });

  it('handles concurrent submissions and Reddit failures without duplicates', async () => {
    const h = harness();
    const rd = fakeReddit();
    const d = await approvedRedditDraft(h);
    const code = await handoffCode(d, 'TheNextEpoch', SECRET, h.now());
    rd.failOnce();
    const failed = await BP.publishEnvelope(code, rd.deps(h.now()));
    expect(failed.status).toBe('failed');
    if (failed.status !== 'failed') throw new Error('unreachable');
    expect(await h.deliver(B.publishFailed(SUB, h.now(), failed.req.key, failed.error))).toBe('receipt');
    expect(h.hub.publishing.store.delivery(d.id, 'reddit')!.status).toBe('failed');
    const [a, b] = await Promise.all([
      BP.publishEnvelope(code, rd.deps(h.now())),
      BP.publishEnvelope(code, rd.deps(h.now())),
    ]);
    // The loser sees either the lock (busy) or the finished post (existing) — never a second post.
    expect([a.status, b.status].filter((x) => x === 'published')).toHaveLength(1);
    expect([a.status, b.status].every((x) => ['published', 'busy', 'existing'].includes(x))).toBe(true);
    expect(rd.posts).toHaveLength(1);
  });

  it('posts without flair when the flair does not exist', async () => {
    const h = harness();
    const rd = fakeReddit();
    const d = await approvedRedditDraft(h, { flair: 'NoSuchFlair' });
    await BP.publishEnvelope(await handoffCode(d, 'TheNextEpoch', SECRET, h.now()), rd.deps(h.now()));
    expect(rd.posts[0]!.flairId).toBeUndefined();
  });

  it('ignores forged or mismatched acknowledgments', async () => {
    const h = harness();
    const d = await approvedRedditDraft(h);
    const wrongKey = `${G}:${d.id}:${d.createdAt + 1}`;
    expect(await h.deliver(B.receipt(SUB, h.now(), wrongKey, 't3_x', '/r/TheNextEpoch/comments/x/t/'))).toBe(
      'ignored',
    );
    expect(
      await h.deliver(
        B.receipt(SUB, h.now(), `${G}:${d.id}:${d.createdAt}`, 't3_x', '/r/TheNextEpoch/comments/x/t/'),
        'attacker-secret-attacker-secret-123456',
      ),
    ).toBe('rejected');
    const otherSub = {
      ...B.receipt(SUB, h.now(), `${G}:${d.id}:${d.createdAt}`, 't3_x', '/r/TheNextEpoch/comments/x/t/'),
      subreddit: { id: 't5_x', name: 'Evil' },
    };
    expect(await h.deliver(otherSub)).toBe('rejected');
    expect(h.hub.publishing.store.delivery(d.id, 'reddit')!.status).toBe('awaiting-bridge');
  });

  it('rejects a stale receipt and locks the exact version while its hand-off code is usable', async () => {
    const h = harness();
    const pub = h.hub.publishing;
    const r = await pub.create(G, {
      sourceKind: 'manual',
      title: 'Original',
      body: 'v1',
      targets: ['reddit'],
    });
    if (!('draft' in r)) throw new Error('draft not created');
    const d = await pub.edit(r.draft.id, { body: 'v2' });
    expect(await pub.approve(d.id, d.version, ADMIN)).toMatchObject({ status: 'partial' });
    await expect(pub.edit(d.id, { body: 'v3' })).rejects.toThrow(/outstanding Reddit hand-off/);

    const url = '/r/TheNextEpoch/comments/ack/t/';
    const staleKeys = [publishKey(r.draft), `${G}:${d.id}:${d.createdAt}`];
    for (const stale of staleKeys)
      expect(await h.deliver(B.receipt(SUB, h.now(), stale, 't3_ack', url))).toBe('ignored');
    expect(pub.store.recordRedditHandoff(d.id, 1, h.now() + PUBLISH_WINDOW_MS)).toBe(false);
    expect(pub.store.recordRedditHandoff(d.id, 2, h.now() + PUBLISH_WINDOW_MS)).toBe(true);
    await expect(pub.discard(d.id)).rejects.toThrow(/until it expires/);

    expect(await h.deliver(B.publishFailed(SUB, h.now(), publishKey(d), 'temporary failure'))).toBe(
      'receipt',
    );
    await expect(pub.edit(d.id, { body: 'v3' })).rejects.toThrow(/outstanding Reddit hand-off/);
    expect(await h.deliver(B.receipt(SUB, h.now(), publishKey(d), 't3_ack', url))).toBe('receipt');
    expect(pub.store.delivery(d.id, 'reddit')).toMatchObject({ draftVersion: 2, status: 'delivered' });
  });

  it('retains one Reddit publication per draft when a later version is submitted', async () => {
    const h = harness();
    const rd = fakeReddit();
    const d = await approvedRedditDraft(h);
    const old = await handoffCode(d, 'TheNextEpoch', SECRET, h.now());
    const newer = await handoffCode(
      { ...d, version: d.version + 1, body: 'new text' },
      'TheNextEpoch',
      SECRET,
      h.now(),
    );
    expect(await BP.publishEnvelope(old, rd.deps(h.now()))).toMatchObject({ status: 'published' });
    expect(await BP.publishEnvelope(newer, rd.deps(h.now()))).toMatchObject({
      status: 'rejected',
      reason: 'a different version of this draft was already published or attempted',
    });
    expect(rd.posts).toHaveLength(1);
  });

  it('keeps an uncertain Reddit receipt out of the retry path until reconciled', async () => {
    const h = harness();
    const d = await approvedRedditDraft(h);
    const pub = h.hub.publishing;
    expect(await h.deliver(B.publishFailed(SUB, h.now(), publishKey(d), 'Outcome uncertain', true))).toBe(
      'receipt',
    );
    expect(pub.store.delivery(d.id, 'reddit')).toMatchObject({ status: 'unknown', attempts: 1 });
    expect(await pub.retry(d.id)).toMatchObject({ status: 'partial' });
    expect(pub.store.delivery(d.id, 'reddit')).toMatchObject({ status: 'unknown', attempts: 1 });
    expect(
      await h.deliver(B.receipt(SUB, h.now(), publishKey(d), 't3_ack', '/r/TheNextEpoch/comments/ack/t/')),
    ).toBe('receipt');
    expect(pub.store.delivery(d.id, 'reddit')).toMatchObject({ status: 'delivered' });
  });

  it('moves an interrupted Reddit send to reconciliation during startup recovery', async () => {
    const h = harness();
    const d = await approvedRedditDraft(h);
    const pub = h.hub.publishing;
    h.env.db.run("UPDATE publication_deliveries SET status = 'sending' WHERE draft_id = ?", [d.id]);
    expect(pub.recover(0)).toBe(1);
    expect(pub.store.delivery(d.id, 'reddit')).toMatchObject({ status: 'unknown' });
    await expect(pub.discard(d.id)).rejects.toThrow(/Reconcile the Reddit outcome/);
  });

  it('keeps the draft awaiting acknowledgment if the receipt is delayed, and survives a restart', async () => {
    const h = harness();
    const d = await approvedRedditDraft(h);
    h.tick(3 * 3_600_000);
    expect(h.hub.publishing.recover()).toBe(0); // awaiting-bridge is not "stuck sending"
    expect(h.hub.publishing.store.delivery(d.id, 'reddit')!.status).toBe('awaiting-bridge');
  });

  it('does not enable the external endpoint without configuration', () => {
    const a = redditAdapter({
      enabled: () => true,
      subreddit: () => 'TheNextEpoch',
      secret: () => SECRET,
      endpoint: () => null,
    });
    return expect(
      a.publishDraft({
        id: 1,
        guildId: G,
        createdAt: T0,
        title: 'T',
        body: 'B',
        links: [],
        variants: {},
      } as unknown as Draft),
    ).resolves.toMatchObject({ status: 'awaiting-bridge' });
  });
});

// ── 5. Security regressions ──────────────────────────────────────────────────

describe('bridge security', () => {
  it('only processes signed webhook messages in the private ingest channel', () => {
    const h = harness();
    const m = (
      over: Partial<{ guildId: string | null; channelId: string; webhookId: string | null; content: string }>,
    ) =>
      h.hub.isBridgeMessage({
        guildId: G,
        channelId: 'BOT-STATUS',
        webhookId: 'w1',
        content: `${EVENT_PREFIX}.1.x.y`,
        ...over,
      });
    expect(m({})).toBe(true);
    expect(m({ channelId: 'REDDIT-FEED' })).toBe(false); // wrong channel
    expect(m({ webhookId: null })).toBe(false); // a member or bot typing the prefix
    expect(m({ content: 'hello' })).toBe(false);
    expect(m({ guildId: null })).toBe(false);
  });

  it('rejects replayed, oversized and stale events', async () => {
    const h = harness();
    const ev = created();
    const content = await seal(EVENT_PREFIX, SECRET, { ...ev, ts: T0 }, T0);
    const send = () => h.hub.onBridgeMessage({ guildId: G, channelId: 'BOT-STATUS', id: 'x', content });
    expect(await send()).toBe('post');
    expect(await send()).toBe('ignored'); // replay within the window: duplicate
    h.tick(16 * MIN);
    expect(await send()).toBe('rejected'); // replay after the window
    expect(
      await h.hub.onBridgeMessage({
        guildId: G,
        channelId: 'BOT-STATUS',
        id: 'y',
        content: 'E'.repeat(MAX_ENVELOPE + 10),
      }),
    ).toBe('rejected');
  });

  it('catches up after downtime using Discord’s delivery time, without reopening replay attacks', async () => {
    // Regression: the host slept 10 hours; Bridge messages waited in #bot-status and were rejected as stale.
    const h = harness();
    const deliveredAt = h.now();
    const env = await seal(EVENT_PREFIX, SECRET, { ...created(), ts: deliveredAt }, deliveredAt);
    h.tick(10 * 3_600_000); // EPOCH wakes up and reads the backlog
    const read = (postedAt: number, id: string) =>
      h.hub.onBridgeMessage({ guildId: G, channelId: 'BOT-STATUS', id, content: env, postedAt });
    expect(await read(deliveredAt, 'late')).toBe('post'); // genuine late delivery: processed
    expect(h.feed()).toHaveLength(1);
    // The same captured envelope re-posted now: Discord stamps it now, the signed time is 10 h old → rejected.
    const replay = await seal(
      EVENT_PREFIX,
      SECRET,
      { ...created(post({ id: 'zz1', permalink: '/r/TheNextEpoch/comments/zz1/x/' })), ts: deliveredAt },
      deliveredAt,
    );
    expect(
      await h.hub.onBridgeMessage({
        guildId: G,
        channelId: 'BOT-STATUS',
        id: 'r',
        content: replay,
        postedAt: h.now(),
      }),
    ).toBe('rejected');
    // Backlog older than seven days is discarded.
    h.tick(8 * 86_400_000);
    expect(await read(deliveredAt, 'ancient')).toBe('rejected');
  });

  it('accepts the previous secret only while it is configured (rotation)', async () => {
    const h = harness();
    process.env.REDDIT_BRIDGE_SECRET_PREVIOUS = PREV;
    expect(await h.deliver(B.heartbeat(SUB, T0, 'x'), PREV)).toBe('heartbeat');
    expect(h.hub.reddit.signingKey(G)?.key).toBe('previous'); // rotation not finished on the Bridge side
    h.tick(MIN);
    expect(await h.deliver(B.heartbeat(SUB, h.now(), 'x'))).toBe('heartbeat');
    expect(h.hub.reddit.signingKey(G)?.key).toBe('current'); // now safe to retire the previous secret
    delete process.env.REDDIT_BRIDGE_SECRET_PREVIOUS;
    h.tick(MIN);
    expect(await h.deliver(B.heartbeat(SUB, h.now(), 'x'), PREV)).toBe('rejected');
  });

  it('links only to the configured subreddit and rejects injected permalinks', () => {
    expect(safePermalink('/r/TheNextEpoch/comments/abc/t/c1/', 'TheNextEpoch')).not.toBeNull();
    for (const bad of [
      '/r/TheNextEpoch/comments/abc/t/../../evil',
      '//evil.example/r/TheNextEpoch/comments/a/b/',
      '/r/TheNextEpoch/comments/abc/t/?x=javascript:',
      '/r/Other/comments/a/b/',
    ])
      expect(safePermalink(bad, 'TheNextEpoch')).toBeNull();
    expect(safePermalink('/r/x/comments/a/b/', 'bad name(')).toBeNull();
  });

  it('prunes posts, comments and receipts after the 90-day retention stated in the privacy policy', async () => {
    const h = harness({ comments: true });
    await h.deliver(created());
    await h.deliver(
      B.commentCreated(
        { id: 'c1', postId: 'abc123', permalink: '/r/TheNextEpoch/comments/abc123/x/c1/' },
        'a',
        SUB,
        T0,
      ),
    );
    h.tick(91 * 86_400_000);
    h.hub.reddit.prune(90);
    for (const t of ['reddit_posts', 'reddit_comments', 'reddit_events'])
      expect(h.env.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)!.n).toBe(0);
  });

  it('records rejected events by hash only and never stores Reddit text', async () => {
    const h = harness();
    await h.deliver(
      created(post({ title: 'SECRET TITLE TEXT' })),
      'wrong-secret-wrong-secret-wrong-secret-1',
    );
    await h.deliver(
      created(post({ id: 'ok1', permalink: '/r/TheNextEpoch/comments/ok1/x/', selftext: 'PRIVATE BODY' })),
    );
    const dump =
      JSON.stringify(h.env.db.all('SELECT * FROM reddit_events')) +
      JSON.stringify(h.env.db.all('SELECT * FROM reddit_posts'));
    expect(dump).not.toContain('SECRET TITLE TEXT');
    expect(dump).not.toContain('PRIVATE BODY');
  });
});

// ── 6. Scheduler lifecycle contract (devvit.json) and migrations ─────────────

describe('scheduler lifecycle and configuration contract', () => {
  const cfg = JSON.parse(
    readFileSync(new URL('../../apps/epoch-bridge/devvit.json', import.meta.url), 'utf8'),
  ) as {
    scheduler: { tasks: Record<string, { endpoint: string; cron?: string }> };
    triggers: Record<string, string>;
    permissions: { http: { domains: string[] } };
    server: { externalEndpoints?: unknown };
  };

  it('declares exactly one cron-managed heartbeat (Devvit reschedules it on install/upgrade; it cannot multiply)', () => {
    const tasks = Object.values(cfg.scheduler.tasks);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toEqual({ endpoint: '/internal/scheduler/heartbeat', cron: '*/30 * * * *' });
  });

  it('sends a first heartbeat on install and upgrade, and a late one with events when overdue', () => {
    expect(cfg.triggers.onAppInstall).toBe('/internal/triggers/on-app-install');
    expect(cfg.triggers.onAppUpgrade).toBe('/internal/triggers/on-app-upgrade');
    expect(B.heartbeatDue(null, T0)).toBe(true);
    expect(B.heartbeatDue(T0, T0 + 29 * MIN)).toBe(false);
    expect(B.heartbeatDue(T0, T0 + 30 * MIN)).toBe(true);
    expect(B.HEARTBEAT_INTERVAL_MS).toBe(HEARTBEAT_INTERVAL_MS);
  });

  it('only allows discord.com and keeps the external endpoint undeclared', () => {
    expect(cfg.permissions.http.domains).toEqual(['discord.com']);
    expect(cfg.server.externalEndpoints).toBeUndefined();
  });

  it('migration 012 is present and applied', () => {
    expect(readMigrations().map((m) => m.version)).toContain(12);
    const env = testEnv();
    const cols = env.db
      .all<{ name: string }>("SELECT name FROM pragma_table_info('reddit_posts')")
      .map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['notify_attempts', 'next_notify_at']));
    expect(env.db.all("SELECT name FROM sqlite_master WHERE name = 'reddit_comments'")).toHaveLength(1);
  });
});
