/**
 * Publishing an EPOCH-approved draft to the installed subreddit. The request must carry a valid
 * EPOCH signature, target this subreddit only, and is idempotent: a key that was already published
 * returns the existing post instead of creating a second one.
 */
import { PUBLISH_PREFIX, PUBLISH_WINDOW_MS, open, validatePublish, type PublishRequest } from './protocol.ts';

export interface PublishDeps {
  secrets: string[];
  subredditName: string;
  now: number;
  /** Idempotency store (Redis in production). */
  getKey: (key: string) => Promise<string | null>;
  setKey: (key: string, value: string) => Promise<void>;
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
  | { status: 'failed'; error: string; req: PublishRequest };

export async function publishEnvelope(
  envelope: string,
  d: PublishDeps,
  windowMs = PUBLISH_WINDOW_MS,
): Promise<PublishResult> {
  const opened = await open(PUBLISH_PREFIX, envelope, d.secrets, { now: d.now, windowMs, maxLength: 60_000 });
  if (!opened.ok) return { status: 'rejected', reason: opened.reason };
  const v = validatePublish(opened.value);
  if (!v.ok) return { status: 'rejected', reason: v.reason };
  const req = v.req;
  if (req.subreddit.toLowerCase() !== d.subredditName.toLowerCase())
    return { status: 'rejected', reason: `this code is for r/${req.subreddit}`, req };
  const done = await d.getKey(req.key);
  if (done) {
    const [postId, permalink] = done.split('|') as [string, string];
    return { status: 'existing', postId, permalink, req };
  }
  if (!(await d.claim(req.key))) return { status: 'busy', req };
  try {
    const flairId = req.flair ? await d.flairId(req.flair) : null;
    const post = await d.submit({
      subredditName: d.subredditName,
      title: req.title,
      text: req.body,
      ...(flairId ? { flairId } : {}),
    });
    await d.setKey(req.key, `${post.id}|${post.permalink}`);
    return { status: 'published', postId: post.id, permalink: post.permalink, req };
  } catch (err) {
    await d.release(req.key);
    return { status: 'failed', error: (err as Error).message.slice(0, 300), req };
  }
}
