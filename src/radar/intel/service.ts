/**
 * Radar Intel runtime: polls researcher feeds and primary sources at each source's cadence while
 * respecting per-host pacing, ingests items (mentions, OCR, repost detection, researcher discovery),
 * tracks codenames through their lifecycle, correlates them with Radar's own package detections, and
 * proposes staff-reviewed community reports.
 */
import type { Logger } from 'pino';
import type { AppConfig } from '../../configuration/schema.js';
import type { Database } from '../../database/db.js';
import type { FetchOptions, FetchResult } from '../../security/net.js';
import { HttpError } from '../../security/net.js';
import { robotsAllows } from '../../research/sources/web.js';
import { WorkDrain } from '../../services/drain.js';
import type { Scheduler } from '../../services/scheduler.js';
import { extractMentions, canonicalId, fixOcrIdentifier, type Mention } from './extract.js';
import { ReleaseChecker } from '../releaseCheck.js';
import { FETCHERS } from './fetchers.js';
import { reportable, STAGE_ORDER, STALE_AFTER_MS, type Stage } from './lifecycle.js';
import type { Ocr } from './ocr.js';
import { allowed } from './permissions.js';
import { IntelRepository, type SourceRow } from './repository.js';
import { contentHash, detectRepost, shingles, type PriorItem } from './repost.js';
import { INTEL_SOURCES, RESEARCHERS } from './sources.js';
import type { FetchContext, IntelFetcher, IntelItem, IntelSourceDef, ResearcherSeed } from './types.js';

const minute = 60_000;
const day = 24 * 60 * minute;

/** Minimum spacing between requests to one host (robots crawl-delay and courtesy limits). */
const HOST_SPACING: Record<string, number> = {
  'www.apkmirror.com': 3_000,
  'tmsearch.uspto.gov': 60_000,
  'api.github.com': 2_000,
  'x.com': 5_000,
};

export interface IntelDeps {
  http: (url: string, opts?: FetchOptions) => Promise<FetchResult>;
  xearch?: FetchContext['xearch'];
  ocr?: Ocr;
  fetchers?: ReadonlyMap<string, IntelFetcher>;
  sources?: readonly IntelSourceDef[];
  researchers?: readonly ResearcherSeed[];
  env?: Readonly<Record<string, string | undefined>>;
}

export interface IntelChange {
  codename: number;
  identifier: string;
  /** null when first seen. */
  from: Stage | null;
  to: Stage;
  score: number;
}

const rank = (s: Stage) => STAGE_ORDER.indexOf(s);

export class IntelService {
  readonly repo: IntelRepository;
  readonly defs: ReadonlyMap<string, IntelSourceDef>;
  private readonly fetchers: ReadonlyMap<string, IntelFetcher>;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly robotsCache = new Map<string, { at: number; text: string }>();
  private readonly drain = new WorkDrain();
  private readonly controller = new AbortController();
  /** Looks names up on the public web before staff see them. */
  readonly releases: ReleaseChecker;
  private running = false;
  private lastRadarEvent = 0;
  private deliver?: () => Promise<void>;

  constructor(
    private readonly cfg: AppConfig,
    db: Database,
    private readonly log: Logger,
    private readonly deps: IntelDeps,
    private readonly clock: () => number = Date.now,
  ) {
    this.repo = new IntelRepository(db, clock);
    const xearch = deps.xearch;
    this.releases = new ReleaseChecker(
      db,
      {
        http: (url, opts) =>
          deps.http(url, {
            userAgent: cfg.http.userAgent,
            timeoutMs: cfg.http.timeoutMs,
            allowPrivate: false,
            ...opts,
          }),
        robots: (url) => this.robots(url),
        ...(xearch ? { x: (q: string) => xearch.search(q, { background: true, limit: 30 }) } : {}),
        web: cfg.si.webSearch,
      },
      clock,
    );
    this.fetchers = deps.fetchers ?? FETCHERS;
    this.env = deps.env ?? process.env;
    const sources = deps.sources ?? INTEL_SOURCES;
    this.defs = new Map(sources.map((s) => [s.id, s]));
    if (this.enabled) this.repo.seed(deps.researchers ?? RESEARCHERS, sources, (def) => this.gate(def));
  }

