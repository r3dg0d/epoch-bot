/**
 * EPOCH Bridge — Devvit server. Connects r/TheNextEpoch to EPOCH, The Next Epoch's Discord bot:
 * new safety-checked posts are announced in Discord, and moderators can publish EPOCH-approved
 * drafts to the subreddit. See README.md for what is sent where.
 */
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { context, createServer, getServerPort, reddit, redis, settings } from '@devvit/web/server';
import type {
  MenuItemRequest,
  OnAppInstallRequest,
  OnAppUpgradeRequest,
  OnCommentCreateRequest,
  OnCommentDeleteRequest,
  OnPostCreateRequest,
  OnPostDeleteRequest,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared';
import type { BridgeEvent } from './protocol.ts';
import {
  commentCreated,
  commentRemoved,
  deliver,
  heartbeat,
  heartbeatDue,
  postCreated,
  postRemoved,
  publishFailed,
  receipt,
  snapshot,
} from './events.ts';
import { publishEnvelope, type Reconciliation } from './publish.ts';

const OUTBOX = 'epoch:outbox';
const LAST_HEARTBEAT = 'epoch:last-heartbeat';
const OUTBOX_MAX_AGE_MS = 24 * 3_600_000;

async function config() {
  const [webhookUrl, secret, secretPrev, sendComments] = await Promise.all([
    settings.get<string>('discordWebhookUrl'),
    settings.get<string>('signingSecret'),
    settings.get<string>('signingSecretPrevious'),
    settings.get<boolean>('sendComments'),
  ]);
  return {
    webhookUrl: webhookUrl ?? '',
    secret: secret ?? '',
    secrets: [secret, secretPrev].filter((s): s is string => !!s && s.length >= 32),
    sendComments: sendComments === true,
  };
}

function sub(): { id: string; name: string } {
  return { id: context.subredditId ?? 't5_unknown', name: context.subredditName ?? 'unknown' };
}

/** Deliver now; if Discord is unavailable, keep the event for the scheduler to retry (idempotent in EPOCH). */
async function emit(ev: BridgeEvent | null): Promise<boolean> {
  if (!ev) return false;
  const cfg = await config();
  if (!cfg.webhookUrl || cfg.secret.length < 32) {
    console.log('EPOCH Bridge is not configured yet (webhook URL / signing secret); event skipped');
    return false;
  }
  const r = await deliver(ev, cfg, fetch);
  if (!r.ok) {
    console.log(
      `event ${ev.type} delivery failed (${r.error}); ${r.retryable ? 'queued for retry' : 'dropped'}`,
    );
    if (r.retryable) await redis.hSet(OUTBOX, { [ev.id]: JSON.stringify(ev) });
    return false;
  }
  if (ev.type === 'reddit.bridge.heartbeat') await redis.set(LAST_HEARTBEAT, String(ev.ts));
  return true;
}

/** Send a heartbeat (and member count) now if none was delivered in the last interval. */
async function heartbeatIfDue(force = false): Promise<boolean> {
  const now = Date.now();
  const last = await redis.get(LAST_HEARTBEAT).then((v) => (v ? Number(v) : null));
  if (!force && !heartbeatDue(last, now)) return false;
  const ok = await emit(heartbeat(sub(), now, 'moderator-handoff'));
  const s = await reddit.getCurrentSubreddit().catch(() => null);
  await emit(snapshot(sub(), now, s ? s.numberOfSubscribers : null));
  return ok;
}

/** Retry queued events (called by the scheduler). Events older than a day are dropped. */
async function flushOutbox(): Promise<number> {
  const cfg = await config();
  const queued = await redis.hGetAll(OUTBOX);
  let sent = 0;
  for (const [id, raw] of Object.entries(queued)) {
    const ev = JSON.parse(raw) as BridgeEvent;
    if (Date.now() - ev.ts > OUTBOX_MAX_AGE_MS) {
      await redis.hDel(OUTBOX, [id]);
      continue;
    }
    // Re-sign with a fresh timestamp so EPOCH's replay window accepts it; the event id is unchanged.
    const r = await deliver({ ...ev, ts: Date.now() }, cfg, fetch);
    if (r.ok || !r.retryable) await redis.hDel(OUTBOX, [id]);
    if (r.ok) sent++;
  }
  return sent;
}

const app = new Hono();
const internal = new Hono();

// ── Triggers ─────────────────────────────────────────────────────────────────

internal.post('/triggers/on-post-create', async (c) => {
  const input = await c.req.json<OnPostCreateRequest>();
  if (input.post && (await emit(postCreated(input.post, input.author?.name ?? null, sub(), Date.now()))))
    await heartbeatIfDue();
  return c.json<TriggerResponse>({}, 200);
});

internal.post('/triggers/on-post-delete', async (c) => {
  const input = await c.req.json<OnPostDeleteRequest>();
  if (input.postId) await emit(postRemoved(input.postId, sub(), Date.now()));
  return c.json<TriggerResponse>({}, 200);
});

internal.post('/triggers/on-comment-create', async (c) => {
  const input = await c.req.json<OnCommentCreateRequest>();
  if ((await config()).sendComments && input.comment)
    await emit(
      commentCreated(
        {
          id: input.comment.id,
          postId: input.comment.postId,
          body: input.comment.body,
          permalink: input.comment.permalink,
          spam: input.comment.spam,
          deleted: input.comment.deleted,
        },
        input.author?.name ?? null,
        sub(),
        Date.now(),
      ),
    );
  return c.json<TriggerResponse>({}, 200);
});

internal.post('/triggers/on-comment-delete', async (c) => {
  const input = await c.req.json<OnCommentDeleteRequest>();
  if ((await config()).sendComments && input.commentId)
    await emit(commentRemoved(input.commentId, input.postId || null, sub(), Date.now()));
  return c.json<TriggerResponse>({}, 200);
});

// Immediate first contact on install and on every upgrade. The 30-minute cron is (re)scheduled by Devvit
// from devvit.json at those same moments, so it cannot multiply.
internal.post('/triggers/on-app-install', async (c) => {
  await c.req.json<OnAppInstallRequest>().catch(() => null);
  await heartbeatIfDue(true);
  return c.json<TriggerResponse>({}, 200);
});

internal.post('/triggers/on-app-upgrade', async (c) => {
  await c.req.json<OnAppUpgradeRequest>().catch(() => null);
  await heartbeatIfDue(true);
  return c.json<TriggerResponse>({}, 200);
});

// ── Scheduler: heartbeat, community snapshot, outbox retry ─────────────────────

internal.post('/scheduler/heartbeat', async (c) => {
  const ok = await heartbeatIfDue(true);
  const retried = await flushOutbox();
  console.log(`scheduled heartbeat: ${ok ? 'delivered' : 'not delivered'}; outbox retried ${retried}`);
  return c.json({}, 200);
});

// ── Moderator menu: publish an EPOCH-approved draft ────────────────────────────

internal.post('/menu/publish-draft', async (c) => {
  await c.req.json<MenuItemRequest>();
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'publishDraft',
        form: {
          title: 'Publish EPOCH draft',
          description:
            'Paste the signed code from EPOCH’s review card (Reddit hand-off code). It works once, for this subreddit, within 24 hours of approval.',
          acceptLabel: 'Publish',
          cancelLabel: 'Cancel',
          fields: [
            { name: 'code', label: 'Signed code', type: 'paragraph', required: true },
            { name: 'postId', label: 'Existing Reddit post ID (reconciliation only)', type: 'string' },
            {
              name: 'confirmedAbsent',
              label: 'I checked Reddit and confirmed the uncertain post is absent. Retry it.',
              type: 'boolean',
            },
          ],
        },
      },
    },
    200,
  );
});

