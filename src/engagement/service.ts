import { createHmac, randomBytes, randomInt } from 'node:crypto';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { DISCUSSION_TOPICS, type TopicCategory } from '../templates/content.js';

/**
 * Community engagement without manipulative mechanics: no streaks, no DMs, no leaderboards by default.
 * Only aggregate counters are stored — never message content.
 */
export class EngagementService {
  private secret: string | null = null;

  constructor(private readonly db: Database) {}

  /** Per-installation secret for anonymous-suggestion hashing (generated once, stored locally). */
  private hmacKey(): string {
    if (this.secret) return this.secret;
    const row = this.db.get<{ value: string }>(
      "SELECT value FROM runtime_state WHERE key = 'suggestion-secret'",
    );
    if (row) return (this.secret = row.value);
    const s = randomBytes(32).toString('hex');
    this.db.run("INSERT OR IGNORE INTO runtime_state (key, value) VALUES ('suggestion-secret', ?)", [s]);
    return (this.secret = this.db.get<{ value: string }>(
      "SELECT value FROM runtime_state WHERE key = 'suggestion-secret'",
    )!.value);
  }

  authorHash(guildId: string, userId: string): string {
    return createHmac('sha256', this.hmacKey()).update(`${guildId}:${userId}`).digest('hex').slice(0, 32);
  }

