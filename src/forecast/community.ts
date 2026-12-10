import { validateUrl } from '../community/socials.js';
import type { Database } from '../database/db.js';
import { researchTerms, sharedResearchTerms } from '../research/related.js';
import type { ItemRow } from '../research/repository.js';
import { MIN_RESOLVED_FOR_RANK, median } from './scoring.js';
import type { ForecastService, Question } from './service.js';

const DAY = 86_400_000;
const AUTO_VERIFIED = new Set(['primary-located', 'source-grounded', 'corroborated', 'replicated']);
const AUTO_SOURCES = new Set([
  'official-announcement',
  'peer-reviewed',
  'regulatory',
  'technical-report',
  'trial-registry',
]);
const AUTO_COMMON = researchTerms(
  'documented publication official available criteria source registry manufacturer report evidence public confirms yes',
);

/** "2030-01-01" or "2030-01-01 18:00" → epoch ms (UTC). */
export function parseCloseDate(raw: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(raw.trim());
  if (!m) return null;
  if (Number(m[4] ?? 0) > 23 || Number(m[5] ?? 0) > 59) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 23), Number(m[5] ?? 59));
  const d = new Date(t);
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? t : null;
}

export interface ForecastEvidence {
  id: number;
  question_id: number;
  item_id: number;
  title: string;
  url: string;
  label: string | null;
  verification: string | null;
  flagged: string | null;
  rationale: string;
  added_by: string | null;
  automatic: number;
  attached_at: number;
  attempts: number;
  thread_id: string | null;
  guild_id: string;
}

export interface ProposalInput {
  title: string;
  criteria: string;
  source: string;
  closeAt: number;
  tracker: string | null;
}

export interface ForecastProposal {
  id: number;
  guild_id: string;
  proposed_by: string | null;
  title: string;
  criteria: string;
  source: string;
  close_at: number;
  tracker_slug: string | null;
  version: number;
  status: 'pending' | 'approved' | 'declined';
  question_id: number | null;
  review_channel_id: string | null;
  review_message_id: string | null;
}

export interface ResolutionInboxEntry extends Question {
  newer_evidence: number;
  x_leads: number;
}

const EVIDENCE_SELECT = `SELECT e.*, q.guild_id, q.thread_id, i.title, i.url, i.flagged,
  COALESCE(i.source_class, i.evidence) AS label, i.verification
  FROM forecast_evidence e JOIN forecast_questions q ON q.id = e.question_id
  JOIN ein_items i ON i.id = e.item_id AND i.guild_id = q.guild_id`;

export class ForecastCommunity {
  constructor(
    private readonly db: Database,
    private readonly forecasts: ForecastService,
    private readonly clock: () => number = Date.now,
  ) {}

  attachEvidence(
    guild: string,
    question: number,
    item: number,
    rationale: string,
    actor: string | null,
  ): boolean {
    const note = rationale.trim();
    if (note.length < 10 || note.length > 360)
      throw new Error('Explain how the source bears on the criteria in 10–360 characters.');
    const now = this.clock();
    return this.db.tx(() => {
      const n = this.db.run(
        `INSERT OR IGNORE INTO forecast_evidence (question_id, item_id, rationale, added_by, attached_at, next_send_at, automatic)
         SELECT q.id, i.id, ?, ?, ?, ?, ? FROM forecast_questions q
         JOIN ein_items i ON i.id = ? AND i.guild_id = q.guild_id
         WHERE q.guild_id = ? AND q.id = ?
         AND ((q.status = 'open' AND q.close_at > ?)
           OR (? IS NOT NULL AND q.status IN ('open', 'closed') AND q.close_at <= ?))
         AND i.status IN ('published', 'archived') AND i.duplicate_of IS NULL
         AND COALESCE(i.flagged, '') NOT IN ('retraction','retracted') AND COALESCE(i.verification,'') != 'retracted'`,
        [note, actor, now, now, actor === null, item, guild, question, now, actor, now],
      ).changes;
      if (!n) return false;
      this.db.run(
        `UPDATE forecast_questions SET card_revision = card_revision + 1, card_retry_at = 0,
           card_pending_since = COALESCE(card_pending_since, ?) WHERE id = ?`,
        [now, question],
      );
      return true;
    });
  }

