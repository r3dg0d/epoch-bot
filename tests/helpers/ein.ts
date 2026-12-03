import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SiGateway } from '../../src/intelligence/gateway.js';
import type {
  CompletionRequest,
  CompletionResult,
  LlmProvider,
} from '../../src/intelligence/providers/types.js';
import { ResourceStore } from '../../src/provisioning/store.js';
import { IntelligencePipeline } from '../../src/research/pipeline.js';
import type { PublishContext, Publisher } from '../../src/research/publisher.js';
import { ResearchRepository, type ItemRow } from '../../src/research/repository.js';
import type { FetchResult } from '../../src/security/net.js';
import { testEnv } from './env.js';

export const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, '..', 'fixtures', name), 'utf8');
export const GUILD = '500000000000000005';

/** MOCK publisher: records what would be posted to Discord. */
export class FakePublisher implements Publisher {
  posts: Array<{ channelId: string; itemId: number; kind: string; ctx?: PublishContext; id: string }> = [];
  corrections: Array<{ itemId: number; kind: string }> = [];
  edits: Array<{ messageId: string; note: string }> = [];
  reviews: number[] = [];
  reports: unknown[] = [];
  failNextAnnounceAfterSend = false;
  private seq = 1;

  findExisting(_g: string, channelId: string, itemId: number) {
    return Promise.resolve(
      this.posts.find((p) => p.channelId === channelId && p.itemId === itemId)?.id ?? null,
    );
  }
  announce(_g: string, channelId: string, ctx: PublishContext) {
    const id = `m${this.seq++}`;
    this.posts.push({
      channelId,
      itemId: ctx.item.id,
      kind: ctx.breakthrough ? 'breakthrough' : 'canonical',
      ctx,
      id,
    });
    if (this.failNextAnnounceAfterSend) {
      this.failNextAnnounceAfterSend = false;
      return Promise.reject(new Error('connection reset after send'));
    }
    return Promise.resolve(id);
  }
  crossReference(_g: string, channelId: string, ctx: PublishContext) {
    const id = `m${this.seq++}`;
    this.posts.push({ channelId, itemId: ctx.item.id, kind: 'crossref', id });
    return Promise.resolve(id);
  }
  markCorrected(_g: string, _c: string, messageId: string, _i: ItemRow, note: string) {
    this.edits.push({ messageId, note });
    return Promise.resolve();
  }
  postCorrection(_g: string, _c: string, item: ItemRow, _n: string, kind: string) {
    this.corrections.push({ itemId: item.id, kind });
    return Promise.resolve(`c${this.seq++}`);
  }
  postReview(_g: string, _c: string, reviewId: number) {
    this.reviews.push(reviewId);
    return Promise.resolve();
  }
  postReport(_g: string, _c: string, _k: string, report: unknown) {
    this.reports.push(report);
    return Promise.resolve(`r${this.seq++}`);
  }
}

/** MOCK model provider: returns whatever `respond` produces and records every request. */
export class StubProvider implements LlmProvider {
  readonly kind = 'openrouter' as const;
  calls: CompletionRequest[] = [];
  constructor(
    public respond: (req: CompletionRequest) => string | Error | { text: string; truncated: boolean } = () =>
      '{}',
  ) {}
  complete<T>(req: CompletionRequest<T>): Promise<CompletionResult<T>> {
    this.calls.push(req);
    const raw = this.respond(req);
    if (raw instanceof Error) return Promise.reject(raw);
    const out = typeof raw === 'string' ? raw : raw.text;
    const truncated = typeof raw === 'string' ? undefined : raw.truncated;
    const chars = req.system.length + req.messages.reduce((a, m) => a + m.content.length, 0);
    const res: CompletionResult<T> = {
      text: out,
      promptTokens: Math.ceil(chars / 4),
      completionTokens: Math.min(req.maxTokens, Math.ceil(out.length / 4) + 50),
      model: req.model,
      provider: 'openrouter',
      ...(truncated ? { truncated } : {}),
    };
    if (req.schema) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(out);
      } catch {
        parsed = undefined;
      }
      const v = req.schema.safeParse(parsed);
      if (!v.success)
        return Promise.reject(
          Object.assign(new Error('invalid output'), {
            name: 'ProviderError',
            kind: 'invalid-output',
            retryable: true,
          }),
        );
      res.parsed = v.data;
    }
    return Promise.resolve(res);
  }
}

