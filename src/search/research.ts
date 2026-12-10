import { classify, effectiveMode, heuristicPlan, type Classification } from './intent.js';
import { gatherEvidence, type PageFetcher } from './evidence.js';
import { executeQueries, type ExecutedHit, type ProviderFns } from './execute.js';
import { cleanQuery, findGaps, llmPlan, type Llm } from './plan.js';
import { diversify, rankHits, tokens } from './rank.js';
import { SYNTH_SYSTEM, synthPrompt, validateCitations, type Cited } from './synthesize.js';
import type { Hit, Progress, QueryOutcome, ResearchPlan, SearchMode, SearchProvider } from './types.js';
import type { z } from 'zod';

export interface ResearchConfig {
  maxSubqueries: number;
  deepMaxSubqueries: number;
  concurrency: number;
  perProviderConcurrency: number;
  providerTimeoutMs: number;
  timeoutMs: number;
  deepTimeoutMs: number;
  resultsPerQuery: number;
  evidencePages: number;
  deepEvidencePages: number;
  followUpQueries: number;
  synthesisSources: number;
}

export const DEFAULT_RESEARCH: ResearchConfig = {
  maxSubqueries: 6,
  deepMaxSubqueries: 10,
  concurrency: 4,
  perProviderConcurrency: 3,
  providerTimeoutMs: 10_000,
  timeoutMs: 45_000,
  deepTimeoutMs: 90_000,
  resultsPerQuery: 6,
  evidencePages: 3,
  deepEvidencePages: 6,
  followUpQueries: 3,
  synthesisSources: 12,
};

export interface ResearchDeps {
  providers: ProviderFns;
  /** Structured-output model call; absent when no model is configured (heuristics only, no synthesis). */
  llm?: Llm;
  /** Free-text model call for the final answer. */
  write?: (system: string, prompt: string, maxTokens: number) => Promise<string>;
  fetchPage?: PageFetcher;
  now?: () => number;
  onProgress?: (p: Progress) => void;
}

export interface ResearchStats {
  route: 'direct' | 'research';
  planSource: ResearchPlan['source'];
  subqueries: number;
  followUps: number;
  providerCalls: Record<SearchProvider, number>;
  providerFailures: number;
  resultsKept: number;
  resultsDropped: number;
  pagesRead: number;
  citationsRemoved: number;
  ms: number;
}

export interface ResearchResult {
  query: string;
  mode: SearchMode;
  classification: Classification;
  plan: ResearchPlan;
  hits: Hit[];
  /** Sources the answer actually cites, numbered as in the answer. */
  cited: Cited[];
  answer: string | null;
  outcomes: QueryOutcome[];
  stats: ResearchStats;
}

const EMPTY_CALLS = (): Record<SearchProvider, number> => ({ wikipedia: 0, web: 0, x: 0 });

/** Short coverage summary for the follow-up planner: which entities/criteria have evidence. */
function coverageNote(plan: ResearchPlan, hits: readonly Hit[]): string {
  const lines = hits
    .slice(0, 20)
    .map((h) => `- ${h.title} (${h.sourceType}): ${(h.evidence ?? h.snippet).slice(0, 220)}`);
  const missing = plan.entities
    .filter(
      (e) =>
        !hits.some((h) =>
          tokens(e.name).every((t) => tokens(`${h.title} ${h.snippet} ${h.url}`).includes(t)),
        ),
    )
    .map((e) => e.name);
  return `${missing.length ? `No results mention: ${missing.join(', ')}.\n` : ''}${lines.join('\n')}`;
}

