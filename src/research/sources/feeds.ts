import { XMLParser } from 'fast-xml-parser';
import type {
  AdapterContext,
  AdapterResult,
  RawItem,
  SourceAdapter,
  SourceRow,
  SourceType,
} from './types.js';
import { asArray, clip, normalizeDoi, parseDate, stripHtml, textOf } from './text.js';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  processEntities: true,
  htmlEntities: true,
  // Defence against entity-expansion attacks in hostile feeds.
  ignoreDeclaration: true,
  ignorePiTags: true,
});

type Node = Record<string, unknown>;

function linkOf(entry: Node): string {
  const links = asArray(entry.link as Node | Node[] | string | undefined);
  for (const l of links) {
    if (typeof l === 'string') return l.trim();
    const rel = (l['@rel'] as string | undefined) ?? 'alternate';
    if (rel === 'alternate' && typeof l['@href'] === 'string') return l['@href'];
  }
  const first = links[0];
  if (first && typeof first === 'object' && typeof first['@href'] === 'string') return first['@href'];
  return textOf(entry.guid) || textOf(entry.id);
}

/** Parse RSS 2.0, RSS 1.0 (RDF) and Atom documents into RawItems. */
export function parseFeed(xml: string, sourceType: SourceType, maxItems: number): RawItem[] {
  const doc = parser.parse(xml) as Node;
  const rss = doc.rss as Node | undefined;
  const channel = (rss?.channel as Node | undefined) ?? (doc['rdf:RDF'] as Node | undefined) ?? undefined;
  const atom = doc.feed as Node | undefined;
  const entries: Node[] = channel
    ? asArray(
        (channel.item as Node | Node[] | undefined) ??
          ((doc['rdf:RDF'] as Node | undefined)?.item as Node | Node[] | undefined),
      )
    : asArray(atom?.entry as Node | Node[] | undefined);
  const out: RawItem[] = [];
  for (const e of entries.slice(0, maxItems)) {
    const title = stripHtml(textOf(e.title));
    const url = linkOf(e);
    if (!title || !/^https?:\/\//i.test(url)) continue;
    const authors = asArray(e.author as Node | Node[] | string | undefined)
      .map((a) => (typeof a === 'string' ? a : textOf(a.name)))
      .concat(asArray(e['dc:creator'] as string | string[] | undefined).map(textOf))
      .map((s) => stripHtml(s))
      .filter(Boolean);
    const summary = stripHtml(
      textOf(e.summary) || textOf(e.description) || textOf(e['content:encoded']) || textOf(e.content),
    );
    out.push({
      title,
      url,
      doi: normalizeDoi(textOf(e['prism:doi']) || textOf(e['dc:identifier']) || textOf(e['arxiv:doi'])),
      authors: [...new Set(authors)].slice(0, 25),
      institutions: [],
      publishedAt: parseDate(
        textOf(e.published) || textOf(e.pubDate) || textOf(e.updated) || textOf(e['dc:date']),
      ),
      abstract: clip(summary, 3000),
      sourceType,
    });
  }
  return out;
}

async function fetchFeed(
  url: string,
  src: SourceRow,
  ctx: AdapterContext,
  sourceType: SourceType,
): Promise<AdapterResult> {
  const headers: Record<string, string> = {
    accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
  };
  if (src.etag) headers['if-none-match'] = src.etag;
  if (src.last_modified) headers['if-modified-since'] = src.last_modified;
  const res = await ctx.http(url, { headers });
  if (res.status === 304) return { items: [], notModified: true };
  if (res.status < 200 || res.status >= 300)
    throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return {
    items: parseFeed(res.body, sourceType, ctx.maxItems),
    etag: typeof res.headers.etag === 'string' ? res.headers.etag : undefined,
    lastModified: typeof res.headers['last-modified'] === 'string' ? res.headers['last-modified'] : undefined,
  };
}

export const rssAdapter: SourceAdapter = {
  kind: 'rss',
  description: 'Any RSS 2.0 / RSS 1.0 / Atom feed (journals, labs, agencies, universities, blogs)',
  needs: 'url',
  fetch: (src, ctx) => {
    const t =
      (ctx.config.sourceType as SourceType | undefined) ?? (src.tier === 'priority' ? 'official' : 'news');
    return fetchFeed(src.url!, src, ctx, t);
  },
};

export const githubReleasesAdapter: SourceAdapter = {
  kind: 'github-releases',
  description: 'Releases of a GitHub repository (config.repo = "owner/name")',
  needs: 'config',
  fetch: (src, ctx) => {
    const repo = typeof ctx.config.repo === 'string' ? ctx.config.repo : '';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('config.repo must be "owner/name"');
    return fetchFeed(`https://github.com/${repo}/releases.atom`, src, ctx, 'release');
  },
};

export const arxivAdapter: SourceAdapter = {
  kind: 'arxiv',
  description: 'arXiv API search (query uses arXiv search syntax, e.g. "cat:cs.AI")',
  needs: 'query',
  async fetch(src, ctx) {
    const u = new URL('https://export.arxiv.org/api/query');
    u.searchParams.set('search_query', src.query ?? '');
    u.searchParams.set('sortBy', 'submittedDate');
    u.searchParams.set('sortOrder', 'descending');
    u.searchParams.set('max_results', String(Math.min(ctx.maxItems, 100)));
    const res = await ctx.http(u.toString(), { headers: { accept: 'application/atom+xml' } });
    if (res.status !== 200) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    const doc = parser.parse(res.body) as Node;
    const entries = asArray((doc.feed as Node | undefined)?.entry as Node | Node[] | undefined);
    const items: RawItem[] = entries.map((e) => {
      const id = textOf(e.id);
      return {
        title: stripHtml(textOf(e.title)).replace(/\s+/g, ' '),
        url: id.replace(/^http:/, 'https:').replace(/v\d+$/, ''),
        doi: normalizeDoi(textOf(e['arxiv:doi'])),
        authors: asArray(e.author as Node | Node[])
          .map((a) => textOf(a.name))
          .filter(Boolean)
          .slice(0, 25),
        institutions: [
          ...new Set(
            asArray(e.author as Node | Node[])
              .flatMap((a) => asArray(a['arxiv:affiliation']).map(textOf))
              .filter(Boolean),
          ),
        ].slice(0, 10),
        publishedAt: parseDate(textOf(e.published)),
        abstract: clip(stripHtml(textOf(e.summary)), 3000),
        sourceType: 'preprint' as const,
        extra: { journalRef: textOf(e['arxiv:journal_ref']) || undefined },
      };
    });
    return { items: items.filter((i) => i.title && i.url) };
  },
};