  get enabled() {
    return this.cfg.radar.enabled && this.cfg.radar.intel.enabled;
  }

  /** Why a source cannot run, or null: permissions registry, missing fetcher, key or integration. */
  gate(def: IntelSourceDef): string | null {
    const permission = allowed(def.provider, def.technique);
    if (!permission.ok) return `permissions: ${permission.why}`;
    if (!this.fetchers.has(def.kind)) return `no fetcher for ${def.kind}`;
    if (def.requires && !this.env[def.requires]) return `set ${def.requires} to enable`;
    if ((def.kind === 'x-account' || def.kind === 'x-search') && !this.deps.xearch)
      return 'Xearch is not configured';
    return null;
  }

  register(scheduler: Scheduler, deliver: () => Promise<void>) {
    this.deliver = deliver;
    scheduler.register('radar:intel', () => {
      this.kick();
      return Promise.resolve();
    });
    scheduler.ensure('global', 'radar:intel', '* * * * *', 'UTC', this.enabled);
  }

  kick() {
    if (!this.enabled || this.running || this.controller.signal.aborted) return;
    this.drain.run(
      async () => {
        await this.tick();
        await this.deliver?.();
      },
      () => this.log.warn('Radar Intel pass failed'),
    );
  }

  publishNow() {
    if (!this.enabled || !this.deliver) return;
    this.drain.run(
      () => this.deliver!(),
      () => this.log.warn('Radar Intel delivery failed'),
    );
  }

  private async robots(url: string): Promise<boolean> {
    const u = new URL(url);
    const cached = this.robotsCache.get(u.origin);
    let text = cached && this.clock() - cached.at < 6 * 3_600_000 ? cached.text : undefined;
    if (text === undefined) {
      try {
        const r = await this.deps.http(`${u.origin}/robots.txt`, { maxBytes: 500_000 });
        text =
          r.status >= 200 && r.status < 300 ? r.body : r.status >= 500 ? 'User-agent: *\nDisallow: /' : '';
      } catch {
        text = 'User-agent: *\nDisallow: /';
      }
      this.robotsCache.set(u.origin, { at: this.clock(), text });
    }
    return robotsAllows(text, u.pathname + u.search, 'epoch-bot');
  }

  /** One pass: due sources (bounded, one per host), Radar correlation, staleness. */
  async tick(): Promise<IntelChange[]> {
    if (!this.enabled || this.running) return [];
    this.running = true;
    const changes: IntelChange[] = [];
    try {
      const icfg = this.cfg.radar.intel;
      const hosts = new Set<string>();
      let xPolls = 0;
      const batch: Array<[SourceRow, IntelSourceDef, IntelFetcher, string]> = [];
      for (const row of this.repo.due(50)) {
        const def = this.defs.get(row.id) ?? this.rowDef(row);
        const fetcher = this.fetchers.get(row.kind);
        if (!fetcher) continue;
        const host = fetcher.host(def);
        const isX = host === 'x.com';
        if (hosts.has(host) || !this.repo.hostReady(host) || (isX && xPolls >= icfg.xPollsPerTick)) continue;
        if (batch.length >= icfg.maxSourcesPerTick) break;
        if (!this.repo.claim(row.id, 10 * minute)) continue;
        hosts.add(host);
        if (isX) xPolls++;
        batch.push([row, def, fetcher, host]);
      }
      const results = await Promise.allSettled(
        batch.map(([row, def, f, host]) => this.poll(row, def, f, host)),
      );
      for (const r of results) if (r.status === 'fulfilled') changes.push(...r.value);
      changes.push(...this.correlateRadar(), ...this.sweepStale());
    } finally {
      this.running = false;
    }
    return changes;
  }

  /** A staff-added X account has no checked-in definition: rebuild one from its row. */
  private rowDef(row: SourceRow): IntelSourceDef {
    return {
      id: row.id,
      kind: row.kind,
      class: row.class,
      name: row.name,
      ...(row.researcher ? { researcher: row.researcher } : {}),
      provider: row.provider ?? 'x',
      technique: row.technique as IntelSourceDef['technique'],
      signal: row.signal,
      config: JSON.parse(row.config) as Record<string, unknown>,
      intervalMs: row.interval_ms,
      ...(row.lab ? { lab: row.lab } : {}),
    };
  }

