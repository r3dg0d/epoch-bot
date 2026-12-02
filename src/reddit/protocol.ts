/**
 * EPOCH ⇄ EPOCH Bridge wire protocol (version 1). This file is shared verbatim with
 * apps/epoch-bridge/src/server/protocol.ts (a test asserts the copies are identical) and depends only on
 * WebCrypto, so it runs in Node and in the Devvit server runtime.
 *
 * Bridge → Core (events): the Bridge posts `EPOCHBRIDGE1.<ts>.<payload>.<sig>` as a Discord webhook
 * message into a private staff channel; EPOCH Core reads it from the gateway, verifies and deletes it.
 * Core → Bridge (publish requests): `EPOCHPUB1.<ts>.<payload>.<sig>`, sent to the Bridge's external
 * endpoint (when Reddit grants access) or pasted by a moderator into the Bridge's form.
 *
 *   payload = base64url(JSON), sig = hex(HMAC-SHA256(secret, "<prefix>.<ts>.<payload>"))
 */

export const EVENT_PREFIX = 'EPOCHBRIDGE1';
export const PUBLISH_PREFIX = 'EPOCHPUB1';
export const SCHEMA_VERSION = 1;
/** Discord messages are limited to 2000 characters; events stay well below. */
export const MAX_ENVELOPE = 1900;
export const MAX_PUBLISH_ENVELOPE = 60_000;
/** Events older or newer than this are rejected (replay protection; idempotency covers the window). */
export const EVENT_WINDOW_MS = 15 * 60_000;
/** A moderator may paste a publish code up to a day after approval. */
export const PUBLISH_WINDOW_MS = 24 * 3_600_000;

export const EVENT_TYPES = [
  'reddit.post.created',
  'reddit.post.removed',
  'reddit.comment.created',
  'reddit.comment.removed',
  'reddit.community.snapshot',
  'reddit.bridge.heartbeat',
  'reddit.publication.receipt',
  'reddit.publication.failed',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface BridgeEvent {
  v: 1;
  /** Unique, stable per occurrence (e.g. "post.created:t3_abc"), used for idempotency. */
  id: string;
  type: EventType;
  subreddit: { id: string; name: string };
  /** The Reddit object (t3_/t1_ id) the event concerns, if any. */
  object: string | null;
  ts: number;
  data: Record<string, string | number | boolean | null>;
}

export interface PublishRequest {
  v: 1;
  /** Publication identity and approved version: "<guildId>:<draftId>:<createdAt>:<version>". */
  key: string;
  subreddit: string;
  title: string;
  body: string;
  flair: string | null;
  ts: number;
}

// ── encoding ──────────────────────────────────────────────────────────────────

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad base64url');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/** Constant-time comparison of two hex strings. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function seal(prefix: string, secret: string, obj: unknown, ts: number): Promise<string> {
  if (secret.length < 32) throw new Error('signing secret must be at least 32 characters');
  const payload = b64url(enc.encode(JSON.stringify(obj)));
  const head = `${prefix}.${ts}.${payload}`;
  return `${head}.${await hmac(secret, head)}`;
}

/** `keyIndex`: which of the given secrets verified the envelope (0 = current, 1 = previous during rotation). */
export type OpenResult<T> =
  { ok: true; value: T; ts: number; keyIndex: number } | { ok: false; reason: string };

/**
 * Verify and decode an envelope: prefix, size, timestamp window, signature (any of the given secrets,
 * for rotation), then JSON. Schema validation is the caller's job (validateEvent / validatePublish).
 */
export async function open(
  prefix: string,
  envelope: string,
  secrets: string[],
  opts: { now: number; windowMs: number; maxLength: number },
): Promise<OpenResult<unknown>> {
  const s = envelope.trim();
  if (s.length > opts.maxLength) return { ok: false, reason: 'too large' };
  const parts = s.split('.');
  if (parts.length !== 4 || parts[0] !== prefix) return { ok: false, reason: 'not an envelope' };
  const [, tsRaw, payload, sig] = parts as [string, string, string, string];
  if (!/^\d{10,16}$/.test(tsRaw) || !/^[0-9a-f]{64}$/.test(sig)) return { ok: false, reason: 'malformed' };
  const ts = Number(tsRaw);
  if (Math.abs(opts.now - ts) > opts.windowMs) return { ok: false, reason: 'outside time window' };
  if (!secrets.some((x) => x && x.length >= 32)) return { ok: false, reason: 'no signing secret configured' };
  let keyIndex = -1;
  // Every secret is checked (no early exit), so timing does not reveal which one matched.
  for (const [i, secret] of secrets.entries()) {
    if (!secret || secret.length < 32) continue;
    if (safeEqual(await hmac(secret, `${prefix}.${tsRaw}.${payload}`), sig) && keyIndex < 0) keyIndex = i;
  }
  if (keyIndex < 0) return { ok: false, reason: 'bad signature' };
  try {
    return { ok: true, value: JSON.parse(dec.decode(fromB64url(payload))) as unknown, ts, keyIndex };
  } catch {
    return { ok: false, reason: 'bad payload' };
  }
}

