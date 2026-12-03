import type { Database } from '../database/db.js';

export interface ReadingClub {
  id: number;
  guild_id: string;
  item_id: number;
  title: string;
  url: string;
  evidence: string | null;
  verification: string | null;
  flagged: string | null;
  selected_by: string | null;
  guide: string | null;
  channel_id: string | null;
  message_id: string | null;
  thread_id: string | null;
  event_id: string | null;
  meets_at: number | null;
  members: number;
}

const MAX_MEMBERS = 200;

const SELECT = `SELECT c.*, (SELECT COUNT(*) FROM research_reading_club_members m
    WHERE m.guild_id = c.guild_id AND m.club_id = c.id) AS members, i.title, i.url, COALESCE(i.source_class, i.evidence) AS evidence, i.verification, i.flagged
  FROM research_reading_clubs c JOIN ein_items i ON i.id = c.item_id AND i.guild_id = c.guild_id`;

export class ReadingClubs {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  get(guild: string, id: number): ReadingClub | undefined {
    return this.db.get(`${SELECT} WHERE c.guild_id = ? AND c.id = ?`, [guild, id]);
  }

  list(guild: string): ReadingClub[] {
    return this.db.all(
      `${SELECT} WHERE c.guild_id = ?
      ORDER BY (c.thread_id IS NULL) DESC, c.id DESC LIMIT 15`,
      [guild],
    );
  }

  nominate(guild: string, user: string, item: number): ReadingClub {
    return this.db.tx(() => {
      const prior = this.db.get<ReadingClub>(`${SELECT} WHERE c.guild_id = ? AND c.item_id = ?`, [
        guild,
        item,
      ]);
      if (prior) return prior;
      const rate = this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM research_reading_clubs
        WHERE guild_id = ? AND nominated_by = ? AND nominated_at >= ?`,
        [guild, user, this.clock() - 86_400_000],
      )!.n;
      if (rate >= 3) throw new Error('You can nominate up to three papers per day.');
      const r = this.db.run(
        `INSERT INTO research_reading_clubs (guild_id, item_id, nominated_by, nominated_at)
        SELECT guild_id, id, ?, ? FROM ein_items WHERE guild_id = ? AND id = ?
        AND status IN ('published','archived') AND duplicate_of IS NULL
        AND (source_class IN ('peer-reviewed','preprint','technical-report','trial-registry')
          OR evidence IN ('peer-reviewed','preprint','clinical-trial','review-study'))
        AND COALESCE(flagged,'') NOT IN ('retracted','retraction') AND COALESCE(verification,'') != 'retracted'`,
        [user, this.clock(), guild, item],
      );
      if (!r.changes)
        throw new Error('Choose an available paper, technical report, or trial from the research library.');
      return this.get(guild, r.lastInsertRowid)!;
    });
  }

  select(guild: string, id: number, curator: string, guide: string | null): ReadingClub {
    const current = this.get(guild, id);
    if (!current) throw new Error('Unknown reading-club nomination.');
    if (
      current.flagged === 'retraction' ||
      current.flagged === 'retracted' ||
      current.verification === 'retracted'
    )
      throw new Error('This research has been retracted.');
    if (current.thread_id) return current;
    this.db.run(
      `UPDATE research_reading_clubs SET selected_by = ?, guide = COALESCE(?, guide)
      WHERE guild_id = ? AND id = ? AND thread_id IS NULL`,
      [curator, guide, guild, id],
    );
    return this.get(guild, id)!;
  }

  /** Join a club; returns false if already a member. */
  join(guild: string, id: number, user: string): boolean {
    const club = this.get(guild, id);
    if (!club) throw new Error('Unknown reading-club nomination.');
    if (club.members >= MAX_MEMBERS) throw new Error('This reading club is full.');
    return (
      this.db.run(
        'INSERT OR IGNORE INTO research_reading_club_members (guild_id, club_id, user_id, joined_at) VALUES (?, ?, ?, ?)',
        [guild, id, user, this.clock()],
      ).changes > 0
    );
  }

  leave(guild: string, id: number, user: string): boolean {
    return (
      this.db.run(
        'DELETE FROM research_reading_club_members WHERE guild_id = ? AND club_id = ? AND user_id = ?',
        [guild, id, user],
      ).changes > 0
    );
  }

  members(guild: string, id: number): string[] {
    return this.db
      .all<{ user_id: string }>(
        'SELECT user_id FROM research_reading_club_members WHERE guild_id = ? AND club_id = ? ORDER BY joined_at',
        [guild, id],
      )
      .map((r) => r.user_id);
  }

  rememberMeeting(guild: string, id: number, eventId: string, at: number): void {
    this.db.run(
      'UPDATE research_reading_clubs SET event_id = ?, meets_at = ? WHERE guild_id = ? AND id = ?',
      [eventId, at, guild, id],
    );
  }

  rememberPost(
    guild: string,
    id: number,
    channel: string,
    message: string | null,
    thread: string | null,
  ): void {
    this.db.run(
      `UPDATE research_reading_clubs SET channel_id = ?, message_id = ?, thread_id = ?
      WHERE guild_id = ? AND id = ?`,
      [channel, message, thread, guild, id],
    );
  }

  forget(guild: string, user: string): number {
    return this.db.tx(
      () =>
        this.db.run(
          'UPDATE research_reading_clubs SET nominated_by = NULL WHERE guild_id = ? AND nominated_by = ?',
          [guild, user],
        ).changes +
        this.db.run(
          'UPDATE research_reading_clubs SET selected_by = NULL WHERE guild_id = ? AND selected_by = ?',
          [guild, user],
        ).changes +
        this.db.run('DELETE FROM research_reading_club_members WHERE guild_id = ? AND user_id = ?', [
          guild,
          user,
        ]).changes,
    );
  }
}

const MAX_AHEAD_MS = 60 * 86_400_000;

/**
 * A meeting time: "2026-12-10 18:00" (UTC) or relative like "3d" / "2h30m". Returns epoch ms or an error.
 * Must be at least 10 minutes and at most 60 days ahead.
 */
export function parseMeetingTime(
  input: string,
  now: number,
  relative: (s: string) => number | null,
): number | string {
  const text = input.trim();
  const abs = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?:\s*UTC|Z)?$/i.exec(text);
  let at: number;
  if (abs) {
    const [, y, mo, d, h, mi] = abs.map(Number) as [number, number, number, number, number, number];
    at = Date.UTC(y, mo - 1, d, h, mi);
    const check = new Date(at);
    if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59)
      return 'That date does not exist.';
  } else {
    const ms = relative(text);
    if (ms === null) return 'Use a UTC time like `2026-12-10 18:00`, or a delay like `3d` or `2h30m`.';
    at = now + ms;
  }
  if (at < now + 10 * 60_000) return 'The meeting must be at least 10 minutes from now.';
  if (at > now + MAX_AHEAD_MS) return 'The meeting must be within 60 days.';
  return at;
}