  private async poll(row: SourceRow, def: IntelSourceDef, fetcher: IntelFetcher, host: string) {
    const permission = allowed(def.provider, def.technique);
    if (!permission.ok) {
      this.repo.finish(row.id, { next: this.clock() + day, error: permission.why });
      return [];
    }
    const now = this.clock();
    try {
      const out = await fetcher.fetch(def, {
        http: async (url, opts) => {
          const h = new URL(url).hostname;
          const res = await this.deps.http(url, {
            userAgent: this.cfg.http.userAgent,
            timeoutMs: this.cfg.http.timeoutMs,
            maxBytes: this.cfg.http.maxResponseBytes,
            allowPrivate: false,
            ...opts,
          });
          this.repo.hostWait(h, this.clock() + (HOST_SPACING[h] ?? 1000));
          return res;
        },
        ...(this.deps.xearch ? { xearch: this.deps.xearch } : {}),
        robots: (url) => this.robots(url),
        env: this.env,
        now,
        cursor: row.cursor,
      });
      this.repo.hostWait(host, this.clock() + (HOST_SPACING[host] ?? 1000));
      const baseline = row.last_success === null;
      const changes = await this.ingest(row, def, out.items, baseline);
      const jitter = Math.floor(Math.random() * Math.max(1, row.interval_ms / 10));
      this.repo.finish(row.id, { cursor: out.cursor ?? null, next: this.clock() + row.interval_ms + jitter });
      return changes;
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 0;
      const wait = err instanceof HttpError ? err.retryAfterMs : undefined;
      if (status === 429 || wait) this.repo.hostWait(host, this.clock() + Math.max(wait ?? 0, 15 * minute));
      const backoff = Math.min(day, row.interval_ms * 2 ** Math.min(6, row.failures + 1));
      const message = status
        ? `HTTP ${status}`
        : err instanceof Error
          ? err.message.slice(0, 120)
          : 'fetch failed';
      this.repo.finish(row.id, { next: this.clock() + Math.max(backoff, wait ?? 0), error: message });
      this.log.warn({ source: row.id, failure: message }, 'Radar Intel source poll failed');
      return [];
    }
  }

