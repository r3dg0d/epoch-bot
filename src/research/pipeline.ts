import type { Logger } from 'pino';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { AppConfig } from '../configuration/schema.js';
import { parseJson } from '../database/db.js';
import type { Xearch } from '../integrations/xearch.js';
import { BudgetExceededError, type SiGateway } from '../intelligence/gateway.js';
import { ProviderError } from '../intelligence/providers/types.js';
import { ReviewQueue } from '../moderation/reviewQueue.js';
import type { ResourceStore } from '../provisioning/store.js';
import type { FetchOptions, FetchResult } from '../security/net.js';
import { deterministicAnalysis, siAnalysis, type AnalysisInput, type AnalysisRecord } from './analysis.js';
import { classify, relevanceScore } from './classify.js';
import { correctionNotice, dedupKeys, findNearDuplicate } from './dedup.js';
import {
  BAND_LABEL,
  editorialScore,
  maturityFieldOf,
  maturityOf,
  sourceClassOf,
  verificationOf,
  type Band,
  type Editorial,
} from './editorial.js';
import { EventClusterer, identifiersOf, jaccard, significantTokens, type Identifiers } from './events.js';
import { Verifier, type RegistryRecord } from './verifier.js';
import { Trackers } from './trackers.js';
import {
  classifyEvidence,
  isMedical,
  moreConservative,
  type Evidence,
  type MedicalStage,
} from './evidence.js';
import type { Publisher } from './publisher.js';
import type { ItemRow, ResearchRepository } from './repository.js';
import { qualifiesAsBreakthrough, scoreItem } from './scoring.js';
import { adapterFor } from './sources/index.js';
import { clip, normalizeDoi, normalizeTitle } from './sources/text.js';
import type { RawItem, SourceRow } from './sources/types.js';

export const STAGES = ['classify', 'verify', 'analyze', 'score', 'route', 'publish', 'archive'] as const;
export type Stage = (typeof STAGES)[number];

type StageOutcome = { next?: Stage; defer?: number } | void;

const MAX_ATTEMPTS = 5;
const DAY = 864e5;

export interface PipelineDeps {
  repo: ResearchRepository;
  cfg: AppConfig;
  settings: GuildSettingsStore;
  store: ResourceStore;
  gateway: SiGateway | null;
  publisher: Publisher;
  log: Logger;
  http: (url: string, opts?: FetchOptions) => Promise<FetchResult>;
  xearch?: Xearch | undefined;
  clock?: () => number;
}

interface ScoreDetail {
  label: string;
  components: Record<string, number>;
  caps: string[];
  relevance: number;
  medicalStage: MedicalStage | null;
  approved?: boolean;
  routes?: { canonical: string | null; crossrefs: string[]; breakthrough: string | null; flash?: boolean };
  hits?: Record<string, string[]>;
  /** Count of model-analysis attempts that failed (pending re-analysis). */
  siPending?: number;
  /** Registry verification of persistent identifiers (targeted research). */
  registry?: RegistryCheck;
}

export interface RegistryCheck {
  checkedAt: number;
  primaryLocated: boolean;
  retracted: boolean;
  corrected: boolean;
  concern: boolean;
  records: Array<
    Pick<
      RegistryRecord,
      'registry' | 'id' | 'found' | 'title' | 'date' | 'venue' | 'trial' | 'notices' | 'error'
    >
  >;
}

/**
 * EPOCH Intelligence Network pipeline:
 *   Discovery → Extraction → Deduplication → (classify) → Verification → SI Analysis →
 *   Significance → Categorisation/Routing → Discord Distribution → Archival
 * Discovery/extraction/dedup happen on ingest; every later stage is a row in `ein_jobs`, so work
 * survives restarts, failures retry with backoff, and each stage can be tested in isolation.
 */
export class IntelligencePipeline {
  readonly reviews: ReviewQueue;
  /** Called once per item after its breakthrough post is published (e.g. to draft a Bluesky post). */
  onBreakthrough:
    ((guildId: string, item: { id: number; title: string; url: string }) => Promise<void>) | null = null;
  onResearchPublished: ((item: ItemRow) => void) | null = null;
  readonly events: EventClusterer;
  private readonly clock: () => number;

  constructor(private readonly d: PipelineDeps) {
    this.reviews = new ReviewQueue(d.repo.db);
    this.clock = d.clock ?? Date.now;
    this.events = new EventClusterer(d.repo.db, () => this.clock());
    this.trackers = new Trackers(d.repo.db, () => this.clock());
    this.verifier = new Verifier(d.http, {
      userAgent: d.cfg.http.userAgent,
      maxRequests: 4,
      ...(d.cfg.intelligence.contactEmail ? { contactEmail: d.cfg.intelligence.contactEmail } : {}),
    });
  }

  readonly verifier: Verifier;
  readonly trackers: Trackers;

