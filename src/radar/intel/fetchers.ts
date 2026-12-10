/**
 * Fetchers, one per source kind. Each reads only public material (or the operator's own API keys),
 * returns normalised items and a checkpoint, and never follows a URL supplied by Discord users.
 *
 * Methods marked "ModelWatcher" adapt monitoring approaches from ModelWatcher
 * (https://github.com/CloudWaddie/ModelWatcher, MIT, © CloudWaddie and ModelWatcher contributors):
 * the Design Arena registry, the USPTO trademark search query, iTunes lookup app versions and the
 * Bedrock model availability page. See THIRD_PARTY_NOTICES.md.
 */
import { XMLParser } from 'fast-xml-parser';
import type { XPost } from '../../integrations/xearch.js';
import { HttpError, retryAfterMs } from '../../security/net.js';
import { asArray, parseDate, stripHtml, textOf } from '../../research/sources/text.js';
import { canonicalId, codenameSegment, extractMentions, labOf, normalizeName } from './extract.js';
import type { FetchContext, IntelFetcher, IntelItem, IntelSourceDef, StructuredMention } from './types.js';

type Json = Record<string, unknown>;
const record = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const cfgStr = (def: IntelSourceDef, key: string) => str(def.config[key]);

async function get(ctx: FetchContext, url: string, opts: Parameters<FetchContext['http']>[1] = {}) {
  const res = await ctx.http(url, opts);
  if (res.status === 304) return res;
  if (res.status < 200 || res.status >= 300) {
    // GitHub-style quota exhaustion: wait for the advertised reset instead of retrying blindly.
    const reset = Number(res.headers['x-ratelimit-reset']) * 1000 - Date.now();
    const quota = res.headers['x-ratelimit-remaining'] === '0' && reset > 0 ? reset : undefined;
    throw new HttpError(res.status, `HTTP ${res.status}`, retryAfterMs(res.headers['retry-after']) ?? quota);
  }
  return res;
}

async function json(ctx: FetchContext, url: string, opts: Parameters<FetchContext['http']>[1] = {}) {
  const res = await get(ctx, url, {
    ...opts,
    headers: { accept: 'application/json', ...(opts.headers ?? {}) },
  });
  return JSON.parse(res.body) as unknown;
}

const hostOf = (url: string) => new URL(url).hostname;

