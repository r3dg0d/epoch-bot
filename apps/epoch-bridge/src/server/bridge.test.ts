// MOCKED: no Reddit, Discord or network access. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentCreated, deliver, heartbeat, postCreated, WEBHOOK_RE } from './events.ts';
import { publishEnvelope, type PublishDeps } from './publish.ts';
import { EVENT_PREFIX, PUBLISH_PREFIX, open, seal, validateEvent } from './protocol.ts';

const SECRET = 'bridge-test-secret-0123456789abcdef-XYZ';
const SUB = { id: 't5_abc12', name: 'TheNextEpoch' };
const NOW = Date.UTC(2026, 10, 27, 12);
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const post = {
  id: 't3_abc123',
  title: 'Partial reprogramming in mice',
  selftext: 'x'.repeat(500),
  permalink: '/r/TheNextEpoch/comments/abc123/partial/',
  thumbnail: 'https://i.redd.it/a.png',
  nsfw: false,
  isSpoiler: false,
  spam: false,
  deleted: false,
  createdAt: NOW / 1000,
  linkFlair: { text: 'Research' },
};

test('new posts become minimal, valid events; spam and deleted posts produce nothing', () => {
  const ev = postCreated(post, 'futurist42', SUB, NOW)!;
  assert.equal(validateEvent(ev).ok, true);
  assert.equal(ev.id, 'post.created:t3_abc123');
  assert.equal(ev.data.createdAt, NOW);
  assert.ok(String(ev.data.preview).length <= 300);
  assert.equal(postCreated({ ...post, spam: true }, 'x', SUB, NOW), null);
  assert.equal(postCreated({ ...post, deleted: true }, 'x', SUB, NOW), null);
  const nsfw = postCreated({ ...post, nsfw: true }, 'x', SUB, NOW)!;
  assert.equal(nsfw.data.preview, null);
  assert.equal(nsfw.data.thumbnail, null);
  assert.equal(
    postCreated({ ...post, thumbnail: 'https://evil.example/x.png' }, 'x', SUB, NOW)!.data.thumbnail,
    null,
  );
  assert.equal(
    validateEvent(
      commentCreated(
        { id: 'c1', postId: 'abc123', body: 'hi', permalink: '/r/TheNextEpoch/comments/abc123/x/c1/' },
        'a',
        SUB,
        NOW,
      ),
    ).ok,
    true,
  );
});

test('delivery only targets Discord webhooks, disables mentions and retries rate limits', async () => {
  assert.equal(WEBHOOK_RE.test('https://evil.example/api/webhooks/1/2'), false);
  assert.deepEqual(
    await deliver(heartbeat(SUB, NOW, 'x'), { webhookUrl: 'https://evil.example/hook', secret: SECRET }, () =>
      Promise.reject(new Error('no')),
    ),
    {
      ok: false,
      retryable: false,
      error: 'webhook URL is not a Discord webhook',
    },
  );
  const bodies: string[] = [];
  let n = 0;
  const http = (_url: string, init: RequestInit) => {
    bodies.push(init.body as string);
    n++;
    return Promise.resolve(
      n === 1
        ? new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 })
        : new Response('{}', { status: 200 }),
    );
  };
  const r = await deliver(heartbeat(SUB, NOW, 'x'), { webhookUrl: HOOK, secret: SECRET }, http, () =>
    Promise.resolve(),
  );
  assert.deepEqual(r, { ok: true });
  assert.equal(n, 2);
  const sent = JSON.parse(bodies[1]!) as { content: string; allowed_mentions: unknown };
  assert.deepEqual(sent.allowed_mentions, { parse: [] });
  const opened = await open(EVENT_PREFIX, sent.content, [SECRET], {
    now: NOW,
    windowMs: 60_000,
    maxLength: 1900,
  });
  assert.equal(opened.ok, true);
  const gone = await deliver(heartbeat(SUB, NOW, 'x'), { webhookUrl: HOOK, secret: SECRET }, () =>
    Promise.resolve(new Response('', { status: 404 })),
  );
  assert.deepEqual(gone, { ok: false, retryable: false, error: 'HTTP 404' });
});

