/**
 * Shared types for the /search research pipeline:
 * intent → plan → subqueries → parallel provider search → normalise/rank/dedupe → evidence → synthesis.
 */
export type SearchProvider = 'wikipedia' | 'web' | 'x';
export const SEARCH_PROVIDERS: readonly SearchProvider[] = ['wikipedia', 'web', 'x'];

export type SearchMode = 'quick' | 'smart' | 'deep';

export type Intent =
  | 'lookup'
  | 'definition'
  | 'news'
  | 'documentation'
  | 'comparison'
  | 'opinions'
  | 'science'
  | 'multi-part'
  | 'exploratory';

export interface Entity {
  name: string;
  /** e.g. "Linux distribution", "company", "model". */
  kind: string;
  aliases: string[];
  /** How it relates to other entities, e.g. "Fedora Atomic desktop; Bazzite and Aurora are Universal Blue images built on it". */
  relation?: string;
}

export interface SubQuery {
  id: string;
  q: string;
  purpose: string;
  providers: SearchProvider[];
  /** Entity names this query is about (used for relevance filtering). */
  entities: string[];
  priority: 1 | 2 | 3;
  /** 0 = initial plan, 1 = follow-up research. */
  round: number;
}

export interface ResearchPlan {
  intent: Intent;
  summary: string;
  entities: Entity[];
  criteria: string[];
  constraints: string[];
  freshness: 'any' | 'recent';
  answerShape: 'answer' | 'comparison' | 'overview' | 'definition' | 'news';
  queries: SubQuery[];
  source: 'llm' | 'heuristic';
}

export type SourceType = 'reference' | 'official' | 'code' | 'paper' | 'news' | 'forum' | 'social' | 'web';

export interface RawHit {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: number;
}

export interface Hit extends RawHit {
  provider: SearchProvider;
  queryIds: string[];
  retrievedAt: number;
  score: number;
  sourceType: SourceType;
  /** Passages extracted from the page itself (untrusted). */
  evidence?: string;
}

export interface QueryOutcome {
  queryId: string;
  provider: SearchProvider;
  status: 'ok' | 'error' | 'timeout' | 'skipped';
  ms: number;
  count: number;
}

export type Stage =
  'understanding' | 'planning' | 'searching' | 'evaluating' | 'reading' | 'following-up' | 'synthesizing';

export interface Progress {
  stage: Stage;
  detail?: string;
}
