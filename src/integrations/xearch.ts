import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { AppConfig } from '../configuration/schema.js';
import { parseDate } from '../research/sources/text.js';

const MAX_RESPONSE = 1_048_576;
const PROTOCOL = '2025-11-25';

type Json = Record<string, unknown>;
const record = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};

type Tool = 'search_tweets' | 'get_user_tweets' | 'get_tweet';

interface Pending {
  timer: NodeJS.Timeout;
  resolve(result: unknown): void;
  reject(error: Error): void;
}

interface Connection {
  child: ChildProcessWithoutNullStreams;
  ready: Promise<unknown>;
  pending: Map<number, Pending>;
}

export interface XPost {
  id: string;
  handle: string;
  url: string;
  text: string;
  publishedAt: number;
  links: string[];
  /** Photos attached to the post (X's image CDN only), when Xearch reports them. */
  images?: string[];
}

/** Photo URLs from the media fields Xearch may include; only X's own image CDN is accepted. */
function imagesOf(row: Json): string[] {
  const out = new Set<string>();
  for (const key of ['media', 'photos', 'images', 'attachments'])
    if (Array.isArray(row[key]))
      for (const m of (row[key] as unknown[]).slice(0, 8)) {
        const r = record(m);
        for (const url of [m, r.url, r.media_url_https, r.media_url, r.preview_image_url, r.thumbnail_url])
          if (typeof url === 'string' && /^https:\/\/pbs\.twimg\.com\/[\w/.-]+(?:\?[\w=&.-]*)?$/.test(url))
            out.add(url);
      }
  return [...out].slice(0, 4);
}

export function xHandle(input: string): string | undefined {
  const handle = input.trim().replace(/^@/, '').toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(handle) ? handle : undefined;
}

