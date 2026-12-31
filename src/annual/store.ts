import type { Database } from '../database/db.js';
import { brier, median } from '../forecast/scoring.js';
import { edition, endOfDay, founderKey, type Edition, type Prediction } from './data.js';

export const STATUSES = ['pending', 'under_review', 'yes', 'no', 'ambiguous', 'void'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  pending: 'Pending',
  under_review: 'Under review',
  yes: 'Resolved YES',
  no: 'Resolved NO',
  ambiguous: 'Ambiguous',
  void: 'Void',
};
/** Members and founders need this many scored forecasts before they are ranked. */
export const MIN_RANKED = 10;

export interface Resolution {
  id: number;
  prediction_id: string;
  status: Status;
  reason: string;
  source_url: string | null;
  occurred_at: number | null;
  actor_id: string | null;
  created_at: number;
}
export interface Evidence {
  id: number;
  prediction_id: string;
  kind: 'lead' | 'evidence';
  url: string;
  title: string;
  created_at: number;
}
interface MemberForecast {
  prediction_id: string;
  user_id: string;
  revision: number;
  probability: number;
  created_at: number;
}

export interface Score {
  n: number;
  brier: number | null;
  /** Share on the right side of 50%. Exact 50% forecasts are counted apart. */
  accuracy: number | null;
  even: number;
  confidence: number | null;
}
export function score(rows: { p: number; o: 0 | 1 }[]): Score {
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const sided = rows.filter((r) => r.p !== 0.5);
  return {
    n: rows.length,
    brier: mean(rows.map((r) => brier(r.p, r.o))),
    accuracy: mean(sided.map((r) => (r.p > 0.5 === (r.o === 1) ? 1 : 0))),
    even: rows.length - sided.length,
    confidence: mean(rows.map((r) => Math.max(r.p, 1 - r.p))),
  };
}
/** Observed YES rate per ten-point probability band. */
export function calibration(rows: { p: number; o: 0 | 1 }[]) {
  return Array.from({ length: 10 }, (_, k) => {
    const band = rows.filter((r) => Math.min(9, Math.floor(r.p * 10 + 1e-9)) === k);
    return {
      band: k,
      n: band.length,
      predicted: band.length ? band.reduce((a, r) => a + r.p, 0) / band.length : null,
      observed: band.length ? band.filter((r) => r.o).length / band.length : null,
    };
  });
}

export class AnnualStore {
  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  /** Record the baseline hash the first time an edition is used and refuse to continue if it ever differs. */
  verifyBaseline(e: Edition) {
    this.db.run('INSERT OR IGNORE INTO annual_baselines (year, sha256, recorded_at) VALUES (?, ?, ?)', [
      e.year,
      e.baselineSha256,
      this.now(),
    ]);
    const row = this.db.get<{ sha256: string }>('SELECT sha256 FROM annual_baselines WHERE year = ?', [
      e.year,
    ]);
    if (row?.sha256 !== e.baselineSha256)
      throw new Error(`The ${e.year} forecast baseline changed after it was first recorded.`);
  }