/** Model-list entries become structured mentions under their bare identifier and display name. */
function modelMentions(id: string, name?: string, lab?: string | null): StructuredMention[] {
  const bare = canonicalId(
    id
      .toLowerCase()
      .replace(/^models\//, '')
      .split('/')
      .pop()!
      .replace(/:.*$/, ''),
  );
  const out: StructuredMention[] = [{ identifier: bare, kind: 'model', lab: lab ?? labOf(bare) }];
  const display = name ? canonicalId(normalizeName(name.replace(/^[^:]+:\s*/, ''))) : '';
  if (display && display !== bare && /\d/.test(display) && display.length <= 60)
    out.push({ identifier: display, kind: 'model', lab: lab ?? labOf(display) ?? labOf(bare) });
  return out;
}

// ── X (via the Xearch integration) ──────────────────────────────────────────────────────────────

function xItem(post: XPost & { images?: string[] }): IntelItem {
  return {
    externalId: post.id,
    url: post.url,
    text: post.text,
    publishedAt: post.publishedAt,
    author: post.handle,
    links: post.links,
    images: post.images ?? [],
  };
}

const xAccount: IntelFetcher = {
  kind: 'x-account',
  description: 'Latest posts from one X account (Xearch)',
  host: () => 'x.com',
  async fetch(def, ctx) {
    if (!ctx.xearch) throw new Error('Xearch is not configured');
    const posts = await ctx.xearch.account(cfgStr(def, 'handle'), 10);
    return { items: posts.map(xItem) };
  },
};

const xSearch: IntelFetcher = {
  kind: 'x-search',
  description: 'Latest X posts matching a discovery query (Xearch)',
  host: () => 'x.com',
  async fetch(def, ctx) {
    if (!ctx.xearch) throw new Error('Xearch is not configured');
    const posts = await ctx.xearch.search(cfgStr(def, 'query'), {
      latest: true,
      background: true,
      limit: 20,
      timeoutMs: 30_000,
    });
    return { items: posts.map(xItem) };
  },
};

// ── RSS / Atom (blogs, trackers, release pages) ─────────────────────────────────────────────────

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  processEntities: true,
  htmlEntities: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

function feedLink(e: Json): string {
  for (const l of asArray(e.link as Json | Json[] | string | undefined)) {
    if (typeof l === 'string') return l.trim();
    const rel = str(l['@rel']) || 'alternate';
    if (rel === 'alternate' && str(l['@href'])) return str(l['@href']);
  }
  const guid = textOf(e.guid);
  return /^https?:\/\//.test(guid) ? guid : textOf(e.id);
}

function feedImages(e: Json, html: string): string[] {
  const out = new Set<string>();
  for (const key of ['media:content', 'media:thumbnail', 'enclosure'])
    for (const m of asArray(e[key] as Json | Json[] | undefined)) {
      const url = str(m['@url']);
      const type = str(m['@type']) || str(m['@medium']);
      if (url && (!type || /image/.test(type))) out.add(url);
    }
  for (const m of html.matchAll(/<img[^>]+src=["'](https:\/\/[^"']+)["']/gi)) out.add(m[1]!);
  return [...out].filter((u) => u.startsWith('https://')).slice(0, 6);
}

/** Parse RSS 2.0, RDF and Atom into intel items, keeping images and the full summary text. */
export function parseIntelFeed(body: string, max = 40): IntelItem[] {
  const doc = record(xml.parse(body));
  const channel = record(record(doc.rss).channel ?? doc['rdf:RDF']);
  const entries = asArray(
    (channel.item ?? record(doc['rdf:RDF']).item ?? record(doc.feed).entry) as Json | Json[] | undefined,
  );
  const items: IntelItem[] = [];
  for (const e of entries.slice(0, max)) {
    const url = feedLink(e);
    if (!/^https:\/\//.test(url)) continue;
    const html =
      textOf(e['content:encoded']) || textOf(e.content) || textOf(e.description) || textOf(e.summary);
    const title = stripHtml(textOf(e.title));
    const summary = stripHtml(html);
    const categories = asArray(e.category).map((c) => stripHtml(textOf(c)));
    const links = [...html.matchAll(/href=["'](https:\/\/[^"']+)["']/gi)].map((m) => m[1]!).slice(0, 20);
    items.push({
      externalId: (textOf(e.guid) || textOf(e.id) || url).slice(0, 300),
      url,
      title,
      text: [title, summary, categories.length ? `Tags: ${categories.join(', ')}` : '']
        .filter(Boolean)
        .join('\n')
        .slice(0, 6000),
      publishedAt: parseDate(
        textOf(e.pubDate) || textOf(e.published) || textOf(e.updated) || textOf(e['dc:date']),
      ),
      author: stripHtml(textOf(e['dc:creator']) || textOf(record(e.author).name)) || undefined,
      images: feedImages(e, html),
      links,
    });
  }
  return items;
}

const rss: IntelFetcher = {
  kind: 'rss',
  description: 'RSS/Atom feed (robots.txt honoured)',
  host: (def) => hostOf(cfgStr(def, 'url')),
  async fetch(def, ctx) {
    const url = cfgStr(def, 'url');
    if (!(await ctx.robots(url))) throw new Error('robots.txt disallows this feed');
    const prior = ctx.cursor ? (JSON.parse(ctx.cursor) as { etag?: string; modified?: string }) : {};
    const headers: Record<string, string> = {
      accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
    };
    if (prior.etag) headers['if-none-match'] = prior.etag;
    if (prior.modified) headers['if-modified-since'] = prior.modified;
    const res = await get(ctx, url, { headers });
    if (res.status === 304) return { items: [], cursor: ctx.cursor };
    return {
      items: parseIntelFeed(res.body),
      cursor: JSON.stringify({
        etag: str(res.headers.etag) || undefined,
        modified: str(res.headers['last-modified']) || undefined,
      }),
    };
  },
};

// ── Public GitHub repositories: identifiers added by recent commits ─────────────────────────────

const github: IntelFetcher = {
  kind: 'github-diff',
  description: 'Model identifiers added by commits to a public repository',
  host: () => 'api.github.com',
  async fetch(def, ctx) {
    const repo = cfgStr(def, 'repo');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('invalid repository');
    const token = ctx.env.GITHUB_TOKEN;
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    const path = cfgStr(def, 'path');
    const since = ctx.cursor ?? new Date(ctx.now - 3 * 86_400_000).toISOString();
    const list = await json(
      ctx,
      `https://api.github.com/repos/${repo}/commits?per_page=20&since=${encodeURIComponent(since)}${path ? `&path=${encodeURIComponent(path)}` : ''}`,
      { headers },
    );
    // Oldest first, a few commits per poll, so the checkpoint advances without skipping any.
    const commits = (Array.isArray(list) ? list : []).map(record).reverse().slice(0, 4);
    const items: IntelItem[] = [];
    let cursor = ctx.cursor;
    for (const c of commits) {
      const sha = str(c.sha);
      if (!/^[0-9a-f]{40}$/.test(sha)) continue;
      const detail = record(
        await json(ctx, `https://api.github.com/repos/${repo}/commits/${sha}`, { headers }),
      );
      const commit = record(detail.commit);
      const date = str(record(commit.committer).date);
      const added = asArray(detail.files as Json[] | undefined)
        .slice(0, 60)
        .flatMap((f) =>
          str(record(f).patch)
            .split('\n')
            .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
            .map((l) => l.slice(1)),
        )
        .join('\n')
        .slice(0, 200_000);
      const removed = new Set(
        asArray(detail.files as Json[] | undefined)
          .flatMap((f) =>
            str(record(f).patch)
              .split('\n')
              .filter((l) => l.startsWith('-')),
          )
          .flatMap((l) => extractMentions(l).map((m) => m.identifier)),
      );
      const mentions = extractMentions(added)
        .filter((m) => (m.kind === 'model' || m.kind === 'codename') && !removed.has(m.identifier))
        .slice(0, 40)
        .map(({ identifier, kind, lab }) => ({ identifier, kind, lab }));
      items.push({
        externalId: sha,
        url: str(detail.html_url) || `https://github.com/${repo}/commit/${sha}`,
        title: `${repo}: ${str(commit.message).split('\n')[0]!.slice(0, 160)}`,
        text: `${str(commit.message).slice(0, 1500)}\nAdded identifiers: ${mentions.map((m) => m.identifier).join(', ') || 'none'}`,
        publishedAt: parseDate(date),
        mentions,
      });
      if (date) cursor = new Date(Date.parse(date) + 1000).toISOString();
    }
    return { items, cursor };
  },
};

// ── Model lists: OpenRouter (public) and provider APIs (operator's own keys) ───────────────────

const openrouter: IntelFetcher = {
  kind: 'openrouter-models',
  description: 'OpenRouter public model list',
  host: () => 'openrouter.ai',
  async fetch(_def, ctx) {
    const data = record(await json(ctx, 'https://openrouter.ai/api/v1/models', { maxBytes: 8_000_000 }));
    const items = asArray(data.data as Json[] | undefined).map((m): IntelItem => {
      const id = str(m.id);
      return {
        externalId: id,
        url: `https://openrouter.ai/${id}`,
        title: str(m.name),
        text: `${str(m.name)} (${id}) listed on OpenRouter`,
        publishedAt: typeof m.created === 'number' ? m.created * 1000 : undefined,
        mentions: modelMentions(id, str(m.name)),
      };
    });
    return { items: items.filter((i) => i.externalId) };
  },
};

const PROVIDER_APIS: Record<
  string,
  { url: string; auth: (key: string) => Record<string, string>; lab: string }
> = {
  openai: {
    url: 'https://api.openai.com/v1/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    lab: 'OpenAI',
  },
  anthropic: {
    url: 'https://api.anthropic.com/v1/models?limit=1000',
    auth: (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01' }),
    lab: 'Anthropic',
  },
  google: {
    url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    auth: (k) => ({ 'x-goog-api-key': k }),
    lab: 'Google DeepMind',
  },
  xai: { url: 'https://api.x.ai/v1/models', auth: (k) => ({ authorization: `Bearer ${k}` }), lab: 'xAI' },
  mistral: {
    url: 'https://api.mistral.ai/v1/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    lab: 'Mistral AI',
  },
  deepseek: {
    url: 'https://api.deepseek.com/models',
    auth: (k) => ({ authorization: `Bearer ${k}` }),
    lab: 'DeepSeek',
  },
};

const providerModels: IntelFetcher = {
  kind: 'provider-models',
  description: "A provider's /models list, with the operator's own API key",
  host: (def) => hostOf(PROVIDER_APIS[cfgStr(def, 'provider')]!.url),
  async fetch(def, ctx) {
    const api = PROVIDER_APIS[cfgStr(def, 'provider')];
    const key = def.requires ? ctx.env[def.requires] : undefined;
    if (!api || !key) throw new Error('provider API key not configured');
    const data = record(await json(ctx, api.url, { headers: api.auth(key) }));
    const rows = asArray((data.data ?? data.models) as Json[] | undefined);
    return {
      items: rows
        .map((m): IntelItem => {
          const id = (str(m.id) || str(m.name)).replace(/^models\//, '');
          return {
            externalId: id,
            url: def.config.docs ? str(def.config.docs) : api.url,
            title: str(m.display_name) || str(m.displayName) || id,
            text: `${str(m.display_name) || str(m.displayName) || id} (${id}) listed by the ${api.lab} API`,
            publishedAt:
              parseDate(m.created_at) ?? (typeof m.created === 'number' ? m.created * 1000 : undefined),
            mentions: modelMentions(id, str(m.display_name) || str(m.displayName), api.lab),
          };
        })
        .filter((i) => i.externalId),
    };
  },
};

/** Open-weight releases: an organisation's public models on Hugging Face (released). */
const huggingface: IntelFetcher = {
  kind: 'huggingface-models',
  description: "An organisation's public Hugging Face models",
  host: () => 'huggingface.co',
  async fetch(def, ctx) {
    const org = cfgStr(def, 'org');
    if (!/^[\w.-]{2,60}$/.test(org)) throw new Error('invalid organisation');
    const rows = await json(
      ctx,
      `https://huggingface.co/api/models?author=${encodeURIComponent(org)}&sort=createdAt&direction=-1&limit=500`,
      { maxBytes: 8_000_000 },
    );
    return {
      items: (Array.isArray(rows) ? rows : []).map(record).flatMap((m): IntelItem[] => {
        const id = str(m.id);
        if (!id.includes('/') || m.private === true) return [];
        return [
          {
            externalId: id,
            url: `https://huggingface.co/${id}`,
            title: id,
            text: `${id} published on Hugging Face`,
            publishedAt: parseDate(m.createdAt),
            mentions: modelMentions(id, undefined, def.lab ?? null),
          },
        ];
      }),
    };
  },
};

/** Design Arena's public model registry (method from ModelWatcher). */
const designArena: IntelFetcher = {
  kind: 'designarena',
  description: 'Design Arena public model registry',
  host: () => 'www.designarena.ai',
  async fetch(_def, ctx) {
    const data = record(await json(ctx, 'https://www.designarena.ai/api/registry', { maxBytes: 4_000_000 }));
    return {
      items: Object.entries(record(data.models)).map(([id, raw]): IntelItem => {
        const m = record(raw);
        return {
          externalId: id,
          url: 'https://www.designarena.ai/',
          title: str(m.displayName) || id,
          text: `${str(m.displayName) || id} (${id}, ${str(m.provider)}) appeared on Design Arena${m.active === false ? ' (inactive)' : ''}`,
          mentions: modelMentions(id, str(m.displayName)),
        };
      }),
    };
  },
};

/** iOS App Store version and release notes via the public iTunes lookup API (method from ModelWatcher). */
const itunes: IntelFetcher = {
  kind: 'itunes',
  description: 'iOS app version and release notes (iTunes lookup API)',
  host: () => 'itunes.apple.com',
  async fetch(def, ctx) {
    const id = cfgStr(def, 'appId');
    if (!/^\d{6,12}$/.test(id)) throw new Error('invalid app id');
    const data = record(await json(ctx, `https://itunes.apple.com/lookup?id=${id}&country=us`));
    const app = record(asArray(data.results as Json[] | undefined)[0]);
    const version = str(app.version);
    if (!version) return { items: [] };
    return {
      items: [
        {
          externalId: `${id}@${version}`,
          url: str(app.trackViewUrl) || `https://apps.apple.com/app/id${id}`,
          title: `${str(app.trackName)} ${version} for iOS`,
          text: `${str(app.trackName)} ${version} for iOS\n${str(app.releaseNotes).slice(0, 4000)}`,
          publishedAt: parseDate(app.currentVersionReleaseDate),
        },
      ],
    };
  },
};

/**
 * A public documentation page (robots.txt honoured): reports identifiers that newly appear on it.
 * The checkpoint is the set of identifiers already seen; the page itself is not stored.
 */
const docs: IntelFetcher = {
  kind: 'docs',
  description: 'Public documentation page: newly listed model identifiers',
  host: (def) => hostOf(cfgStr(def, 'url')),
  async fetch(def, ctx) {
    const url = cfgStr(def, 'url');
    if (!(await ctx.robots(url))) throw new Error('robots.txt disallows this page');
    const res = await get(ctx, url, { maxBytes: 6_000_000 });
    const text = /<html/i.test(res.body.slice(0, 2000)) ? stripHtml(res.body) : res.body;
    const found = extractMentions(text).filter((m) => m.kind === 'model');
    const seen = new Set<string>(ctx.cursor ? (JSON.parse(ctx.cursor) as string[]) : []);
    const items = found
      .filter((m) => !seen.has(m.identifier))
      .slice(0, 50)
      .map((m): IntelItem => ({
        externalId: m.identifier,
        url,
        title: `${m.identifier} on ${def.name}`,
        text: m.context,
        mentions: [{ identifier: m.identifier, kind: 'model', lab: m.lab ?? def.lab ?? null }],
      }));
    for (const m of found) seen.add(m.identifier);
    return { items, cursor: JSON.stringify([...seen].sort().slice(0, 5000)) };
  },
};

/** USPTO trademark filings by a provider (query from ModelWatcher). Low rate. */
const uspto: IntelFetcher = {
  kind: 'uspto',
  description: 'USPTO trademark filings by owner',
  host: () => 'tmsearch.uspto.gov',
  async fetch(def, ctx) {
    const owner = cfgStr(def, 'owner');
    const res = await get(ctx, 'https://tmsearch.uspto.gov/prod-v1-0-0/tmsearch', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        query: { query_string: { query: `ON:"${owner.replace(/["\\]/g, '\\$&')}"` } },
        sort: [{ filedDate: 'desc' }],
        size: 50,
        _source: ['filedDate', 'ownerName', 'wordmark'],
      }),
    });
    const hits = asArray(record(record(JSON.parse(res.body)).hits).hits as Json[] | undefined);
    const norm = (s: string) =>
      s
        .split(' (', 1)[0]!
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
    return {
      items: hits.flatMap((h): IntelItem[] => {
        const src = record(h._source ?? h.source);
        const serial = str(h._id ?? h.id);
        const owners = asArray(src.ownerName as string[] | undefined).map(str);
        if (!/^\d{8}$/.test(serial) || !owners.some((o) => norm(o) === norm(owner))) return [];
        const mark = str(src.wordmark).trim().slice(0, 120);
        // Word marks that could name a product ("SCOTCH BONNET", "PRISM"), not the lab's own family names.
        const markId = normalizeName(mark);
        const parts = markId.split('-');
        const nameLike = parts.every((p) => /^[a-z]+$/.test(p)) && parts.some(codenameSegment);
        const mentions: StructuredMention[] = [
          ...extractMentions(mark).filter((m) => m.kind === 'model'),
          ...(nameLike ? [{ identifier: markId, kind: 'codename' as const, lab: def.lab ?? null }] : []),
        ];
        return [
          {
            externalId: serial,
            url: `https://tsdr.uspto.gov/#caseNumber=${serial}&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch`,
            title: `Trademark “${mark || 'design mark'}” filed by ${owners[0] ?? owner}`,
            text: `Trademark application ${serial}: “${mark || 'design mark'}” filed ${str(src.filedDate).slice(0, 10)} by ${owners.join(', ')}`,
            publishedAt: parseDate(src.filedDate),
            mentions,
          },
        ];
      }),
    };
  },
};

export const FETCHERS: ReadonlyMap<string, IntelFetcher> = new Map(
  [
    xAccount,
    xSearch,
    rss,
    github,
    openrouter,
    providerModels,
    huggingface,
    designArena,
    itunes,
    docs,
    uspto,
  ].map((f) => [f.kind, f]),
);
