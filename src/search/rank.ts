import type { ExecutedHit } from './execute.js';
import type { Hit, ResearchPlan, SourceType, SubQuery } from './types.js';

/**
 * Normalise, score, filter and deduplicate results. A result must actually be about one of the
 * planned entities (or share most of its query's terms) to be kept: this is what stops an unrelated
 * page (e.g. a hosting company) from leading a Linux distribution comparison.
 */
const STOP = new Set(
  'a an and are as at be by for from how in is it of on or the to vs versus with what which who why best better compare comparison guide official documentation docs manual review'.split(
    ' ',
  ),
);

/** Lower-cased content words, with a light plural stem so "agents" matches "agent" and "LLMs" matches "LLM". */
export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s+.-]/gu, ' ')
    .split(/[\s.-]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

/** Canonical URL for deduplication: no fragment, tracking parameters, "www." or trailing slash. */
export function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_|ref$|ref_src$|s$|t$|fbclid$|gclid$)/i.test(k)) u.searchParams.delete(k);
    const host = u.hostname.replace(/^www\.|^mobile\.|^m\./, '');
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${host}${path}${u.search}`.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

const PAPER =
  /(^|\.)(arxiv\.org|doi\.org|nature\.com|science\.org|acm\.org|ieee\.org|springer\.com|sciencedirect\.com|pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov|biorxiv\.org|medrxiv\.org|openreview\.net|semanticscholar\.org)$/;
const CODE = /(^|\.)(github\.com|gitlab\.com|codeberg\.org|sourcehut\.org|sr\.ht)$/;
const FORUM =
  /(^|\.)(reddit\.com|news\.ycombinator\.com|stackoverflow\.com|stackexchange\.com|lemmy\.\w+|discourse\.\w+)$|^discourse\.|^forum|^community\.|^discuss/;
const NEWS =
  /(^|\.)(theverge\.com|arstechnica\.com|techcrunch\.com|wired\.com|reuters\.com|apnews\.com|bbc\.co\.uk|bbc\.com|phoronix\.com|lwn\.net|zdnet\.com|theregister\.com|omgubuntu\.co\.uk|itsfoss\.com)$/;

/** Source type and an authority prior (0–1). Official = the host names one of the planned entities. */
export function classifySource(
  url: string,
  provider: ExecutedHit['provider'],
  entityTokens: readonly string[],
): { type: SourceType; authority: number } {
  if (provider === 'x') return { type: 'social', authority: 0.3 };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { type: 'web', authority: 0.2 };
  }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const path = u.pathname.toLowerCase();
  if (host === 'wikipedia.org' || host.endsWith('.wikipedia.org'))
    return { type: 'reference', authority: 0.6 };
  if (PAPER.test(host)) return { type: 'paper', authority: 0.85 };
  // Official: a domain label is exactly the entity's name (bazzite.gg, docs.bazzite.gg), not merely
  // contains it (aurora-music.com is not Aurora the Linux image).
  const labels = host.split('.');
  const official =
    entityTokens.some((t) => t.length > 3 && labels.includes(t)) ||
    /^(docs|wiki|manual|developer|developers|learn)\./.test(host) ||
    /\/(docs|documentation|manual|handbook|wiki)(\/|$)/.test(path);
  if (CODE.test(host)) return { type: 'code', authority: official ? 0.85 : 0.65 };
  if (official) return { type: 'official', authority: 0.9 };
  if (FORUM.test(host)) return { type: 'forum', authority: 0.35 };
  if (NEWS.test(host)) return { type: 'news', authority: 0.55 };
  return { type: 'web', authority: 0.4 };
}

/** Phrases that identify an entity in text (name + aliases; multi-word names need all their words). */
function entityMatchers(plan: ResearchPlan): ((text: string) => boolean)[] {
  return plan.entities.map((e) => {
    const names = [e.name, ...e.aliases].map((n) => tokens(n)).filter((t) => t.length);
    return (text: string) => {
      const words = new Set(tokens(text));
      return names.some((t) => t.every((w) => words.has(w)));
    };
  });
}

export interface RankOptions {
  now: number;
  /** Keep at most this many results overall. */
  limit: number;
}

export function rankHits(
  raw: readonly ExecutedHit[],
  plan: ResearchPlan,
  o: RankOptions,
): { kept: Hit[]; dropped: number } {
  const byId = new Map<string, SubQuery>(plan.queries.map((q) => [q.id, q]));
  const matchers = entityMatchers(plan);
  const entityTokens = [...new Set(plan.entities.flatMap((e) => [e.name, ...e.aliases].flatMap(tokens)))];
  const criteriaTokens = [...new Set(plan.criteria.flatMap(tokens))];
  const entityOwnTokens = plan.entities.map((e) => [e.name, ...e.aliases].flatMap(tokens));
  const contextTokens = [
    ...new Set(
      [
        ...plan.criteria,
        ...plan.entities.flatMap((e) => [e.name, e.kind === 'topic' ? '' : e.kind, e.relation ?? '']),
        ...plan.queries.map((q) => q.q),
      ].flatMap(tokens),
    ),
  ].filter((t) => t.length > 2);
  const merged = new Map<string, Hit>();
  let dropped = 0;
  for (const h of raw) {
    const q = byId.get(h.queryId);
    const text = `${h.title} ${h.snippet} ${h.url}`;
    const words = new Set(tokens(text));
    const qTokens = tokens(q?.q ?? '');
    const keyword = qTokens.length ? qTokens.filter((t) => words.has(t)).length / qTokens.length : 0;
    const matched = matchers.map((m, i) => (m(text) ? i : -1)).filter((i) => i >= 0);
    const entityHits = matched.length;
    const entity = matchers.length
      ? Math.min(1, entityHits / Math.max(1, Math.min(2, matchers.length)))
      : keyword;
    const criteria = criteriaTokens.length
      ? criteriaTokens.filter((t) => words.has(t)).length / criteriaTokens.length
      : 0;
    const { type, authority } = classifySource(h.url, h.provider, entityTokens);
    // Relevance gate: about a planned entity, or clearly about the query when the plan has no entities.
    if (matchers.length ? entityHits === 0 && keyword < 0.6 : keyword < 0.34) {
      dropped++;
      continue;
    }
    // Ambiguous names ("Aurora", "Kinoite"): a mention alone is not enough unless the site is the
    // subject's own. The result must also share context with the request (criteria, the subject's
    // kind, other subjects or query terms).
    if (matchers.length && type !== 'official' && type !== 'social') {
      const own = new Set(matched.flatMap((i) => entityOwnTokens[i] ?? []));
      const context = contextTokens.filter((t) => !own.has(t) && words.has(t)).length;
      if (context === 0 && keyword < 0.5) {
        dropped++;
        continue;
      }
    }
    const age = h.publishedAt ? (o.now - h.publishedAt) / 864e5 : null;
    const fresh = plan.freshness === 'recent' && age !== null ? Math.max(0, 1 - age / 90) : 0;
    const score = 0.4 * entity + 0.25 * keyword + 0.1 * criteria + 0.2 * authority + 0.05 * fresh;
    const key = canonicalUrl(h.url);
    const prev = merged.get(key);
    if (prev) {
      prev.score = Math.max(prev.score, score) + 0.02; // found by several subqueries: slightly more central
      if (!prev.queryIds.includes(h.queryId)) prev.queryIds.push(h.queryId);
      if (h.snippet.length > prev.snippet.length) prev.snippet = h.snippet;
      continue;
    }
    merged.set(key, {
      title: h.title,
      url: h.url,
      snippet: h.snippet,
      ...(h.publishedAt ? { publishedAt: h.publishedAt } : {}),
      provider: h.provider,
      queryIds: [h.queryId],
      retrievedAt: o.now,
      score: Math.round(score * 1000) / 1000,
      sourceType: type,
    });
  }
  // Near-duplicate titles on the same site (mirrors, pagination) keep only the best.
  const seenTitle = new Set<string>();
  const kept = [...merged.values()]
    .sort((a, b) => b.score - a.score)
    .filter((h) => {
      let host = '';
      try {
        host = new URL(h.url).hostname;
      } catch {
        /* ignore */
      }
      const k = `${host}|${tokens(h.title).slice(0, 8).join(' ')}`;
      if (seenTitle.has(k)) {
        dropped++;
        return false;
      }
      seenTitle.add(k);
      return true;
    });
  return { kept: kept.slice(0, o.limit), dropped: dropped + Math.max(0, kept.length - o.limit) };
}

/** Make sure each entity and each provider is represented near the top, not only the highest scorers. */
export function diversify(hits: readonly Hit[], plan: ResearchPlan, n: number): Hit[] {
  const out: Hit[] = [];
  const take = (h: Hit | undefined) => {
    if (h && !out.includes(h) && out.length < n) out.push(h);
  };
  for (const e of plan.entities) {
    const t = tokens(e.name);
    take(
      hits.find(
        (h) =>
          h.sourceType !== 'social' && t.every((w) => tokens(`${h.title} ${h.snippet} ${h.url}`).includes(w)),
      ),
    );
  }
  take(hits.find((h) => h.sourceType === 'social'));
  for (const h of hits) take(h);
  return out;
}
