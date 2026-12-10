import type { Xearch } from '../integrations/xearch.js';
import { X_SOURCE_KIND } from './sources/x.js';
import { parseJson } from '../database/db.js';
import type { Logger } from 'pino';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { AppConfig } from '../configuration/schema.js';
import type { SiGateway } from '../intelligence/gateway.js';
import type { ResourceStore } from '../provisioning/store.js';
import { fetchOk, safeFetch, type FetchOptions, type FetchResult } from '../security/net.js';
import { WorkDrain } from '../services/drain.js';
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
  private initialPoll: NodeJS.Timeout | null = null;
  private background = new WorkDrain();
  private stopping = false;
  private readonly startedAt = Date.now();
  private busy = { poll: false, x: false, work: false };

  constructor(
    private readonly cfg: AppConfig,
    private readonly settings: GuildSettingsStore,
    private readonly store: ResourceStore,
    private readonly gateway: SiGateway | null,
    publisher: Publisher,
    private readonly log: Logger,
    repo: ResearchRepository,
    /** Test seam: inject an HTTP client (production always uses the SSRF-guarded safeFetch). */
    injectedHttp?: (url: string, opts?: FetchOptions) => Promise<FetchResult>,
    private readonly xearch?: Xearch,
  ) {
    this.repo = repo;
    const http =
      injectedHttp ??
      ((url: string, opts: FetchOptions = {}) =>
        safeFetch(url, {
          userAgent: cfg.http.userAgent,
          timeoutMs: cfg.http.timeoutMs,
          maxBytes: cfg.http.maxResponseBytes,
          allowPrivate: false,
          ...opts,
        }));
    this.pipeline = new IntelligencePipeline({
      repo,
      cfg,
      settings,
      store,
      gateway,
      publisher,
      log,
      http,
      xearch: cfg.xearch.monitoring ? xearch : undefined,
    });
    this.briefings = new Briefings(
      repo,
      gateway,
      publisher,
      store,
      log,
      () => cfg.intelligence.editorial.bands.topic,
      cfg.intelligence.briefingTimezone,
      cfg.intelligence.quietDay,
    );
    this.corrections = new Corrections(repo, publisher, store, log);
  }

  /** Prepare a guild: seed topics/sources and create schedules. Safe to call repeatedly. */
  enableGuild(guildId: string, scheduler: Scheduler): void {
    const seeded = this.repo.ensureDefaults(guildId);
    this.pipeline.trackers.ensure(guildId);
    // Briefings run on the briefing time zone (America/Los_Angeles by default; DST-aware cron).
    const tz = this.cfg.intelligence.briefingTimezone;
    const s = this.cfg.intelligence.schedules;
    scheduler.ensure(guildId, 'ein:daily', s.daily, tz);
    scheduler.ensure(guildId, 'ein:weekly', s.weekly, tz);
    scheduler.ensure(guildId, 'ein:monthly', s.monthly, tz);
    scheduler.ensure(guildId, 'ein:annual', s.annual, tz);
    scheduler.ensure(guildId, 'ein:corrections', '30 6 * * *', tz);
    if (seeded.sources || seeded.topics)
      this.log.info({ guildId, ...seeded }, 'intelligence defaults seeded');
  }

  registerJobs(scheduler: Scheduler): void {
    const run = (kind: 'daily' | 'weekly' | 'monthly' | 'annual') => async (guildId: string) => {
      if (!this.settings.intelligenceEnabled(guildId) || this.settings.get(guildId).intelligence.paused)
        return;
      await this.briefings.publish(guildId, kind);
    };
    scheduler.register('ein:daily', run('daily'));
    scheduler.register('ein:weekly', run('weekly'));
    scheduler.register('ein:monthly', run('monthly'));
    scheduler.register('ein:annual', run('annual'));
    scheduler.register('ein:corrections', async (guildId: string) => {
      if (!this.settings.intelligenceEnabled(guildId)) return;
      const r = await this.monitorCorrections(guildId);
      if (r.found) this.log.info({ guildId, ...r }, 'post-publication monitoring found notices');
    });
  }

  async pollDue(xAccounts = false): Promise<number> {
    const lane = xAccounts ? 'x' : 'poll';
    if (this.busy[lane] || (xAccounts && (!this.cfg.xearch.monitoring || !this.xearch))) return 0;
    this.busy[lane] = true;
    try {
      const due = this.repo
        .dueSources(Date.now(), xAccounts)
        .filter(
          (s) =>
            this.settings.intelligenceEnabled(s.guild_id) &&
            !this.settings.get(s.guild_id).intelligence.paused,
        )
        .slice(0, xAccounts ? this.cfg.xearch.pollsPerMinute : 10);
      if (xAccounts) {
        let polled = 0;
        for (let start = 0; start < due.length && !this.stopping; start += 2) {
          const batch = due.slice(start, start + 2);
          await Promise.all(batch.map((src) => this.pipeline.pollSource(src)));
          polled += batch.length;
        }
        return polled;
      }
      let polled = 0;
      for (const src of due) {
        if (this.stopping) break;
        await this.pipeline.pollSource(src);
        polled++;
      }
      return polled;
    } finally {
      this.busy[lane] = false;
    }
  }

  async work(): Promise<number> {
    if (this.busy.work) return 0;
    this.busy.work = true;
    try {
      return await this.pipeline.runReady(this.cfg.intelligence.workerConcurrency * 5, () => !this.stopping);
    } finally {
      this.busy.work = false;
    }
  }

  start(): void {
    if (this.pollTimer) return;
    this.background = new WorkDrain();
    this.stopping = false;
    const recovered = this.pipeline.recoverStale(0);
    if (recovered) this.log.info({ recovered }, 'recovered interrupted pipeline jobs');
    const poll = () =>
      this.background.run(
        () => Promise.all([this.pollDue(), this.pollDue(true)]),
        (err) => this.log.error({ err }, 'poll loop error'),
      );
    const work = () =>
      this.background.run(
        () => this.work(),
        (err) => this.log.error({ err }, 'worker loop error'),
      );
    this.pollTimer = setInterval(poll, 60_000).unref();
    this.workTimer = setInterval(work, 15_000).unref();
    this.initialPoll = setTimeout(poll, 10_000).unref();
  }

  stop(): Promise<unknown> {
    this.stopping = true;
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.workTimer) clearInterval(this.workTimer);
    if (this.initialPoll) clearTimeout(this.initialPoll);
    this.pollTimer = this.workTimer = this.initialPoll = null;
    return this.background.stop();
  }

  /** Manual scan: poll one or all sources now and process what was found. */
  async scan(guildId: string, sourceId?: number) {
    const sources = this.repo
      .sources(guildId)
      .filter(
        (s) => s.enabled === 1 && (sourceId === undefined ? s.kind !== X_SOURCE_KIND : s.id === sourceId),
      );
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
          xearch: this.cfg.xearch.monitoring ? this.xearch : undefined,
          webSearch: this.cfg.si.webSearch,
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

  /**
   * Post-publication monitoring: re-check published items' identifiers against Crossref (incl. Retraction
   * Watch), PubMed and ClinicalTrials.gov. A new retraction/correction/expression of concern is applied
   * through the public correction workflow (original edited, notice posted) — never silently.
   */
  async monitorCorrections(
    guildId: string,
    limit = 30,
    now = Date.now(),
  ): Promise<{ checked: number; found: number }> {
    const rows = this.repo.db.all<{ id: number; flagged: string | null; score_detail: string | null }>(
      `SELECT id, flagged, score_detail FROM ein_items WHERE guild_id = ? AND status = 'published' AND identifiers != '{}'
         AND created_at >= ? ORDER BY created_at DESC LIMIT 400`,
      [guildId, now - 365 * 864e5],
    );
    let checked = 0;
    let found = 0;
    for (const r of rows) {
      if (checked >= limit) break;
      const detail = parseJson<{ registry?: { checkedAt?: number } }>(r.score_detail, {});
      if (detail.registry?.checkedAt && now - detail.registry.checkedAt < 7 * 864e5) continue;
      const item = this.repo.item(guildId, r.id);
      if (!item) continue;
      checked++;
      let reg;
      try {
        reg = await this.pipeline.research(item);
      } catch {
        continue;
      }
      if (!reg) continue;
      this.repo.updateItem(item.id, { score_detail: JSON.stringify({ ...detail, registry: reg }) });
      const kind = reg.retracted
        ? 'retraction'
        : reg.corrected
          ? 'correction'
          : reg.concern
            ? 'contradiction'
            : null;
      if (!kind || item.flagged === kind) continue;
      const want = kind === 'contradiction' ? 'expression-of-concern' : kind;
      const all = reg.records.flatMap((x) => x.notices.map((n) => ({ ...n, registry: x.registry })));
      const notice =
        all.find((n) => n.kind === want || (want === 'retraction' && n.kind === 'withdrawal')) ?? all[0];
      const what =
        kind === 'retraction'
          ? 'a retraction notice'
          : kind === 'correction'
            ? 'a published correction'
            : 'an expression of concern';
      const note = `The ${notice?.registry ?? 'publisher'} record for this publication now lists ${what}${notice?.ref ? ` (${notice.ref}${notice.source ? `, via ${notice.source}` : ''})` : ''}. EPOCH has updated its record accordingly.`;
      await this.corrections.apply(guildId, item.id, kind, note, 'epoch-monitor', kind === 'retraction');
      if (item.event_id && kind === 'retraction') this.pipeline.events.setStatus(item.event_id, 'retracted');
      found++;
    }
    return { checked, found };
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
