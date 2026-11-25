import { z } from 'zod';
import type { Logger } from 'pino';
import { parseJson } from '../database/db.js';
import type { SiGateway } from '../intelligence/gateway.js';
import { BOUNDARY_RULES, wrapUntrusted } from '../intelligence/prompts.js';
import type { ResourceStore } from '../provisioning/store.js';
import { EVIDENCE_LABELS, type Evidence } from './evidence.js';
import type { Publisher } from './publisher.js';
import type { ItemRow, ResearchRepository } from './repository.js';
import { DEFAULT_TOPICS, FAMILY_LABELS, type TopicFamily } from './topics.js';

export type ReportKind = 'daily' | 'weekly' | 'monthly';

export interface ReportEntry {
  id: number;
  title: string;
  url: string;
  score: number;
  evidence: string;
  summary: string;
}

export interface Report {
  kind: ReportKind;
  title: string;
  periodStart: number;
  periodEnd: number;
  /** Measured: what actually appeared in the archive during the period. */
  highlights: ReportEntry[];
  sections: Array<{ family: TopicFamily; label: string; entries: ReportEntry[] }>;
  readingList: ReportEntry[];
  upcoming: Array<{ title: string; url: string; date: number }>;
  limitations: ReportEntry[];
  /** SI-written synthesis; clearly labelled and optional. */
  overview: string | null;
  trends: string[];
  stats: { considered: number; published: number; corrections: number };
  empty: boolean;
}

const familyOf = new Map(DEFAULT_TOPICS.map((t) => [t.slug, t.family]));
const TITLES: Record<ReportKind, string> = {
  daily: 'DAILY INTELLIGENCE BRIEFING',
  weekly: 'THE NEXT EPOCH — STATE OF CIVILIZATION',
  monthly: 'MONTHLY TECHNOLOGICAL PROGRESS REPORT',
};

const entry = (r: ItemRow): ReportEntry => ({
  id: r.id,
  title: r.title,
  url: r.url,
  score: r.score ?? 0,
  evidence: EVIDENCE_LABELS[(r.evidence as Evidence) ?? 'unverified'] ?? 'Unclassified',
  summary: (r.summary ?? '').slice(0, 280),
});

const synthesisSchema = z.object({
  overview: z.string().max(1200),
  trends: z.array(z.string().max(240)).max(5),
});

export function periodFor(kind: ReportKind, now: number): { start: number; end: number } {
  const d = new Date(now);
  if (kind === 'daily') {
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours());
    return { start: end - 864e5, end };
  }
  if (kind === 'weekly') {
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return { start: end - 7 * 864e5, end };
  }
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  return { start: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1), end };
}

/**
 * Builds briefings strictly from the archive. If nothing met the publication threshold, the report
 * says so — developments are never manufactured to fill space. Measured items and SI-written
 * synthesis (trends/forecast language) are kept in separate, labelled sections.
 */
export class Briefings {
  constructor(
    private readonly repo: ResearchRepository,
    private readonly gateway: SiGateway | null,
    private readonly publisher: Publisher,
    private readonly store: ResourceStore,
    private readonly log: Logger,
    private readonly publishThreshold: () => number,
  ) {}

