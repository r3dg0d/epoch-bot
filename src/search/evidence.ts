import { htmlToText } from '../intelligence/extract.js';
import { tokens } from './rank.js';
import type { Hit } from './types.js';

/**
 * Read the most promising pages and keep only the passages relevant to the request. Pages are fetched
 * through the SSRF-hardened client with robots.txt respected (the injected fetcher does both). X posts
 * and Wikipedia introductions are already the content, so they are not fetched again. Everything
 * extracted stays untrusted data.
 */
export type PageFetcher = (url: string) => Promise<string | null>;

/** The best few passages of a page for these terms. */
export function relevantPassages(text: string, terms: readonly string[], maxChars: number): string {
  const want = new Set(terms);
  const paras = text
    .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z])/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 60 && p.length < 1500);
  const scored = paras
    .map((p, i) => ({ p, i, s: tokens(p).filter((t) => want.has(t)).length }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i);
  const out: { p: string; i: number }[] = [];
  let size = 0;
  for (const x of scored) {
    if (size + x.p.length > maxChars) continue;
    out.push(x);
    size += x.p.length;
    if (size > maxChars * 0.85) break;
  }
  return out
    .sort((a, b) => a.i - b.i)
    .map((x) => x.p)
    .join(' … ');
}

export async function gatherEvidence(
  hits: readonly Hit[],
  fetchPage: PageFetcher,
  o: { pages: number; terms: readonly string[]; perPageChars: number; concurrency: number },
): Promise<number> {
  const targets = hits.filter((h) => h.provider === 'web' && h.sourceType !== 'social').slice(0, o.pages);
  let read = 0;
  for (let i = 0; i < targets.length; i += o.concurrency) {
    await Promise.all(
      targets.slice(i, i + o.concurrency).map(async (h) => {
        try {
          const html = await fetchPage(h.url);
          if (!html) return;
          const { text } = /<html|<body|<p[\s>]/i.test(html) ? htmlToText(html) : { text: html };
          const passage = relevantPassages(text, o.terms, o.perPageChars);
          if (passage) {
            h.evidence = passage;
            read++;
          }
        } catch {
          /* unreadable page: keep the snippet */
        }
      }),
    );
  }
  return read;
}
