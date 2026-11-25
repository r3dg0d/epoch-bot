import type { Logger } from 'pino';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { AppConfig } from '../configuration/schema.js';
import type { SiGateway } from '../intelligence/gateway.js';
import type { ResourceStore } from '../provisioning/store.js';
import { fetchOk, safeFetch, type FetchOptions } from '../security/net.js';
import type { Scheduler } from '../services/scheduler.js';
import { Briefings } from './briefings.js';
import { classify } from './classify.js';
import { Corrections } from './corrections.js';
import { IntelligencePipeline } from './pipeline.js';
import type { Publisher } from './publisher.js';
import type { ResearchRepository } from './repository.js';
import { DEFAULT_TOPICS } from './topics.js';

/**
 * EPOCH Intelligence Network runtime: source polling loop, durable pipeline worker, scheduled
 * briefings, dashboard metrics. Starts only for guilds where intelligence is enabled.
 */
export class IntelligenceService {
  readonly repo: ResearchRepository;
  readonly pipeline: IntelligencePipeline;
  readonly briefings: Briefings;
  readonly corrections: Corrections;
  private pollTimer: NodeJS.Timeout | null = null;
  private workTimer: NodeJS.Timeout | null = null;
  private readonly startedAt = Date.now();
  private busy = { poll: false, work: false };

  constructor(
    private readonly cfg: AppConfig,
    private readonly settings: GuildSettingsStore,
    private readonly store: ResourceStore,
    private readonly gateway: SiGateway | null,
    publisher: Publisher,
    private readonly log: Logger,
    repo: ResearchRepository,
  ) {
    this.repo = repo;
    const http = (url: string, opts: FetchOptions = {}) =>
      safeFetch(url, {
        userAgent: cfg.http.userAgent,
        timeoutMs: cfg.http.timeoutMs,
        maxBytes: cfg.http.maxResponseBytes,
        allowPrivate: false,
        ...opts,
      });
    this.pipeline = new IntelligencePipeline({ repo, cfg, settings, store, gateway, publisher, log, http });
    this.briefings = new Briefings(
      repo,
      gateway,
      publisher,
      store,
      log,
      () => cfg.intelligence.thresholds.publish,
    );
    this.corrections = new Corrections(repo, publisher, store, log);
  }

  /** Prepare a guild: seed topics/sources and create schedules. Safe to call repeatedly. */
  enableGuild(guildId: string, scheduler: Scheduler): void {
    const seeded = this.repo.ensureDefaults(guildId);
    const tz = this.cfg.timezone;
    const s = this.cfg.intelligence.schedules;
    scheduler.ensure(guildId, 'ein:daily', s.daily, tz);
    scheduler.ensure(guildId, 'ein:weekly', s.weekly, tz);
    scheduler.ensure(guildId, 'ein:monthly', s.monthly, tz);
    if (seeded.sources || seeded.topics)
      this.log.info({ guildId, ...seeded }, 'intelligence defaults seeded');
  }

  registerJobs(scheduler: Scheduler): void {
    const run = (kind: 'daily' | 'weekly' | 'monthly') => async (guildId: string) => {
      if (!this.settings.intelligenceEnabled(guildId) || this.settings.get(guildId).intelligence.paused)
        return;
      await this.briefings.publish(guildId, kind);
    };
    scheduler.register('ein:daily', run('daily'));
    scheduler.register('ein:weekly', run('weekly'));
    scheduler.register('ein:monthly', run('monthly'));
  }

  async pollDue(): Promise<number> {
    if (this.busy.poll) return 0;
    this.busy.poll = true;
    try {
      const due = this.repo
        .dueSources(Date.now())
        .filter(
          (s) =>
            this.settings.intelligenceEnabled(s.guild_id) &&
            !this.settings.get(s.guild_id).intelligence.paused,
        );
      for (const src of due) await this.pipeline.pollSource(src);
      return due.length;
    } finally {
      this.busy.poll = false;
    }
  }

  async work(): Promise<number> {
    if (this.busy.work) return 0;
    this.busy.work = true;
    try {
      return await this.pipeline.runReady(this.cfg.intelligence.workerConcurrency * 5);
    } finally {
      this.busy.work = false;
    }
  }

