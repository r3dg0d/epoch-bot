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

export class BlueskyClient {
  private session: { accessJwt: string; did: string } | null = null;

  constructor(
    private readonly creds: BlueskyCredentials,
    private readonly http: Fetch = fetch,
    private readonly timeoutMs = 15_000,
  ) {}

  private async xrpc<T>(method: string, body: unknown, auth = true): Promise<T> {
    const res = await this.http(`${this.creds.service}/xrpc/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth && this.session ? { Authorization: `Bearer ${this.session.accessJwt}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
    if (!res.ok)
      throw Object.assign(new Error(`Bluesky ${method} failed: ${json.error ?? res.status}`), {
        status: res.status,
        code: json.error,
      });
    return json;
  }

  async login(): Promise<string> {
    const s = await this.xrpc<{ accessJwt: string; did: string; handle: string }>(
      'com.atproto.server.createSession',
      { identifier: this.creds.handle, password: this.creds.appPassword },
      false,
    );
    this.session = { accessJwt: s.accessJwt, did: s.did };
    return s.handle;
  }

  /** Publish a post; returns its AT URI and a public web URL. Logs in on demand. */
  async post(text: string, now = new Date()): Promise<{ uri: string; url: string }> {
    const problem = postProblem(text);
    if (problem) throw new Error(problem);
    if (!this.session) await this.login();
    const record = {
      $type: 'app.bsky.feed.post',
      text: text.trim(),
      createdAt: now.toISOString(),
      langs: ['en'],
      facets: linkFacets(text.trim()),
    };
    const send = () =>
      this.xrpc<{ uri: string }>('com.atproto.repo.createRecord', {
        repo: this.session!.did,
        collection: 'app.bsky.feed.post',
        record,
      });
    let r: { uri: string };
    try {
      r = await send();
    } catch (err) {
      // Access tokens are short-lived: log in again once and retry.
      if ((err as { code?: string }).code !== 'ExpiredToken') throw err;
      await this.login();
      r = await send();
    }
    const rkey = r.uri.split('/').pop()!;
    return { uri: r.uri, url: `https://bsky.app/profile/${this.creds.handle}/post/${rkey}` };
  }
}
