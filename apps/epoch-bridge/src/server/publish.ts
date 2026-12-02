/**
 * Publishing an EPOCH-approved draft to the installed subreddit. The request must carry a valid
 * EPOCH signature, target this subreddit only, and is idempotent: a key that was already published
 * returns the existing post instead of creating a second one.
 */
import {
  PUBLISH_PREFIX,
  PUBLISH_WINDOW_MS,
  open,
  parsePublishKey,
  validatePublish,
  type PublishRequest,
} from './protocol.ts';

export interface PublishDeps {
  secrets: string[];
  subredditName: string;
  now: number;
  /** Idempotency store (Redis in production). */
  getKey: (key: string) => Promise<string | null>;
  setKey: (key: string, value: string, expected: string) => Promise<boolean>;
  beginSubmit: (key: string, value: string) => Promise<boolean>;
  clearSubmit: (key: string, expected: string) => Promise<boolean>;
  confirmPost?: (
    postId: string,
    request: PublishRequest,
    submittedAt: number,
  ) => Promise<{ id: string; permalink: string } | null>;
  /** Claim the key for this attempt (SET NX); false if another attempt holds it. */
  claim: (key: string) => Promise<boolean>;
  release: (key: string) => Promise<void>;
  flairId: (text: string) => Promise<string | null>;
  submit: (opts: {
    subredditName: string;
    title: string;
    text: string;
    flairId?: string;
  }) => Promise<{ id: string; permalink: string }>;
}

export type PublishResult =
  | { status: 'published'; postId: string; permalink: string; req: PublishRequest }
  | { status: 'existing'; postId: string; permalink: string; req: PublishRequest }
  | { status: 'rejected'; reason: string; req?: PublishRequest }
  | { status: 'busy'; req: PublishRequest }
  | { status: 'failed'; error: string; req: PublishRequest }
  | { status: 'unknown'; error: string; req: PublishRequest };

export type Reconciliation = { postId: string } | { confirmedAbsent: true };
const UNKNOWN =
  'Reddit may have published this draft. Reconcile it in the moderator form before trying again.';
const MISSING_POST_WAIT_MS = 10 * 60_000;

export async function publishEnvelope(
  envelope: string,
  d: PublishDeps,
  windowMs = PUBLISH_WINDOW_MS,
  reconciliation?: Reconciliation,
): Promise<PublishResult> {
  const opened = await open(PUBLISH_PREFIX, envelope, d.secrets, { now: d.now, windowMs, maxLength: 60_000 });
  if (!opened.ok) return { status: 'rejected', reason: opened.reason };
  const v = validatePublish(opened.value);
  if (!v.ok) return { status: 'rejected', reason: v.reason };
  const req = v.req;
  if (req.subreddit.toLowerCase() !== d.subredditName.toLowerCase())
    return { status: 'rejected', reason: `this code is for r/${req.subreddit}`, req };
  const key = parsePublishKey(req.key);
  if (!key) return { status: 'rejected', reason: 'bad key', req };
  const unknown = (): PublishResult => ({ status: 'unknown', error: UNKNOWN, req });
  const existing = (record: string): PublishResult => {
    const [postId, permalink, version] = record.split('|') as [string, string, string?];
    if (Number(version ?? 1) !== key.version)
      return {
        status: 'rejected',
        reason: 'a different version of this draft was already published or attempted',
        req,
      };
    return postId === 'submitting' ? unknown() : { status: 'existing', postId, permalink, req };
  };
  const previous = await d.getKey(key.identity);
  if (previous && (!reconciliation || !previous.startsWith('submitting|'))) return existing(previous);
  if (!(await d.claim(key.identity))) return { status: 'busy', req };
  try {
    const record = await d.getKey(key.identity);
    if (reconciliation && record) {
      if (existing(record).status !== 'unknown') return existing(record);
      const submittedAt = Number(record.split('|')[1]);
      if ('postId' in reconciliation) {
        const post = await d.confirmPost?.(reconciliation.postId, req, submittedAt);
        if (!post) return { status: 'rejected', reason: 'the Reddit post does not match this draft', req };
        if (!(await d.setKey(key.identity, `${post.id}|${post.permalink}|${key.version}`, record)))
          return unknown();
        return { status: 'existing', postId: post.id, permalink: post.permalink, req };
      }
      if (d.now - submittedAt < MISSING_POST_WAIT_MS)
        return {
          status: 'rejected',
          reason: 'wait ten minutes after the attempt before confirming it is absent',
          req,
        };
      if (!(await d.clearSubmit(key.identity, record))) return unknown();
    } else if (record) return existing(record);
    else if (reconciliation && 'postId' in reconciliation)
      return { status: 'rejected', reason: 'no uncertain publication to reconcile', req };

    const flairId = req.flair ? await d.flairId(req.flair) : null;
    // This marker has no expiry. After it is written, loss of this worker or its response requires reconciliation.
    const marker = `submitting|${d.now}|${key.version}`;
    if (!(await d.beginSubmit(key.identity, marker))) return unknown();
    let post;
    try {
      post = await d.submit({
        subredditName: d.subredditName,
        title: req.title,
        text: req.body,
        ...(flairId ? { flairId } : {}),
      });
    } catch (err) {
      const error = (err as Error).message.slice(0, 300);
      if (!/^RATELIMIT:/i.test(error) || !(await d.clearSubmit(key.identity, marker))) return unknown();
      return { status: 'failed', error, req };
    }
    if (!(await d.setKey(key.identity, `${post.id}|${post.permalink}|${key.version}`, marker)))
      return unknown();
    return { status: 'published', postId: post.id, permalink: post.permalink, req };
  } catch {
    return unknown();
  } finally {
    await d.release(key.identity).catch(() => undefined);
  }
}