  async build(guildId: string, kind: ReportKind, now = Date.now()): Promise<Report> {
    const { start, end } = periodFor(kind, now);
    const items = this.repo.between(guildId, start, end, this.publishThreshold());
    const considered =
      this.repo.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND created_at >= ? AND created_at < ?',
        [guildId, start, end],
      )?.n ?? 0;
    const corrections =
      this.repo.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM ein_corrections WHERE guild_id = ? AND created_at >= ? AND created_at < ?',
        [guildId, start, end],
      )?.n ?? 0;
    const perSection = kind === 'daily' ? 3 : 5;
    const sectionsMap = new Map<TopicFamily, ReportEntry[]>();
    for (const it of items) {
      const fam = familyOf.get(parseJson<string[]>(it.topics, [])[0] ?? '') ?? 'emerging';
      const list = sectionsMap.get(fam) ?? [];
      if (list.length < perSection) list.push(entry(it));
      sectionsMap.set(fam, list);
    }
    const order: TopicFamily[] = [
      'si',
      'longevity',
      'space',
      'robotics',
      'neuro',
      'digital',
      'biotech',
      'quantum',
      'energy',
      'emerging',
      'economics',
      'philosophy',
    ];
    const upcomingRows = this.repo.db.all<{ title: string; url: string; score_detail: string }>(
      "SELECT title, url, score_detail FROM ein_items WHERE guild_id = ? AND source_type = 'clinical-trial' AND status IN ('published','archived') ORDER BY id DESC LIMIT 200",
      [guildId],
    );
    const upcoming = upcomingRows
      .map((r) => ({
        title: r.title,
        url: r.url,
        date: Number(
          parseJson<{ extra?: { completionDate?: number } }>(r.score_detail, {}).extra?.completionDate,
        ),
      }))
      .filter((u) => Number.isFinite(u.date) && u.date > now && u.date < now + 180 * 864e5)
      .sort((a, b) => a.date - b.date)
      .slice(0, 5);
    const report: Report = {
      kind,
      title: TITLES[kind],
      periodStart: start,
      periodEnd: end,
      highlights: items.slice(0, kind === 'daily' ? 5 : 8).map(entry),
      sections: order
        .filter((f) => sectionsMap.has(f))
        .map((f) => ({ family: f, label: FAMILY_LABELS[f], entries: sectionsMap.get(f)! })),
      readingList: items
        .filter((i) => i.source_type === 'journal' || i.source_type === 'preprint')
        .slice(0, 5)
        .map(entry),
      upcoming,
      limitations: items
        .filter((i) => i.flagged)
        .slice(0, 5)
        .map(entry),
      overview: null,
      trends: [],
      stats: { considered, published: items.length, corrections },
      empty: items.length === 0,
    };
    if (!report.empty && kind !== 'daily' && this.gateway?.available) {
      try {
        const digest = items.slice(0, 30).map((i) => ({
          title: i.title,
          evidence: i.evidence,
          score: i.score,
          summary: (i.summary ?? '').slice(0, 300),
        }));
        const res = await this.gateway.complete('briefing', guildId, null, {
          system: `You write the synthesis paragraph of a ${kind} science and technology report. Use only the supplied items. Separate what was measured from any forecast; prefix every forward-looking sentence with "Forecast:". Do not exaggerate. ${BOUNDARY_RULES}`,
          messages: [
            {
              role: 'user',
              content: `Return JSON {"overview": string, "trends": string[]}.\n\n${wrapUntrusted('archive', JSON.stringify(digest)).block}`,
            },
          ],
          maxTokens: 900,
          schema: synthesisSchema,
          effort: 'low',
        });
        report.overview = res.parsed!.overview;
        report.trends = res.parsed!.trends;
      } catch (err) {
        this.log.info(
          { err: (err as Error).message },
          'briefing synthesis unavailable — publishing measured sections only',
        );
      }
    }
    return report;
  }

  /** Idempotent per period: a second call for the same period returns the stored report and does not repost. */
  async publish(
    guildId: string,
    kind: ReportKind,
    now = Date.now(),
    force = false,
  ): Promise<{ report: Report; messageId: string | null; reused: boolean }> {
    const { start } = periodFor(kind, now);
    const existing = this.repo.db.get<{ content: string; message_id: string | null }>(
      'SELECT content, message_id FROM ein_reports WHERE guild_id = ? AND kind = ? AND period_start = ?',
      [guildId, kind, start],
    );
    if (existing?.message_id && !force)
      return { report: JSON.parse(existing.content) as Report, messageId: existing.message_id, reused: true };
    const report =
      existing && !force ? (JSON.parse(existing.content) as Report) : await this.build(guildId, kind, now);
    this.repo.db.run(
      `INSERT INTO ein_reports (guild_id, kind, period_start, period_end, content, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, kind, period_start) DO UPDATE SET content = excluded.content`,
      [guildId, kind, report.periodStart, report.periodEnd, JSON.stringify(report), Date.now()],
    );
    const ch = this.store.channelId(guildId, 'daily-intelligence');
    if (!ch) return { report, messageId: null, reused: false };
    const messageId = await this.publisher.postReport(guildId, ch, kind, report);
    this.repo.db.run(
      'UPDATE ein_reports SET message_id = ? WHERE guild_id = ? AND kind = ? AND period_start = ?',
      [messageId, guildId, kind, report.periodStart],
    );
    return { report, messageId, reused: false };
  }

  history(guildId: string, kind?: ReportKind, limit = 10) {
    return this.repo.db.all<{
      id: number;
      kind: string;
      period_start: number;
      period_end: number;
      message_id: string | null;
    }>(
      `SELECT id, kind, period_start, period_end, message_id FROM ein_reports WHERE guild_id = ? ${kind ? 'AND kind = ?' : ''} ORDER BY period_start DESC LIMIT ?`,
      kind ? [guildId, kind, limit] : [guildId, limit],
    );
  }
}
