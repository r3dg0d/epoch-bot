import type { FetchOptions, FetchResult } from '../../security/net.js';

import type { Xearch } from '../../integrations/xearch.js';
import type { AppConfig } from '../../configuration/schema.js';

export type SourceType =
  'preprint' | 'journal' | 'news' | 'official' | 'clinical-trial' | 'release' | 'blog' | 'web' | 'social';

/** Normalised metadata for one discovered item. Full article text is never stored. */
export interface RawItem {
  title: string;
  url: string;
  doi?: string | undefined;
  authors: string[];
  institutions: string[];
  publishedAt?: number | undefined;
  abstract?: string | undefined;
  sourceType: SourceType;
  /** Adapter-specific structured facts, e.g. trial phase, publication types, completion date. */
  extra?: Record<string, unknown>;
}

export interface SourceRow {
  id: number;
  guild_id: string;
  name: string;
  kind: string;
  url: string | null;
  query: string | null;
  config: string;
  tier: string;
  credibility: number;
  interval_minutes: number;
  etag: string | null;
  last_modified: string | null;
  last_success_at: number | null;
}

export interface AdapterContext {
  http: (url: string, opts?: FetchOptions) => Promise<FetchResult>;
  config: Record<string, unknown>;
  xearch?: Pick<Xearch, 'account'> | undefined;
  webSearch?: AppConfig['si']['webSearch'];
  apiKeys: {
    ncbi?: string | undefined;
    nasa?: string | undefined;
    semanticScholar?: string | undefined;
    github?: string | undefined;
  };
  contactEmail?: string | undefined;
  maxItems: number;
  now: number;
  /** Earliest publication time of interest (last success or a lookback window). */
  since: number;
}

export interface AdapterResult {
  items: RawItem[];
  etag?: string | undefined;
  lastModified?: string | undefined;
  notModified?: boolean;
}

export interface SourceAdapter {
  kind: string;
  description: string;
  /** Whether `url` (true) or `query` (false) is the primary parameter. */
  needs: 'url' | 'query' | 'config';
  fetch(src: SourceRow, ctx: AdapterContext): Promise<AdapterResult>;
}