  /** Store new items and their mentions, update codenames. Baseline (first) polls never propose reports. */
  async ingest(
    row: SourceRow,
    def: IntelSourceDef,
    items: IntelItem[],
    baseline: boolean,
  ): Promise<IntelChange[]> {
    const researcherOf = this.repo.researcherIndex();
    const prior: PriorItem[] = row.class === 'researcher' ? this.repo.priorItems(14 * day) : [];
    const touched = new Map<number, number>();
    const created = new Set<number>();
    // Codenames touched by genuinely new items. Feeds also return older posts and commits (X returns
    // the past week; commit walks start days back); those are recorded as evidence but never reported
    // as new. An item is fresh when published after the previous poll (with slack) or in the last day.
    const fresh = new Set<number>();
    const freshSince = Math.min(this.clock() - day, (row.last_success ?? this.clock()) - 6 * 3_600_000);
    const ocrQueue: Array<{ id: number; images: string[]; lab: string | null; fresh: boolean }> = [];
    const ordered = [...items].sort((a, b) => (a.publishedAt ?? 0) - (b.publishedAt ?? 0));
    for (const item of ordered) {
      if (this.repo.exists(row.id, item.externalId)) continue;
      const isFresh = !baseline && (item.publishedAt ?? this.clock()) >= freshSince;
      const text = [item.title && !item.text.startsWith(item.title) ? item.title : '', item.text]
        .filter(Boolean)
        .join('\n');
      // App release titles ("Grok 1.4 for iOS") carry the app's version, not a model; feeds repeat it.
      const appVersion = new Set(
        def.signal === 'app-release' ? extractMentions(item.title ?? '').map((m) => m.identifier) : [],
      );
      const textMentions = extractMentions(text).filter((m) => !appVersion.has(m.identifier));
      const structured = item.mentions ?? [];
      const relevant = textMentions.length > 0 || structured.length > 0;
      // Researcher posts with nothing model-related are not stored (unless they carry a screenshot).
      if (!relevant && !(row.class === 'researcher' && item.images?.length && this.cfg.radar.intel.ocr))
        continue;
      let researcher = row.class === 'researcher' ? row.researcher : null;
      if (row.kind === 'x-search' && item.author) {
        researcher = researcherOf(item.author);
        if (!researcher) {
          // Unknown authors are only recorded for model-related posts, as discovery candidates.
          if (!relevant) continue;
          researcher = item.author.toLowerCase();
          if (!this.repo.discover(researcher, null) && this.repo.researcher(researcher)?.status === 'retired')
            continue;
        }
      }
      const verdict =
        row.class === 'researcher'
          ? detectRepost(
              {
                researcher,
                author: item.author,
                text,
                url: item.url,
                links: item.links ?? [],
                images: item.images ?? [],
              },
              prior,
              researcherOf,
            )
          : { originalId: null, reason: null, credits: [] };
      const id = this.repo.insertItem({
        source: row.id,
        researcher,
        externalId: item.externalId,
        url: item.url,
        title: item.title,
        excerpt: text,
        publishedAt: item.publishedAt,
        contentHash: contentHash(text),
        shingles: shingles(text),
        images: item.images ?? [],
        links: item.links ?? [],
        originalId: verdict.originalId,
        repostReason: verdict.reason,
      });
      if (!id) continue;
      if (row.class === 'researcher')
        prior.unshift({
          id,
          researcher,
          url: item.url,
          contentHash: contentHash(text),
          shingles: shingles(text),
          images: item.images ?? [],
          links: item.links ?? [],
          at: item.publishedAt ?? this.clock(),
        });
      for (const handle of verdict.credits) if (!researcherOf(handle)) this.repo.discover(handle, id);
      const lab = def.lab ?? null;
      // Codenames first, so model ids that embed them ("claude-nougat-eap") join the codename.
      textMentions.sort((a, b) => Number(b.kind === 'codename') - Number(a.kind === 'codename'));
      for (const m of textMentions)
        this.record(id, { ...m, lab: m.lab ?? lab }, 'text', touched, created, isFresh ? fresh : null);
      for (const m of structured)
        this.record(
          id,
          { identifier: m.identifier, kind: m.kind, lab: m.lab ?? lab, context: text.slice(0, 200) },
          'structured',
          touched,
          created,
          isFresh ? fresh : null,
        );
      if (item.images?.length && this.cfg.radar.intel.ocr && row.class === 'researcher')
        ocrQueue.push({ id, images: item.images.slice(0, 2), lab, fresh: isFresh });
    }
    await this.readScreenshots(ocrQueue, touched, created, fresh);
    const changes: IntelChange[] = [];
    for (const [codename, itemId] of touched) {
      const c0 = this.repo.codename(codename);
      if (!c0) continue; // merged into another entity during this pass
      const change = this.repo.reassess(codename, itemId);
      const c = this.repo.codename(codename)!;
      const isNew = created.has(codename);
      if (!change && !isNew) continue;
      const to = change?.to.stage ?? c.stage;
      changes.push({
        codename,
        identifier: c.canonical,
        from: isNew ? null : change!.from,
        to,
        score: c.score,
      });
      if (fresh.has(codename)) this.consider(codename, isNew ? null : change!.from, to, c.score);
    }
    return changes;
  }

  private record(
    itemId: number,
    m: Mention,
    via: 'text' | 'ocr' | 'structured',
    touched: Map<number, number>,
    created: Set<number>,
    fresh: Set<number> | null,
  ) {
    if (!this.repo.addMention(itemId, m, via)) return;
    if (m.kind !== 'model' && m.kind !== 'codename') return;
    const codename = this.repo.resolve(m.identifier, m.kind, m.lab, itemId);
    this.repo.touch(codename.id, m.lab);
    touched.set(codename.id, itemId);
    fresh?.add(codename.id);
    if (codename.created) created.add(codename.id);
  }

