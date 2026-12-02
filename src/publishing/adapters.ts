/**
 * Platform adapters for the unified publishing system. Each declares its state and what it supports;
 * publishing is only ever called for an approved draft version, once per (draft, platform).
 */
import { BlueskyClient, BlueskyError, credentialsFromEnv, postProblem } from '../integrations/bluesky.js';
import { PUBLISH_PREFIX, seal, type PublishRequest } from '../reddit/protocol.js';
import { blueskyRkey, formatDraft, validateFor } from './format.js';
import type { Draft, Platform } from './store.js';

export type AdapterState = 'ok' | 'disabled' | 'not-configured' | 'awaiting-authorization' | 'unsupported';

export interface Capabilities {
  publish: boolean;
  preview: boolean;
  status: boolean;
}

export type PublishOutcome =
  | { status: 'delivered'; externalId: string; externalUrl: string | null; note?: string }
  | { status: 'awaiting-bridge'; note: string }
  | { status: 'unknown'; error: string }
  | { status: 'failed'; error: string; transient: boolean };

export interface PlatformAdapter {
  platform: Platform;
  label: string;
  capabilities: Capabilities;
  state(guildId: string): AdapterState;
  /** Why the state is what it is, for status displays (never contains secrets). */
  explain(guildId: string): string;
  validateDraft(d: Draft): string[];
  previewDraft(d: Draft): string;
  publishDraft(d: Draft): Promise<PublishOutcome>;
  healthCheck(guildId: string): Promise<{ ok: boolean; detail: string }>;
}

const unsupported = (
  platform: Platform,
  label: string,
  why: string,
  state: AdapterState,
): PlatformAdapter => ({
  platform,
  label,
  capabilities: { publish: false, preview: false, status: false },
  state: () => state,
  explain: () => why,
  validateDraft: () => [why],
  previewDraft: () => why,
  publishDraft: () => Promise.resolve({ status: 'failed', error: why, transient: false }),
  healthCheck: () => Promise.resolve({ ok: false, detail: why }),
});

export const xAdapter = unsupported(
  'x',
  'X',
  'Publishing to X is disabled until authorized X API access is available.',
  'awaiting-authorization',
);
export const grivioAdapter = unsupported(
  'grivio',
  'Grivio',
  'Grivio is a directory listing; it has no publishing integration.',
  'unsupported',
);

// ── Bluesky ──────────────────────────────────────────────────────────────────

export function blueskyAdapter(deps: {
  enabled: (guildId: string) => boolean;
  client?: () => BlueskyClient | null;
}): PlatformAdapter {
  const client =
    deps.client ??
    (() => {
      const c = credentialsFromEnv();
      return c ? new BlueskyClient(c) : null;
    });
  return {
    platform: 'bluesky',
    label: 'Bluesky',
    capabilities: { publish: true, preview: true, status: true },
    state: (g) => (!deps.enabled(g) ? 'disabled' : credentialsFromEnv() ? 'ok' : 'not-configured'),
    explain: (g) =>
      !deps.enabled(g)
        ? 'Turned off (/bluesky configure enabled:true).'
        : credentialsFromEnv()
          ? `Signed in as @${credentialsFromEnv()!.handle}.`
          : 'No app password stored — run `sudo epoch-bluesky-login` on the server.',
    validateDraft: (d) => validateFor('bluesky', d),
    previewDraft: (d) => formatDraft(d).bluesky.text,
    async publishDraft(d) {
      const c = client();
      if (!c) return { status: 'failed', error: 'Bluesky credentials are not configured.', transient: false };
      const text = formatDraft(d).bluesky.text;
      const problem = postProblem(text);
      if (problem) return { status: 'failed', error: problem, transient: false };
      try {
        const r = await c.post(text, { rkey: blueskyRkey(d) });
        return {
          status: 'delivered',
          externalId: r.uri,
          externalUrl: r.url,
          ...(r.existed ? { note: 'already on Bluesky (found the earlier post)' } : {}),
        };
      } catch (err) {
        const e = err as BlueskyError;
        return {
          status: 'failed',
          error: e.message,
          transient: e instanceof BlueskyError ? e.transient : true,
        };
      }
    },
    async healthCheck() {
      const c = client();
      if (!c) return { ok: false, detail: 'no credentials' };
      try {
        const who = await c.healthCheck(credentialsFromEnv()!.handle);
        return { ok: true, detail: `@${who.handle}` };
      } catch (err) {
        return { ok: false, detail: (err as Error).message };
      }
    },
  };
}

// ── Reddit (through EPOCH Bridge) ─────────────────────────────────────────────

export interface RedditBridgeConfig {
  enabled: (guildId: string) => boolean;
  subreddit: (guildId: string) => string;
  secret: () => string | null;
  /** External endpoint (Devvit limited-access feature): URL + managed token, both from the environment. */
  endpoint: () => { url: string; token: string } | null;
  http?: typeof fetch;
  clock?: () => number;
}

export const publishKey = (d: Pick<Draft, 'guildId' | 'id' | 'createdAt' | 'version'>) =>
  `${d.guildId}:${d.id}:${d.createdAt}:${d.version}`;

