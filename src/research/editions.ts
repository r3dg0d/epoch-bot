import { RadarRepository } from '../radar/repository.js';
/**
 * EPOCH publications: The Daily Signal, State of Civilization, The Frontier Report, The Human Epoch.
 *
 * Editions are built from intelligence records (events and scored items), never from previous
 * briefing text alone. Stories are selected per canonical event, measured facts stay separate from
 * model synthesis, and every edition discloses its reporting window and coverage gaps — missing
 * incoming data is never presented as an absence of progress.
 */
import { z } from 'zod';
import type { Logger } from 'pino';
import { parseJson } from '../database/db.js';
import type { SiGateway } from '../intelligence/gateway.js';
import { BOUNDARY_RULES, wrapUntrusted } from '../intelligence/prompts.js';
import type { AnalysisRecord } from './analysis.js';
import { label, type Editorial } from './editorial.js';
import type { ItemRow, ResearchRepository } from './repository.js';
import { DEFAULT_TOPICS, FAMILY_LABELS, type TopicFamily } from './topics.js';

export type EditionKind = 'daily' | 'weekly' | 'monthly' | 'annual';

export const EDITION_TITLES: Record<EditionKind, string> = {
  daily: 'THE DAILY SIGNAL',
  weekly: 'STATE OF CIVILIZATION',
  monthly: 'THE FRONTIER REPORT',
  annual: 'THE HUMAN EPOCH',
};

// ── Time zones (DST-correct boundaries) ───────────────────────────────────────

export function zonedParts(ts: number, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ts))
      .filter((x) => x.type !== 'literal')
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
  return p;
}

/** UTC instant of a wall-clock time in `tz` (resolves DST by iterating on the offset). */
export function zonedTime(y: number, m: number, d: number, h: number, min: number, tz: string): number {
  let guess = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(guess, tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += Date.UTC(y, m - 1, d, h, min) - asUtc;
  }
  return guess;
}

/**
 * Reporting window. Daily/weekly: since the previous completed edition (bounded), ending now.
 * Monthly/annual: the previous calendar month/year in the briefing time zone.
 */
export function editionWindow(
  kind: EditionKind,
  now: number,
  tz: string,
  lastEnd?: number | null,
): { start: number; end: number } {
  const p = zonedParts(now, tz);
  if (kind === 'monthly') {
    const end = zonedTime(p.year, p.month, 1, 0, 0, tz);
    const pm = p.month === 1 ? { y: p.year - 1, m: 12 } : { y: p.year, m: p.month - 1 };
    return { start: zonedTime(pm.y, pm.m, 1, 0, 0, tz), end };
  }
  if (kind === 'annual')
    return { start: zonedTime(p.year - 1, 1, 1, 0, 0, tz), end: zonedTime(p.year, 1, 1, 0, 0, tz) };
  const days = kind === 'daily' ? 1 : 7;
  // Calendar-day lookback in local time (a DST day is 23 or 25 hours long, not 24).
  const back = zonedTime(p.year, p.month, p.day - days, p.hour, p.minute, tz);
  const maxBack = zonedTime(p.year, p.month, p.day - days * 3, p.hour, p.minute, tz);
  const start = lastEnd && lastEnd > maxBack && lastEnd < now ? lastEnd : back;
  return { start, end: now };
}

export function fmtDate(
  ts: number,
  tz: string,
  opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' },
) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(new Date(ts));
}

/** ISO week number of a date in `tz`. */
export function isoWeek(ts: number, tz: string): number {
  const p = zonedParts(ts, tz);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 864e5 + 1) / 7);
}

// ── Model ─────────────────────────────────────────────────────────────────────

export interface Story {
  itemId: number;
  eventId: number | null;
  title: string;
  url: string;
  source: string;
  summary: string;
  why: string | null;
  limitations: string[];
  keyFindings: string[];
  sourceClass: string;
  verification: string;
  maturity: string | null;
  score: number;
  band: string;
  family: TopicFamily;
  setback: boolean;
  identifiers: Record<string, string>;
  at: number;
}