  /** A same-tracker match needs specific terms beyond the tracker name. The note reports the match, never an outcome. */
  onResearchPublished(item: ItemRow): void {
    if (
      !AUTO_VERIFIED.has(item.verification ?? '') ||
      !AUTO_SOURCES.has(item.source_class ?? '') ||
      item.flagged
    )
      return;
    if (
      !this.db.get(
        `SELECT 1 FROM ein_publications WHERE guild_id = ? AND item_id = ?
      AND kind IN ('canonical', 'breakthrough') AND message_id IS NOT NULL`,
        [item.guild_id, item.id],
      )
    )
      return;
    const now = this.clock();
    const titleTerms = researchTerms(item.title);
    const candidates = this.db.all<Question & { tracker_name: string }>(
      `SELECT q.*, t.name AS tracker_name FROM forecast_questions q
       JOIN ein_trackers t ON t.guild_id = q.guild_id AND t.slug = q.tracker_slug
       JOIN ein_tracker_milestones m ON m.tracker_id = t.id AND m.item_id = ?
       WHERE q.guild_id = ? AND q.status = 'open' AND q.close_at > ?
       AND NOT EXISTS (SELECT 1 FROM forecast_evidence e WHERE e.question_id = q.id
         AND e.automatic = 1 AND e.attached_at > ?)
       ORDER BY q.close_at, q.id LIMIT 25`,
      [item.id, item.guild_id, now, now - DAY],
    );
    let posted = 0;
    for (const q of candidates) {
      const generic = researchTerms(q.tracker_name);
      const terms = sharedResearchTerms(titleTerms, researchTerms(q.criteria)).filter(
        (term) => !generic.has(term) && !AUTO_COMMON.has(term),
      );
      if (terms.length < 2) continue;
      if (
        this.attachEvidence(
          item.guild_id,
          q.id,
          item.id,
          `This source matches the forecast’s tracker and these resolution criteria terms: ${terms.slice(0, 4).join(', ')}. Check the primary source against the full criteria.`,
          null,
        )
      )
        posted++;
      if (posted === 3) break;
    }
  }

  resolutionInbox(guild: string, limit: number, offset: number) {
    return this.db.all<ResolutionInboxEntry>(
      `SELECT q.*, (
         SELECT COUNT(*) FROM forecast_evidence e JOIN ein_items i
           ON i.id = e.item_id AND i.guild_id = q.guild_id
         WHERE e.question_id = q.id AND e.attached_at >= q.close_at
       ) AS newer_evidence, (
         SELECT COUNT(*) FROM forecast_x_leads x WHERE x.question_id = q.id
       ) AS x_leads
       FROM forecast_questions q WHERE q.guild_id = ? AND (
         q.status = 'closed' OR (q.status = 'open' AND x_leads > 0)
       )
       ORDER BY q.status, q.close_at, q.id LIMIT ? OFFSET ?`,
      [guild, limit, offset],
    );
  }

  evidence(
    guild: string,
    question: number,
    limit = 10,
    timing?: 'before-close' | 'after-close',
    offset = 0,
  ): ForecastEvidence[] {
    const filter =
      timing === 'before-close'
        ? 'AND e.attached_at < q.close_at'
        : timing === 'after-close'
          ? 'AND e.attached_at >= q.close_at'
          : '';
    return this.db.all<ForecastEvidence>(
      `${EVIDENCE_SELECT} WHERE q.guild_id = ? AND q.id = ? ${filter}
       ORDER BY e.attached_at DESC, e.id DESC LIMIT ? OFFSET ?`,
      [guild, question, limit, offset],
    );
  }

  dueEvidence(): ForecastEvidence[] {
    const now = this.clock();
    return this.db.all<ForecastEvidence>(
      `${EVIDENCE_SELECT} WHERE e.thread_message_id IS NULL AND e.attempts < 5 AND e.next_send_at <= ?
       AND q.status = 'open' AND q.close_at > ? AND q.thread_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM feature_switches f WHERE f.guild_id = q.guild_id AND f.feature = 'forecasts' AND f.enabled = 0)
       AND i.status IN ('published','archived') AND COALESCE(i.flagged,'') NOT IN ('retraction','retracted')
       AND COALESCE(i.verification,'') != 'retracted' ORDER BY e.next_send_at, e.id LIMIT 20`,
      [now, now],
    );
  }

  settleEvidence(evidence: ForecastEvidence, messageId: string | null): void {
    if (messageId) {
      this.db.run('UPDATE forecast_evidence SET thread_message_id = ? WHERE id = ?', [
        messageId,
        evidence.id,
      ]);
      return;
    }
    this.db.run(
      'UPDATE forecast_evidence SET attempts = attempts + 1, next_send_at = ? WHERE id = ? AND thread_message_id IS NULL',
      [this.clock() + Math.min(60, 2 ** evidence.attempts) * 60_000, evidence.id],
    );
  }

  private validateProposal(guild: string, input: ProposalInput) {
    const { title, criteria } = this.forecasts.validateQuestion(input);
    if (
      input.tracker &&
      !this.db.get('SELECT 1 FROM ein_trackers WHERE guild_id = ? AND slug = ?', [guild, input.tracker])
    )
      throw new Error('Unknown technology.');
    return { title, criteria, source: validateUrl(input.source) };
  }