export async function research(
  query: string,
  mode: SearchMode,
  deps: ResearchDeps,
  cfg: ResearchConfig = DEFAULT_RESEARCH,
): Promise<ResearchResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const progress = (p: Progress) => deps.onProgress?.(p);
  const providers = (Object.keys(deps.providers) as SearchProvider[]).filter((p) => deps.providers[p]);
  const c = classify(query);
  const route = effectiveMode(mode, c);
  const deep = mode === 'deep';
  const deadline = started + (deep ? cfg.deepTimeoutMs : cfg.timeoutMs);
  const maxQ = deep ? cfg.deepMaxSubqueries : cfg.maxSubqueries;
  progress({ stage: 'understanding' });

  let plan: ResearchPlan;
  if (route === 'direct') {
    plan = heuristicPlan(query, c, { maxQueries: 1, providers });
    plan.queries = [
      {
        id: 'q1',
        q: cleanQuery(query),
        purpose: 'Direct search',
        providers,
        entities: [],
        priority: 1,
        round: 0,
      },
    ];
    plan.entities = [];
  } else {
    progress({ stage: 'planning' });
    const fallback = heuristicPlan(query, c, { maxQueries: maxQ, providers });
    // Only list-like requests name separate subjects worth enforcing; elsewhere the heuristic split is noise.
    const listy = c.intent === 'comparison' || c.intent === 'multi-part';
    const subjects = listy
      ? fallback.entities
          .map((e) => e.name)
          .filter(
            (n) =>
              n.split(/\s+/).length <= 4 &&
              !/^(?:how|what|why|which|who|when|where|is|are|does|do)\b/i.test(n),
          )
      : [];
    plan =
      (deps.llm ? await llmPlan(deps.llm, query, c, { maxQueries: maxQ, providers, subjects }) : null) ??
      fallback;
  }

  const exec = async (qs: ResearchPlan['queries']) => {
    progress({
      stage: 'searching',
      detail: [...new Set(qs.flatMap((q) => q.providers))]
        .map((p) => ({ wikipedia: 'Wikipedia', web: 'the web', x: 'X' })[p])
        .join(', '),
    });
    return executeQueries(qs, deps.providers, {
      concurrency: cfg.concurrency,
      perProvider: {
        wikipedia: cfg.perProviderConcurrency,
        web: cfg.perProviderConcurrency,
        x: Math.min(2, cfg.perProviderConcurrency),
      },
      timeoutMs: cfg.providerTimeoutMs,
      retries: 1,
      backoffMs: 400,
      deadline,
      limit: route === 'direct' ? 16 : cfg.resultsPerQuery,
      now,
      onDone: (done, total) => progress({ stage: 'searching', detail: `${done}/${total} searches done` }),
    });
  };

  const first = await exec(plan.queries);
  const raw: ExecutedHit[] = [...first.hits];
  const outcomes = [...first.outcomes];
  progress({ stage: 'evaluating' });
  let ranked = rankHits(raw, plan, { now: now(), limit: 60 });
  let pagesRead = 0;
  const terms = [
    ...new Set([
      ...plan.entities.flatMap((e) => tokens(e.name)),
      ...plan.criteria.flatMap(tokens),
      ...tokens(query),
    ]),
  ];

  if (route === 'research' && deps.fetchPage && now() < deadline - 5000) {
    progress({ stage: 'reading' });
    pagesRead += await gatherEvidence(diversify(ranked.kept, plan, 10), deps.fetchPage, {
      pages: deep ? cfg.deepEvidencePages : cfg.evidencePages,
      terms,
      perPageChars: 1600,
      concurrency: 3,
    });
  }

  let followUps = 0;
  if (deep && deps.llm && cfg.followUpQueries > 0 && now() < deadline - 15_000) {
    const gaps = await findGaps(deps.llm, plan, coverageNote(plan, ranked.kept), {
      maxQueries: cfg.followUpQueries,
      providers,
      existing: plan.queries.map((q) => q.q),
    });
    if (gaps.length) {
      progress({ stage: 'following-up', detail: gaps.map((g) => g.q).join('; ') });
      followUps = gaps.length;
      plan.queries.push(...gaps);
      const more = await exec(gaps);
      raw.push(...more.hits);
      outcomes.push(...more.outcomes);
      const before = new Set(ranked.kept.map((h) => h.url));
      const evidence = new Map(ranked.kept.filter((h) => h.evidence).map((h) => [h.url, h.evidence!]));
      ranked = rankHits(raw, plan, { now: now(), limit: 60 });
      for (const h of ranked.kept) if (evidence.has(h.url)) h.evidence = evidence.get(h.url);
      if (deps.fetchPage && now() < deadline - 5000)
        pagesRead += await gatherEvidence(
          ranked.kept.filter((h) => !before.has(h.url)),
          deps.fetchPage,
          {
            pages: 2,
            terms,
            perPageChars: 1600,
            concurrency: 2,
          },
        );
    }
  }

  let answer: string | null = null;
  let cited: Cited[] = [];
  let removed = 0;
  const useful = ranked.kept.length > 0;
  if (mode !== 'quick' && deps.write && useful) {
    progress({ stage: 'synthesizing' });
    const pool = diversify(ranked.kept, plan, route === 'direct' ? 6 : cfg.synthesisSources).map(
      (hit, i) => ({ n: i + 1, hit }),
    );
    try {
      const text = await deps.write(
        SYNTH_SYSTEM,
        synthPrompt(query, plan, pool),
        route === 'direct' ? 900 : 2500,
      );
      const v = validateCitations(text, pool);
      answer = v.text || null;
      cited = v.used;
      removed = v.removed;
    } catch {
      answer = null;
    }
  }

  const providerCalls = EMPTY_CALLS();
  for (const o of outcomes) if (o.status !== 'skipped') providerCalls[o.provider]++;
  return {
    query,
    mode,
    classification: c,
    plan,
    hits: ranked.kept,
    cited,
    answer,
    outcomes,
    stats: {
      route,
      planSource: plan.source,
      subqueries: plan.queries.length,
      followUps,
      providerCalls,
      providerFailures: outcomes.filter((o) => o.status === 'error' || o.status === 'timeout').length,
      resultsKept: ranked.kept.length,
      resultsDropped: ranked.dropped,
      pagesRead,
      citationsRemoved: removed,
      ms: now() - started,
    },
  };
}

/** Adapt the SI gateway's structured output to the planner's Llm type. */
export function schemaLlm(
  complete: (req: {
    system: string;
    prompt: string;
    schema: z.ZodType<unknown>;
    maxTokens: number;
  }) => Promise<unknown>,
): Llm {
  return async <T>(req: { system: string; prompt: string; schema: z.ZodType<T>; maxTokens: number }) =>
    (await complete(req)) as T;
}
