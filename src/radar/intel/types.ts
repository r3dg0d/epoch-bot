/**
 * Radar Intel source framework. A source is a declarative definition (what to watch, whose material it
 * is, which technique it uses, how often) plus a fetcher for its kind. New monitoring methods are added
 * by registering a fetcher and listing definitions: the service, permissions gate, pacing, extraction,
 * repost detection and lifecycle tracking apply to every source unchanged.
 */
import type { XPost } from '../../integrations/xearch.js';
import type { FetchOptions, FetchResult } from '../../security/net.js';
import type { MentionKind } from './extract.js';
import type { Technique } from './permissions.js';

export type SourceClass = 'researcher' | 'primary';

/**
 * What an appearance in a source means for a model:
 * - discussion: a researcher, tracker or news outlet wrote about it (community report).
 * - listed: it appears in a provider or aggregator model list (available).
 * - announced: the provider's own blog, changelog or documentation names it.
 * - trademark: the provider filed a trademark for the name.
 * - app-release: provider app release notes name it.
 * - arena: it appears on an evaluation arena (often under a codename before launch).
 * - code: it was added to a public repository (SDK, spec, model catalog).
 */
export type Signal = 'discussion' | 'listed' | 'announced' | 'trademark' | 'app-release' | 'arena' | 'code';

export interface StructuredMention {
  identifier: string;
  kind: MentionKind;
  lab?: string | null;
}

/** One fetched post, article, entry, commit or page change. */
export interface IntelItem {
  externalId: string;
  url: string;
  title?: string | undefined;
  text: string;
  publishedAt?: number | undefined;
  /** For multi-author feeds (X search): the author's handle. */
  author?: string | undefined;
  images?: string[];
  links?: string[];
  /** Entries a structured source reports directly (model lists, trademarks, code diffs). */
  mentions?: StructuredMention[];
}

export interface FetchContext {
  http(url: string, opts?: FetchOptions): Promise<FetchResult>;
  xearch?: {
    account(handle: string, limit: number): Promise<XPost[]>;
    search(
      query: string,
      opts: { latest?: boolean; background?: boolean; limit?: number; timeoutMs?: number },
    ): Promise<XPost[]>;
  };
  /** Whether robots.txt allows this URL for our user agent. */
  robots(url: string): Promise<boolean>;
  env: Readonly<Record<string, string | undefined>>;
  now: number;
  cursor: string | null;
}

export interface FetchOutcome {
  items: IntelItem[];
  /** The source's new checkpoint (null keeps none). */
  cursor?: string | null;
}

export interface IntelFetcher {
  kind: string;
  description: string;
  /** Hosts this fetcher contacts, for per-host pacing; derived from the definition. */
  host(def: IntelSourceDef): string;
  fetch(def: IntelSourceDef, ctx: FetchContext): Promise<FetchOutcome>;
}

export interface IntelSourceDef {
  id: string;
  kind: string;
  class: SourceClass;
  name: string;
  /** The researcher whose findings this feed carries (researcher class). */
  researcher?: string;
  /** Whose material is read: a lab ('openai'), a site ('apkmirror') or a platform ('x'). */
  provider: string;
  technique: Technique;
  signal: Signal;
  config: Record<string, unknown>;
  intervalMs: number;
  /** An environment variable that must be set (an API key); the source stays idle without it. */
  requires?: string;
  /** The lab a primary source speaks for, when every entry belongs to one lab. */
  lab?: string;
  /** Attribution shown with findings from this source (e.g. reused ModelWatcher method). */
  credit?: string;
}

export interface ResearcherSeed {
  id: string;
  name: string;
  profileUrl: string;
  /** Initial reliability belief as Beta(confirmed, refuted) pseudo-counts. */
  prior?: [number, number];
  notes?: string;
}