  propose(guild: string, user: string, input: ProposalInput): ForecastProposal {
    const { title, criteria, source } = this.validateProposal(guild, input);
    const now = this.clock();
    return this.db.tx(() => {
      const count = this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM forecast_proposals WHERE guild_id = ? AND proposed_by = ? AND created_at >= ?',
        [guild, user, now - DAY],
      )!.n;
      if (count >= 3) throw new Error('You can submit up to three forecast proposals per day.');
      const r = this.db.run(
        `INSERT INTO forecast_proposals
        (guild_id, proposed_by, title, criteria, source, close_at, tracker_slug, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [guild, user, title, criteria, source, input.closeAt, input.tracker, now],
      );
      return this.proposal(guild, r.lastInsertRowid)!;
    });
  }

  proposal(guild: string, id: number): ForecastProposal | undefined {
    return this.db.get('SELECT * FROM forecast_proposals WHERE guild_id = ? AND id = ?', [guild, id]);
  }

  proposals(guild: string): ForecastProposal[] {
    return this.db.all(
      "SELECT * FROM forecast_proposals WHERE guild_id = ? AND status = 'pending' ORDER BY id LIMIT 12",
      [guild],
    );
  }

  refine(guild: string, id: number, version: number, input: ProposalInput): ForecastProposal | undefined {
    const { title, criteria, source } = this.validateProposal(guild, input);
    const result = this.db.run(
      `UPDATE forecast_proposals SET title = ?, criteria = ?, source = ?, close_at = ?, tracker_slug = ?, version = version + 1
       WHERE guild_id = ? AND id = ? AND version = ? AND status = 'pending'`,
      [title, criteria, source, input.closeAt, input.tracker, guild, id, version],
    );
    return result.changes ? this.proposal(guild, id) : undefined;
  }

  approve(guild: string, id: number, version: number, staff: string): Question | null {
    return this.db.tx(() => {
      const p = this.proposal(guild, id);
      if (!p || p.status !== 'pending' || p.version !== version) return null;
      const q = this.forecasts.create(guild, {
        title: p.title,
        criteria: p.criteria,
        criteriaSource: p.source,
        closeAt: p.close_at,
        trackerSlug: p.tracker_slug,
        createdBy: staff,
      });
      this.db.run(
        "UPDATE forecast_proposals SET status = 'approved', reviewed_by = ?, question_id = ? WHERE id = ?",
        [staff, q.id, id],
      );
      return q;
    });
  }

  decline(guild: string, id: number, version: number, staff: string): boolean {
    return !!this.db.run(
      `UPDATE forecast_proposals SET status = 'declined', reviewed_by = ?
      WHERE guild_id = ? AND id = ? AND version = ? AND status = 'pending'`,
      [staff, guild, id, version],
    ).changes;
  }

  recordReview(guild: string, id: number, channel: string, message: string): void {
    this.db.run(
      'UPDATE forecast_proposals SET review_channel_id = ?, review_message_id = ? WHERE guild_id = ? AND id = ?',
      [channel, message, guild, id],
    );
  }

  trend(q: Question, evidence: ForecastEvidence[]) {
    const end = Math.min(q.close_at, q.resolved_at ?? this.clock());
    const dates = Array.from(
      { length: 7 },
      (_, i) => q.created_at + Math.round(((end - q.created_at) * i) / 6),
    );
    for (const e of evidence.slice(0, 5)) if (e.attached_at <= end) dates.push(e.attached_at);
    const points = [...new Set(dates)].sort((a, b) => a - b);
    const predictions = this.db.all<{ at: number; user_id: string; probability: number }>(
      `WITH observations AS (
        SELECT j.value AS at, p.user_id, p.probability,
          ROW_NUMBER() OVER (PARTITION BY j.value, p.user_id ORDER BY p.created_at DESC, p.id DESC) AS rn
        FROM json_each(?) j JOIN forecast_predictions p ON p.question_id = ? AND p.created_at <= j.value
       ) SELECT at, user_id, probability FROM observations WHERE rn = 1`,
      [JSON.stringify(points), q.id],
    );
    return points.map((at) => {
      const forecasts = predictions.filter((p) => p.at === at);
      return { at, count: forecasts.length, median: median(forecasts.map((p) => p.probability)) };
    });
  }

  calibration(guild: string, user: string) {
    const rows = this.db.all<{
      total: number;
      bracket: number;
      average: number;
      actual: number;
      brier: number;
    }>(
      `SELECT COUNT(*) AS total, CAST(s.final_p * 5 AS INTEGER) AS bracket,
        AVG(s.final_p) AS average, AVG(q.outcome) AS actual, AVG(s.brier) AS brier
       FROM forecast_scores s JOIN forecast_questions q ON q.id = s.question_id
       WHERE s.guild_id = ? AND s.user_id = ? AND q.status = 'resolved' AND q.outcome IS NOT NULL
       GROUP BY bracket ORDER BY bracket`,
      [guild, user],
    );
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    return {
      total,
      rows: total >= MIN_RESOLVED_FOR_RANK ? rows : [],
      brier: total ? rows.reduce((sum, row) => sum + row.total * row.brier, 0) / total : null,
    };
  }

  forget(guild: string, user: string): number {
    return this.db.tx(
      () =>
        this.db.run(
          'UPDATE forecast_proposals SET proposed_by = NULL WHERE guild_id = ? AND proposed_by = ?',
          [guild, user],
        ).changes +
        this.db.run(
          'UPDATE forecast_proposals SET reviewed_by = NULL WHERE guild_id = ? AND reviewed_by = ?',
          [guild, user],
        ).changes +
        this.db.run(
          `UPDATE forecast_evidence SET added_by = NULL WHERE added_by = ?
        AND question_id IN (SELECT id FROM forecast_questions WHERE guild_id = ?)`,
          [user, guild],
        ).changes,
    );
  }
}