export interface Edition {
  kind: EditionKind;
  edition: number;
  title: string;
  tz: string;
  periodStart: number;
  periodEnd: number;
  overview: string;
  overviewMethod: 'model' | 'extractive';
  top: Story | null;
  stories: Story[];
  emerging: Story[];
  sectors: Array<{ family: TopicFamily; label: string; stories: Story[] }>;
  setbacks: Story[];
  crossDisciplinary: Array<{ text: string; documented: boolean; ids: number[] }>;
  outlook: Array<{ text: string; confidence: 'low' | 'medium' | 'high' }>;
  watch: Array<{ title: string; url: string; date: number; status: 'scheduled' | 'tentative' }>;
  corrections: Array<{ title: string; kind: string; note: string }>;
  stats: {
    itemsConsidered: number;
    uniqueEvents: number;
    published: number;
    peerReviewed: number;
    clinicalTrials: number;
    regulatory: number;
    corrections: number;
    sourcesEnabled: number;
    sourcesFailing: string[];
  };
  radar?: ReturnType<RadarRepository['summaries']>;
  empty: boolean;
}

const familyOf = new Map(DEFAULT_TOPICS.map((t) => [t.slug, t.family]));
const SECTOR_ORDER: TopicFamily[] = [
  'si',
  'longevity',
  'biotech',
  'space',
  'robotics',
  'energy',
  'quantum',
  'neuro',
  'digital',
  'emerging',
  'economics',
  'philosophy',
];

const LIMITS: Record<EditionKind, { stories: number; perSector: number; emerging: number }> = {
  daily: { stories: 8, perSector: 3, emerging: 3 },
  weekly: { stories: 15, perSector: 3, emerging: 3 },
  monthly: { stories: 20, perSector: 4, emerging: 0 },
  annual: { stories: 24, perSector: 4, emerging: 0 },
};

const synthesisSchema = z.object({
  overview: z.string().min(40).max(1800),
  crossDisciplinary: z
    .array(
      z.object({
        text: z.string().max(400),
        ids: z.array(z.number()).min(2).max(4),
        documented: z.boolean(),
      }),
    )
    .max(4),
  outlook: z
    .array(z.object({ text: z.string().max(300), confidence: z.enum(['low', 'medium', 'high']) }))
    .max(5),
});

const toStory = (r: ItemRow): Story => {
  const a = parseJson<AnalysisRecord | null>(r.analysis, null);
  const ed = parseJson<Editorial | null>(r.editorial ?? null, null);
  return {
    itemId: r.id,
    eventId: r.event_id ?? null,
    title: r.title,
    url: r.url,
    source: r.source_name,
    summary: (a?.summary ?? r.summary ?? '').slice(0, 600),
    why: a?.whyItMatters ?? null,
    limitations: a?.limitations ?? [],
    keyFindings: a?.keyFindings ?? [],
    sourceClass: r.source_class ?? 'journalism',
    verification: r.verification ?? 'unverified',
    maturity: r.maturity ?? null,
    score: r.score ?? 0,
    band: r.band ?? 'archive',
    family: familyOf.get(parseJson<string[]>(r.topics, [])[0] ?? '') ?? 'emerging',
    setback: !!ed?.setback,
    identifiers: parseJson<Record<string, string>>(r.identifiers, {}),
    at: r.published_at ?? r.created_at,
  };
};

export class Editions {
  constructor(
    private readonly repo: ResearchRepository,
    private readonly gateway: SiGateway | null,
    private readonly log: Logger,
    private readonly tz: string,
  ) {}

  private get db() {
    return this.repo.db;
  }

  lastEnd(guildId: string, kind: EditionKind): number | null {
    return (
      this.db.get<{ e: number }>(
        'SELECT period_end AS e FROM ein_reports WHERE guild_id = ? AND kind = ? AND message_id IS NOT NULL ORDER BY period_end DESC LIMIT 1',
        [guildId, kind],
      )?.e ?? null
    );
  }

