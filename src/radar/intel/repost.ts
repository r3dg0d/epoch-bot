/**
 * Original-versus-repost detection. Corroboration only counts independent original discoveries: a
 * retweet, quote, credited relay, link to another researcher's write-up, identical or near-identical
 * text, or a re-used screenshot all point back to an earlier item and add no independent weight.
 */
import { createHash } from 'node:crypto';
import { xStatusId } from '../../integrations/xearch.js';
import { creditedHandles } from './extract.js';

/** Normalised text used for hashing and shingles: lowercase words, links and handles removed. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(?:^|\s)rt\s+@\w+:?/g, ' ')
    .replace(/@\w+/g, ' ')
    .replace(/[^a-z0-9.\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function contentHash(text: string): string {
  return createHash('sha256').update(normalizeText(text)).digest('hex').slice(0, 32);
}

/** Hashed word 4-grams (at most 256), for near-duplicate comparison. */
export function shingles(text: string): string[] {
  const words = normalizeText(text).split(' ').filter(Boolean);
  const out = new Set<string>();
  if (words.length < 4) {
    if (words.length) out.add(createHash('sha1').update(words.join(' ')).digest('hex').slice(0, 10));
    return [...out];
  }
  for (let i = 0; i + 4 <= words.length && out.size < 256; i++)
    out.add(
      createHash('sha1')
        .update(words.slice(i, i + 4).join(' '))
        .digest('hex')
        .slice(0, 10),
    );
  return [...out];
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  const set = new Set(a);
  let inter = 0;
  for (const s of b) if (set.has(s)) inter++;
  return inter / (set.size + b.length - inter);
}

export interface PriorItem {
  id: number;
  researcher: string | null;
  url: string;
  contentHash: string;
  shingles: string[];
  images: string[];
  links: string[];
  at: number;
}

export interface Candidate {
  researcher: string | null;
  author?: string | undefined;
  text: string;
  url: string;
  links: string[];
  images: string[];
}

export interface RepostVerdict {
  originalId: number | null;
  reason: string | null;
  /** Handles credited in the text (discovery candidates). */
  credits: string[];
}

const NEAR_DUPLICATE = 0.55;

/**
 * Decide whether `item` repeats an earlier finding. `prior` is recent items from other sources, newest
 * first; `researcherOf` maps an X handle or a host to a tracked researcher id.
 */
export function detectRepost(
  item: Candidate,
  prior: readonly PriorItem[],
  researcherOf: (handleOrHost: string) => string | null,
): RepostVerdict {
  const credits = creditedHandles(item.text).filter((h) => h !== item.author?.toLowerCase());
  const others = prior.filter((p) => p.researcher !== item.researcher || p.researcher === null);
  const byUrl = (url: string) => others.find((p) => p.url === url || p.links.includes(url));
  const rt = /^\s*RT @(\w{1,15})/i.exec(item.text);
  if (rt) return { originalId: byUrl(item.url)?.id ?? null, reason: `retweet of @${rt[1]}`, credits };
  for (const link of item.links) {
    const status = xStatusId(link);
    const handle = /x\.com\/(\w{1,15})\/status/i.exec(link)?.[1]?.toLowerCase();
    if (status && handle && handle !== item.author?.toLowerCase())
      return {
        originalId: others.find((p) => xStatusId(p.url) === status)?.id ?? null,
        reason: `quotes @${handle}`,
        credits,
      };
  }
  for (const handle of credits) {
    const credited = researcherOf(handle);
    if (credited !== item.researcher)
      return {
        originalId: others.find((p) => p.researcher === credited && credited !== null)?.id ?? null,
        reason: `credits @${handle}`,
        credits,
      };
  }
  for (const link of item.links) {
    let host: string;
    try {
      host = new URL(link).hostname.replace(/^www\./, '');
    } catch {
      continue;
    }
    const linked = researcherOf(host);
    if (linked && linked !== item.researcher)
      return {
        originalId: byUrl(link)?.id ?? others.find((p) => p.researcher === linked)?.id ?? null,
        reason: `links ${host}`,
        credits,
      };
  }
  const hash = contentHash(item.text);
  const sh = shingles(item.text);
  for (const p of others) {
    if (p.contentHash === hash) return { originalId: p.id, reason: 'identical text', credits };
    if (item.images.some((img) => p.images.includes(img)))
      return { originalId: p.id, reason: 'same image', credits };
    if (sh.length >= 6 && jaccard(sh, p.shingles) >= NEAR_DUPLICATE)
      return { originalId: p.id, reason: 'near-duplicate text', credits };
  }
  return { originalId: null, reason: null, credits };
}
