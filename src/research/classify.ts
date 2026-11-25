export interface TopicRule {
  slug: string;
  keywords: string[];
  exclusions: string[];
}

export interface TopicMatch {
  slug: string;
  score: number;
  hits: string[];
}

const cache = new Map<string, RegExp>();

/** Keywords containing capitals (acronyms, proper nouns) match case-sensitively; others ignore case. */
function keywordRegex(k: string): RegExp {
  let re = cache.get(k);
  if (!re) {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+');
    const flags = /[A-Z]/.test(k) ? 'u' : 'iu';
    re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, flags);
    cache.set(k, re);
  }
  return re;
}

/**
 * Deterministic, explainable topic classification (stage 1 of the cost ladder — no model needed).
 * Title hits weigh three times as much as abstract hits; exclusions veto a topic.
 */
export function classify(title: string, abstract: string | undefined, rules: TopicRule[]): TopicMatch[] {
  const body = abstract ?? '';
  const out: TopicMatch[] = [];
  for (const r of rules) {
    const text = `${title}\n${body}`;
    if (r.exclusions.some((x) => keywordRegex(x).test(text))) continue;
    let score = 0;
    const hits: string[] = [];
    for (const k of r.keywords) {
      const re = keywordRegex(k);
      if (re.test(title)) {
        score += 3;
        hits.push(k);
      } else if (body && re.test(body)) {
        score += 1;
        hits.push(k);
      }
    }
    if (score > 0) out.push({ slug: r.slug, score, hits });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Relevance 0–100 from topic matches (used in scoring). */
export function relevanceScore(matches: TopicMatch[]): number {
  if (!matches.length) return 0;
  const top = matches[0]!.score;
  return Math.min(100, 30 + top * 12 + (matches.length - 1) * 5);
}
