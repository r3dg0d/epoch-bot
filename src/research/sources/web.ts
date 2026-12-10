import type { AdapterContext, RawItem, SourceAdapter } from './types.js';
import { clip, decodeEntities, parseDate, stripHtml } from './text.js';

const robotsCache = new Map<string, { at: number; text: string }>();

/** Minimal robots.txt evaluation for our user-agent group (or `*`): longest matching rule wins. */
export function robotsAllows(robots: string, path: string, agent = 'epoch-bot'): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === 'allow' || key === 'disallow') && val)
        cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const mine =
    groups.find((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a))) ??
    groups.find((g) => g.agents.includes('*'));
  if (!mine) return true;
  const matches = (rule: string) => {
    const re = new RegExp(
      '^' +
        rule
          .split('*')
          .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('.*')
          .replace(/\\\$$/, '$'),
    );
    return re.test(path);
  };
  const hit = mine.rules
    .filter((r) => matches(r.path))
    .sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return hit ? hit.allow : true;
}

async function checkRobots(ctx: AdapterContext, url: URL): Promise<boolean> {
  const cached = robotsCache.get(url.origin);
  let text = cached && ctx.now - cached.at < 6 * 3_600_000 ? cached.text : undefined;
  if (text === undefined) {
    try {
      const r = await ctx.http(`${url.origin}/robots.txt`, { maxBytes: 500_000 });
      // 2xx → rules apply; 4xx → no restrictions; 5xx/unreachable → full disallow (RFC 9309).
      text = r.status >= 200 && r.status < 300 ? r.body : r.status >= 500 ? 'User-agent: *\nDisallow: /' : '';
    } catch {
      text = 'User-agent: *\nDisallow: /';
    }
    robotsCache.set(url.origin, { at: ctx.now, text });
  }
  return robotsAllows(text, url.pathname + url.search);
}

function meta(html: string, name: string): string | undefined {
  const re = new RegExp(
    `<meta[^>]+(?:name|property)=["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`,
    'i',
  );
  const tag = re.exec(html)?.[0];
  const content = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1];
  return content ? decodeEntities(content).trim() : undefined;
}

/**
 * A publicly accessible web page monitored for new/updated content. Respects robots.txt, reads only
 * page metadata (title, description, publication time) — never the article body — and never bypasses
 * paywalls or authentication.
 */
export const webpageAdapter: SourceAdapter = {
  kind: 'webpage',
  description: 'A public web page; reports its metadata when it changes (respects robots.txt)',
  needs: 'url',
  async fetch(src, ctx) {
    const url = new URL(src.url!);
    if (!(await checkRobots(ctx, url))) throw new Error('robots.txt disallows fetching this page');
    const headers: Record<string, string> = { accept: 'text/html' };
    if (src.etag) headers['if-none-match'] = src.etag;
    if (src.last_modified) headers['if-modified-since'] = src.last_modified;
    const res = await ctx.http(url.toString(), { headers, maxBytes: 2_000_000 });
    if (res.status === 304) return { items: [], notModified: true };
    if (res.status < 200 || res.status >= 300)
      throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    const html = res.body;
    const title =
      meta(html, 'og:title') ?? stripHtml(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
    if (!title) return { items: [] };
    const item: RawItem = {
      title,
      url: meta(html, 'og:url') ?? url.toString(),
      authors: [meta(html, 'author')].filter((x): x is string => !!x),
      institutions: [meta(html, 'og:site_name')].filter((x): x is string => !!x),
      publishedAt: parseDate(
        meta(html, 'article:published_time') ??
          meta(html, 'article:modified_time') ??
          meta(html, 'citation_publication_date'),
      ),
      abstract: clip(meta(html, 'og:description') ?? meta(html, 'description'), 1500),
      doi: meta(html, 'citation_doi'),
      sourceType: 'web',
    };
    return {
      items: [item],
      etag: typeof res.headers.etag === 'string' ? res.headers.etag : undefined,
      lastModified:
        typeof res.headers['last-modified'] === 'string' ? res.headers['last-modified'] : undefined,
    };
  },
};

/**
 * Configurable web-search provider: a SearXNG instance's JSON API (self-hostable, no API key, no
 * paid service). `url` is the instance base URL; `query` the search. Results are unverified news.
 */
/** Retain a reverse proxy's optional mount path. */
export function searxngSearchUrl(base: string): URL {
  const url = new URL(base);
  url.pathname = url.pathname.replace(/\/+$/, '') + '/search';
  url.search = url.hash = '';
  return url;
}

export const searxngAdapter: SourceAdapter = {
  kind: 'searxng',
  description: 'Web search via a SearXNG instance (url = instance, query = search terms)',
  needs: 'query',
  async fetch(src, ctx) {
    const base = src.url ?? ctx.webSearch?.searxngUrl;
    if (!base) throw new Error('Set SEARXNG_URL on the host or provide the instance URL.');
    const u = searxngSearchUrl(base);
    const allowPrivate = !src.url && ctx.webSearch?.searxngAllowPrivate;
    u.searchParams.set('q', src.query ?? '');
    u.searchParams.set('format', 'json');
    const range = ctx.config.timeRange;
    u.searchParams.set('time_range', typeof range === 'string' ? range : 'day');
    u.searchParams.set(
      'categories',
      typeof ctx.config.categories === 'string' ? ctx.config.categories : 'news',
    );
    const res = await ctx.http(u.toString(), {
      headers: { accept: 'application/json' },
      ...(allowPrivate ? { allowPrivate: true, maxRedirects: 0 } : {}),
    });
    if (res.status === 403)
      throw new Error('SearXNG returned HTTP 403. Enable JSON in the instance search formats.');
    if (res.status !== 200)
      throw Object.assign(new Error(`HTTP ${res.status}`), {
        status: res.status,
        retryAfter: res.headers['retry-after'],
      });
    const j = JSON.parse(res.body) as { results?: unknown };
    if (!Array.isArray(j?.results)) throw new Error('SearXNG did not return a result list.');
    return {
      items: (j.results as Array<Record<string, unknown> | null>)
        .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && !Array.isArray(r))
        .map((r): RawItem => ({
          title: stripHtml(typeof r.title === 'string' ? r.title : ''),
          url: typeof r.url === 'string' ? r.url : '',
          authors: [],
          institutions: [],
          publishedAt: parseDate(r.publishedDate as string | undefined),
          abstract: clip(stripHtml(typeof r.content === 'string' ? r.content : ''), 1500),
          sourceType: 'news',
        }))
        .filter(
          (i) =>
            i.title &&
            /^https?:\/\//.test(i.url) &&
            (i.publishedAt === undefined || i.publishedAt >= ctx.since),
        )
        .slice(0, ctx.maxItems),
    };
  },
};
