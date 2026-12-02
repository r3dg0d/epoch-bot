/**
 * EPOCH Forecasts: binary questions about technological progress, optionally tied to an Intelligence tracker,
 * predicted by members and scored with the time-weighted Brier score once staff resolve them against a source.
 */
import type { Database } from '../database/db.js';
import { MIN_RESOLVED_FOR_RANK, UNINFORMED_BRIER, median, timeWeightedBrier } from './scoring.js';

export type QuestionStatus = 'open' | 'closed' | 'resolved' | 'annulled';

export interface Question {
  id: number;
  guild_id: string;
  tracker_slug: string | null;
  title: string;
  criteria: string;
  criteria_source?: string | null;
  close_at: number;
  status: QuestionStatus;
  outcome: 0 | 1 | null;
  resolution_source: string | null;
  resolution_note: string | null;
  created_by: string;
  resolved_by: string | null;
  channel_id: string | null;
  message_id: string | null;
  thread_id: string | null;
  card_revision: number;
  card_synced_revision: number;
  thread_pending: number;
  created_at: number;
  resolved_at: number | null;
}

export interface Aggregate {
  median: number | null;
  forecasters: number;
  updates: number;
}

export interface LeaderRow {
  user_id: string;
  resolved: number;
  mean: number;
  skill: number;
}

export class ForecastService {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  validateQuestion(q: { title: string; criteria: string; closeAt: number }) {
    const title = q.title.trim();
    const criteria = q.criteria.trim();
    if (title.length < 10 || title.length > 200) throw new Error('The question needs 10–200 characters.');
    if (!/\?\s*$/.test(title)) throw new Error('Phrase the question as a yes/no question ending in "?".');
    if (criteria.length < 20 || criteria.length > 1000)
      throw new Error(
        'Resolution criteria need 20–1000 characters (what exactly counts as YES, and which source decides).',
      );
    const now = this.clock();
    if (!Number.isFinite(q.closeAt) || q.closeAt <= now + 3_600_000)
      throw new Error('The close date must be at least an hour in the future.');
    if (q.closeAt > now + 30 * 365 * 86_400_000) throw new Error('The close date must be within 30 years.');
    return { title, criteria };
  }