  start(): void {
    const recovered = this.pipeline.recoverStale(0);
    if (recovered) this.log.info({ recovered }, 'recovered interrupted pipeline jobs');
    this.pollTimer = setInterval(
      () => void this.pollDue().catch((e: unknown) => this.log.error({ err: e }, 'poll loop error')),
      60_000,
    );
    this.workTimer = setInterval(
      () => void this.work().catch((e: unknown) => this.log.error({ err: e }, 'worker loop error')),
      15_000,
    );
    this.pollTimer.unref();
    this.workTimer.unref();
    setTimeout(() => void this.pollDue().catch(() => undefined), 10_000).unref();
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.workTimer) clearInterval(this.workTimer);
  }

  /** Manual scan: poll one or all sources now and process what was found. */
  async scan(guildId: string, sourceId?: number) {
    const sources = this.repo
      .sources(guildId)
      .filter((s) => s.enabled === 1 && (sourceId === undefined || s.id === sourceId));
    const results = [];
    for (const s of sources) results.push({ name: s.name, ...(await this.pipeline.pollSource(s)) });
    await this.pipeline.drain(20);
    return results;
  }

  /** Dry-run a source definition without storing anything. */
  async testSource(
    guildId: string,
    src: { kind: string; url?: string | null; query?: string | null; config?: Record<string, unknown> },
  ) {
    const { adapterFor } = await import('./sources/index.js');
    const adapter = adapterFor(src.kind);
    if (!adapter) return { ok: false as const, error: `unknown kind "${src.kind}"` };
    try {
      const res = await adapter.fetch(
        {
          id: 0,
          guild_id: guildId,
          name: 'test',
          kind: src.kind,
          url: src.url ?? null,
          query: src.query ?? null,
          config: JSON.stringify(src.config ?? {}),
          tier: 'general',
          credibility: 0.5,
          interval_minutes: 30,
          etag: null,
          last_modified: null,
          last_success_at: null,
        },
        {
          http: (url, opts) =>
            fetchOk(url, {
              userAgent: this.cfg.http.userAgent,
              timeoutMs: this.cfg.http.timeoutMs,
              maxBytes: this.cfg.http.maxResponseBytes,
              ...opts,
            }).catch((e: unknown) => {
              throw e;
            }),
          config: src.config ?? {},
          apiKeys: this.cfg.intelligence.apiKeys,
          contactEmail: this.cfg.intelligence.contactEmail,
          maxItems: 10,
          now: Date.now(),
          since: Date.now() - 7 * 864e5,
        },
      );
      const rules = this.repo.topics(guildId);
      return {
        ok: true as const,
        count: res.items.length,
        sample: res.items.slice(0, 5).map((i) => ({
          title: i.title,
          url: i.url,
          topics: classify(i.title, i.abstract, rules)
            .map((m) => m.slug)
            .slice(0, 3),
        })),
      };
    } catch (err) {
      return { ok: false as const, error: (err as Error).message };
    }
  }

  dashboard(guildId: string) {
    const day = Date.now() - 864e5;
    const sources = this.repo.sources(guildId);
    const counts = this.repo.counts(guildId, day);
    const lastSuccess = Math.max(0, ...sources.map((s) => s.last_success_at ?? 0));
    return {
      sourcesActive: sources.filter((s) => s.enabled === 1).length,
      sourcesFailing: sources
        .filter((s) => s.enabled === 1 && s.consecutive_failures > 0)
        .map((s) => ({ name: s.name, failures: s.consecutive_failures, error: s.last_error })),
      discovered24h: Object.values(counts).reduce((a, b) => a + b, 0),
      processed24h: Object.entries(counts)
        .filter(([k]) => k !== 'discovered')
        .reduce((a, [, v]) => a + v, 0),
      published24h: counts.published ?? 0,
      duplicates24h: counts.duplicate ?? 0,
      pendingReview: counts.review ?? 0,
      queue: this.pipeline.queueStats(),
      usage: this.gateway?.usage(guildId, Date.now() - 30 * 864e5) ?? [],
      budget: this.gateway?.budgetStatus() ?? null,
      lastSuccessfulScan: lastSuccess || null,
      uptimeMs: Date.now() - this.startedAt,
      paused: this.settings.get(guildId).intelligence.paused,
    };
  }

  /**
   * A new channel appeared: if its name looks topical and no topic routes to it yet, record a
   * suggestion for administrators (never auto-applied).
   */
  suggestForChannel(guildId: string, channelId: string, name: string): string[] | null {
    const topics = this.repo.topics(guildId, false);
    if (topics.some((t) => t.channels.includes(channelId) || t.channels.includes(name))) return null;
    const words = name.replace(/[-_]/g, ' ');
    const rules = DEFAULT_TOPICS.map((t) => ({
      slug: t.slug,
      keywords: [...t.keywords, t.name, t.slug.replace(/-/g, ' ')],
      exclusions: [],
    }));
    const matches = classify(words, undefined, rules)
      .slice(0, 3)
      .map((m) => m.slug);
    if (!matches.length) return null;
    this.repo.db.run(
      'INSERT OR IGNORE INTO ein_channel_suggestions (guild_id, channel_id, suggested, created_at) VALUES (?, ?, ?, ?)',
      [guildId, channelId, JSON.stringify(matches), Date.now()],
    );
    return matches;
  }
}