  suggestionsToday(guildId: string, userId: string): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ? AND author_hash = ? AND created_at > ?',
        [guildId, this.authorHash(guildId, userId), Date.now() - 864e5],
      )?.n ?? 0
    );
  }

  addSuggestion(guildId: string, userId: string, content: string, anonymous: boolean): number {
    return this.db.run(
      'INSERT INTO suggestions (guild_id, author_hash, anonymous, author_id, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        guildId,
        this.authorHash(guildId, userId),
        anonymous ? 1 : 0,
        anonymous ? null : userId,
        content.slice(0, 1500),
        Date.now(),
      ],
    ).lastInsertRowid;
  }

  setSuggestionMessage(id: number, messageId: string) {
    this.db.run('UPDATE suggestions SET message_id = ? WHERE id = ?', [messageId, id]);
  }

  setSuggestionStatus(guildId: string, id: number, status: 'open' | 'planned' | 'done' | 'declined') {
    return (
      this.db.run('UPDATE suggestions SET status = ? WHERE guild_id = ? AND id = ?', [status, guildId, id])
        .changes === 1
    );
  }

  addFeedback(guildId: string, userId: string | null, category: string, content: string): number {
    return this.db.run(
      'INSERT INTO feedback (guild_id, user_id, category, content, created_at) VALUES (?, ?, ?, ?, ?)',
      [guildId, userId, category, content.slice(0, 1500), Date.now()],
    ).lastInsertRowid;
  }

  /** Count a message; returns a newly reached milestone (if any). */
  recordMessage(guildId: string, userId: string, milestones: number[]): number | null {
    const t = Date.now();
    const day = new Date(t).toISOString().slice(0, 10);
    this.db.run(
      `INSERT INTO member_stats (guild_id, user_id, messages, first_seen_at, last_message_at) VALUES (?, ?, 1, ?, ?)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET messages = messages + 1, last_message_at = excluded.last_message_at`,
      [guildId, userId, t, t],
    );
    this.db.run(
      'INSERT INTO daily_stats (guild_id, day, messages) VALUES (?, ?, 1) ON CONFLICT (guild_id, day) DO UPDATE SET messages = messages + 1',
      [guildId, day],
    );
    const row = this.db.get<{ messages: number; milestones: string }>(
      'SELECT messages, milestones FROM member_stats WHERE guild_id = ? AND user_id = ?',
      [guildId, userId],
    )!;
    if (!milestones.includes(row.messages)) return null;
    const reached = parseJson<number[]>(row.milestones, []);
    if (reached.includes(row.messages)) return null;
    this.db.run('UPDATE member_stats SET milestones = ? WHERE guild_id = ? AND user_id = ?', [
      JSON.stringify([...reached, row.messages]),
      guildId,
      userId,
    ]);
    return row.messages;
  }

  recordMembership(guildId: string, kind: 'joins' | 'leaves') {
    const day = new Date().toISOString().slice(0, 10);
    const col = kind === 'joins' ? 'joins' : 'leaves';
    this.db.run(
      `INSERT INTO daily_stats (guild_id, day, ${col}) VALUES (?, ?, 1) ON CONFLICT (guild_id, day) DO UPDATE SET ${col} = ${col} + 1`,
      [guildId, day],
    );
  }

  profile(guildId: string, userId: string) {
    return this.db.get<{
      messages: number;
      first_seen_at: number;
      last_message_at: number | null;
      milestones: string;
    }>(
      'SELECT messages, first_seen_at, last_message_at, milestones FROM member_stats WHERE guild_id = ? AND user_id = ?',
      [guildId, userId],
    );
  }

  guildStats(guildId: string, days = 30) {
    const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const totals = this.db.get<{
      messages: number | null;
      joins: number | null;
      leaves: number | null;
      verified: number | null;
    }>(
      'SELECT SUM(messages) AS messages, SUM(joins) AS joins, SUM(leaves) AS leaves, SUM(verified) AS verified FROM daily_stats WHERE guild_id = ? AND day >= ?',
      [guildId, since],
    );
    const active =
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM member_stats WHERE guild_id = ? AND last_message_at > ?',
        [guildId, Date.now() - days * 864e5],
      )?.n ?? 0;
    const suggestions =
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ? AND status = 'open'",
        [guildId],
      )?.n ?? 0;
    return {
      days,
      messages: totals?.messages ?? 0,
      joins: totals?.joins ?? 0,
      leaves: totals?.leaves ?? 0,
      verified: totals?.verified ?? 0,
      activeMembers: active,
      openSuggestions: suggestions,
    };
  }

  /** A discussion prompt not used recently (optionally from one category). */
  pickTopic(guildId: string, category?: TopicCategory): { q: string; c: TopicCategory } {
    const pool = DISCUSSION_TOPICS.map((t, i) => ({ ...t, i })).filter((t) => !category || t.c === category);
    // Avoid repeats for about a third of the pool (at least 20 picks when the whole list is used).
    const recent = new Set(
      this.db
        .all<{ topic_idx: number }>(
          'SELECT topic_idx FROM topic_history WHERE guild_id = ? ORDER BY posted_at DESC LIMIT ?',
          [guildId, Math.max(5, Math.floor(DISCUSSION_TOPICS.length / 3))],
        )
        .map((r) => r.topic_idx),
    );
    const fresh = pool.filter((t) => !recent.has(t.i));
    const choices = fresh.length ? fresh : pool;
    const pick = choices[randomInt(choices.length)]!;
    this.db.run('INSERT INTO topic_history (guild_id, topic_idx, posted_at) VALUES (?, ?, ?)', [
      guildId,
      pick.i,
      Date.now(),
    ]);
    return { q: pick.q, c: pick.c };
  }

  /** Right-to-erasure helper: remove stored data about a member. Moderation cases are retained for safety. */
  forgetMember(guildId: string, userId: string): number {
    let n = 0;
    n += this.db.run('DELETE FROM member_stats WHERE guild_id = ? AND user_id = ?', [
      guildId,
      userId,
    ]).changes;
    n += this.db.run('DELETE FROM si_history WHERE guild_id = ? AND user_id = ?', [guildId, userId]).changes;
    n += this.db.run('DELETE FROM feedback WHERE guild_id = ? AND user_id = ?', [guildId, userId]).changes;
    n += this.db.run('UPDATE suggestions SET author_id = NULL WHERE guild_id = ? AND author_id = ?', [
      guildId,
      userId,
    ]).changes;
    n += this.db.run('DELETE FROM radar_watchlists WHERE guild_id = ? AND user_id = ?', [
      guildId,
      userId,
    ]).changes;
    n += this.db.run('DELETE FROM ein_saved WHERE guild_id = ? AND user_id = ?', [guildId, userId]).changes;
    n += this.db.run('DELETE FROM join_events WHERE guild_id = ? AND user_id = ?', [guildId, userId]).changes;
    // Horizon drafts and ballots are private. Accepted entries are the public, permanent archive.
    n += this.db.run('DELETE FROM horizon_drafts WHERE guild_id = ? AND author_id = ?', [
      guildId,
      userId,
    ]).changes;
    n += this.db.run(
      'DELETE FROM horizon_ballots WHERE voter_id = ? AND entry_id IN (SELECT id FROM horizon_entries WHERE guild_id = ?)',
      [userId, guildId],
    ).changes;
    return n;
  }
}
