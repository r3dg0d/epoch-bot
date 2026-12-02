import type { Database } from '../database/db.js';
import type { ItemRow } from '../research/repository.js';

const WEEK = 7 * 86_400_000;
export type FollowKind = 'technology' | 'question';
type DigestKind = 'follow' | 'correction';

export interface ObservatoryUpdate {
  at: number;
  kind: 'milestone' | 'evidence' | 'resolved' | 'question' | 'correction';
  title: string;
  detail: string | null;
  question_id: number | null;
  item_id: number | null;
  url: string | null;
  total: number;
}

export interface DigestPreference {
  guild_id: string;
  user_id: string;
  viewed_at: number | null;
  follow_digest: number;
  correction_digest: number;
  follow_since: number;
  correction_since: number;
  digest_due_at: number | null;
  digest_retry_at: number;
}

export class Following {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  follow(guild: string, user: string, kind: FollowKind, subject: string): boolean {
    return this.db.tx(() => {
      const existing = this.db.get(
        'SELECT 1 FROM observatory_follows WHERE guild_id = ? AND user_id = ? AND kind = ? AND subject = ?',
        [guild, user, kind, subject],
      );
      if (existing) return false;
      if (this.follows(guild, user).length >= 30)
        throw new Error('You can follow up to 30 technologies and questions per server.');
      const found =
        kind === 'technology'
          ? this.db.get('SELECT 1 FROM ein_trackers WHERE guild_id = ? AND slug = ?', [guild, subject])
          : this.db.get('SELECT 1 FROM forecast_questions WHERE guild_id = ? AND CAST(id AS TEXT) = ?', [
              guild,
              subject,
            ]);
      if (!found)
        throw new Error(kind === 'technology' ? 'Unknown technology.' : 'Unknown forecast question.');
      this.db.run(
        'INSERT INTO observatory_follows (guild_id, user_id, kind, subject, followed_at) VALUES (?, ?, ?, ?, ?)',
        [guild, user, kind, subject, this.clock()],
      );
      return true;
    });
  }

  unfollow(guild: string, user: string, kind: FollowKind, subject: string): boolean {
    return !!this.db.run(
      'DELETE FROM observatory_follows WHERE guild_id = ? AND user_id = ? AND kind = ? AND subject = ?',
      [guild, user, kind, subject],
    ).changes;
  }

  follows(guild: string, user: string) {
    return this.db.all<{ kind: FollowKind; subject: string; title: string; at: number }>(
      `SELECT f.kind, f.subject, COALESCE(t.name, q.title, f.subject) AS title, f.followed_at AS at
       FROM observatory_follows f
       LEFT JOIN ein_trackers t ON f.kind = 'technology' AND t.guild_id = f.guild_id AND t.slug = f.subject
       LEFT JOIN forecast_questions q ON f.kind = 'question' AND q.guild_id = f.guild_id AND q.id = CAST(f.subject AS INTEGER)
       WHERE f.guild_id = ? AND f.user_id = ? ORDER BY f.kind, f.followed_at, f.subject`,
      [guild, user],
    );
  }

  preference(guild: string, user: string): DigestPreference | undefined {
    return this.db.get('SELECT * FROM observatory_preferences WHERE guild_id = ? AND user_id = ?', [
      guild,
      user,
    ]);
  }

  markViewed(guild: string, user: string, through: number): void {
    this.db.run(
      `INSERT INTO observatory_preferences (guild_id, user_id, viewed_at) VALUES (?, ?, ?)
      ON CONFLICT (guild_id, user_id) DO UPDATE SET viewed_at = MAX(COALESCE(viewed_at, 0), excluded.viewed_at)`,
      [guild, user, through],
    );
  }

  setDigest(guild: string, user: string, kind: DigestKind, enabled: boolean): void {
    const now = this.clock();
    this.db.tx(() => {
      const current = this.preference(guild, user);
      const follows = kind === 'follow' ? enabled : !!current?.follow_digest;
      const corrections = kind === 'correction' ? enabled : !!current?.correction_digest;
      this.db.run(
        `INSERT INTO observatory_preferences (guild_id, user_id, follow_digest, correction_digest, follow_since,
           correction_since, digest_due_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (guild_id, user_id) DO UPDATE SET follow_digest = excluded.follow_digest,
           correction_digest = excluded.correction_digest, follow_since = excluded.follow_since,
           correction_since = excluded.correction_since, digest_due_at = excluded.digest_due_at, digest_retry_at = 0`,
        [
          guild,
          user,
          follows,
          corrections,
          current?.follow_digest && follows ? current.follow_since : now,
          current?.correction_digest && corrections ? current.correction_since : now,
          follows || corrections ? (current?.digest_due_at ?? now + WEEK) : null,
        ],
      );
    });
  }

  dueDigests(limit = 10): DigestPreference[] {
    const now = this.clock();
    return this.db.all(
      `SELECT p.* FROM observatory_preferences p
      LEFT JOIN feature_switches f ON f.guild_id = p.guild_id AND f.feature = 'forecasts'
      LEFT JOIN feature_switches r ON r.guild_id = p.guild_id AND r.feature = 'research'
      WHERE digest_due_at <= ? AND digest_retry_at <= ?
        AND ((follow_digest = 1 AND COALESCE(f.enabled, 1) = 1) OR
             (correction_digest = 1 AND COALESCE(r.enabled, 1) = 1))
      ORDER BY digest_due_at, p.guild_id, p.user_id LIMIT ?`,
      [now, now, limit],
    );
  }