function deps(over: Partial<PublishDeps> = {}) {
  const store = new Map<string, string>();
  const locks = new Set<string>();
  const posts: string[] = [];
  const d: PublishDeps = {
    secrets: [SECRET],
    subredditName: 'TheNextEpoch',
    now: NOW,
    getKey: (k) => Promise.resolve(store.get(k) ?? null),
    setKey: (k, v, expected) => Promise.resolve(store.get(k) === expected && !!store.set(k, v)),
    beginSubmit: (k, v) => Promise.resolve(!store.has(k) && !!store.set(k, v)),
    clearSubmit: (k, expected) => Promise.resolve(store.get(k) === expected && store.delete(k)),
    claim: (k) => Promise.resolve(locks.has(k) ? false : (locks.add(k), true)),
    release: (k) => Promise.resolve(void locks.delete(k)),
    flairId: (t) => Promise.resolve(t === 'Research' ? 'flair-1' : null),
    submit: (o) => {
      posts.push(`${o.title}|${o.flairId ?? ''}`);
      return Promise.resolve({ id: 't3_new1', permalink: '/r/TheNextEpoch/comments/new1/t/' });
    },
    ...over,
  };
  return { d, posts, locks };
}
const req = (over: Record<string, unknown> = {}) => ({
  v: 1,
  key: `600000000000000006:5:${NOW}`,
  subreddit: 'TheNextEpoch',
  title: 'Title',
  body: 'Body',
  flair: 'Research',
  ts: NOW,
  ...over,
});

test('publishes a signed request once, with flair, and returns the existing post on repeat', async () => {
  const { d, posts } = deps();
  const code = await seal(PUBLISH_PREFIX, SECRET, req(), NOW);
  const first = await publishEnvelope(code, d);
  assert.equal(first.status, 'published');
  const again = await publishEnvelope(code, d);
  assert.equal(again.status, 'existing');
  assert.deepEqual(posts, ['Title|flair-1']);
});

test('reuses a legacy Redis record only for the first version', async () => {
  const legacy = req().key;
  const { d, posts } = deps({
    getKey: (key) => Promise.resolve(key === legacy ? 't3_old|/r/TheNextEpoch/comments/old/t/' : null),
  });
  const first = await seal(PUBLISH_PREFIX, SECRET, req({ key: `${legacy}:1` }), NOW);
  const next = await seal(PUBLISH_PREFIX, SECRET, req({ key: `${legacy}:2` }), NOW);
  const result = await publishEnvelope(first, d);
  assert.equal(result.status, 'existing');
  if (result.status === 'existing') assert.equal(result.postId, 't3_old');
  assert.equal((await publishEnvelope(next, d)).status, 'rejected');
  assert.deepEqual(posts, []);
});

test('rejects forged, expired, foreign-subreddit and malformed requests', async () => {
  const { d, posts } = deps();
  assert.equal(
    (
      await publishEnvelope(
        await seal(PUBLISH_PREFIX, 'attacker-secret-attacker-secret-12345', req(), NOW),
        d,
      )
    ).status,
    'rejected',
  );
  assert.deepEqual(
    await publishEnvelope(await seal(PUBLISH_PREFIX, SECRET, req(), NOW - 25 * 3_600_000), d),
    {
      status: 'rejected',
      reason: 'outside time window',
    },
  );
  const foreign = await publishEnvelope(
    await seal(PUBLISH_PREFIX, SECRET, req({ subreddit: 'SomeoneElse' }), NOW),
    d,
  );
  assert.equal(foreign.status, 'rejected');
  assert.equal(
    (await publishEnvelope(await seal(PUBLISH_PREFIX, SECRET, req({ extra: 1 }), NOW), d)).status,
    'rejected',
  );
  assert.equal((await publishEnvelope('not a code', d)).status, 'rejected');
  assert.deepEqual(posts, []);
});

