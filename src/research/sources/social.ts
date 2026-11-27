/**
 * Discovery-layer adapters (free, official public APIs only — no scraping):
 *   hackernews — Hacker News search via the Algolia HN API (stories above a points threshold).
 *   hf-papers  — Hugging Face daily papers (community-curated arXiv papers).
 * Hacker News items are *social* discovery leads: the pipeline gates them from publication and tries to
 * locate their primary source. Hugging Face papers resolve to arXiv preprints.
 */
import { clip, stripHtml } from './text.js';
import type { RawItem, SourceAdapter } from './types.js';

export const hackerNewsAdapter: SourceAdapter = {
  kind: 'hackernews',
  description:
    'Hacker News stories matching a query (Algolia HN API), e.g. query "longevity", config.minPoints 50',
  needs: 'query',
  async fetch(src, ctx) {
    const min = Number(ctx.config.minPoints ?? 50);
    const url =
      'https://hn.algolia.com/api/v1/search_by_date?tags=story' +
      `&query=${encodeURIComponent(src.query ?? '')}&numericFilters=${encodeURIComponent(`points>${Number.isFinite(min) ? min : 50}`)}` +
      `&hitsPerPage=${Math.min(ctx.maxItems, 50)}`;
    const res = await ctx.http(url, { headers: { accept: 'application/json' } });
    if (res.status < 200 || res.status >= 300)
      throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    const json = JSON.parse(res.body) as {
      hits?: Array<{
        title?: string;
        url?: string | null;
        points?: number;
        num_comments?: number;
        created_at?: string;
        objectID?: string;
        story_text?: string | null;
      }>;
    };
    const items: RawItem[] = [];
    for (const h of json.hits ?? []) {
      if (!h.title || !h.objectID) continue;
      const discussion = `https://news.ycombinator.com/item?id=${encodeURIComponent(h.objectID)}`;
      items.push({
        title: clip(stripHtml(h.title), 300)!,
        // The linked page is what the discussion is about; the HN thread is kept as provenance.
        url: h.url && /^https?:\/\//.test(h.url) ? h.url : discussion,
        authors: [],
        institutions: [],
        abstract: h.story_text ? clip(stripHtml(h.story_text), 1500) : undefined,
        ...(h.created_at ? { publishedAt: Date.parse(h.created_at) } : {}),
        sourceType: 'social',
        extra: { hnDiscussion: discussion, points: h.points ?? 0, comments: h.num_comments ?? 0 },
      });
    }
    return { items };
  },
};

export const hfPapersAdapter: SourceAdapter = {
  kind: 'hf-papers',
  description: 'Hugging Face daily papers (community-curated arXiv preprints)',
  needs: 'config',
  async fetch(_src, ctx) {
    const res = await ctx.http(
      `https://huggingface.co/api/daily_papers?limit=${Math.min(ctx.maxItems, 50)}`,
      {
        headers: { accept: 'application/json' },
      },
    );
    if (res.status < 200 || res.status >= 300)
      throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    const json = JSON.parse(res.body) as Array<{
      title?: string;
      publishedAt?: string;
      paper?: {
        id?: string;
        title?: string;
        summary?: string;
        publishedAt?: string;
        upvotes?: number;
        authors?: Array<{ name?: string }>;
      };
    }>;
    const items: RawItem[] = [];
    for (const p of Array.isArray(json) ? json : []) {
      const id = p.paper?.id;
      const title = p.paper?.title ?? p.title;
      if (!id || !/^\d{4}\.\d{4,5}$/.test(id) || !title) continue;
      const when = p.paper?.publishedAt ?? p.publishedAt;
      items.push({
        title: clip(stripHtml(title), 300)!,
        url: `https://arxiv.org/abs/${id}`,
        authors: (p.paper?.authors ?? [])
          .map((a) => a.name ?? '')
          .filter(Boolean)
          .slice(0, 25),
        institutions: [],
        abstract: clip(stripHtml(p.paper?.summary ?? ''), 3000),
        ...(when ? { publishedAt: Date.parse(when) } : {}),
        sourceType: 'preprint',
        extra: { arxivId: id, upvotes: p.paper?.upvotes ?? 0 },
      });
    }
    return { items };
  },
};