  // ── Resolution ──────────────────────────────────────────────────────────
  statuses(guild: string, year: number): Map<string, Resolution> {
    return new Map(
      this.db
        .all<Resolution>(
          `SELECT * FROM annual_resolutions WHERE id IN
             (SELECT MAX(id) FROM annual_resolutions WHERE guild_id = ? AND year = ? GROUP BY prediction_id)`,
          [guild, year],
        )
        .map((r) => [r.prediction_id, r]),
    );
  }
  history(guild: string, year: number, id: string): Resolution[] {
    return this.db.all<Resolution>(
      'SELECT * FROM annual_resolutions WHERE guild_id = ? AND year = ? AND prediction_id = ? ORDER BY id',
      [guild, year, id],
    );
  }
  status(guild: string, year: number, id: string): Status {
    return this.history(guild, year, id).at(-1)?.status ?? 'pending';
  }
  /** Append one status change. NO is refused before the deadline has passed. Returns an error or null. */
  resolve(
    guild: string,
    e: Edition,
    p: Prediction,
    r: {
      status: Status;
      reason: string;
      source?: string | null;
      occurredAt?: number | null;
      actor: string | null;
    },
  ): string | null {
    const now = this.now();
    if (r.status === 'no' && now < endOfDay(p.deadline, e.timezone))
      return `${p.id} cannot resolve NO before its deadline (${p.deadline}) has passed.`;
    if ((r.status === 'yes' || r.status === 'no') && !r.source)
      return 'A YES or NO outcome needs a public source link.';
    if (r.occurredAt && r.occurredAt > now) return 'The event date is in the future.';
    return this.db.tx(() => {
      if (this.status(guild, e.year, p.id) === r.status)
        return `${p.id} is already ${STATUS_LABEL[r.status]}.`;
      this.db.run(
        `INSERT INTO annual_resolutions (guild_id, year, prediction_id, status, reason, source_url, occurred_at, actor_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [guild, e.year, p.id, r.status, r.reason, r.source ?? null, r.occurredAt ?? null, r.actor, now],
      );
      return null;
    });
  }
  /** Move pending predictions whose deadline has passed to Under review. Outcomes stay a human decision. */
  openReviews(guild: string, e: Edition): string[] {
    const statuses = this.statuses(guild, e.year);
    const moved: string[] = [];
    for (const p of e.predictions)
      if (
        (statuses.get(p.id)?.status ?? 'pending') === 'pending' &&
        this.now() >= endOfDay(p.deadline, e.timezone) &&
        !this.resolve(guild, e, p, {
          status: 'under_review',
          reason: 'The deadline has passed. Awaiting verification.',
          actor: null,
        })
      )
        moved.push(p.id);
    return moved;
  }

  // ── Evidence ────────────────────────────────────────────────────────────
  addEvidence(
    guild: string,
    year: number,
    id: string,
    v: { kind: 'lead' | 'evidence'; url: string; title: string; by: string | null },
  ): boolean {
    const sql =
      v.kind === 'evidence'
        ? `INSERT INTO annual_evidence (guild_id, year, prediction_id, kind, url, title, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET kind = 'evidence', title = excluded.title, added_by = excluded.added_by WHERE kind = 'lead'`
        : `INSERT OR IGNORE INTO annual_evidence (guild_id, year, prediction_id, kind, url, title, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    return this.db.run(sql, [guild, year, id, v.kind, v.url, v.title, v.by, this.now()]).changes > 0;
  }
  evidence(guild: string, year: number, kind: 'lead' | 'evidence', id?: string, limit = 10): Evidence[] {
    return this.db.all<Evidence>(
      `SELECT * FROM annual_evidence WHERE guild_id = ? AND year = ? AND kind = ? AND (? IS NULL OR prediction_id = ?)
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [guild, year, kind, id ?? null, id ?? null, limit],
    );
  }

  // ── Member forecasts ────────────────────────────────────────────────────
  isOpen(guild: string, e: Edition, p: Prediction): boolean {
    return this.status(guild, e.year, p.id) === 'pending' && this.now() < endOfDay(p.deadline, e.timezone);
  }
  /** Save a revision. Re-submitting the same number is not a new revision. */
  submit(guild: string, e: Edition, p: Prediction, user: string, probability: number): string | null {
    if (!(probability >= 0 && probability <= 1)) return 'Enter a probability from 0 to 100.';
    return this.db.tx(() => {
      if (!this.isOpen(guild, e, p)) return `Forecasting on ${p.id} is closed.`;
      const last = this.mine(guild, e.year, user, p.id);
      if (last?.probability === probability) return null;
      this.db.run(
        `INSERT INTO annual_forecasts (guild_id, year, prediction_id, user_id, revision, probability, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [guild, e.year, p.id, user, (last?.revision ?? 0) + 1, probability, this.now()],
      );
      return null;
    });
  }
  mine(guild: string, year: number, user: string, id: string): MemberForecast | undefined {
    return this.revisions(guild, year, user, id).at(-1);
  }
  revisions(guild: string, year: number, user: string, id: string): MemberForecast[] {
    return this.db.all<MemberForecast>(
      `SELECT * FROM annual_forecasts WHERE guild_id = ? AND year = ? AND prediction_id = ? AND user_id = ? ORDER BY revision`,
      [guild, year, id, user],
    );
  }
  answered(guild: string, year: number, user: string): Map<string, number> {
    return new Map(
      this.db
        .all<MemberForecast>(
          'SELECT * FROM annual_forecasts WHERE guild_id = ? AND year = ? AND user_id = ? ORDER BY revision',
          [guild, year, user],
        )
        .map((r) => [r.prediction_id, r.probability]),
    );
  }
  community(guild: string, year: number, id: string) {
    const ps = this.db
      .all<{ probability: number }>(
        `SELECT probability FROM annual_forecasts f WHERE guild_id = ? AND year = ? AND prediction_id = ? AND revision =
           (SELECT MAX(revision) FROM annual_forecasts g WHERE g.guild_id = f.guild_id AND g.year = f.year
             AND g.prediction_id = f.prediction_id AND g.user_id = f.user_id)`,
        [guild, year, id],
      )
      .map((r) => r.probability);
    return {
      n: ps.length,
      median: median(ps),
      mean: ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null,
    };
  }
  participation(guild: string, year: number) {
    return this.db.get<{ members: number; forecasts: number }>(
      `SELECT COUNT(DISTINCT user_id) AS members, COUNT(DISTINCT user_id || ':' || prediction_id) AS forecasts
       FROM annual_forecasts WHERE guild_id = ? AND year = ?`,
      [guild, year],
    )!;
  }
  isAnonymous(guild: string, user: string): boolean {
    return !!this.db.get(
      'SELECT 1 FROM annual_members WHERE guild_id = ? AND user_id = ? AND anonymous = 1',
      [guild, user],
    );
  }
  setAnonymous(guild: string, user: string, on: boolean) {
    this.db.run(
      `INSERT INTO annual_members (guild_id, user_id, anonymous) VALUES (?, ?, ?)
       ON CONFLICT DO UPDATE SET anonymous = excluded.anonymous`,
      [guild, user, on],
    );
  }
  forget(guild: string, user: string): number {
    return (
      this.db.run('DELETE FROM annual_forecasts WHERE guild_id = ? AND user_id = ?', [guild, user]).changes +
      this.db.run('DELETE FROM annual_members WHERE guild_id = ? AND user_id = ?', [guild, user]).changes
    );
  }

  // ── Scores ──────────────────────────────────────────────────────────────
  outcomes(guild: string, year: number): Map<string, { o: 0 | 1; at: number }> {
    const out = new Map<string, { o: 0 | 1; at: number }>();
    for (const [id, r] of this.statuses(guild, year))
      if (r.status === 'yes' || r.status === 'no')
        out.set(id, { o: r.status === 'yes' ? 1 : 0, at: r.occurred_at ?? r.created_at });
    return out;
  }
  founderRows(guild: string, e: Edition, founder: string) {
    const outcomes = this.outcomes(guild, e.year);
    return e.predictions.flatMap((p) => {
      const o = outcomes.get(p.id);
      return o && founderKey(p) === founder ? [{ id: p.id, p: p.probability, o: o.o }] : [];
    });
  }
  /** Each member's standing forecast at the moment the event happened; anything entered later is not scored. */
  memberRows(guild: string, year: number): Map<string, { id: string; p: number; o: 0 | 1 }[]> {
    const outcomes = this.outcomes(guild, year);
    const latest = new Map<string, Map<string, { id: string; p: number; o: 0 | 1 }>>();
    for (const f of this.db.all<MemberForecast>(
      'SELECT * FROM annual_forecasts WHERE guild_id = ? AND year = ? ORDER BY revision',
      [guild, year],
    )) {
      const o = outcomes.get(f.prediction_id);
      if (!o || f.created_at >= o.at) continue;
      let m = latest.get(f.user_id);
      if (!m) {
        m = new Map<string, { id: string; p: number; o: 0 | 1 }>();
        latest.set(f.user_id, m);
      }
      m.set(f.prediction_id, { id: f.prediction_id, p: f.probability, o: o.o });
    }
    return new Map([...latest].map(([u, m]) => [u, [...m.values()]]));
  }
  leaderboard(guild: string, e: Edition) {
    const founders = e.founders.map((f) => ({
      name: f.name,
      user: null as string | null,
      ...score(this.founderRows(guild, e, f.key)),
    }));
    const members = [...this.memberRows(guild, e.year)].map(([user, rows]) => ({
      name: '',
      user,
      ...score(rows),
    }));
    return [...founders, ...members]
      .filter((r) => r.n >= MIN_RANKED)
      .sort((a, b) => a.brier! - b.brier! || b.n - a.n);
  }
  /** Members and a founder on exactly the same resolved questions, the only like-for-like comparison. */
  matched(guild: string, e: Edition, user: string, founder: string) {
    const mine = this.memberRows(guild, e.year).get(user) ?? [];
    const theirs = new Map(this.founderRows(guild, e, founder).map((r) => [r.id, r]));
    const both = mine.filter((r) => theirs.has(r.id));
    return { member: score(both), founder: score(both.map((r) => theirs.get(r.id)!)) };
  }

  // ── Delivery receipts ───────────────────────────────────────────────────
  receipt(guild: string, year: number, key: string) {
    return this.db.get<{ phase: 'sending' | 'sent'; channel_id: string; message_id: string | null }>(
      'SELECT * FROM annual_receipts WHERE guild_id = ? AND year = ? AND key = ?',
      [guild, year, key],
    );
  }
  /** Claim before sending. A claim that never became `sent` is never retried automatically. */
  claim(guild: string, year: number, key: string, channel: string): boolean {
    return (
      this.db.run(
        `INSERT OR IGNORE INTO annual_receipts (guild_id, year, key, phase, channel_id, created_at) VALUES (?, ?, ?, 'sending', ?, ?)`,
        [guild, year, key, channel, this.now()],
      ).changes > 0
    );
  }
  sent(guild: string, year: number, key: string, message: string) {
    this.db.run(
      "UPDATE annual_receipts SET phase = 'sent', message_id = ? WHERE guild_id = ? AND year = ? AND key = ?",
      [message, guild, year, key],
    );
  }

  /** What the public website shows. No member data: community figures appear only once a question has closed. */
  tracker(guild: string, year: number) {
    const e = edition(year);
    const predictions: Record<string, unknown> = {};
    for (const p of e.predictions) {
      const history = this.history(guild, year, p.id);
      const evidence = this.evidence(guild, year, 'evidence', p.id, 20);
      if (!history.length && !evidence.length) continue;
      const community = this.isOpen(guild, e, p) ? null : this.community(guild, year, p.id);
      predictions[p.id] = {
        status: history.at(-1)?.status ?? 'pending',
        history: history.map((h) => ({
          status: h.status,
          reason: h.reason,
          source: h.source_url,
          occurredAt: h.occurred_at,
          at: h.created_at,
        })),
        evidence: evidence.map((v) => ({ title: v.title, url: v.url, at: v.created_at })),
        ...(community && community.n >= 5 ? { community } : {}),
      };
    }
    return { year, baselineSha256: e.baselineSha256, updatedAt: this.now(), predictions };
  }
}
