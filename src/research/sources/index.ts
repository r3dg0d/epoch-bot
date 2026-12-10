import { arxivAdapter, githubReleasesAdapter, rssAdapter } from './feeds.js';
import {
  biorxivAdapter,
  clinicalTrialsAdapter,
  crossrefAdapter,
  europePmcAdapter,
  openAlexAdapter,
  pubmedAdapter,
  semanticScholarAdapter,
} from './scholarly.js';
import { hackerNewsAdapter, hfPapersAdapter } from './social.js';
import type { SourceAdapter } from './types.js';
import { xAccountAdapter } from './x.js';
import { searxngAdapter, webpageAdapter } from './web.js';

export const ADAPTERS: Record<string, SourceAdapter> = Object.fromEntries(
  [
    rssAdapter,
    arxivAdapter,
    githubReleasesAdapter,
    pubmedAdapter,
    europePmcAdapter,
    crossrefAdapter,
    openAlexAdapter,
    semanticScholarAdapter,
    clinicalTrialsAdapter,
    biorxivAdapter,
    webpageAdapter,
    searxngAdapter,
    hackerNewsAdapter,
    hfPapersAdapter,
    xAccountAdapter,
  ].map((a) => [a.kind, a]),
);

/** Aliases so administrators can add e.g. a NASA or ESA feed with a descriptive kind. */
export const KIND_ALIASES: Record<string, string> = {
  atom: 'rss',
  feed: 'rss',
  nasa: 'rss',
  esa: 'rss',
  journal: 'rss',
  university: 'rss',
  blog: 'rss',
  government: 'rss',
  medrxiv: 'biorxiv',
  websearch: 'searxng',
  web: 'webpage',
  hn: 'hackernews',
  mastodon: 'rss',
  bluesky: 'rss',
  youtube: 'rss',
  substack: 'rss',
};

export function adapterFor(kind: string): SourceAdapter | undefined {
  return ADAPTERS[kind] ?? ADAPTERS[KIND_ALIASES[kind] ?? ''];
}