/** A schema-valid model analysis (the stub analyst used by default in pipeline tests). */
export const siAnswer = (over: Partial<Record<string, unknown>> = {}) =>
  JSON.stringify({
    summary:
      'Astronomers report spectral features consistent with dimethyl sulfide; confirmation is pending.',
    whyItMatters: 'A confirmed biosignature would be a major astrobiology milestone.',
    keyFindings: ['Spectral features consistent with DMS'],
    limitations: ['Single instrument; requires follow-up'],
    claims: ['Possible DMS detection'],
    methodology: null,
    implications: null,
    developmentStage: 'Early observation',
    evidence: 'official-announcement',
    medicalStage: null,
    institutions: ['Imaginary Institute of Nowhere'],
    corroboration: 'none-in-record',
    significance: { novelty: 8, evidenceQuality: 5, impact: 8, maturity: 3, relevance: 80 },
    ...over,
  });

export function einHarness(
  opts: {
    env?: Record<string, string>;
    yaml?: string;
    provider?: StubProvider | null;
    http?: (url: string) => FetchResult;
  } = {},
) {
  const env = testEnv({ INTELLIGENCE_ENABLED: 'true', ...(opts.env ?? {}) }, opts.yaml ?? '{}');
  let now = Date.UTC(2026, 10, 24, 12);
  const repo = new ResearchRepository(env.db, () => now);
  const store = new ResourceStore(env.db);
  const channels: Record<string, string> = {
    'space-exploration': 'CH_SPACE',
    'scientific-discoveries': 'CH_DISCOVERIES',
    longevity: 'CH_LONGEVITY',
    'anti-aging-research': 'CH_ANTIAGING',
    'alignment-and-safety': 'CH_ALIGN',
    'si-development': 'CH_SIDEV',
    'si-discussion': 'CH_SI',
    'local-models': 'CH_LOCAL',
    'major-breakthroughs': 'CH_BREAK',
    'daily-intelligence': 'CH_DAILY',
    'intelligence-review': 'CH_REVIEW',
  };
  for (const [k, v] of Object.entries(channels)) store.set(GUILD, `channel:${k}`, 'text', v);
  repo.ensureDefaults(GUILD);
  const publisher = new FakePublisher();
  // Default: a stub analyst returning valid analyses (unanalysed items are never published).
  // Pass `provider: null` to run without any model.
  const provider = opts.provider === undefined ? new StubProvider(() => siAnswer()) : opts.provider;
  const gateway = provider
    ? new SiGateway(
        env.db,
        {
          ...env.cfg,
          si: {
            ...env.cfg.si,
            enabled: true,
            model: 'stub-model',
            pricing: { inputPerMTokUsd: 1, outputPerMTokUsd: 1 },
          },
        },
        env.log,
        { primary: provider },
        () => now,
      )
    : null;
  const http = (url: string): Promise<FetchResult> => {
    if (!opts.http) return Promise.reject(new Error(`no network in tests: ${url}`));
    return Promise.resolve(opts.http(url));
  };
  const pipeline = new IntelligencePipeline({
    repo,
    cfg: env.cfg,
    settings: env.settings,
    store,
    gateway,
    publisher,
    log: env.log,
    http,
    clock: () => now,
  });
  const source = (name: string, kind: string, tier = 'general', credibility = 0.9) => {
    repo.addSource(GUILD, {
      name,
      kind,
      url: 'https://example.org/feed',
      tier: tier as 'general',
      credibility,
      priority: 50,
    });
    return repo.source(GUILD, name)!;
  };
  return {
    ...env,
    repo,
    store,
    publisher,
    gateway,
    pipeline,
    source,
    tick: (ms: number) => (now += ms),
    now: () => now,
  };
}

export const ok200 = (body: string): FetchResult => ({
  status: 200,
  url: 'https://example.org',
  headers: {},
  body,
});