async function replaceRedisValue(key: string, expected: string, value?: string): Promise<boolean> {
  const tx = await redis.watch(key);
  try {
    if ((await redis.get(key)) !== expected) {
      await tx.unwatch();
      return false;
    }
    await tx.multi();
    if (value === undefined) await tx.del(key);
    else await tx.set(key, value);
    return (await tx.exec())?.length === 1;
  } catch (err) {
    await tx.discard().catch(() => undefined);
    throw err;
  }
}

async function publish(envelope: string, reconciliation?: Reconciliation) {
  const cfg = await config();
  const subredditName = context.subredditName ?? '';
  const lease = crypto.randomUUID();
  return publishEnvelope(
    envelope,
    {
      secrets: cfg.secrets,
      subredditName,
      now: Date.now(),
      getKey: (k) => redis.get(`epoch:pub:${k}`).then((v) => v ?? null),
      setKey: (k, v, expected) => replaceRedisValue(`epoch:pub:${k}`, expected, v),
      beginSubmit: (k, v) => redis.set(`epoch:pub:${k}`, v, { nx: true }).then((r) => r === 'OK'),
      clearSubmit: (k, expected) => replaceRedisValue(`epoch:pub:${k}`, expected),
      confirmPost: async (id, req, submittedAt) => {
        if (!/^t3_[a-z0-9]+$/.test(id)) return null;
        const [post, app] = await Promise.all([
          reddit.getPostById(id as `t3_${string}`),
          reddit.getAppUser(),
        ]);
        if (
          !app ||
          post.authorName !== app.username ||
          post.subredditName.toLowerCase() !== req.subreddit.toLowerCase() ||
          post.title !== req.title ||
          (post.body ?? '').trim() !== req.body.trim() ||
          post.createdAt.getTime() < submittedAt - 60_000
        )
          return null;
        return { id: post.id, permalink: post.permalink };
      },
      claim: (k) =>
        redis
          .set(`epoch:pub-lock:${k}`, lease, { nx: true, expiration: new Date(Date.now() + 120_000) })
          .then((r) => r === 'OK'),
      release: (k) => replaceRedisValue(`epoch:pub-lock:${k}`, lease).then(() => undefined),
      flairId: async (text) => {
        const templates = await reddit.getPostFlairTemplates(subredditName).catch(() => []);
        return templates.find((t) => t.text.toLowerCase() === text.toLowerCase())?.id ?? null;
      },
      submit: async (o) => {
        const post = await reddit.submitPost(o);
        return { id: post.id, permalink: post.permalink };
      },
    },
    undefined,
    reconciliation,
  );
}

