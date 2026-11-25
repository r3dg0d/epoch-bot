import type { Logger } from 'pino';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { AppConfig } from '../configuration/schema.js';
import { parseJson } from '../database/db.js';
import { BudgetExceededError, type SiGateway } from '../intelligence/gateway.js';
import { ProviderError } from '../intelligence/providers/types.js';
import { ReviewQueue } from '../moderation/reviewQueue.js';
import type { ResourceStore } from '../provisioning/store.js';
import type { FetchOptions, FetchResult } from '../security/net.js';
import { deterministicAnalysis, siAnalysis, type AnalysisInput, type AnalysisRecord } from './analysis.js';
import { classify, relevanceScore } from './classify.js';
import { correctionNotice, dedupKeys, findNearDuplicate } from './dedup.js';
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
  clock?: () => number;
}

interface ScoreDetail {
  label: string;
  components: Record<string, number>;
  caps: string[];
  relevance: number;
  medicalStage: MedicalStage | null;
  approved?: boolean;
  routes?: { canonical: string | null; crossrefs: string[]; breakthrough: string | null };
  hits?: Record<string, string[]>;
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
  private readonly clock: () => number;

  constructor(private readonly d: PipelineDeps) {
    this.reviews = new ReviewQueue(d.repo.db);
    this.clock = d.clock ?? Date.now;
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
      const notice = correctionNotice(title) ?? (raw.extra?.retracted === true ? 'retraction' : null);
      const near = notice ? null : findNearDuplicate(title, recent);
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
      if (near) {
        duplicates++;
        continue;
      }
      if (notice) {
        this.flagCorrectionTarget(guildId, res.lastInsertRowid, title, doi, notice);
        continue;
      }
      recent.unshift({ id: res.lastInsertRowid, title });
      this.enqueue(guildId, res.lastInsertRowid, 'classify');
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

  async runReady(limit = 10): Promise<number> {
    const t = this.clock();
    const jobs = this.db.all<{
      id: number;
      guild_id: string;
      item_id: number;
      stage: Stage;
      attempts: number;
    }>(
      "SELECT id, guild_id, item_id, stage, attempts FROM ein_jobs WHERE status = 'queued' AND run_after <= ? ORDER BY run_after, id LIMIT ?",
      [t, limit],
    );
    let ran = 0;
    for (const job of jobs) {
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
        this.db.run("UPDATE ein_jobs SET status = 'done', locked_at = NULL, updated_at = ? WHERE id = ?", [
          this.clock(),
          job.id,
        ]);
        if (out?.next) this.enqueue(job.guild_id, job.item_id, out.next);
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
      case 'archive':
        this.d.repo.updateItem(item.id, { status: 'published' });
        return;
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
      // Cost ladder: strong model only when the deterministic pre-score suggests it is warranted.
      const purpose =
        prelim.score >= this.d.cfg.intelligence.deepAnalysisMinScore ? 'analysis' : 'classification';
      try {
        analysis = await siAnalysis(gw, item.guild_id, input, purpose);
      } catch (err) {
        if (err instanceof BudgetExceededError) {
          this.d.log.info({ item: item.id }, 'budget exhausted — using deterministic analysis');
        } else if (err instanceof ProviderError && err.retryable) {
          const attempts =
            this.db.get<{ attempts: number }>(
              "SELECT attempts FROM ein_jobs WHERE item_id = ? AND stage = 'analyze'",
              [item.id],
            )?.attempts ?? 0;
          if (attempts < 2) throw err; // retry later; fall back to deterministic after repeated outages
        } else {
          this.d.log.warn(
            { item: item.id, err: (err as Error).message },
            'SI analysis rejected — deterministic fallback',
          );
        }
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

  stageScore(item: ItemRow): StageOutcome {
    const analysis = parseJson<AnalysisRecord | null>(item.analysis, null);
    const detail = this.detail(item);
    const topics = parseJson<string[]>(item.topics, []);
    const t = this.d.cfg.intelligence.thresholds;
    const threshold = this.d.settings.get(item.guild_id).intelligence.publishThreshold ?? t.publish;
    const result = scoreItem(
      {
        relevance: detail.relevance ?? 0,
        credibility: this.credibility(item),
        evidence: (item.evidence as Evidence) ?? 'unverified',
        medicalStage: detail.medicalStage ?? null,
        medical: isMedical(topics),
        ageHours: this.ageHours(item),
        duplicates: this.duplicates(item),
        si: analysis?.method === 'si' ? analysis.significance : undefined,
      },
      t,
    );
    this.d.repo.updateItem(item.id, {
      score: result.score,
      score_detail: JSON.stringify({
        ...detail,
        label: result.label,
        components: result.components,
        caps: result.caps,
      }),
    });
    if (result.needsReview && !detail.approved) {
      this.d.repo.updateItem(item.id, { status: 'review' });
      const reviewId = this.reviews.add(
        item.guild_id,
        'intelligence',
        `item:${item.id}`,
        `Exceptional claim (score ${result.score}) needs verification: “${item.title.slice(0, 150)}”`,
        { itemId: item.id },
      );
      const ch = this.d.store.channelId(item.guild_id, 'intelligence-review');
      if (ch)
        void this.d.publisher
          .postReview(
            item.guild_id,
            ch,
            reviewId,
            item,
            `Score ${result.score} ≥ ${t.exceptionalReview}: exceptional claims require staff verification before publication.`,
          )
          .catch(() => undefined);
      return;
    }
    if (result.score < threshold) {
      this.d.repo.updateItem(item.id, { status: 'archived' });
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
    const breakthrough =
      bt &&
      qualifiesAsBreakthrough(
        item.score ?? 0,
        (item.evidence as Evidence) ?? 'unverified',
        this.credibility(item),
        this.d.cfg.intelligence.thresholds.breakthrough,
      )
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
      score_detail: JSON.stringify({ ...detail, routes: { canonical, crossrefs, breakthrough } }),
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

    const analysis = parseJson<AnalysisRecord>(
      item.analysis,
      deterministicAnalysis(this.analysisInput(item, (item.evidence as Evidence) ?? 'unverified')),
    );
    const topics = parseJson<string[]>(item.topics, []);
    const mentionRoles = g.intelligence.breakthroughMentions ?? this.d.cfg.intelligence.breakthroughMentions;
    const ctx = {
      item,
      analysis,
      topics,
      scoreLabel: detail.label ?? '',
      breakthrough: false,
      mentionRoleIds: [] as string[],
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
    if (routes.breakthrough) {
      const roles = mentionRoles ? this.notificationRolesFor(item.guild_id, topics) : [];
      await send(routes.breakthrough, 'breakthrough', () =>
        this.d.publisher.announce(item.guild_id, routes.breakthrough!, {
          ...ctx,
          breakthrough: true,
          mentionRoleIds: roles,
        }),
      );
    }
    if (canonical) {
      for (const ch of routes.crossrefs)
        await send(ch, 'crossref', () => this.d.publisher.crossReference(item.guild_id, ch, ctx, canonical));
    }
    return { next: 'archive' };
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
