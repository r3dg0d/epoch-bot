import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';

export type ReviewKind =
  | 'verification'
  | 'automod'
  | 'escalation'
  | 'intelligence'
  | 'radar'
  | 'radar-intel'
  | 'report'
  | 'appeal'
  | 'channel-suggestion'
  | 'case-submission';
export type ReviewStatus = 'open' | 'approved' | 'rejected' | 'dismissed';

export interface ReviewItem {
  id: number;
  guildId: string;
  kind: ReviewKind;
  subjectId: string;
  summary: string;
  payload: Record<string, unknown>;
  status: ReviewStatus;
  createdAt: number;
}

/** Human-in-the-loop queue: heuristics and models propose, staff decide. */
export class ReviewQueue {
  constructor(private readonly db: Database) {}

  add(
    guildId: string,
    kind: ReviewKind,
    subjectId: string,
    summary: string,
    payload: Record<string, unknown> = {},
  ): number {
    const existing = this.db.get<{ id: number }>(
      "SELECT id FROM review_queue WHERE guild_id = ? AND kind = ? AND subject_id = ? AND status = 'open'",
      [guildId, kind, subjectId],
    );
    if (existing) return existing.id;
    return this.db.run(
      'INSERT INTO review_queue (guild_id, kind, subject_id, summary, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [guildId, kind, subjectId, summary.slice(0, 1000), JSON.stringify(payload), Date.now()],
    ).lastInsertRowid;
  }

  get(guildId: string, id: number): ReviewItem | undefined {
    const r = this.db.get<{
      id: number;
      guild_id: string;
      kind: ReviewKind;
      subject_id: string;
      summary: string;
      payload: string;
      status: ReviewStatus;
      created_at: number;
    }>('SELECT * FROM review_queue WHERE guild_id = ? AND id = ?', [guildId, id]);
    return r && toItem(r);
  }

  list(guildId: string, kind?: ReviewKind, limit = 10): ReviewItem[] {
    const rows = kind
      ? this.db.all(
          "SELECT * FROM review_queue WHERE guild_id = ? AND kind = ? AND status = 'open' ORDER BY id LIMIT ?",
          [guildId, kind, limit],
        )
      : this.db.all("SELECT * FROM review_queue WHERE guild_id = ? AND status = 'open' ORDER BY id LIMIT ?", [
          guildId,
          limit,
        ]);
    return rows.map((r) => toItem(r as Parameters<typeof toItem>[0]));
  }

  counts(guildId: string): Record<string, number> {
    const rows = this.db.all<{ kind: string; n: number }>(
      "SELECT kind, COUNT(*) AS n FROM review_queue WHERE guild_id = ? AND status = 'open' GROUP BY kind",
      [guildId],
    );
    return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
  }

  /** Atomic resolve: returns false if already resolved (prevents double-processing by two moderators). */
  resolve(guildId: string, id: number, status: Exclude<ReviewStatus, 'open'>, actorId: string): boolean {
    return (
      this.db.run(
        "UPDATE review_queue SET status = ?, resolved_by = ?, resolved_at = ? WHERE guild_id = ? AND id = ? AND status = 'open'",
        [status, actorId, Date.now(), guildId, id],
      ).changes === 1
    );
  }

  resolveSubject(
    guildId: string,
    kind: ReviewKind,
    subjectId: string,
    status: Exclude<ReviewStatus, 'open'>,
    actorId: string,
  ): void {
    this.db.run(
      "UPDATE review_queue SET status = ?, resolved_by = ?, resolved_at = ? WHERE guild_id = ? AND kind = ? AND subject_id = ? AND status = 'open'",
      [status, actorId, Date.now(), guildId, kind, subjectId],
    );
  }
}

function toItem(r: {
  id: number;
  guild_id: string;
  kind: ReviewKind;
  subject_id: string;
  summary: string;
  payload: string;
  status: ReviewStatus;
  created_at: number;
}): ReviewItem {
  return {
    id: r.id,
    guildId: r.guild_id,
    kind: r.kind,
    subjectId: r.subject_id,
    summary: r.summary,
    payload: parseJson(r.payload, {}),
    status: r.status,
    createdAt: r.created_at,
  };
}