/** Defence in depth: the menu is moderator-only, but the form handler checks again before posting. */
async function isModerator(): Promise<boolean> {
  const username = await reddit.getCurrentUsername().catch(() => undefined);
  const subredditName = context.subredditName;
  if (!username || !subredditName) return false;
  const mods = await reddit
    .getModerators({ subredditName, username })
    .all()
    .catch(() => []);
  return mods.some((m) => m.username.toLowerCase() === username.toLowerCase());
}

internal.post('/form/publish-draft-submit', async (c) => {
  const { code, postId, confirmedAbsent } = await c.req.json<{
    code?: string;
    postId?: string;
    confirmedAbsent?: boolean;
  }>();
  if (!(await isModerator()))
    return c.json<UiResponse>(
      { showToast: 'Only moderators of this subreddit can publish EPOCH drafts.' },
      200,
    );
  const id = typeof postId === 'string' ? postId.trim().replace(/^(?!t3_)/, 't3_') : '';
  const reconciliation = id
    ? { postId: id }
    : confirmedAbsent === true
      ? { confirmedAbsent: true as const }
      : undefined;
  const r = await publish(String(code ?? ''), reconciliation);
  let toast: string;
  if (r.status === 'published' || r.status === 'existing') {
    await emit(receipt(sub(), Date.now(), r.req.key, r.postId, r.permalink));
    toast = r.status === 'published' ? 'Published. EPOCH has been notified.' : 'Already published earlier.';
  } else if (r.status === 'busy') toast = 'This draft is being published right now.';
  else if (r.status === 'unknown') {
    await emit(publishFailed(sub(), Date.now(), r.req.key, r.error, true));
    toast = r.error;
  } else if (r.status === 'failed') {
    await emit(publishFailed(sub(), Date.now(), r.req.key, r.error));
    toast = 'Reddit rejected the post. Nothing was published; EPOCH has been told.';
  } else toast = `Not published: ${r.reason}.`;
  return c.json<UiResponse>({ showToast: toast }, 200);
});

// Reachable only if Reddit grants the External Endpoints feature and it is declared in devvit.json
// (see README). The platform authenticates the managed token; EPOCH's signature is still required.
app.post('/external/publish', async (c) => {
  const { envelope } = await c.req.json<{ envelope?: string }>();
  const r = await publish(String(envelope ?? ''));
  if (r.status === 'published' || r.status === 'existing')
    return c.json({ postId: r.postId, permalink: r.permalink, existing: r.status === 'existing' }, 200);
  if (r.status === 'busy') return c.json({ error: 'busy' }, 409);
  if (r.status === 'unknown') return c.json({ error: 'outcome-unknown' }, 409);
  if (r.status === 'failed') return c.json({ error: 'reddit rejected the post' }, 502);
  return c.json({ error: r.reason }, 400);
});

app.route('/internal', internal);

serve({ fetch: app.fetch, createServer, port: getServerPort() });