// ── schema validation (strict, no extra fields) ───────────────────────────────

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number) => typeof x === 'string' && x.length <= max;
const REDDIT_ID = /^t[1-6]_[a-z0-9]{1,16}$/;

const DATA_FIELDS: Record<
  EventType,
  Record<string, 'string' | 'number' | 'boolean' | 'string?' | 'number?' | 'boolean?'>
> = {
  'reddit.post.created': {
    title: 'string',
    author: 'string?',
    flair: 'string?',
    preview: 'string?',
    permalink: 'string',
    thumbnail: 'string?',
    nsfw: 'boolean',
    spoiler: 'boolean',
    createdAt: 'number',
  },
  'reddit.post.removed': { reason: 'string?' },
  'reddit.comment.created': { postId: 'string', author: 'string?', preview: 'string?', permalink: 'string' },
  'reddit.comment.removed': { postId: 'string?' },
  'reddit.community.snapshot': { subscribers: 'number?', posts24h: 'number?' },
  'reddit.bridge.heartbeat': { appVersion: 'string', publishing: 'string' },
  'reddit.publication.receipt': { key: 'string', permalink: 'string' },
  'reddit.publication.failed': { key: 'string', error: 'string', outcomeUnknown: 'boolean?' },
};

export function validateEvent(x: unknown): { ok: true; event: BridgeEvent } | { ok: false; reason: string } {
  if (!isObj(x)) return { ok: false, reason: 'not an object' };
  const keys = Object.keys(x).sort().join(',');
  if (keys !== 'data,id,object,subreddit,ts,type,v') return { ok: false, reason: 'unexpected fields' };
  if (x.v !== SCHEMA_VERSION) return { ok: false, reason: 'unsupported schema version' };
  if (!str(x.id, 120) || !/^[a-z.]+:[A-Za-z0-9_:.-]+$/.test(x.id as string))
    return { ok: false, reason: 'bad id' };
  if (!EVENT_TYPES.includes(x.type as EventType)) return { ok: false, reason: 'unknown type' };
  if (!isObj(x.subreddit) || !str(x.subreddit.id, 20) || !str(x.subreddit.name, 30))
    return { ok: false, reason: 'bad subreddit' };
  if (x.object !== null && !(typeof x.object === 'string' && REDDIT_ID.test(x.object)))
    return { ok: false, reason: 'bad object id' };
  if (typeof x.ts !== 'number' || !Number.isFinite(x.ts)) return { ok: false, reason: 'bad ts' };
  if (!isObj(x.data)) return { ok: false, reason: 'bad data' };
  const spec = DATA_FIELDS[x.type as EventType];
  for (const k of Object.keys(x.data))
    if (!(k in spec)) return { ok: false, reason: `unexpected data field ${k}` };
  for (const [k, t] of Object.entries(spec)) {
    const v = x.data[k];
    const optional = t.endsWith('?');
    if (v === undefined || v === null) {
      if (!optional) return { ok: false, reason: `missing ${k}` };
      continue;
    }
    const base = t.replace('?', '');
    if (typeof v !== base) return { ok: false, reason: `bad ${k}` };
    if (typeof v === 'string' && v.length > 600) return { ok: false, reason: `${k} too long` };
  }
  return { ok: true, event: x as unknown as BridgeEvent };
}

/** Legacy unversioned receipts can only identify the first version safely. */
export function parsePublishKey(key: string) {
  const m = /^(\d{17,20}):(\d{1,12}):(\d{10,16})(?::([1-9]\d{0,11}))?$/.exec(key);
  if (!m || m[0] !== key) return null;
  const [, guildId, draftId, createdAt, version] = m;
  const creationTime = Number(createdAt);
  if (!Number.isSafeInteger(creationTime)) return null;
  return {
    identity: `${guildId}:${draftId}:${createdAt}`,
    guildId,
    draftId: Number(draftId),
    createdAt: creationTime,
    version: Number(version ?? 1),
  };
}

export function validatePublish(
  x: unknown,
): { ok: true; req: PublishRequest } | { ok: false; reason: string } {
  if (!isObj(x)) return { ok: false, reason: 'not an object' };
  if (Object.keys(x).sort().join(',') !== 'body,flair,key,subreddit,title,ts,v')
    return { ok: false, reason: 'unexpected fields' };
  if (x.v !== SCHEMA_VERSION) return { ok: false, reason: 'unsupported schema version' };
  if (typeof x.key !== 'string' || !parsePublishKey(x.key)) return { ok: false, reason: 'bad key' };
  if (!str(x.subreddit, 30) || !/^[A-Za-z0-9_]{2,21}$/.test(x.subreddit as string))
    return { ok: false, reason: 'bad subreddit' };
  if (!str(x.title, 300) || !(x.title as string).trim()) return { ok: false, reason: 'bad title' };
  if (!str(x.body, 40_000)) return { ok: false, reason: 'bad body' };
  if (x.flair !== null && !str(x.flair, 64)) return { ok: false, reason: 'bad flair' };
  if (typeof x.ts !== 'number') return { ok: false, reason: 'bad ts' };
  return { ok: true, req: x as unknown as PublishRequest };
}