  nextEditionNumber(guildId: string, kind: EditionKind): number {
    return (
      (this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM ein_reports WHERE guild_id = ? AND kind = ? AND message_id IS NOT NULL',
        [guildId, kind],
      )?.n ?? 0) + 1
    );
  }

  /** Events featured in the previous daily edition (no repeats without a material update). */
  private previouslyFeatured(guildId: string, kind: EditionKind): Set<number> {
    if (kind !== 'daily') return new Set();
    const row = this.db.get<{ content: string }>(
      "SELECT content FROM ein_reports WHERE guild_id = ? AND kind = 'daily' AND message_id IS NOT NULL ORDER BY period_end DESC LIMIT 1",
      [guildId],
    );
    const prev = parseJson<Partial<Edition> | null>(row?.content, null);
    const ids = [prev?.top, ...(prev?.stories ?? [])].flatMap((s) => (s?.eventId ? [s.eventId] : []));
    return new Set(ids);
  }

  async build(guildId: string, kind: EditionKind, now = Date.now()): Promise<Edition> {
    const { start, end } = editionWindow(
      kind,
      now,
      this.tz,
      kind === 'daily' || kind === 'weekly' ? this.lastEnd(guildId, kind) : null,
    );
    const lim = LIMITS[kind];
    const rows = this.db.all<ItemRow>(
      `SELECT * FROM ein_items WHERE guild_id = ? AND band IS NOT NULL AND created_at >= ? AND created_at < ?
         AND status NOT IN ('rejected','duplicate','irrelevant') ORDER BY score DESC LIMIT 2000`,
      [guildId, start, end],
    );
    // One story per canonical event: the best-scored report represents it.
    const seen = new Set<number>();
    const featured = this.previouslyFeatured(guildId, kind);
    const best: Story[] = [];
    for (const r of rows) {
      const key = r.event_id ?? -r.id;
      if (seen.has(key)) continue;
      seen.add(key);
      const s = toStory(r);
      if (
        s.eventId &&
        featured.has(s.eventId) &&
        !parseJson<{ followUpOfEvent?: number }>(r.score_detail, {}).followUpOfEvent
      )
        continue;
      best.push(s);
    }
    const qualifying = best.filter(
      (s) => ['topic', 'daily', 'major', 'flash'].includes(s.band) && s.verification !== 'retracted',
    );
    // Diversity: cap stories per sector.
    const perFam = new Map<TopicFamily, number>();
    const stories: Story[] = [];
    for (const s of qualifying) {
      const n = perFam.get(s.family) ?? 0;
      if (n >= lim.perSector || stories.length >= lim.stories + 1) continue;
      perFam.set(s.family, n + 1);
      stories.push(s);
    }
    const top = stories.shift() ?? null;
    const emerging = lim.emerging
      ? best
          .filter(
            (s) =>
              s.band === 'archive' &&
              ['preprint', 'social', 'journalism', 'expert-commentary'].includes(s.sourceClass) &&
              s.score >= 45,
          )
          .slice(0, lim.emerging)
      : [];
    const all = top ? [top, ...stories] : stories;
    const sectors = SECTOR_ORDER.map((f) => ({
      family: f,
      label: FAMILY_LABELS[f],
      stories: all.filter((s) => s.family === f),
    })).filter((x) => x.stories.length);
    const setbacks = best.filter((s) => s.setback && s.band !== 'reject').slice(0, 5);
    const corrections = this.db
      .all<{ title: string; kind: string; note: string }>(
        `SELECT i.title, c.kind, c.note FROM ein_corrections c JOIN ein_items i ON i.id = c.item_id
         WHERE c.guild_id = ? AND c.created_at >= ? AND c.created_at < ? ORDER BY c.created_at DESC LIMIT 10`,
        [guildId, start, end],
      )
      .map((c) => ({ ...c, note: c.note.slice(0, 200) }));
    const count = (sql: string) => this.db.get<{ n: number }>(sql, [guildId, start, end])?.n ?? 0;
    const sources = this.db.all<{ name: string; enabled: number; consecutive_failures: number }>(
      'SELECT name, enabled, consecutive_failures FROM ein_sources WHERE guild_id = ?',
      [guildId],
    );
    const stats = {
      itemsConsidered: count(
        'SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND created_at >= ? AND created_at < ?',
      ),
      uniqueEvents: count(
        'SELECT COUNT(*) AS n FROM ein_events WHERE guild_id = ? AND first_seen >= ? AND first_seen < ?',
      ),
      published: count(
        'SELECT COUNT(DISTINCT item_id) AS n FROM ein_publications WHERE guild_id = ? AND message_id IS NOT NULL AND created_at >= ? AND created_at < ?',
      ),
      peerReviewed: count(
        "SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND source_class = 'peer-reviewed' AND band IN ('topic','daily','major','flash') AND created_at >= ? AND created_at < ?",
      ),
      clinicalTrials: count(
        "SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND source_class = 'trial-registry' AND band IN ('topic','daily','major','flash') AND created_at >= ? AND created_at < ?",
      ),
      regulatory: count(
        "SELECT COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND source_class = 'regulatory' AND band IN ('topic','daily','major','flash') AND created_at >= ? AND created_at < ?",
      ),
      corrections: corrections.length,
      sourcesEnabled: sources.filter((s) => s.enabled).length,
      sourcesFailing: sources.filter((s) => s.enabled && s.consecutive_failures > 0).map((s) => s.name),
    };
    const watch = this.watchlist(guildId, now);
    const radar = new RadarRepository(this.db);
    const includeRadar = kind !== 'annual' && radar.guild(guildId)?.enabled;
    const radarItems = includeRadar ? radar.summaries(guildId, start, end).slice(0, 8) : undefined;
    const edition: Edition = {
      kind,
      edition: this.nextEditionNumber(guildId, kind),
      title: EDITION_TITLES[kind],
      tz: this.tz,
      periodStart: start,
      periodEnd: end,
      overview: '',
      overviewMethod: 'extractive',
      top,
      stories,
      emerging,
      sectors,
      setbacks,
      crossDisciplinary: [],
      outlook: [],
      watch,
      corrections,
      stats,
      radar: radarItems,
      empty: !top && !radarItems?.length,
    };
    edition.overview = extractiveOverview(edition);
    if (edition.top && this.gateway?.available) await this.synthesise(guildId, edition);
    return edition;
  }

  /** Scheduled milestones from registries (trial completion dates) — clearly marked as scheduled. */
  private watchlist(guildId: string, now: number): Edition['watch'] {
    return this.db
      .all<{ title: string; url: string; score_detail: string }>(
        "SELECT title, url, score_detail FROM ein_items WHERE guild_id = ? AND source_type = 'clinical-trial' AND band IS NOT NULL ORDER BY id DESC LIMIT 300",
        [guildId],
      )
      .map((r) => ({
        title: r.title,
        url: r.url,
        date: Number(
          parseJson<{ extra?: { completionDate?: number } }>(r.score_detail, {}).extra?.completionDate,
        ),
        status: 'scheduled' as const,
      }))
      .filter((w) => Number.isFinite(w.date) && w.date > now && w.date < now + 120 * 864e5)
      .sort((a, b) => a.date - b.date)
      .slice(0, 5);
  }

  /**
   * Model synthesis, grounded in the selected records only. Hierarchical for monthly/annual editions:
   * the model sees the top stories plus the overviews of the period's earlier editions, never the raw archive.
   */
  private async synthesise(guildId: string, e: Edition): Promise<void> {
    const records = [e.top!, ...e.stories].map((s) => ({
      id: s.itemId,
      sector: FAMILY_LABELS[s.family],
      title: s.title,
      summary: s.summary.slice(0, 300),
      evidence: `${label(s.sourceClass)}; ${label(s.verification)}; ${label(s.maturity)}`,
      setback: s.setback,
    }));
    const prior =
      e.kind === 'monthly' || e.kind === 'annual'
        ? this.db
            .all<{ content: string }>(
              'SELECT content FROM ein_reports WHERE guild_id = ? AND kind = ? AND period_start >= ? AND period_end <= ? ORDER BY period_start LIMIT 12',
              [guildId, e.kind === 'monthly' ? 'weekly' : 'monthly', e.periodStart, e.periodEnd],
            )
            .map((r) => parseJson<{ overview?: string }>(r.content, {}).overview ?? '')
            .filter(Boolean)
        : [];
    const length =
      e.kind === 'daily'
        ? 'two to three sentences'
        : e.kind === 'weekly'
          ? 'one paragraph of four to six sentences'
          : 'two short paragraphs';
    try {
      const res = await this.gateway!.complete(
        'briefing',
        guildId,
        null,
        {
          system:
            `You write the executive overview of "${e.title}", a ${e.kind} intelligence briefing on science and technology. ` +
            `Write ${length}. Use ONLY the supplied records; never add facts, numbers, names or links that are not in them. ` +
            'State evidence levels honestly (a preprint is not peer-reviewed; animal results are not human results). No hype, no "this changes everything". ' +
            'crossDisciplinary: connections between records from DIFFERENT sectors, each citing the record ids it connects; set documented=true only if a record itself states the connection, otherwise it is your analytical hypothesis. ' +
            (e.kind === 'annual'
              ? 'outlook: forecasts for the coming year, each with a confidence level; never present speculative technologies as inevitable. '
              : 'outlook: []. ') +
            BOUNDARY_RULES,
          messages: [
            {
              role: 'user',
              content: `${wrapUntrusted('intelligence-records', JSON.stringify(records)).block}${prior.length ? `\n${wrapUntrusted('earlier-editions', JSON.stringify(prior)).block}` : ''}`,
            },
          ],
          maxTokens: e.kind === 'daily' ? 600 : 1400,
          schema: synthesisSchema,
        },
        { cache: true },
      );
      const out = res.parsed as z.infer<typeof synthesisSchema>;
      const ids = new Set(records.map((r) => r.id));
      const famOf = new Map([e.top!, ...e.stories].map((s) => [s.itemId, s.family]));
      e.overview = out.overview;
      e.overviewMethod = 'model';
      // Accept only connections that cite real records from at least two different sectors.
      e.crossDisciplinary =
        e.kind === 'daily'
          ? []
          : out.crossDisciplinary.filter(
              (c) => c.ids.every((id) => ids.has(id)) && new Set(c.ids.map((id) => famOf.get(id))).size >= 2,
            );
      e.outlook = e.kind === 'annual' ? out.outlook : [];
    } catch (err) {
      this.log.info(
        { err: (err as Error).message, kind: e.kind },
        'edition synthesis unavailable — extractive overview',
      );
    }
  }
}

/** Deterministic overview used when no model is available (clearly labelled as such when rendered). */
export function extractiveOverview(e: Edition): string {
  if (!e.top && e.radar?.length) return 'This edition contains moderator-approved EPOCH Radar observations.';
  if (!e.top) return 'No developments met EPOCH’s publication standards in this period.';
  const n = (e.top ? 1 : 0) + e.stories.length;
  const sectors = e.sectors.map((s) => s.label.toLowerCase()).slice(0, 4);
  return `${n} development${n === 1 ? '' : 's'} met EPOCH’s publication standards${sectors.length ? `, across ${sectors.join(', ')}` : ''}. The highest-priority item: “${e.top.title}” (${label(e.top.sourceClass).toLowerCase()}, ${label(e.top.verification).toLowerCase()}).`;
}
