import { xHandle, type XPost } from '../../integrations/xearch.js';
import { researchTerms, sharedResearchTerms } from '../related.js';
import { arxivAdapter } from './feeds.js';
import { clip } from './text.js';
import type { AdapterContext, RawItem, SourceAdapter, SourceRow } from './types.js';
import { searxngAdapter, webpageAdapter } from './web.js';

export const X_SOURCE_KIND = 'x-account';
export const X_STARTER_ACCOUNTS = [
  'OpenAI',
  'AnthropicAI',
  'ClaudeAI',
  'Alibaba_Qwen',
  'Kimi_Moonshot',
  'GoogleDeepMind',
  'GoogleResearch',
  'GoogleAI',
  'SpaceX',
  'SpaceXSI',
] as const;

// Editorial pages controlled by the organization behind the monitored account.
const FIRST_PARTY = new Map(
  Object.entries({
    openai: ['openai.com/index/'],
    anthropicai: ['anthropic.com/news/', 'anthropic.com/research/'],
    claudeai: ['anthropic.com/news/', 'anthropic.com/research/'],
    alibaba_qwen: ['qwen.ai/blog/', 'qwenlm.github.io/blog/'],
    kimi_moonshot: ['kimi.com/blog/', 'moonshot.ai/news/'],
    googledeepmind: ['deepmind.google/blog/'],
    googleresearch: ['research.google/blog/'],
    googleai: ['blog.google/technology/ai/', 'blog.google/innovation-and-ai/'],
    spacex: ['ir.spacex.com/updates/releases-details/'],
    spacexsi: ['grok.com/news/', 'x.ai/news/'],
  }),
);

function officialLink(url: URL, handle: string): boolean {
  const address = url.hostname.replace(/^www\./, '') + url.pathname;
  return (
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    (FIRST_PARTY.get(handle) ?? []).some(
      (prefix) => address.startsWith(prefix) && address.length > prefix.length,
    )
  );
}

async function linkedPrimary(
  post: XPost,
  src: SourceRow,
  context: AdapterContext,
  attempted: Set<string>,
): Promise<RawItem | undefined> {
  for (const value of post.links) {
    const url = URL.parse(value);
    if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) continue;
    const arxivId =
      url.hostname === 'arxiv.org'
        ? /^\/(?:abs|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/.exec(url.pathname)?.[1]
        : undefined;
    if (!arxivId && !officialLink(url, post.handle)) continue;
    url.search = url.hash = '';
    const key = arxivId ?? url.href;
    if (attempted.size >= 3) return;
    if (attempted.has(key)) continue;
    attempted.add(key);
    const ctx: AdapterContext = {
      ...context,
      maxItems: 1,
      http: (address, options) =>
        context.http(address, {
          ...options,
          timeoutMs: 5000,
          maxRedirects: 0,
          allowPrivate: false,
        }),
    };
    try {
      const source = { ...src, etag: null, last_modified: null };
      const result = arxivId
        ? await arxivAdapter.fetch({ ...source, query: `id:${arxivId}` }, ctx)
        : await webpageAdapter.fetch({ ...source, url: url.href }, ctx);
      const item = result.items[0];
      if (!item || (item.publishedAt !== undefined && item.publishedAt < context.now - 7 * 864e5)) continue;
      const arxivUrl = arxivId && `https://arxiv.org/abs/${arxivId}`;
      if (arxivUrl && item.url !== arxivUrl) continue;
      return {
        ...item,
        url: arxivUrl || url.href,
        sourceType: arxivId ? 'preprint' : 'official',
        extra: { ...item.extra, discoveryPost: post.url },
      };
    } catch {
      // The indexed post is still a discovery lead when the destination is unavailable.
    }
  }
  return undefined;
}

async function findOfficialLink(
  post: XPost,
  src: SourceRow,
  ctx: AdapterContext,
): Promise<string | undefined> {
  const official = FIRST_PARTY.get(post.handle)?.[0];
  if (!official || !ctx.webSearch?.searxngUrl) return;
  const [domain] = official.split('/');
  const text = post.text.replace(/https?:\/\/\S+/g, '');
  const terms = researchTerms(text);
  const words = [...terms].slice(0, 9);
  if (words.length < 3) return;
  const search = await searxngAdapter.fetch(
    { ...src, url: null, query: `site:${domain} ${words.join(' ')}` },
    {
      ...ctx,
      maxItems: 4,
      since: ctx.now - 7 * 864e5,
      config: { categories: 'general', timeRange: 'week' },
      http: (url, options) => ctx.http(url, { ...options, timeoutMs: 4500 }),
    },
  );
  return search.items.find((candidate) => {
    const url = URL.parse(candidate.url);
    const titleTerms = researchTerms(candidate.title);
    return url && officialLink(url, post.handle) && sharedResearchTerms(terms, titleTerms).length >= 3;
  })?.url;
}

export const xAccountAdapter: SourceAdapter = {
  kind: X_SOURCE_KIND,
  description: 'Indexed public posts from one X account (query = @handle)',
  needs: 'query',
  async fetch(src, ctx) {
    if (!ctx.xearch) throw new Error('X monitoring is disabled. Set XEARCH_COMMAND on the host.');
    const handle = xHandle(src.query ?? '');
    if (!handle) throw new Error('Enter an X handle in query, for example @OpenAI.');
    const posts = (await ctx.xearch.account(handle, ctx.maxItems))
      .filter(
        (p) =>
          p.publishedAt >= Math.max(ctx.since, ctx.now - 7 * 864e5) && p.publishedAt <= ctx.now + 300_000,
      )
      .sort((a, b) => b.publishedAt - a.publishedAt);
    const items: RawItem[] = [];
    const attempted = new Set<string>();
    let searched = false;
    for (const post of posts) {
      let primary = await linkedPrimary(post, src, ctx, attempted);
      if (
        !primary &&
        !searched &&
        attempted.size < 3 &&
        ctx.webSearch?.searxngUrl &&
        FIRST_PARTY.has(post.handle) &&
        /\b(?:releas|announc|introduc|launch|publish|unveil)\w*/i.test(post.text)
      ) {
        searched = true;
        const link = await findOfficialLink(post, src, ctx).catch(() => undefined);
        if (link) primary = await linkedPrimary({ ...post, links: [link] }, src, ctx, attempted);
      }
      if (primary) items.push(primary);
      const text = post.text.replace(/https?:\/\/\S+/g, '').trim();
      if (text.length < 8) continue;
      items.push({
        title: clip(text, 200)!,
        url: post.url,
        authors: [`@${post.handle}`],
        institutions: [],
        abstract: clip(text, 1500),
        publishedAt: post.publishedAt,
        sourceType: 'social',
        extra: { xLead: true },
      });
    }
    return { items };
  },
};