  create(
    guildId: string,
    q: {
      title: string;
      criteria: string;
      closeAt: number;
      trackerSlug: string | null;
      createdBy: string;
      criteriaSource?: string;
    },
  ): Question {
    const { title, criteria } = this.validateQuestion(q);
    const now = this.clock();
    const r = this.db.run(
      `INSERT INTO forecast_questions (guild_id, tracker_slug, title, criteria, close_at, created_by, created_at, criteria_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [guildId, q.trackerSlug, title, criteria, q.closeAt, q.createdBy, now, q.criteriaSource ?? null],
    );
    return this.get(Number(r.lastInsertRowid))!;
  }

  get(id: number): Question | undefined {
    return this.db.get<Question>('SELECT * FROM forecast_questions WHERE id = ?', [id]);
  }

  list(
    guildId: string,
    opts: { status?: QuestionStatus[]; tracker?: string; limit?: number } = {},
  ): Question[] {
    const st = opts.status ?? ['open'];
    return this.db.all<Question>(
      `SELECT * FROM forecast_questions WHERE guild_id = ? AND status IN (${st.map(() => '?').join(',')})
       ${opts.tracker ? 'AND tracker_slug = ?' : ''} ORDER BY close_at ASC LIMIT ?`,
      [guildId, ...st, ...(opts.tracker ? [opts.tracker] : []), opts.limit ?? 25],
    );
  }

  setMessage(id: number, channelId: string, messageId: string, wantsThread: boolean): void {
    this.db.run(
      `UPDATE forecast_questions SET channel_id = ?, message_id = ?, thread_id = NULL,
         thread_pending = ?, card_revision = card_revision + 1, card_retry_at = 0, card_pending_since = ? WHERE id = ?`,
      [channelId, messageId, wantsThread, this.clock(), id],
    );
  }

  finishDiscussion(id: number, messageId: string, threadId: string | null): void {
    this.db.run(
      `UPDATE forecast_questions SET thread_id = ?, thread_pending = 0,
         card_pending_since = CASE WHEN card_synced_revision >= card_revision THEN NULL ELSE card_pending_since END
       WHERE id = ? AND message_id = ?`,
      [threadId, id, messageId],
    );
  }

  pendingCardUpdates(limit = 20): Question[] {
    return this.db.all<Question>(
      `SELECT q.* FROM forecast_questions q
       LEFT JOIN feature_switches f ON f.guild_id = q.guild_id AND f.feature = 'forecasts'
       WHERE q.message_id IS NOT NULL AND q.card_retry_at <= ? AND COALESCE(f.enabled, 1) = 1
         AND (q.card_revision > q.card_synced_revision OR q.thread_pending = 1)
       ORDER BY q.card_retry_at, q.id LIMIT ?`,
      [this.clock(), limit],
    );
  }

  markCardSynced(id: number, messageId: string, revision: number): void {
    this.db.run(
      `UPDATE forecast_questions SET card_synced_revision = MAX(card_synced_revision, ?),
         card_pending_since = CASE WHEN ? >= card_revision AND thread_pending = 0 THEN NULL ELSE card_pending_since END
       WHERE id = ? AND message_id = ?`,
      [revision, revision, id, messageId],
    );
  }

  deferCardUpdate(id: number, messageId: string): void {
    this.db.run('UPDATE forecast_questions SET card_retry_at = ? WHERE id = ? AND message_id = ?', [
      this.clock() + 5 * 60_000,
      id,
      messageId,
    ]);
  }

  /** Open questions that have no public card yet. */
  unpublished(guildId: string): Question[] {
    return this.db.all<Question>(
      "SELECT * FROM forecast_questions WHERE guild_id = ? AND status = 'open' AND message_id IS NULL ORDER BY id",
      [guildId],
    );
  }

  /** Record (or update) a member's forecast. Only while the question is open and before its close date. */
  predict(
    id: number,
    userId: string,
    p: number,
  ): { ok: true; previous: number | null } | { ok: false; reason: string } {
    if (!(p >= 0.01 && p <= 0.99)) return { ok: false, reason: 'Probabilities must be between 1% and 99%.' };
    return this.db.tx(() => {
      const q = this.get(id);
      if (!q) return { ok: false, reason: 'Unknown question.' };
      const now = this.clock();
      if (q.status !== 'open' || now >= q.close_at)
        return { ok: false, reason: 'This question is closed for predictions.' };
      const previous = this.latest(id, userId);
      this.db.run(
        'INSERT INTO forecast_predictions (question_id, user_id, probability, created_at) VALUES (?, ?, ?, ?)',
        [id, userId, p, now],
      );
      this.db.run(
        `UPDATE forecast_questions SET card_revision = card_revision + 1,
        card_pending_since = COALESCE(card_pending_since, ?) WHERE id = ?`,
        [now, id],
      );
      return { ok: true, previous };
    });
  }

  latest(id: number, userId: string): number | null {
    return (
      this.db.get<{ probability: number }>(
        'SELECT probability FROM forecast_predictions WHERE question_id = ? AND user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
        [id, userId],
      )?.probability ?? null
    );
  }

  aggregate(id: number): Aggregate {
    const rows = this.db.all<{ user_id: string; probability: number }>(
      `SELECT p.user_id, p.probability FROM forecast_predictions p
       WHERE p.question_id = ? AND p.id = (SELECT p2.id FROM forecast_predictions p2 WHERE p2.question_id = p.question_id
         AND p2.user_id = p.user_id ORDER BY p2.created_at DESC, p2.id DESC LIMIT 1)`,
      [id],
    );
    const updates =
      this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM forecast_predictions WHERE question_id = ?', [id])
        ?.n ?? 0;
    return { median: median(rows.map((r) => r.probability)), forecasters: rows.length, updates };
  }

  /** Close questions whose close date has passed (no more predictions; awaiting resolution). Returns them. */
  closeDue(): Question[] {
    const now = this.clock();
    return this.db.all<Question>(
      `UPDATE forecast_questions SET status = 'closed', card_revision = card_revision + 1, card_retry_at = 0,
         card_pending_since = COALESCE(card_pending_since, ?)
       WHERE status = 'open' AND close_at <= ? RETURNING *`,
      [now, now],
    );
  }

  /**
   * Resolve YES/NO against a cited source and score every forecaster (time-weighted Brier over the open
   * period, ending at the close date or the resolution, whichever is earlier). Compare-and-set: once only.
   */
  resolve(
    id: number,
    outcome: 0 | 1,
    by: string,
    source: string,
    note: string | null,
  ): { ok: true; scored: number } | { ok: false; reason: string } {
    const q = this.get(id);
    if (!q) return { ok: false, reason: 'Unknown question.' };
    if (q.status === 'resolved' || q.status === 'annulled')
      return { ok: false, reason: 'This question is already settled.' };
    const now = this.clock();
    return this.db.tx(() => {
      const r = this.db.run(
        `UPDATE forecast_questions SET status = 'resolved', outcome = ?, resolution_source = ?, resolution_note = ?,
           resolved_by = ?, resolved_at = ?, card_revision = card_revision + 1, card_retry_at = 0,
           card_pending_since = COALESCE(card_pending_since, ?) WHERE id = ? AND status IN ('open', 'closed')`,
        [outcome, source, note, by, now, now, id],
      );
      if (!r.changes) return { ok: false as const, reason: 'This question is already settled.' };
      const end = Math.min(q.close_at, now);
      const byUser = new Map<string, Array<{ p: number; at: number }>>();
      for (const p of this.db.all<{ user_id: string; probability: number; created_at: number }>(
        'SELECT user_id, probability, created_at FROM forecast_predictions WHERE question_id = ? ORDER BY created_at, id',
        [id],
      )) {
        const list = byUser.get(p.user_id) ?? [];
        list.push({ p: p.probability, at: p.created_at });
        byUser.set(p.user_id, list);
      }
      for (const [user, fs] of byUser) {
        const inWindow = fs.filter((f) => f.at <= end);
        if (!inWindow.length) continue; // only forecasts made before the end count
        this.db.run(
          'INSERT OR REPLACE INTO forecast_scores (question_id, guild_id, user_id, brier, final_p, updates) VALUES (?, ?, ?, ?, ?, ?)',
          [
            id,
            q.guild_id,
            user,
            timeWeightedBrier(inWindow, q.created_at, end, outcome),
            inWindow.at(-1)!.p,
            inWindow.length,
          ],
        );
      }
      return { ok: true as const, scored: byUser.size };
    });
  }

  /** Void a question that cannot be resolved fairly (ambiguous criteria, event no longer meaningful). Unscored. */
  annul(id: number, by: string, note: string): boolean {
    const now = this.clock();
    return (
      this.db.run(
        `UPDATE forecast_questions SET status = 'annulled', resolution_note = ?, resolved_by = ?, resolved_at = ?,
           card_revision = card_revision + 1, card_retry_at = 0,
           card_pending_since = COALESCE(card_pending_since, ?) WHERE id = ? AND status IN ('open', 'closed')`,
        [note, by, now, now, id],
      ).changes > 0
    );
  }

  scores(id: number): Array<{ user_id: string; brier: number; final_p: number }> {
    return this.db.all(
      'SELECT user_id, brier, final_p FROM forecast_scores WHERE question_id = ? ORDER BY brier ASC',
      [id],
    );
  }

  /** Ranked by mean Brier (lower is better) among members with enough resolved questions. */
  leaderboard(guildId: string, limit = 10, minResolved = MIN_RESOLVED_FOR_RANK): LeaderRow[] {
    return this.db
      .all<{ user_id: string; resolved: number; mean: number }>(
        `SELECT user_id, COUNT(*) AS resolved, AVG(brier) AS mean FROM forecast_scores WHERE guild_id = ?
         GROUP BY user_id HAVING COUNT(*) >= ? ORDER BY mean ASC, resolved DESC LIMIT ?`,
        [guildId, minResolved, limit],
      )
      .map((r) => ({ ...r, skill: UNINFORMED_BRIER - r.mean }));
  }

  member(guildId: string, userId: string) {
    const s = this.db.get<{ resolved: number; mean: number | null }>(
      'SELECT COUNT(*) AS resolved, AVG(brier) AS mean FROM forecast_scores WHERE guild_id = ? AND user_id = ?',
      [guildId, userId],
    );
    const open = this.db.all<{ id: number; title: string; probability: number; close_at: number }>(
      `SELECT q.id, q.title, q.close_at, (SELECT probability FROM forecast_predictions p WHERE p.question_id = q.id AND p.user_id = ?
         ORDER BY created_at DESC, id DESC LIMIT 1) AS probability
       FROM forecast_questions q WHERE q.guild_id = ? AND q.status IN ('open', 'closed')
         AND EXISTS (SELECT 1 FROM forecast_predictions p WHERE p.question_id = q.id AND p.user_id = ?)
       ORDER BY q.close_at LIMIT 10`,
      [userId, guildId, userId],
    );
    return { resolved: s?.resolved ?? 0, mean: s?.mean ?? null, open };
  }

  countsByTracker(guildId: string): Map<string, number> {
    return new Map(
      this.db
        .all<{ tracker_slug: string; n: number }>(
          "SELECT tracker_slug, COUNT(*) AS n FROM forecast_questions WHERE guild_id = ? AND status IN ('open', 'closed') AND tracker_slug IS NOT NULL GROUP BY tracker_slug",
          [guildId],
        )
        .map((r) => [r.tracker_slug, r.n]),
    );
  }

  /** Right to erasure: a member's forecasts and scores. */
  forget(guildId: string, userId: string): number {
    return this.db.tx(() => {
      this.db.run(
        `UPDATE forecast_questions SET card_revision = card_revision + 1, card_retry_at = 0,
           card_pending_since = COALESCE(card_pending_since, ?) WHERE guild_id = ? AND (EXISTS (SELECT 1 FROM forecast_predictions p
           WHERE p.question_id = forecast_questions.id AND p.user_id = ?)
         OR EXISTS (SELECT 1 FROM forecast_scores s WHERE s.question_id = forecast_questions.id AND s.user_id = ?))`,
        [this.clock(), guildId, userId, userId],
      );
      return (
        this.db.run(
          'DELETE FROM forecast_predictions WHERE user_id = ? AND question_id IN (SELECT id FROM forecast_questions WHERE guild_id = ?)',
          [userId, guildId],
        ).changes +
        this.db.run('DELETE FROM forecast_scores WHERE guild_id = ? AND user_id = ?', [guildId, userId])
          .changes
      );
    });
  }
}