export function xStatusId(url: string): string | undefined {
  return /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(?:[a-z0-9_]{1,15}|i\/web)\/status\/(\d{5,22})(?=$|[/?#])/i.exec(
    url,
  )?.[1];
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function postOf(value: unknown): XPost | undefined {
  const row = record(value);
  const id = textOf(row.id);
  const handle = xHandle(textOf(record(row.author).username));
  const publishedAt = parseDate(row.created_at);
  const text = (textOf(row.text_expanded) || textOf(row.text)).replace(/\s+/g, ' ').trim();
  if (row.hydrated === false || !/^\d{5,22}$/.test(id) || !handle || !publishedAt || !text) return;
  if (xStatusId(textOf(row.url)) !== id) return;
  const links = new Set([
    ...(Array.isArray(row.links) ? row.links.slice(0, 12).map((link) => textOf(record(link).url)) : []),
    textOf(record(row.card).expanded_url),
    ...Array.from(text.slice(0, 4000).matchAll(/https:\/\/[^\s<>()]+/g), (m) => m[0]),
  ]);
  return {
    id,
    handle,
    url: `https://x.com/${handle}/status/${id}`,
    text: text.slice(0, 2000),
    publishedAt,
    links: [...links].filter((url) => url.startsWith('https://') && url.length <= 500).slice(0, 12),
    ...(imagesOf(row).length ? { images: imagesOf(row) } : {}),
  };
}

function toolData(result: unknown): Json {
  const envelope = record(result);
  if (envelope.isError) throw new Error('Xearch could not complete the search.');
  if (envelope.structuredContent) return record(envelope.structuredContent);
  const payload = Array.isArray(envelope.content)
    ? envelope.content.map(record).find((c) => c.type === 'text')
    : undefined;
  return record(JSON.parse(textOf(payload?.text)));
}

/** One bounded stdio session shared by assistant, Research, and forecast checks. */
export class Xearch {
  private link: Connection | undefined;
  private id = 0;
  private active = 0;
  private reconnectAt = 0;
  private closed = false;

  constructor(private readonly cfg: AppConfig['xearch']) {}

  private connect(): Connection {
    if (this.closed || !this.cfg.command || this.reconnectAt > Date.now())
      throw new Error('Xearch is unavailable.');
    if (this.link) return this.link;
    // The child gets its own provider credentials and runtime paths, never the bot's environment.
    const env: NodeJS.ProcessEnv = {};
    for (const name of [
      'HOME',
      'PATH',
      'LANG',
      'LC_ALL',
      'SSL_CERT_FILE',
      'SSL_CERT_DIR',
      'BRAVE_API_KEY',
      'PARALLEL_API_KEY',
      'EXA_API_KEY',
      'XEARCH_SEARCH_BACKEND',
    ]) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const child = spawn(this.cfg.command, this.cfg.args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const link: Connection = { child, pending: new Map(), ready: Promise.resolve() };
    this.link = link;
    child.on('error', () => this.disconnect(link, 'Could not start Xearch.'));
    child.on('exit', () => this.disconnect(link, 'Xearch disconnected.'));
    child.stdin.on('error', () => this.disconnect(link, 'Xearch input closed.'));
    child.stderr.resume();

    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        if (newline > MAX_RESPONSE) break;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        let response: Json;
        try {
          response = record(JSON.parse(line));
        } catch {
          this.disconnect(link, 'Xearch sent invalid JSON.');
          return;
        }
        const id = response.id;
        if (typeof id !== 'number') continue;
        const req = link.pending.get(id);
        if (!req) continue;
        link.pending.delete(id);
        clearTimeout(req.timer);
        if (response.error) req.reject(new Error('Xearch returned an MCP error.'));
        else req.resolve(response.result);
      }
      if (buffer.length > MAX_RESPONSE) this.disconnect(link, 'Xearch response exceeded its size limit.');
    });

    link.ready = this.request(
      link,
      'initialize',
      {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'epoch-bot', version: '1' },
      },
      3500,
    )
      .then((result) => {
        const info = record(result);
        if (!['2025-03-26', '2025-06-18', PROTOCOL].includes(textOf(info.protocolVersion)))
          throw new Error('Xearch negotiated an unsupported MCP protocol.');
        if (!record(info.capabilities).tools) throw new Error('Xearch has no MCP tools.');
        this.write(link, { method: 'notifications/initialized' });
      })
      .catch((error: unknown) => {
        this.disconnect(link, 'Xearch initialization failed.');
        throw error;
      });
    return link;
  }

  private disconnect(link: Connection, reason: string): void {
    if (this.link !== link) return;
    this.link = undefined;
    this.reconnectAt = Date.now() + 30_000;
    for (const req of link.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error(reason));
    }
    link.pending.clear();
    link.child.kill('SIGKILL');
  }

  private write(link: Connection, message: Json): void {
    if (this.link === link && !link.child.stdin.destroyed)
      link.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }

  private request(link: Connection, method: string, params: Json, timeout: number): Promise<unknown> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      if (this.link !== link) {
        reject(new Error('Xearch disconnected.'));
        return;
      }
      const timer = setTimeout(() => {
        link.pending.delete(id);
        this.write(link, { method: 'notifications/cancelled', params: { requestId: id } });
        reject(new Error('Xearch search timed out.'));
      }, timeout);
      link.pending.set(id, { resolve, reject, timer });
      this.write(link, { id, method, params });
    });
  }

  private async call(tool: Tool, args: Json, timeout: number, background: boolean): Promise<Json> {
    if (this.active >= (background ? 3 : 4)) throw new Error('Xearch is busy.');
    this.active++;
    const deadline = Date.now() + timeout;
    try {
      const link = this.connect();
      await link.ready;
      return toolData(
        await this.request(
          link,
          'tools/call',
          { name: tool, arguments: args },
          Math.max(1, deadline - Date.now()),
        ),
      );
    } finally {
      this.active--;
    }
  }

  private posts(data: Json, limit: number, handle?: string): XPost[] {
    if (!Array.isArray(data.tweets)) throw new Error('Xearch returned an invalid post list.');
    const seen = new Set<string>();
    const posts: XPost[] = [];
    for (const value of data.tweets.slice(0, 30)) {
      const post = postOf(value);
      if (!post || seen.has(post.id) || (handle && post.handle !== handle)) continue;
      seen.add(post.id);
      posts.push(post);
      if (posts.length === limit) break;
    }
    return posts;
  }

  async search(
    query: string,
    opts: {
      handle?: string;
      latest?: boolean;
      background?: boolean;
      limit?: number;
      timeoutMs?: number;
    } = {},
  ): Promise<XPost[]> {
    const terms = query.trim().slice(0, 240);
    if (!terms) return [];
    const handle = opts.handle && xHandle(opts.handle);
    const limit = Math.min(30, Math.max(1, Math.trunc(opts.limit ?? 4)));
    const data = await this.call(
      'search_tweets',
      {
        query: handle ? `from:${handle} ${terms}` : terms,
        limit,
        sort: opts.latest ? 'latest' : 'relevance',
        freshness: opts.latest ? 'month' : 'any',
        hydrate: true,
        enrich: false,
      },
      opts.timeoutMs ?? (opts.background ? 25_000 : 6500),
      opts.background ?? false,
    );
    return this.posts(data, limit, handle || undefined);
  }

  async post(id: string, background = false): Promise<XPost | undefined> {
    if (!/^\d{5,22}$/.test(id)) return;
    const data = await this.call(
      'get_tweet',
      {
        tweet: id,
        include_quoted: false,
        resolve_links: false,
        enrich: false,
      },
      background ? 25_000 : 6500,
      background,
    );
    const post = postOf(data.tweet ?? data);
    return post?.id === id ? post : undefined;
  }

  async account(handle: string, limit: number): Promise<XPost[]> {
    const username = xHandle(handle);
    if (!username) throw new Error('Enter an X handle such as @OpenAI.');
    const n = Math.min(10, Math.max(1, limit));
    const data = await this.call(
      'get_user_tweets',
      {
        username,
        limit: n,
        sort: 'latest',
        freshness: 'week',
        resolve_links: true,
        enrich: false,
      },
      35_000,
      true,
    );
    if (
      Array.isArray(data.tweets) &&
      data.tweets.length &&
      data.tweets.every((row: unknown) => record(row).hydrated === false)
    )
      throw new Error('Xearch found links but could not retrieve any posts.');
    return this.posts(data, n, username);
  }

  stop(): void {
    this.closed = true;
    if (this.link) this.disconnect(this.link, 'Xearch stopped.');
  }
}
