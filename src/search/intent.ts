import type { Intent, ResearchPlan, SearchMode, SearchProvider, SubQuery } from './types.js';

/**
 * Fast, model-free intent classification. Decides whether a query is simple (search it directly) or
 * complex (plan, decompose and synthesise), and gives the heuristic planner its starting point.
 */
export interface Classification {
  intent: Intent;
  complex: boolean;
  wantsSocial: boolean;
  wantsDocs: boolean;
  wantsRecent: boolean;
}

const RX = {
  comparison:
    /\b(vs\.?|versus|compare[ds]?|comparison|comparing|which (?:is|are|one) (?:the )?(?:best|better)|difference(?:s)? between|pros and cons|better than)\b/i,
  social:
    /\b(x posts?|tweets?|twitter|on x|reddit|threads?|community|people (?:say|saying|think)|opinions?|sentiment|discussions?|hot takes?)\b/i,
  news: /\b(latest|news|today|this (?:week|month)|recent(?:ly)?|announce[ds]?|announcement|just released|release notes)\b/i,
  docs: /\b(docs?|documentation|manuals?|wiki|install(?:ation)?|configur(?:e|ation)|set ?up|api|guide|how to)\b/i,
  definition: /^\s*(?:what (?:is|are)|define|definition of|meaning of|who (?:is|was))\b/i,
  science: /\b(stud(?:y|ies)|papers?|research|trials?|evidence|meta-analysis|peer[- ]reviewed|preprints?)\b/i,
};

/** Rough count of separate subjects: list separators and conjunctions. */
export function listSize(query: string): number {
  return query.split(/,|;|&|\band\b|\bor\b|\(|\)|\//i).filter((s) => s.trim().length > 1).length;
}

export function classify(query: string): Classification {
  const q = query.trim();
  const words = q.split(/\s+/).length;
  const parts = listSize(q);
  const wantsSocial = RX.social.test(q);
  const wantsDocs = RX.docs.test(q);
  const wantsRecent = RX.news.test(q);
  let intent: Intent = 'lookup';
  if (RX.comparison.test(q)) intent = 'comparison';
  else if (parts >= 3 && words > 8) intent = 'multi-part';
  else if (RX.definition.test(q) && words <= 8) intent = 'definition';
  else if (wantsRecent) intent = 'news';
  else if (wantsSocial) intent = 'opinions';
  else if (RX.science.test(q)) intent = 'science';
  else if (wantsDocs) intent = 'documentation';
  else if (words > 14) intent = 'exploratory';
  const complex =
    intent === 'comparison' ||
    intent === 'multi-part' ||
    intent === 'exploratory' ||
    parts >= 3 ||
    words > 16;
  return { intent, complex, wantsSocial, wantsDocs, wantsRecent };
}

/** Smart mode researches complex queries; quick never plans; deep always does. */
export function effectiveMode(mode: SearchMode, c: Classification): 'direct' | 'research' {
  if (mode === 'quick') return 'direct';
  if (mode === 'deep') return 'research';
  return c.complex ? 'research' : 'direct';
}

const FILLER =
  /\b(?:pull in|look up|find|search(?: for)?|research(?: on)?|give me|show me|tell me about|i want|we want|so (?:that )?we can|so i can|help me|please|can you|could you|info(?:rmation)? on|stuff on|posts on|and x posts|x posts|tweets)\b/gi;

function clean(s: string): string {
  return s
    .replace(/["“”]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:&-]+|[\s,.;:&-]+$/g, '')
    .trim();
}

/**
 * A model-free plan, used when no model is available or the planner fails: split the subjects and the
 * comparison criteria, search each subject (with the criteria) on the web and Wikipedia, and add one
 * social query when the member asked for opinions.
 */
export function heuristicPlan(
  query: string,
  c: Classification,
  opts: { maxQueries: number; providers: readonly SearchProvider[] },
): ResearchPlan {
  const lower = query.replace(FILLER, ' ');
  // Criteria: what follows "for/on/in terms of" in a comparison ("best for security, llms & agents").
  const critMatch =
    /\b(?:best|better|good|compare\w*|which)\b[^.]*?\b(?:for|on|in terms of|regarding)\b(.+)$/i.exec(lower);
  const criteria = critMatch
    ? critMatch[1]!
        .split(/,|&|\band\b|\//i)
        .map(clean)
        .filter((s) => s.length > 1)
        .slice(0, 6)
    : [];
  const subjectPart = critMatch ? lower.slice(0, critMatch.index) : lower;
  const subjects = subjectPart
    .replace(/\b(?:compare|comparison|which is|which are|best|better|versus|vs\.?)\b/gi, ' ')
    .split(/,|;|&|\band\b|\bor\b|\(|\)|\//i)
    .map(clean)
    .map((s) =>
      s
        .replace(/\b(?:research|manuals?|docs?|documentation|on|about|for|of|the)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((s) => s.length > 2 && !/^(?:x|it|they|them|this|that|these|those|stuff|things?)$/i.test(s))
    .slice(0, 8);
  const entities = (subjects.length ? subjects : [clean(lower)]).map((name) => ({
    name,
    kind: 'topic',
    aliases: [],
  }));
  const has = (p: SearchProvider) => opts.providers.includes(p);
  const crit = criteria.join(' ');
  const queries: SubQuery[] = [];
  const add = (
    q: string,
    providers: SearchProvider[],
    ents: string[],
    purpose: string,
    priority: 1 | 2 | 3,
  ) => {
    const usable = providers.filter(has);
    if (!usable.length || queries.length >= opts.maxQueries) return;
    queries.push({
      id: `q${queries.length + 1}`,
      q: clean(q).slice(0, 150),
      purpose,
      providers: usable,
      entities: ents,
      priority,
      round: 0,
    });
  };
  for (const e of entities) add(`${e.name} ${crit}`, ['web', 'wikipedia'], [e.name], `About ${e.name}`, 1);
  if (c.wantsSocial || c.intent === 'opinions')
    add(
      entities
        .map((e) => e.name)
        .slice(0, 4)
        .join(' OR '),
      ['x'],
      entities.map((e) => e.name),
      'Community discussion',
      2,
    );
  if (!queries.length) add(clean(lower) || query, ['web', 'wikipedia'], [], 'Direct search', 1);
  return {
    intent: c.intent,
    summary: clean(query).slice(0, 200),
    entities,
    criteria,
    constraints: [],
    freshness: c.wantsRecent ? 'recent' : 'any',
    answerShape:
      c.intent === 'comparison' ? 'comparison' : c.intent === 'definition' ? 'definition' : 'overview',
    queries,
    source: 'heuristic',
  };
}