  /**
   * Targeted research: resolve the item's persistent identifiers against public registries. A registry
   * hit counts as "primary source located" only when its title matches the report.
   */
  async research(item: ItemRow): Promise<RegistryCheck | null> {
    const ids = parseJson<Identifiers>(item.identifiers, {});
    if (!Object.keys(ids).length) return null;
    const v = await this.verifier.verify(ids);
    const toks = significantTokens(item.title);
    const matching = v.records.filter(
      (r) =>
        r.found &&
        (!r.title || jaccard(toks, significantTokens(r.title)) >= 0.25 || r.registry === 'clinicaltrials'),
    );
    return {
      checkedAt: this.clock(),
      primaryLocated: matching.length > 0,
      retracted: v.retracted,
      corrected: v.corrected,
      concern: v.concern,
      records: v.records.map((r) => ({
        registry: r.registry,
        id: r.id,
        found: r.found,
        ...(r.title ? { title: r.title.slice(0, 200) } : {}),
        ...(r.date ? { date: r.date } : {}),
        ...(r.venue ? { venue: r.venue.slice(0, 120) } : {}),
        ...(r.trial ? { trial: r.trial } : {}),
        notices: r.notices,
        ...(r.error ? { error: r.error } : {}),
      })),
    };
  }

  private get db() {
    return this.d.repo.db;
  }

  // ── Discovery ────────────────────────────────────────────────────────
  async pollSource(
    src: SourceRow & { consecutive_failures?: number },
  ): Promise<{ fetched: number; created: number; duplicates: number; error?: string }> {
    const adapter = adapterFor(src.kind);
    const now = this.clock();
    if (!adapter) {
      this.d.repo.recordPollFailure(src.id, `unknown source kind "${src.kind}"`, now + DAY);
      return { fetched: 0, created: 0, duplicates: 0, error: 'unknown kind' };
    }
    const since = src.last_success_at ? src.last_success_at - 2 * DAY : now - 3 * DAY;
    try {
      const res = await adapter.fetch(src, {
        http: this.d.http,
        config: parseJson(src.config, {}),
        apiKeys: this.d.cfg.intelligence.apiKeys,
        contactEmail: this.d.cfg.intelligence.contactEmail,
        maxItems: this.d.cfg.intelligence.maxItemsPerPoll,
        xearch: this.d.xearch,
        webSearch: this.d.cfg.si.webSearch,
        now,
        since,
      });
      const out = res.notModified ? { created: 0, duplicates: 0 } : this.ingest(src.guild_id, src, res.items);
      this.d.repo.recordPollSuccess(src.id, now + src.interval_minutes * 60_000, res.etag, res.lastModified);
      return { fetched: res.items.length, ...out };
    } catch (err) {
      const failures = (src.consecutive_failures ?? 0) + 1;
      const backoff = Math.min(src.interval_minutes * 60_000 * 2 ** failures, DAY);
      const retryAfter = Number((err as { retryAfter?: string }).retryAfter);
      const next = now + Math.max(backoff, Number.isFinite(retryAfter) ? retryAfter * 1000 : 0);
      const msg = (err as Error).message ?? String(err);
      this.d.repo.recordPollFailure(src.id, msg, next);
      this.d.log.warn({ source: src.name, failures, err: msg }, 'source poll failed');
      return { fetched: 0, created: 0, duplicates: 0, error: msg };
    }
  }

