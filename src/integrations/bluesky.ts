/**
 * Minimal Bluesky (AT Protocol) client for The Next Epoch's official account, using only the public XRPC
 * API with an app password (never the account password). Posting is always the result of a staff
 * approval; nothing here runs on its own.
 *
 * Credentials come from the environment (BLUESKY_HANDLE, BLUESKY_APP_PASSWORD) and are never logged or
 * stored in the database.
 */
export const BSKY_LIMIT = 300; // graphemes per post

export interface BlueskyCredentials {
  handle: string;
  appPassword: string;
  service: string;
}

export function credentialsFromEnv(env: NodeJS.ProcessEnv = process.env): BlueskyCredentials | null {
  const handle = env.BLUESKY_HANDLE?.trim();
  const appPassword = env.BLUESKY_APP_PASSWORD?.trim();
  if (!handle || !appPassword) return null;
  const service = (env.BLUESKY_SERVICE ?? 'https://bsky.social').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(service)) return null;
  return { handle, appPassword, service };
}

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const graphemes = (s: string) => [...segmenter.segment(s)].length;

/** Facets for every https:// link in the text (byte offsets in UTF-8, as the protocol requires). */
export function linkFacets(text: string) {
  const enc = new TextEncoder();
  const facets: Array<{
    index: { byteStart: number; byteEnd: number };
    features: Array<{ $type: 'app.bsky.richtext.facet#link'; uri: string }>;
  }> = [];
  for (const m of text.matchAll(/https:\/\/[^\s)>\]]+/g)) {
    const uri = m[0].replace(/[.,;:!?]+$/, '');
    const start = enc.encode(text.slice(0, m.index)).length;
    facets.push({
      index: { byteStart: start, byteEnd: start + enc.encode(uri).length },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri }],
    });
  }
  return facets;
}

/** Validate post text for Bluesky: non-empty, within 300 graphemes, no mass-mention tricks. */
export function postProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return 'The post is empty.';
  const n = graphemes(t);
  if (n > BSKY_LIMIT) return `Bluesky posts are limited to ${BSKY_LIMIT} characters (this one has ${n}).`;
  return null;
}

type Fetch = typeof fetch;