test('a failed submit releases the lock so a retry can succeed, and concurrent attempts are refused', async () => {
  let fail = true;
  const { d, locks } = deps({
    submit: () =>
      fail
        ? Promise.reject(new Error('RATELIMIT: try again later'))
        : Promise.resolve({ id: 't3_x', permalink: '/r/TheNextEpoch/comments/x/t/' }),
  });
  const code = await seal(PUBLISH_PREFIX, SECRET, req(), NOW);
  const r1 = await publishEnvelope(code, d);
  assert.equal(r1.status, 'failed');
  assert.equal(locks.size, 0);
  fail = false;
  assert.equal((await publishEnvelope(code, d)).status, 'published');
  const { d: d2, locks: l2 } = deps();
  l2.add(req().key);
  assert.equal((await publishEnvelope(code, d2)).status, 'busy');
});

test('blocks a blind retry after Reddit accepts a post but the receipt write fails', async () => {
  const post = { id: 't3_new1', permalink: '/r/TheNextEpoch/comments/new1/t/' };
  const { d, posts } = deps({ confirmPost: (id) => Promise.resolve(id === post.id ? post : null) });
  const realSet = d.setKey;
  let failWrite = true;
  d.setKey = (...args) => (failWrite ? Promise.reject(new Error('Redis unavailable')) : realSet(...args));
  const code = await seal(PUBLISH_PREFIX, SECRET, req(), NOW);
  assert.equal((await publishEnvelope(code, d)).status, 'unknown');
  assert.equal((await publishEnvelope(code, d)).status, 'unknown');
  assert.equal(posts.length, 1);
  failWrite = false;
  assert.equal((await publishEnvelope(code, d, undefined, { postId: 't3_other' })).status, 'rejected');
  assert.equal((await publishEnvelope(code, d, undefined, { postId: post.id })).status, 'existing');
  assert.equal((await publishEnvelope(code, d)).status, 'existing');
  assert.equal(posts.length, 1);
});

test('allows a deliberate retry of an absent post after the reconciliation wait', async () => {
  const { d, posts } = deps();
  const submit = d.submit;
  d.submit = () => Promise.reject(new Error('Reddit request timed out'));
  const code = await seal(PUBLISH_PREFIX, SECRET, req(), NOW);
  assert.equal((await publishEnvelope(code, d)).status, 'unknown');
  assert.equal((await publishEnvelope(code, d, undefined, { confirmedAbsent: true })).status, 'rejected');
  d.submit = submit;
  d.now += 10 * 60_000;
  assert.equal((await publishEnvelope(code, d, undefined, { confirmedAbsent: true })).status, 'published');
  assert.equal(posts.length, 1);
});

test('comments: spam/deleted are skipped, removals are valid events, heartbeat timing is bounded', async () => {
  const {
    commentCreated: cc,
    commentRemoved,
    heartbeatDue,
    HEARTBEAT_INTERVAL_MS,
  } = await import('./events.ts');
  const c = { id: 'c1', postId: 'abc123', body: 'hi', permalink: '/r/TheNextEpoch/comments/abc123/x/c1/' };
  assert.equal(cc({ ...c, spam: true }, 'a', SUB, NOW), null);
  assert.equal(cc({ ...c, deleted: true }, 'a', SUB, NOW), null);
  const removed = commentRemoved('c1', 'abc123', SUB, NOW);
  assert.equal(validateEvent(removed).ok, true);
  assert.equal(removed.object, 't1_c1');
  assert.equal(heartbeatDue(null, NOW), true);
  assert.equal(heartbeatDue(NOW, NOW + HEARTBEAT_INTERVAL_MS - 1), false);
  assert.equal(heartbeatDue(NOW, NOW + HEARTBEAT_INTERVAL_MS), true);
});