  // ── Extraction + deduplication ───────────────────────────────────────
  ingest(
    guildId: string,
    src: Pick<SourceRow, 'id' | 'name'>,
    items: RawItem[],
  ): { created: number; duplicates: number } {
    let created = 0;
    let duplicates = 0;
    const recent = this.d.repo.recentTitles(guildId, this.clock() - 14 * DAY);
    for (const raw of items) {
      const title = clip(raw.title.replace(/\s+/g, ' '), 300)!;
      if (!title || title.length < 8 || !/^https?:\/\//i.test(raw.url)) continue;
      const doi = normalizeDoi(raw.doi);
      const keys = dedupKeys({ ...raw, title, doi });
      if (this.d.repo.itemByKey(guildId, keys.primary) || (doi && this.d.repo.itemByDoi(guildId, doi))) {
        duplicates++;
        continue;
      }
      const xLead = raw.sourceType === 'social' && raw.extra?.xLead === true;
      const notice = xLead
        ? null
        : (correctionNotice(title) ?? (raw.extra?.retracted === true ? 'retraction' : null));
      const near = notice || xLead ? null : findNearDuplicate(title, recent);
      const status = notice ? 'correction-notice' : near ? 'duplicate' : 'discovered';
      const t = this.clock();
      const res = this.db.run(
        `INSERT OR IGNORE INTO ein_items (guild_id, source_id, source_name, dedup_key, title, title_norm, url, doi, authors, institutions,
           published_at, abstract, source_type, status, duplicate_of, score_detail, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          guildId,
          src.id,
          src.name,
          keys.primary,
          title,
          normalizeTitle(title),
          raw.url,
          doi ?? null,
          JSON.stringify(raw.authors.slice(0, 25)),
          JSON.stringify(raw.institutions.slice(0, 10)),
          raw.publishedAt ?? null,
          clip(raw.abstract, 3000) ?? null,
          raw.sourceType,
          status,
          near?.id ?? null,
          JSON.stringify({ extra: raw.extra ?? {} }),
          t,
          t,
        ],
      );
      if (res.changes !== 1) {
        duplicates++;
        continue;
      }
      const itemId = res.lastInsertRowid;
      const ids = identifiersOf({
        doi: doi ?? null,
        url: raw.url,
        title,
        abstract: raw.abstract ?? null,
        extra: raw.extra ?? {},
      });
      this.db.run('UPDATE ein_items SET identifiers = ? WHERE id = ?', [JSON.stringify(ids), itemId]);
      if (notice) {
        this.flagCorrectionTarget(guildId, itemId, title, doi, notice);
        continue;
      }
      if (xLead) {
        this.enqueue(guildId, itemId, 'classify');
        created++;
        continue;
      }
      // Canonical event clustering: coverage and syndication attach to the existing event instead of
      // becoming separate stories; follow-ups to published events continue through the pipeline.
      const cl = this.events.assign(guildId, itemId, {
        title,
        url: raw.url,
        ids,
        publishedAt: raw.publishedAt ?? null,
        text: clip(raw.abstract, 600) ?? '',
        social: raw.sourceType === 'social',
      });
      if (near || cl.relation === 'coverage' || cl.relation === 'syndicated') {
        if (!near) this.d.repo.updateItem(itemId, { status: 'duplicate' });
        duplicates++;
        continue;
      }
      if (cl.relation === 'follow-up')
        this.d.repo.updateItem(itemId, {
          score_detail: JSON.stringify({ extra: raw.extra ?? {}, followUpOfEvent: cl.eventId }),
        });
      recent.unshift({ id: itemId, title });
      this.enqueue(guildId, itemId, 'classify');
      created++;
    }
    return { created, duplicates };
  }

  /** A retraction/correction notice arrived: flag the archived original for staff correction review. */
  private flagCorrectionTarget(
    guildId: string,
    noticeId: number,
    title: string,
    doi: string | undefined,
    kind: 'retraction' | 'correction',
  ) {
    const stripped = title.replace(
      /^(retracted|retraction( notice)?|withdrawn|expression of concern|correction|erratum|corrigendum)\b[:\s-]*/i,
      '',
    );
    const original =
      (doi && this.d.repo.itemByDoi(guildId, doi)) ||
      (() => {
        const m = findNearDuplicate(
          stripped,
          this.d.repo.recentTitles(guildId, this.clock() - 365 * DAY),
          0.7,
        );
        return m ? this.d.repo.item(guildId, m.id) : undefined;
      })();
    if (!original || original.id === noticeId) return;
    this.d.repo.updateItem(original.id, { flagged: kind });
    this.reviews.add(
      guildId,
      'intelligence',
      `correction:${original.id}`,
      `Possible ${kind} detected for #${original.id} “${original.title.slice(0, 120)}” — confirm with /intelligence correct`,
      { itemId: original.id, noticeId, kind },
    );
  }

  // ── Job queue ────────────────────────────────────────────────────────
  enqueue(guildId: string, itemId: number, stage: Stage, delayMs = 0): void {
    const t = this.clock();
    this.db.run(
      `INSERT INTO ein_jobs (guild_id, item_id, stage, status, attempts, run_after, created_at, updated_at) VALUES (?, ?, ?, 'queued', 0, ?, ?, ?)
       ON CONFLICT (item_id, stage) DO UPDATE SET status = 'queued', attempts = 0, run_after = excluded.run_after, updated_at = excluded.updated_at, last_error = NULL`,
      [guildId, itemId, stage, t + delayMs, t, t],
    );
  }

  /** Restart recovery: jobs left `running` by a crash are returned to the queue. */
  recoverStale(olderThanMs = 10 * 60_000): number {
    return this.db.run(
      "UPDATE ein_jobs SET status = 'queued', locked_at = NULL WHERE status = 'running' AND (locked_at IS NULL OR locked_at < ?)",
      [this.clock() - olderThanMs],
    ).changes;
  }

  queueStats(): Record<string, number> {
    const rows = this.db.all<{ k: string; n: number }>(
      "SELECT stage || ':' || status AS k, COUNT(*) AS n FROM ein_jobs WHERE status != 'done' GROUP BY k",
    );
    return Object.fromEntries(rows.map((r) => [r.k, r.n]));
  }

  async runReady(limit = 10, shouldContinue = () => true): Promise<number> {
    const t = this.clock();
    const jobs = this.db.all<{
      id: number;
      guild_id: string;
      item_id: number;
      stage: Stage;
      attempts: number;
    }>(
      `SELECT j.id, j.guild_id, j.item_id, j.stage, j.attempts FROM ein_jobs j
       LEFT JOIN feature_switches f ON f.guild_id = j.guild_id AND f.feature = 'research'
       WHERE j.status = 'queued' AND j.run_after <= ? AND COALESCE(f.enabled, 1) = 1 ORDER BY j.run_after, j.id LIMIT ?`,
      [t, limit],
    );
    let ran = 0;
    for (const job of jobs) {
      if (!shouldContinue()) break;
      const claimed = this.db.run(
        "UPDATE ein_jobs SET status = 'running', locked_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'",
        [t, t, job.id],
      );
      if (claimed.changes !== 1) continue;
      ran++;
      try {
        const out = await this.runStage(job.guild_id, job.item_id, job.stage);
        if (out && out.defer !== undefined) {
          this.db.run(
            "UPDATE ein_jobs SET status = 'queued', run_after = ?, locked_at = NULL, updated_at = ? WHERE id = ?",
            [this.clock() + out.defer, this.clock(), job.id],
          );
          continue;
        }
        this.db.tx(() => {
          this.db.run("UPDATE ein_jobs SET status = 'done', locked_at = NULL, updated_at = ? WHERE id = ?", [
            this.clock(),
            job.id,
          ]);
          if (out?.next) this.enqueue(job.guild_id, job.item_id, out.next);
        });
      } catch (err) {
        const attempts = job.attempts + 1;
        const dead = attempts >= MAX_ATTEMPTS;
        this.db.run(
          'UPDATE ein_jobs SET status = ?, attempts = ?, run_after = ?, last_error = ?, locked_at = NULL, updated_at = ? WHERE id = ?',
          [
            dead ? 'dead' : 'queued',
            attempts,
            this.clock() + 60_000 * 2 ** attempts,
            String((err as Error).message ?? err).slice(0, 500),
            this.clock(),
            job.id,
          ],
        );
        this.d.log.warn(
          { job: job.id, stage: job.stage, attempts, dead, err: (err as Error).message },
          'pipeline stage failed',
        );
      }
    }
    return ran;
  }

  /** Run every stage for an item synchronously (tests, `/intelligence scan` follow-up). */
  async drain(maxRounds = 50): Promise<void> {
    for (let i = 0; i < maxRounds; i++) if ((await this.runReady(100)) === 0) return;
  }

  async runStage(guildId: string, itemId: number, stage: Stage): Promise<StageOutcome> {
    const item = this.d.repo.item(guildId, itemId);
    if (!item) return;
    switch (stage) {
      case 'classify':
        return this.stageClassify(item);
      case 'verify':
        return this.stageVerify(item);
      case 'analyze':
        return this.stageAnalyze(item);
      case 'score':
        return this.stageScore(item);
      case 'route':
        return this.stageRoute(item);
      case 'publish':
        return this.stagePublish(item);
      case 'archive': {
        this.db.tx(() => {
          this.d.repo.updateItem(item.id, { status: 'published' });
          const published = { ...item, status: 'published' };
          // Keep new evidence links consistent with the published tracker record.
          this.trackers.ensure(item.guild_id);
          this.trackers.onPublished(published, !!parseJson<Editorial | null>(item.editorial, null)?.setback);
          this.onResearchPublished?.(published);
        });
        return;
      }
    }
  }

  private detail(item: ItemRow): ScoreDetail & { extra?: Record<string, unknown> } {
    return parseJson(item.score_detail, {} as ScoreDetail);
  }

  stageClassify(item: ItemRow): StageOutcome {
    const rules = this.d.repo.topics(item.guild_id);
    const matches = classify(item.title, item.abstract ?? undefined, rules);
    if (!matches.length) {
      this.d.repo.updateItem(item.id, { status: 'irrelevant' });
      return;
    }
    const detail = {
      ...this.detail(item),
      relevance: relevanceScore(matches),
      hits: Object.fromEntries(matches.map((m) => [m.slug, m.hits])),
    };
    this.d.repo.updateItem(item.id, {
      topics: JSON.stringify(matches.slice(0, 4).map((m) => m.slug)),
      score_detail: JSON.stringify(detail),
    });
    return { next: 'verify' };
  }

  stageVerify(item: ItemRow): StageOutcome {
    const src = item.source_id
      ? this.db.get<{ credibility: number; tier: string }>(
          'SELECT credibility, tier FROM ein_sources WHERE id = ?',
          [item.source_id],
        )
      : undefined;
    const credibility = src?.credibility ?? 0.5;
    const detail = this.detail(item);
    const raw: RawItem = {
      title: item.title,
      url: item.url,
      authors: [],
      institutions: [],
      abstract: item.abstract ?? undefined,
      sourceType: item.source_type as RawItem['sourceType'],
      extra: detail.extra ?? {},
    };
    const { evidence, medicalStage } = classifyEvidence(raw, src?.tier ?? 'general');
    let abstain: string | null = null;
    if (credibility < 0.3) abstain = 'source credibility below minimum';
    else if (
      !item.abstract &&
      (item.source_type === 'news' || item.source_type === 'web') &&
      credibility < 0.7
    )
      abstain = 'insufficient grounding: no summary from a low-credibility source';
    else if (item.published_at && this.clock() - item.published_at > 45 * DAY)
      abstain = 'older than 45 days — archived without announcement';
    this.d.repo.updateItem(item.id, { evidence, score_detail: JSON.stringify({ ...detail, medicalStage }) });
    if (abstain) {
      this.d.repo.updateItem(item.id, {
        status: abstain.startsWith('older') ? 'archived' : 'abstained',
        abstain_reason: abstain,
        summary: deterministicAnalysis(this.analysisInput(item, evidence)).summary,
      });
      return;
    }
    return { next: 'analyze' };
  }

  private analysisInput(item: ItemRow, evidence: Evidence): AnalysisInput {
    return {
      title: item.title,
      abstract: item.abstract,
      authors: parseJson(item.authors, []),
      institutions: parseJson(item.institutions, []),
      sourceName: item.source_name,
      sourceType: item.source_type,
      publishedAt: item.published_at,
      doi: item.doi,
      url: item.url,
      topics: parseJson(item.topics, []),
      evidence,
    };
  }

  private credibility(item: ItemRow): number {
    return (
      (item.source_id &&
        this.db.get<{ credibility: number }>('SELECT credibility FROM ein_sources WHERE id = ?', [
          item.source_id,
        ])?.credibility) ||
      0.5
    );
  }

  private duplicates(item: ItemRow): number {
    return (
      this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM ein_items WHERE duplicate_of = ?', [item.id])
        ?.n ?? 0
    );
  }

  async stageAnalyze(item: ItemRow): Promise<StageOutcome> {
    const evidence = (item.evidence as Evidence) ?? 'unverified';
    const input = this.analysisInput(item, evidence);
    const detail = this.detail(item);
    let analysis: AnalysisRecord = deterministicAnalysis(input);
    const gw = this.d.gateway;
    if (gw?.available && this.d.cfg.intelligence.useSiAnalysis) {
      const topics = parseJson<string[]>(item.topics, []);
      const prelim = scoreItem(
        {
          relevance: detail.relevance ?? 0,
          credibility: this.credibility(item),
          evidence,
          medicalStage: detail.medicalStage ?? null,
          medical: isMedical(topics),
          ageHours: this.ageHours(item),
          duplicates: this.duplicates(item),
        },
        this.d.cfg.intelligence.thresholds,
      );
      // Cost ladder: models are reserved for items the deterministic pre-score marks as potentially
      // significant. Everything else is analysed deterministically — no model call at all.
      const worthIt = prelim.score >= this.d.cfg.intelligence.deepAnalysisMinScore;
      if (worthIt) {
        try {
          const reg = await this.research(item);
          if (reg) {
            detail.registry = reg;
            if (reg.retracted) this.d.repo.updateItem(item.id, { flagged: 'retraction' });
            else if (reg.corrected) this.d.repo.updateItem(item.id, { flagged: 'correction' });
            const trial = reg.records.find((r) => r.trial)?.trial;
            if (trial?.phases?.length && !detail.medicalStage) {
              const ph = trial.phases.join(',');
              detail.medicalStage = /PHASE3/.test(ph)
                ? 'phase-3'
                : /PHASE2/.test(ph)
                  ? 'phase-2'
                  : /PHASE1|EARLY_PHASE1/.test(ph)
                    ? 'phase-1'
                    : null;
            }
          }
        } catch (err) {
          this.d.log.info(
            { item: item.id, err: (err as Error).message },
            'registry verification unavailable',
          );
        }
      }
      try {
        if (worthIt) analysis = await siAnalysis(gw, item.guild_id, input, 'analysis');
      } catch (err) {
        // Never hammer the fallback chain: record the outage, continue deterministically, and let the
        // score stage queue a spaced re-analysis (persistent, bounded) for this potentially significant item.
        const retryable =
          err instanceof ProviderError ? err.retryable : !(err instanceof BudgetExceededError);
        if (retryable) detail.siPending = (detail.siPending ?? 0) + 1;
        this.d.log.info(
          { item: item.id, err: (err as Error).message, retry: retryable },
          'model analysis unavailable — deterministic analysis, re-analysis queued',
        );
      }
    }
    const finalEvidence = moreConservative(evidence, analysis.evidence);
    const medicalStage = detail.medicalStage ?? analysis.medicalStage ?? null;
    this.d.repo.updateItem(item.id, {
      analysis: JSON.stringify(analysis),
      summary: analysis.summary,
      evidence: finalEvidence,
      stage_label: analysis.developmentStage,
      institutions: JSON.stringify(analysis.institutions),
      score_detail: JSON.stringify({ ...detail, medicalStage }),
    });
    return { next: 'score' };
  }

  private ageHours(item: ItemRow): number {
    return (this.clock() - (item.published_at ?? item.created_at)) / 3_600_000;
  }

  /** EPOCH 2.0: three evidence axes + editorial priority (five weighted dimensions, evidence gates). */
  editorialFor(item: ItemRow): {
    ed: Editorial;
    sourceClass: string;
    verification: string;
    field: string;
    maturity: string | null;
  } {
    const analysis = parseJson<AnalysisRecord | null>(item.analysis, null);
    const detail = this.detail(item) as ScoreDetail & { followUpOfEvent?: number };
    const topics = parseJson<string[]>(item.topics, []);
    const srcCfg = parseJson<Record<string, unknown>>(
      item.source_id
        ? this.db.get<{ config: string }>('SELECT config FROM ein_sources WHERE id = ?', [item.source_id])
            ?.config
        : null,
      {},
    );
    const sourceClass = sourceClassOf(item.source_type, item.evidence, srcCfg.sourceClass);
    const ev = item.event_id ? this.events.event(item.event_id) : undefined;
    // A secondary/social report counts as "primary located" when it carries a persistent identifier
    // or its event links a primary document.
    const primaryLocated =
      !!detail.registry?.primaryLocated ||
      (!!ev &&
        (this.db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM ein_event_links l JOIN ein_items i ON i.id = l.item_id
           WHERE l.event_id = ? AND l.item_id != ? AND i.source_type IN ('journal','preprint','clinical-trial','official','release')`,
          [ev.id, item.id],
        )?.n ?? 0) > 0);
    const field = maturityFieldOf(topics);
    const maturity = maturityOf(field, {
      evidence: item.evidence,
      medicalStage: detail.medicalStage ?? null,
      sourceClass,
      text: `${item.title} ${item.abstract ?? ''}`,
    });
    const verification = verificationOf({
      sourceClass,
      evidence: item.evidence,
      flagged: item.flagged,
      independentSources: ev?.independent_sources ?? 1,
      primaryLocated,
    });
    const ecfg = this.d.cfg.intelligence.editorial;
    const override = this.d.settings.get(item.guild_id).intelligence.publishThreshold;
    const bands =
      override !== undefined ? { ...ecfg.bands, topic: Math.max(override, ecfg.bands.archive) } : ecfg.bands;
    const ed = editorialScore(
      {
        sourceClass,
        verification,
        field,
        maturity,
        relevance: detail.relevance ?? 0,
        topics,
        title: item.title,
        text: item.abstract ?? '',
        firstReport: true,
        si: analysis?.method === 'si' ? analysis.significance : undefined,
      },
      ecfg.weights,
      bands,
    );
    return { ed, sourceClass, verification, field, maturity };
  }

  stageScore(item: ItemRow): StageOutcome {
    const detail = this.detail(item);
    const analysisMethod = parseJson<AnalysisRecord | null>(item.analysis, null)?.method;
    // Models unavailable for a potentially significant item: hold it and retry analysis later (2h, ×3)
    // rather than publishing an unanalysed story.
    if (analysisMethod === 'deterministic' && (detail.siPending ?? 0) > 0 && (detail.siPending ?? 0) <= 3) {
      this.d.repo.updateItem(item.id, { status: 'awaiting-analysis' });
      this.enqueue(item.guild_id, item.id, 'analyze', 2 * 3_600_000);
      return;
    }
    const { ed, sourceClass, verification, field, maturity } = this.editorialFor(item);
    this.db.run(
      `UPDATE ein_items SET score = ?, band = ?, source_class = ?, verification = ?, maturity = ?, maturity_field = ?,
         editorial = ?, score_detail = ?, updated_at = ? WHERE id = ?`,
      [
        ed.total,
        ed.band,
        sourceClass,
        verification,
        maturity,
        field,
        JSON.stringify(ed),
        JSON.stringify({ ...detail, label: BAND_LABEL[ed.band], caps: ed.gates, components: ed.dimensions }),
        this.clock(),
        item.id,
      ],
    );
    if (item.event_id)
      this.db.run('UPDATE ein_events SET best_score = MAX(COALESCE(best_score, 0), ?) WHERE id = ?', [
        ed.total,
        item.event_id,
      ]);
    if (
      (ed.needsReview || ed.total >= this.d.cfg.intelligence.thresholds.exceptionalReview) &&
      !detail.approved
    ) {
      this.d.repo.updateItem(item.id, { status: 'review' });
      const reviewId = this.reviews.add(
        item.guild_id,
        'intelligence',
        `item:${item.id}`,
        `EPOCH FLASH candidate (score ${ed.total}, ${verification}) needs curator verification: “${item.title.slice(0, 150)}”`,
        { itemId: item.id },
      );
      const ch = this.d.store.channelId(item.guild_id, 'intelligence-review');
      if (ch)
        void this.d.publisher
          .postReview(
            item.guild_id,
            ch,
            reviewId,
            { ...item, score: ed.total },
            `FLASH candidate: ${ed.rationale.join(' · ')}. Exceptional or medical claims require curator verification before publication.`,
          )
          .catch(() => undefined);
      return;
    }
    if (ed.band === 'reject') {
      this.d.repo.updateItem(item.id, {
        status: 'rejected',
        abstain_reason: ed.gates[0] ?? 'below editorial threshold',
      });
      return;
    }
    if (ed.band === 'archive') {
      this.d.repo.updateItem(item.id, {
        status: 'archived',
        abstain_reason: ed.gates[0] ?? 'archived (score below topic band)',
      });
      return;
    }
    return { next: 'route' };
  }

  stageRoute(item: ItemRow): StageOutcome {
    const detail = this.detail(item);
    const topics = parseJson<string[]>(item.topics, []);
    const resolved: string[] = [];
    for (const slug of topics) {
      const topic = this.d.repo.topic(item.guild_id, slug);
      for (const key of topic?.channels ?? []) {
        const id = /^\d{17,20}$/.test(key) ? key : this.d.store.channelId(item.guild_id, key);
        if (id && !resolved.includes(id)) {
          resolved.push(id);
          break; // first resolvable channel per topic
        }
      }
    }
    const canonical = resolved[0] ?? null;
    const crossrefs = this.d.settings.get(item.guild_id).intelligence.crossReference
      ? resolved.slice(1, 3)
      : [];
    const bt = this.d.store.channelId(item.guild_id, 'major-breakthroughs');
    const band = (item.band as Band | null | undefined) ?? null;
    const breakthrough =
      bt &&
      (band
        ? band === 'major' || band === 'flash'
        : qualifiesAsBreakthrough(
            item.score ?? 0,
            (item.evidence as Evidence) ?? 'unverified',
            this.credibility(item),
            this.d.cfg.intelligence.thresholds.breakthrough,
          ))
        ? bt
        : null;
    if (!canonical && !breakthrough) {
      this.d.repo.updateItem(item.id, {
        status: 'archived',
        abstain_reason: 'no destination channel provisioned for its topics',
      });
      return;
    }
    this.d.repo.updateItem(item.id, {
      score_detail: JSON.stringify({
        ...detail,
        routes: { canonical, crossrefs, breakthrough, flash: band === 'flash' },
      }),
    });
    return { next: 'publish' };
  }

  async stagePublish(item: ItemRow): Promise<StageOutcome> {
    const g = this.d.settings.get(item.guild_id);
    if (g.intelligence.paused) return { defer: 30 * 60_000 };
    const maxPerHour = g.intelligence.maxPostsPerHour ?? this.d.cfg.intelligence.maxPostsPerHour;
    const detail = this.detail(item);
    const routes = detail.routes;
    if (!routes) return { next: 'route' };
    const already = this.d.repo
      .publications(item.guild_id, item.id)
      .some((p) => p.kind === 'canonical' && p.message_id);
    if (!already && this.d.repo.publishedInLastHour(item.guild_id) >= maxPerHour)
      return { defer: 20 * 60_000 };
    if (!already) {
      const gate = this.rateGate(item, routes);
      if (gate === 'stale') {
        this.d.repo.updateItem(item.id, {
          status: 'archived',
          abstain_reason: 'stale — archived without announcement',
        });
        return;
      }
      if (typeof gate === 'number') return { defer: gate };
    }

    const analysis = parseJson<AnalysisRecord>(
      item.analysis,
      deterministicAnalysis(this.analysisInput(item, (item.evidence as Evidence) ?? 'unverified')),
    );
    const topics = parseJson<string[]>(item.topics, []);
    const mentionRoles = g.intelligence.breakthroughMentions ?? this.d.cfg.intelligence.breakthroughMentions;
    const ed = parseJson<Editorial | null>(item.editorial, null);
    const followUpEvent = (detail as ScoreDetail & { followUpOfEvent?: number }).followUpOfEvent;
    let followUpOf: { channelId: string; messageId: string } | null = null;
    if (followUpEvent) {
      const ev = this.events.event(followUpEvent);
      const orig = ev?.published_item_id
        ? this.d.repo
            .publications(item.guild_id, ev.published_item_id)
            .find((p) => p.kind === 'canonical' && p.message_id)
        : undefined;
      if (orig?.message_id) followUpOf = { channelId: orig.channel_id, messageId: orig.message_id };
    }
    const related = item.event_id
      ? this.events
          .links(item.event_id)
          .filter((l) => l.item_id !== item.id && l.relation === 'coverage')
          .slice(0, 4)
          .map((l) => ({ title: l.title, url: l.url, source: l.source_name, relation: l.relation }))
      : [];
    const ctx = {
      item,
      analysis,
      topics,
      scoreLabel: detail.label ?? '',
      breakthrough: false,
      mentionRoleIds: [] as string[],
      followUpOf,
      related,
      ...(ed && item.source_class
        ? {
            editorial: {
              sourceClass: item.source_class,
              verification: item.verification ?? 'unverified',
              maturity: item.maturity ?? null,
              field: item.maturity_field ?? 'science',
              dimensions: { ...ed.dimensions },
              total: ed.total,
              band: ed.band,
              gates: ed.gates,
            },
          }
        : {}),
    };

    const send = async (
      channelId: string,
      kind: 'canonical' | 'crossref' | 'breakthrough',
      fn: () => Promise<string>,
    ) => {
      const fresh = this.d.repo.reservePublication(item.guild_id, item.id, channelId, kind);
      if (!fresh) {
        if (!this.d.repo.publicationPending(item.guild_id, item.id, channelId, kind)) {
          return (
            this.d.repo
              .publications(item.guild_id, item.id)
              .find((p) => p.channel_id === channelId && p.kind === kind)?.message_id ?? null
          );
        }
        // Reserved but no message ID recorded: a previous attempt may have crashed after sending.
        const existing = await this.d.publisher.findExisting(item.guild_id, channelId, item.id);
        if (existing) {
          this.d.repo.setPublicationMessage(item.guild_id, item.id, channelId, kind, existing);
          return existing;
        }
      }
      const id = await fn();
      this.d.repo.setPublicationMessage(item.guild_id, item.id, channelId, kind, id);
      return id;
    };

    let canonical: { channelId: string; messageId: string } | null = null;
    if (routes.canonical) {
      const id = await send(routes.canonical, 'canonical', () =>
        this.d.publisher.announce(item.guild_id, routes.canonical!, ctx),
      );
      if (id) canonical = { channelId: routes.canonical, messageId: id };
    }
    if (routes.breakthrough && !followUpOf) {
      const roles = mentionRoles ? this.notificationRolesFor(item.guild_id, topics) : [];
      const posted = await send(routes.breakthrough, 'breakthrough', () =>
        this.d.publisher.announce(item.guild_id, routes.breakthrough!, {
          ...ctx,
          breakthrough: true,
          flash: !!routes.flash && this.flashAllowed(item.guild_id),
          mentionRoleIds: roles,
        }),
      );
      if (posted && this.onBreakthrough)
        await this.onBreakthrough(item.guild_id, { id: item.id, title: item.title, url: item.url }).catch(
          (err) => this.d.log.warn({ err, item: item.id }, 'breakthrough hook failed'),
        );
    }
    if (item.event_id) this.events.markPublished(item.event_id, item.id, item.score);
    if (canonical) {
      for (const ch of routes.crossrefs)
        await send(ch, 'crossref', () => this.d.publisher.crossReference(item.guild_id, ch, ctx, canonical));
    }
    return { next: 'archive' };
  }

  /** Posts in the last hour matching a filter (joins publications to items). */
  private postsLastHour(guildId: string, where: string, params: Array<string | number>): number {
    return (
      this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ein_publications p JOIN ein_items i ON i.id = p.item_id
         WHERE p.guild_id = ? AND p.message_id IS NOT NULL AND p.created_at >= ? AND ${where}`,
        [guildId, this.clock() - 3_600_000, ...params],
      )?.n ?? 0
    );
  }

  /**
   * Publication rate management (12/h hard cap is checked by the caller). Returns 'stale', a deferral
   * in ms, or null to publish now. FLASH items bypass ordinary pacing but have their own cooldown.
   */
  rateGate(item: ItemRow, routes: NonNullable<ScoreDetail['routes']>): 'stale' | number | null {
    const c = this.d.cfg.intelligence;
    const now = this.clock();
    if (routes.flash) return null;
    const age = now - (item.published_at ?? item.created_at);
    if (age > c.staleHours * 3_600_000) return 'stale';
    if (c.quietHours.enabled) {
      const until = quietUntil(now, c.quietHours.start, c.quietHours.end, c.briefingTimezone);
      if (until) return until - now;
    }
    if (this.postsLastHour(item.guild_id, "p.kind = 'canonical'", []) >= c.ordinaryPerHour)
      return 15 * 60_000;
    if (
      routes.canonical &&
      this.postsLastHour(item.guild_id, "p.kind = 'canonical' AND p.channel_id = ?", [routes.canonical]) >=
        c.perChannelPerHour
    )
      return 20 * 60_000;
    if (
      item.source_id &&
      this.postsLastHour(item.guild_id, "p.kind = 'canonical' AND i.source_id = ?", [item.source_id]) >=
        c.perSourcePerHour
    )
      return 20 * 60_000;
    // Priority queue: yield to a higher-scoring item that is also ready to publish.
    const better = this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ein_jobs j JOIN ein_items i ON i.id = j.item_id
       WHERE j.guild_id = ? AND j.stage = 'publish' AND j.status = 'queued' AND j.run_after <= ? AND i.id != ? AND COALESCE(i.score, 0) > ?`,
      [item.guild_id, now, item.id, item.score ?? 0],
    );
    if ((better?.n ?? 0) > 0) return 2 * 60_000;
    return null;
  }

  private flashAllowed(guildId: string): boolean {
    const hours = this.d.cfg.intelligence.flashCooldownHours;
    if (!hours) return true;
    const recent = this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ein_publications p JOIN ein_items i ON i.id = p.item_id
       WHERE p.guild_id = ? AND p.kind = 'breakthrough' AND i.band = 'flash' AND p.created_at >= ?`,
      [guildId, this.clock() - hours * 3_600_000],
    );
    return (recent?.n ?? 0) === 0;
  }

  private notificationRolesFor(guildId: string, topics: string[]): string[] {
    const keys = new Set<string>(['notify-research-updates']);
    if (
      topics.some((t) =>
        ['synthetic-intelligence', 'agi', 'asi', 'si-development', 'alignment', 'local-models'].includes(t),
      )
    )
      keys.add('notify-si-announcements');
    if (isMedical(topics)) keys.add('notify-longevity-updates');
    return [...keys].map((k) => this.d.store.roleId(guildId, k)).filter((x): x is string => !!x);
  }

  /** Staff decision on an exceptional-claim review. */
  approveReview(guildId: string, itemId: number): boolean {
    const item = this.d.repo.item(guildId, itemId);
    if (!item || item.status !== 'review') return false;
    this.d.repo.updateItem(itemId, {
      status: 'discovered',
      score_detail: JSON.stringify({ ...this.detail(item), approved: true }),
    });
    this.enqueue(guildId, itemId, 'route');
    return true;
  }

  rejectReview(guildId: string, itemId: number): boolean {
    const item = this.d.repo.item(guildId, itemId);
    if (!item || item.status !== 'review') return false;
    this.d.repo.updateItem(itemId, { status: 'rejected' });
    return true;
  }
}

/** If `now` falls inside quiet hours (HH:MM–HH:MM in `tz`), the epoch ms when they end; else null. */
export function quietUntil(now: number, start: string, end: string, tz: string): number | null {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const toMin = (s: string) => {
    const [a, b] = s.split(':').map(Number);
    return (a ?? 0) * 60 + (b ?? 0);
  };
  const cur = h * 60 + m;
  const s = toMin(start);
  const e = toMin(end);
  const inside = s <= e ? cur >= s && cur < e : cur >= s || cur < e;
  if (!inside) return null;
  const minutesLeft = (e - cur + 1440) % 1440 || 1440;
  return now + minutesLeft * 60_000;
}