  private async readScreenshots(
    queue: Array<{ id: number; images: string[]; lab: string | null; fresh: boolean }>,
    touched: Map<number, number>,
    created: Set<number>,
    fresh: Set<number>,
  ) {
    const ocr = this.deps.ocr;
    if (!ocr || !queue.length || !(await ocr.available())) return;
    let budget = this.cfg.radar.intel.ocrPerTick;
    for (const q of queue) {
      const texts: string[] = [];
      for (const url of q.images) {
        if (budget-- <= 0) break;
        try {
          const t = await ocr.read(url);
          if (t) texts.push(t);
        } catch {
          /* an unreadable image is skipped */
        }
      }
      if (!texts.length) continue;
      const text = texts.join('\n');
      this.repo.setOcr(q.id, text);
      for (const m of extractMentions(text)) {
        const identifier = m.kind === 'model' ? canonicalId(fixOcrIdentifier(m.identifier)) : m.identifier;
        this.record(
          q.id,
          { ...m, identifier, lab: m.lab ?? q.lab },
          'ocr',
          touched,
          created,
          q.fresh ? fresh : null,
        );
      }
    }
  }

  /** Propose a staff-reviewed community report for a meaningful stage advance. */
  private consider(codename: number, from: Stage | null, to: Stage, score: number) {
    if (to === 'released' || to === 'stale' || to === 'debunked') return;
    const advanced = from === null || rank(to) > rank(from) || from === 'stale';
    if (!advanced || !reportable(to, score) || this.repo.alreadyPublic(codename)) return;
    // Trademark filings and docs pages alone are not leaks: a report needs a researcher finding, a
    // Radar package string, a code commit, app release notes or an arena listing behind it.
    const e = this.repo.evidence(codename);
    if (
      !e.originals.length &&
      !e.radar.length &&
      !e.primary.some((p) => ['code', 'app-release', 'arena'].includes(p.signal))
    )
      return;
    if (this.repo.propose(codename, to, score)) this.publishNow();
  }

  /** New Radar package detections re-assess the codenames they name. */
  private correlateRadar(): IntelChange[] {
    const rows = this.repo.db.all<{ id: number; codename_id: number }>(
      `SELECT e.id, a.codename_id FROM radar_events e JOIN intel_aliases a ON a.alias = lower(e.identifier)
       WHERE e.id > ? ORDER BY e.id LIMIT 200`,
      [this.lastRadarEvent],
    );
    const max = this.repo.db.get<{ id: number | null }>('SELECT max(id) AS id FROM radar_events')?.id ?? 0;
    const firstPass = this.lastRadarEvent === 0;
    this.lastRadarEvent = Math.max(this.lastRadarEvent, rows.at(-1)?.id ?? 0, rows.length < 200 ? max : 0);
    const out: IntelChange[] = [];
    for (const r of rows) {
      const change = this.repo.reassess(r.codename_id, null);
      if (!change) continue;
      const c = this.repo.codename(r.codename_id)!;
      out.push({
        codename: c.id,
        identifier: c.canonical,
        from: change.from,
        to: change.to.stage,
        score: change.to.score,
      });
      if (!firstPass) this.consider(c.id, change.from, change.to.stage, change.to.score);
    }
    return out;
  }

  private sweepStale(): IntelChange[] {
    const out: IntelChange[] = [];
    for (const id of this.repo.staleCandidates(STALE_AFTER_MS)) {
      const change = this.repo.reassess(id, null);
      if (change)
        out.push({
          codename: id,
          identifier: this.repo.codename(id)!.canonical,
          from: change.from,
          to: change.to.stage,
          score: change.to.score,
        });
    }
    return out;
  }

  health() {
    if (!this.enabled) return { state: 'disabled', detail: 'Radar Intel is disabled' };
    const sources = this.repo.sources();
    const active = sources.filter((s) => s.enabled && !s.staff_disabled);
    const failing = active.filter((s) => s.failures >= 3).length;
    const gated = sources.filter((s) => !s.enabled).length;
    return {
      state: failing ? 'degraded' : 'ok',
      detail: `${active.length} active intel sources; ${failing} repeatedly failing; ${gated} gated`,
    };
  }

  stop() {
    this.controller.abort();
    return this.drain.stop();
  }
}

/** Default HTTP for production: the SSRF-guarded client. */
export { safeFetch as defaultIntelHttp } from '../../security/net.js';