  settleDigest(
    pref: DigestPreference,
    through: number,
    retry = false,
    active = { follow: true, correction: true },
  ): void {
    if (retry) {
      this.db.run(
        `UPDATE observatory_preferences SET digest_retry_at = ?
        WHERE guild_id = ? AND user_id = ? AND digest_due_at = ?`,
        [this.clock() + 86_400_000, pref.guild_id, pref.user_id, pref.digest_due_at],
      );
      return;
    }
    this.db.run(
      `UPDATE observatory_preferences SET digest_due_at = ?, digest_retry_at = 0,
      follow_since = MAX(follow_since, ?), correction_since = MAX(correction_since, ?)
      WHERE guild_id = ? AND user_id = ? AND digest_due_at = ? AND follow_digest = ? AND correction_digest = ?`,
      [
        this.clock() + WEEK,
        active.follow ? through : pref.follow_since,
        active.correction ? through : pref.correction_since,
        pref.guild_id,
        pref.user_id,
        pref.digest_due_at,
        pref.follow_digest,
        pref.correction_digest,
      ],
    );
  }

  updates(
    guild: string,
    user: string,
    after: number,
    through: number,
    limit = 10,
    offset = 0,
  ): ObservatoryUpdate[] {
    return this.db.all(
      `WITH follows AS (
        SELECT kind, subject, MAX(followed_at, ?) AS since FROM observatory_follows
        WHERE guild_id = ? AND user_id = ?
      ), questions AS (
        SELECT q.*, MIN(f.since) AS since FROM forecast_questions q JOIN follows f ON
          (f.kind = 'question' AND f.subject = CAST(q.id AS TEXT)) OR
          (f.kind = 'technology' AND f.subject = q.tracker_slug)
        WHERE q.guild_id = ? GROUP BY q.id
      ), activities AS (
        SELECT v.created_at AS at, 'milestone' AS kind, t.name AS title, v.change AS detail,
         NULL AS question_id, i.id AS item_id, i.url AS url FROM follows f
        JOIN ein_trackers t ON f.kind = 'technology' AND t.slug = f.subject AND t.guild_id = ?
        JOIN ein_tracker_versions v ON v.tracker_id = t.id AND v.created_at > f.since
        LEFT JOIN ein_items i ON i.id = v.item_id AND i.guild_id = t.guild_id AND i.status = 'published'
        WHERE v.item_id IS NULL OR i.id IS NOT NULL
        UNION ALL
        SELECT e.attached_at, 'evidence', i.title, q.title, q.id, i.id, i.url FROM questions q
        JOIN forecast_evidence e ON e.question_id = q.id AND e.attached_at > q.since
        JOIN ein_items i ON i.id = e.item_id AND i.guild_id = q.guild_id AND i.status IN ('published','archived')
        UNION ALL
        SELECT q.resolved_at, 'resolved', q.title, CASE q.outcome WHEN 1 THEN 'YES' ELSE 'NO' END, q.id, NULL, NULL
        FROM questions q WHERE q.status = 'resolved' AND q.resolved_at > q.since
        UNION ALL
        SELECT q.created_at, 'question', q.title, NULL, q.id, NULL, NULL FROM questions q WHERE q.created_at > q.since
      ) SELECT *, COUNT(*) OVER () AS total FROM activities WHERE at <= ?
        ORDER BY at DESC, kind, question_id DESC, item_id DESC, title LIMIT ? OFFSET ?`,
      [after, guild, user, guild, guild, through, limit, offset],
    );
  }

  corrections(guild: string, user: string, after: number, through: number, limit = 8): ObservatoryUpdate[] {
    return this.db.all(
      `SELECT c.created_at AS at, 'correction' AS kind, i.title,
          c.kind AS detail, NULL AS question_id, i.id AS item_id,
          i.url, COUNT(*) OVER () AS total FROM ein_saved s
        JOIN ein_corrections c ON c.guild_id = s.guild_id AND c.item_id = s.item_id
        JOIN ein_items i ON i.id = s.item_id AND i.guild_id = s.guild_id
        WHERE s.guild_id = ? AND s.user_id = ? AND c.created_at > ? AND c.created_at >= s.created_at
          AND c.created_at <= ? AND i.status IN ('published', 'archived')
        ORDER BY c.created_at DESC, c.id DESC LIMIT ?`,
      [guild, user, after, through, limit],
    );
  }

  saved(
    guild: string,
    user: string,
    offset = 0,
  ): Array<ItemRow & { correction: string | null; link_broken: 1 | null }> {
    return this.db.all(
      `SELECT i.*, (SELECT kind FROM ein_corrections c WHERE c.guild_id = i.guild_id AND c.item_id = i.id
        ORDER BY c.id DESC LIMIT 1) AS correction, CASE WHEN l.state = 'broken' THEN 1 END AS link_broken
        FROM ein_saved s
        JOIN ein_items i ON i.id = s.item_id AND i.guild_id = s.guild_id
        LEFT JOIN research_link_checks l ON l.guild_id = i.guild_id AND l.item_id = i.id AND l.original_url = i.url
        WHERE s.guild_id = ? AND s.user_id = ? AND i.status IN ('published','archived')
        ORDER BY s.created_at DESC, s.item_id DESC LIMIT 15 OFFSET ?`,
      [guild, user, offset],
    );
  }

  forget(guild: string, user: string): number {
    return this.db.tx(
      () =>
        this.db.run('DELETE FROM observatory_follows WHERE guild_id = ? AND user_id = ?', [guild, user])
          .changes +
        this.db.run('DELETE FROM observatory_preferences WHERE guild_id = ? AND user_id = ?', [guild, user])
          .changes +
        this.db.run('DELETE FROM ein_saved WHERE guild_id = ? AND user_id = ?', [guild, user]).changes,
    );
  }
}