export class BlueskyError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | undefined,
    /** Worth retrying later (rate limit, server error, network failure). */
    readonly transient: boolean,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class BlueskyClient {
  private session: { accessJwt: string; refreshJwt: string; did: string; handle: string } | null = null;

  constructor(
    private readonly creds: BlueskyCredentials,
    private readonly http: Fetch = fetch,
    private readonly timeoutMs = 15_000,
    /** Retries for transient failures (429, 5xx, network); exponential back-off. */
    private readonly retries = 3,
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {}

  private async once<T>(method: string, body: unknown, bearer: string | null): Promise<T> {
    let res: Response;
    try {
      res = await this.http(`${this.creds.service}/xrpc/${method}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: body === undefined ? null : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new BlueskyError(
        `Bluesky ${method}: network error (${(err as Error).name})`,
        null,
        undefined,
        true,
      );
    }
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      const transient = res.status === 429 || res.status >= 500;
      const e = new BlueskyError(
        `Bluesky ${method} failed: ${json.error ?? res.status}`,
        res.status,
        json.error,
        transient,
      );
      const reset = Number(res.headers.get('ratelimit-reset'));
      if (res.status === 429 && Number.isFinite(reset) && reset > 0)
        (e as BlueskyError & { retryAt?: number }).retryAt = reset * 1000;
      throw e;
    }
    return json;
  }

  /** One call with bounded retries for transient failures (never retries auth or validation errors). */
  private async xrpc<T>(method: string, body: unknown, bearer: string | null): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(method, body, bearer);
      } catch (err) {
        if (!(err instanceof BlueskyError) || !err.transient || attempt >= this.retries) throw err;
        const retryAt = (err as BlueskyError & { retryAt?: number }).retryAt;
        const backoff = Math.min(30_000, 1000 * 2 ** attempt);
        const until = retryAt ? Math.min(60_000, Math.max(0, retryAt - Date.now())) : backoff;
        await this.wait(until);
      }
    }
  }

  /** Create a session with the app password. Returns the account's handle and DID. */
  async login(): Promise<{ handle: string; did: string }> {
    const s = await this.xrpc<{ accessJwt: string; refreshJwt: string; did: string; handle: string }>(
      'com.atproto.server.createSession',
      { identifier: this.creds.handle, password: this.creds.appPassword },
      null,
    );
    this.session = { accessJwt: s.accessJwt, refreshJwt: s.refreshJwt, did: s.did, handle: s.handle };
    return { handle: s.handle, did: s.did };
  }

  /** Refresh the access token with the refresh token; falls back to a new login. */
  async refresh(): Promise<void> {
    if (!this.session) {
      await this.login();
      return;
    }
    try {
      const s = await this.xrpc<{ accessJwt: string; refreshJwt: string; did: string; handle: string }>(
        'com.atproto.server.refreshSession',
        undefined,
        this.session.refreshJwt,
      );
      this.session = { accessJwt: s.accessJwt, refreshJwt: s.refreshJwt, did: s.did, handle: s.handle };
    } catch {
      await this.login();
    }
  }

  /** Authenticated call; on an expired access token, refresh once and retry. */
  private async authed<T>(method: string, body: unknown): Promise<T> {
    if (!this.session) await this.login();
    try {
      return await this.xrpc<T>(method, body, this.session!.accessJwt);
    } catch (err) {
      if (!(err instanceof BlueskyError) || (err.code !== 'ExpiredToken' && err.status !== 401)) throw err;
      await this.refresh();
      return this.xrpc<T>(method, body, this.session!.accessJwt);
    }
  }

  /** Verify the credentials work and belong to the expected account (no post is made). */
  async healthCheck(expectedHandle?: string): Promise<{ handle: string; did: string }> {
    const who = await this.login();
    if (expectedHandle && who.handle.toLowerCase() !== expectedHandle.toLowerCase())
      throw new BlueskyError(
        `Signed in as ${who.handle}, expected ${expectedHandle}`,
        null,
        'WrongAccount',
        false,
      );
    return who;
  }

  private webUrl(uri: string) {
    return `https://bsky.app/profile/${this.session?.handle ?? this.creds.handle}/post/${uri.split('/').pop()!}`;
  }

  /** The post with this record key, if it exists (used to make retries idempotent). */
  async existing(rkey: string): Promise<{ uri: string; url: string } | null> {
    if (!this.session) await this.login();
    const q = new URLSearchParams({ repo: this.session!.did, collection: 'app.bsky.feed.post', rkey });
    const res = await this.http(`${this.creds.service}/xrpc/com.atproto.repo.getRecord?${q.toString()}`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch(() => null);
    if (!res) throw new BlueskyError('Bluesky getRecord: network error', null, undefined, true);
    if (res.status === 400 || res.status === 404) return null;
    if (!res.ok)
      throw new BlueskyError(
        `Bluesky getRecord failed: ${res.status}`,
        res.status,
        undefined,
        res.status >= 500,
      );
    const j = (await res.json()) as { uri: string };
    return { uri: j.uri, url: this.webUrl(j.uri) };
  }

  /**
   * Publish a post; returns its AT URI and a public web URL. With `rkey`, the record key is fixed, so a
   * retry first finds the earlier post instead of creating a second one.
   */
  async post(
    text: string,
    opts: { rkey?: string; now?: Date } = {},
  ): Promise<{ uri: string; url: string; existed?: boolean }> {
    const now = opts.now ?? new Date();
    const problem = postProblem(text);
    if (problem) throw new BlueskyError(problem, null, 'InvalidPost', false);
    if (!this.session) await this.login();
    const record = {
      $type: 'app.bsky.feed.post',
      text: text.trim(),
      createdAt: now.toISOString(),
      langs: ['en'],
      facets: linkFacets(text.trim()),
    };
    if (opts.rkey) {
      const prior = await this.existing(opts.rkey);
      if (prior) return { ...prior, existed: true };
    }
    const r = await this.authed<{ uri: string }>('com.atproto.repo.createRecord', {
      repo: this.session!.did,
      collection: 'app.bsky.feed.post',
      ...(opts.rkey ? { rkey: opts.rkey } : {}),
      record,
    });
    return { uri: r.uri, url: this.webUrl(r.uri) };
  }
}

/** Public profile statistics (no authentication; Bluesky's public AppView). */
export async function publicProfile(
  handle: string,
  http: Fetch = fetch,
): Promise<{ followers: number; posts: number } | null> {
  try {
    const res = await http(
      `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(handle)}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) return null;
    const j = (await res.json()) as { followersCount?: number; postsCount?: number };
    return typeof j.followersCount === 'number'
      ? { followers: j.followersCount, posts: j.postsCount ?? 0 }
      : null;
  } catch {
    return null;
  }
}

/**
 * Rewrite KEY=value lines in an env file's contents: replaces existing keys, appends missing ones and
 * keeps every other line untouched (including comments). Values must be single-line.
 */
export function mergeEnv(existing: string, vars: Record<string, string>): string {
  for (const [k, v] of Object.entries(vars))
    if (!/^[A-Z][A-Z0-9_]*$/.test(k) || /[\r\n]/.test(v)) throw new Error(`Invalid env entry ${k}`);
  const keys = new Set(Object.keys(vars));
  const kept = existing
    .split('\n')
    .filter((l, i, all) => !(i === all.length - 1 && l === ''))
    .filter((l) => !keys.has(l.split('=')[0]!.trim()));
  return [...kept, ...Object.entries(vars).map(([k, v]) => `${k}=${v}`), ''].join('\n');
}
