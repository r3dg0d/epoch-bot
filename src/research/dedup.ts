import { createHash } from 'node:crypto';
import { xStatusId } from '../integrations/xearch.js';
import type { RawItem } from './sources/types.js';
import { canonicalUrl, normalizeDoi, normalizeTitle } from './sources/text.js';

/** Exact identity: DOI if present, else canonical URL, plus a title fingerprint for cross-source matching. */
export function dedupKeys(item: RawItem): { primary: string; titleKey: string } {
  const doi = normalizeDoi(item.doi);
  const arxiv = /arxiv\.org\/abs\/(\d{4}\.\d{4,5})/i.exec(item.url)?.[1];
  const xId = item.sourceType === 'social' ? xStatusId(item.url) : undefined;
  const primary = doi
    ? `doi:${doi}`
    : arxiv
      ? `arxiv:${arxiv}`
      : xId
        ? `x:${xId}`
        : `url:${canonicalUrl(item.url)}`;
  const titleKey =
    'title:' + createHash('sha256').update(normalizeTitle(item.title)).digest('hex').slice(0, 24);
  return { primary, titleKey };
}

const STOP = new Set([
  'the',
  'a',
  'an',
  'of',
  'and',
  'or',
  'in',
  'on',
  'for',
  'to',
  'with',
  'by',
  'from',
  'at',
  'is',
  'are',
  'as',
  'via',
  'new',
]);

export function shingles(title: string): Set<string> {
  const words = normalizeTitle(title)
    .split(' ')
    .filter((w) => w.length > 1 && !STOP.has(w));
  const out = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    out.add(words[i]!);
    if (i + 1 < words.length) out.add(`${words[i]} ${words[i + 1]}`);
  }
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Near-duplicate detection for the same development reported by several outlets or versions
 * (preprint v1/v2, press release vs paper). Threshold tuned conservatively to avoid merging
 * distinct papers that share vocabulary.
 */
export function findNearDuplicate(
  title: string,
  candidates: Array<{ id: number; title: string }>,
  threshold = 0.72,
): { id: number; similarity: number } | null {
  const s = shingles(title);
  if (s.size < 3) return null;
  let best: { id: number; similarity: number } | null = null;
  for (const c of candidates) {
    const sim = jaccard(s, shingles(c.title));
    if (sim >= threshold && (!best || sim > best.similarity)) best = { id: c.id, similarity: sim };
  }
  return best;
}

/** Notice titles always carry a delimiter ("Retraction: …", "Retraction Note to: …"); topic titles like "Retraction mechanisms in cells" do not. */
const RETRACTION =
  /^(retracted|retraction(?:\s+(?:note|notice))?(?:\s+(?:to|for))?|withdrawn|expression of concern(?:\s+(?:to|for))?|correction(?:\s+(?:to|for))?|erratum|corrigendum)\s*[:\u2013\u2014-]/i;

/** Detect retraction / correction notices so they update the archive instead of being announced. */
export function correctionNotice(title: string): 'retraction' | 'correction' | null {
  const m = RETRACTION.exec(title.trim());
  if (!m) return null;
  return /retract|withdrawn|concern/i.test(m[1]!) ? 'retraction' : 'correction';
}
