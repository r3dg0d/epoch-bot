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
}

const SELECT = `SELECT c.*, i.title, i.url, COALESCE(i.source_class, i.evidence) AS evidence, i.verification, i.flagged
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
        ).changes,
    );
  }
}