export function publishRequest(d: Draft, subreddit: string, ts: number): PublishRequest {
  const f = formatDraft(d).reddit;
  return { v: 1, key: publishKey(d), subreddit, title: f.title, body: f.body, flair: f.flair, ts };
}

export function redditAdapter(cfg: RedditBridgeConfig): PlatformAdapter {
  const http = cfg.http ?? fetch;
  const clock = cfg.clock ?? Date.now;
  return {
    platform: 'reddit',
    label: 'Reddit',
    capabilities: { publish: true, preview: true, status: true },
    state: (g) => (!cfg.enabled(g) ? 'disabled' : cfg.secret() ? 'ok' : 'not-configured'),
    explain: (g) =>
      !cfg.enabled(g)
        ? 'Reddit publishing is off (/reddit-admin configure publishing:true).'
        : !cfg.secret()
          ? 'EPOCH Bridge signing secret is not configured on the server.'
          : cfg.endpoint()
            ? `Publishes through EPOCH Bridge's external endpoint to r/${cfg.subreddit(g)}.`
            : `Approved drafts produce a signed code a moderator pastes into EPOCH Bridge (Mod Tools → "Publish EPOCH draft") in r/${cfg.subreddit(g)}.`,
    validateDraft: (d) => validateFor('reddit', d),
    previewDraft: (d) => {
      const f = formatDraft(d).reddit;
      return `**${f.title}**${f.flair ? ` [${f.flair}]` : ''}\n\n${f.body}`;
    },
    async publishDraft(d) {
      const secret = cfg.secret();
      if (!secret)
        return {
          status: 'failed',
          error: 'EPOCH Bridge signing secret is not configured.',
          transient: false,
        };
      const ep = cfg.endpoint();
      const req = publishRequest(d, cfg.subreddit(d.guildId), clock());
      if (!ep)
        return {
          status: 'awaiting-bridge',
          note:
            'Waiting for a moderator to run "Publish EPOCH draft" in r/' +
            req.subreddit +
            ' with the signed code.',
        };
      try {
        const res = await http(ep.url, {
          method: 'POST',
          headers: { Authorization: `bearer ${ep.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ envelope: await seal(PUBLISH_PREFIX, secret, req, req.ts) }),
          signal: AbortSignal.timeout(30_000),
        });
        const j = (await res.json().catch(() => ({}))) as {
          postId?: string;
          permalink?: string;
          error?: string;
        };
        if (
          j.error === 'outcome-unknown' ||
          j.error === 'busy' ||
          (res.ok && !j.postId) ||
          (res.status >= 500 && j.error !== 'reddit rejected the post')
        )
          return { status: 'unknown', error: 'Reconcile the Reddit post using the moderator hand-off form.' };
        if (!res.ok || !j.postId)
          return {
            status: 'failed',
            error: `EPOCH Bridge: ${j.error ?? res.status}`,
            transient: res.status === 429 || res.status >= 500,
          };
        return {
          status: 'delivered',
          externalId: j.postId,
          externalUrl: j.permalink ? `https://www.reddit.com${j.permalink}` : null,
        };
      } catch (err) {
        return {
          status: 'unknown',
          error: `EPOCH Bridge request ended without confirmation (${(err as Error).name}). Check Reddit and reconcile before resubmitting.`,
        };
      }
    },
    healthCheck: (g) =>
      Promise.resolve(
        cfg.secret()
          ? { ok: true, detail: cfg.endpoint() ? 'external endpoint configured' : 'moderator hand-off mode' }
          : { ok: false, detail: `not configured for r/${cfg.subreddit(g)}` },
      ),
  };
}

/** Signed code for the moderator hand-off (pasted into EPOCH Bridge's form in the subreddit). */
export async function handoffCode(d: Draft, subreddit: string, secret: string, now: number): Promise<string> {
  const req = publishRequest(d, subreddit, now);
  return seal(PUBLISH_PREFIX, secret, req, req.ts);
}

// ── Discord (#announcements) ──────────────────────────────────────────────────

export function discordAdapter(deps: {
  post: (d: Draft) => Promise<{ channelId: string; messageId: string } | null>;
  find: (d: Draft) => Promise<{ channelId: string; messageId: string } | null>;
}): PlatformAdapter {
  return {
    platform: 'discord',
    label: 'Discord',
    capabilities: { publish: true, preview: true, status: true },
    state: () => 'ok',
    explain: () => 'Posts in #announcements (never mentions anyone).',
    validateDraft: (d) => validateFor('discord', d),
    previewDraft: (d) => {
      const f = formatDraft(d).discord;
      return `${f.title ? `**${f.title}**\n` : ''}${f.body}`;
    },
    async publishDraft(d) {
      try {
        const prior = await deps.find(d);
        const m = prior ?? (await deps.post(d));
        if (!m)
          return { status: 'failed', error: 'The announcements channel was not found.', transient: false };
        return {
          status: 'delivered',
          externalId: m.messageId,
          externalUrl: `https://discord.com/channels/${d.guildId}/${m.channelId}/${m.messageId}`,
          ...(prior ? { note: 'already posted (found the earlier message)' } : {}),
        };
      } catch (err) {
        return { status: 'failed', error: (err as Error).message, transient: true };
      }
    },
    healthCheck: () => Promise.resolve({ ok: true, detail: 'gateway' }),
  };
}
