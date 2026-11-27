/**
 * Community growth analytics: daily aggregate snapshots, period reports, member-count milestones.
 * Everything here is aggregate. Counts come from Discord (member count) and EPOCH's own event records.
 */
import type { Database } from '../database/db.js';
import { localDay, periodStart, zonedParts, zonedTime } from './time.js';

export interface Snapshot {
  day: string;
  members: number;
  verified: number | null;
  joins: number;
  leaves: number;
  verifications: number;
  bumps: number;
}

export interface PeriodSummary {
  period: 'daily' | 'weekly' | 'monthly';
  start: number;
  end: number;
  startDay: string;
  joins: number;
  leaves: number;
  net: number;
  verifications: number;
  verificationRate: number | null;
  bumps: number;
  partnershipJoins: number;
  membersStart: number | null;
  membersEnd: number | null;
  unknownAttribution: number;
}

export class GrowthService {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  private count(sql: string, args: Array<string | number>): number {
    return this.db.get<{ n: number }>(sql, args)?.n ?? 0;
  }

  /** Raw counts for [from, to). */
  window(guildId: string, from: number, to: number) {
    const joins = this.count(
      'SELECT COUNT(*) AS n FROM recruitment_events WHERE guild_id = ? AND joined_at >= ? AND joined_at < ?',
      [guildId, from, to],
    );
    const leaves = this.count(
      'SELECT COUNT(*) AS n FROM recruitment_events WHERE guild_id = ? AND left_at >= ? AND left_at < ?',
      [guildId, from, to],
    );
    const verifications = this.count(
      'SELECT COUNT(*) AS n FROM recruitment_events WHERE guild_id = ? AND verified_at >= ? AND verified_at < ?',
      [guildId, from, to],
    );
    const verifiedOfJoins = this.count(
      'SELECT COUNT(*) AS n FROM recruitment_events WHERE guild_id = ? AND joined_at >= ? AND joined_at < ? AND verified_at IS NOT NULL',
      [guildId, from, to],
    );
    const bumps = this.count(
      'SELECT COUNT(*) AS n FROM promotion_events WHERE guild_id = ? AND created_at >= ? AND created_at < ?',
      [guildId, from, to],
    );
    const partnershipJoins = this.count(
      "SELECT COUNT(*) AS n FROM recruitment_events WHERE guild_id = ? AND joined_at >= ? AND joined_at < ? AND source_key = 'partnerships'",
      [guildId, from, to],
    );
    const unknownAttribution = this.count(
      "SELECT COUNT(*) AS n FROM recruitment_events WHERE guild_id = ? AND joined_at >= ? AND joined_at < ? AND confidence = 'unknown'",
      [guildId, from, to],
    );
    return { joins, leaves, verifications, verifiedOfJoins, bumps, partnershipJoins, unknownAttribution };
  }

  /** Upsert today's snapshot (idempotent; re-running the same day overwrites with fresher numbers). */
  snapshot(
    guildId: string,
    members: number,
    verified: number | null,
    tz: string,
    now = this.clock(),
  ): Snapshot {
    const day = localDay(now, tz);
    const start = periodStart('daily', tz, now);
    const w = this.window(guildId, start, now + 1);
    this.db.run(
      `INSERT INTO growth_snapshots (guild_id, day, members, verified, joins, leaves, verifications, bumps, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, day) DO UPDATE SET members = excluded.members, verified = excluded.verified, joins = excluded.joins,
         leaves = excluded.leaves, verifications = excluded.verifications, bumps = excluded.bumps`,
      [guildId, day, members, verified, w.joins, w.leaves, w.verifications, w.bumps, now],
    );
    return {
      day,
      members,
      verified,
      joins: w.joins,
      leaves: w.leaves,
      verifications: w.verifications,
      bumps: w.bumps,
    };
  }

  /** When aggregate tracking began for this guild (first snapshot), or null. */
  trackingSince(guildId: string): number | null {
    return (
      this.db.get<{ t: number | null }>(
        'SELECT MIN(created_at) AS t FROM growth_snapshots WHERE guild_id = ?',
        [guildId],
      )?.t ?? null
    );
  }

  snapshots(guildId: string, limit = 60): Snapshot[] {
    return this.db.all<Snapshot>(
      'SELECT day, members, verified, joins, leaves, verifications, bumps FROM growth_snapshots WHERE guild_id = ? ORDER BY day DESC LIMIT ?',
      [guildId, limit],
    );
  }

  private membersOn(guildId: string, day: string, atOrBefore = true): number | null {
    return (
      this.db.get<{ members: number }>(
        `SELECT members FROM growth_snapshots WHERE guild_id = ? AND day ${atOrBefore ? '<=' : '>='} ? ORDER BY day ${atOrBefore ? 'DESC' : 'ASC'} LIMIT 1`,
        [guildId, day],
      )?.members ?? null
    );
  }

  /** The *previous complete* period (yesterday / last week / last month) — what a report covers. */
  previousPeriod(
    period: PeriodSummary['period'],
    tz: string,
    now = this.clock(),
  ): { start: number; end: number } {
    const end = periodStart(period, tz, now);
    const p = zonedParts(end - 1, tz);
    const start =
      period === 'daily'
        ? zonedTime(tz, p.year, p.month, p.day)
        : period === 'weekly'
          ? periodStart('weekly', tz, end - 1)
          : zonedTime(tz, p.year, p.month, 1);
    return { start, end };
  }

  summary(
    guildId: string,
    period: PeriodSummary['period'],
    start: number,
    end: number,
    tz: string,
  ): PeriodSummary {
    const w = this.window(guildId, start, end);
    const startDay = localDay(start, tz);
    return {
      period,
      start,
      end,
      startDay,
      joins: w.joins,
      leaves: w.leaves,
      net: w.joins - w.leaves,
      verifications: w.verifications,
      verificationRate: w.joins ? w.verifiedOfJoins / w.joins : null,
      bumps: w.bumps,
      partnershipJoins: w.partnershipJoins,
      membersStart: this.membersOn(guildId, localDay(start - 1, tz)),
      membersEnd: this.membersOn(guildId, localDay(end - 1, tz)),
      unknownAttribution: w.unknownAttribution,
    };
  }

  /** Reserve a report slot; false when this period's report was already published. */
  claimReport(guildId: string, period: string, startDay: string): number | null {
    const r = this.db.run(
      'INSERT OR IGNORE INTO growth_reports (guild_id, period, period_start, created_at) VALUES (?, ?, ?, ?)',
      [guildId, period, startDay, this.clock()],
    );
    return r.changes ? r.lastInsertRowid : null;
  }

  setReportMessage(id: number, channelId: string, messageId: string): void {
    this.db.run('UPDATE growth_reports SET channel_id = ?, message_id = ? WHERE id = ?', [
      channelId,
      messageId,
      id,
    ]);
  }

  releaseReport(id: number): void {
    this.db.run('DELETE FROM growth_reports WHERE id = ? AND message_id IS NULL', [id]);
  }

  /**
   * Milestones newly reached by `members`. The first call for a guild records every threshold already
   * passed as a silent baseline, so deploying EPOCH to an established server announces nothing old.
   */
  reachMilestones(guildId: string, members: number, thresholds: number[]): number[] {
    return this.db.tx(() => {
      const first = !this.db.get('SELECT 1 FROM community_milestones WHERE guild_id = ? LIMIT 1', [guildId]);
      const out: number[] = [];
      for (const th of [...new Set(thresholds)].sort((a, b) => a - b)) {
        if (members < th) continue;
        const r = this.db.run(
          'INSERT OR IGNORE INTO community_milestones (guild_id, threshold, member_count, reached_at, announced) VALUES (?, ?, ?, ?, ?)',
          [guildId, th, members, this.clock(), first ? 1 : 0],
        );
        if (r.changes && !first) out.push(th);
      }
      // A baseline row for "nothing reached yet" keeps the first-run rule from re-triggering later.
      if (first && !out.length)
        this.db.run(
          'INSERT OR IGNORE INTO community_milestones (guild_id, threshold, member_count, reached_at, announced) VALUES (?, 0, ?, ?, 1)',
          [guildId, members, this.clock()],
        );
      return out;
    });
  }

  markAnnounced(guildId: string, threshold: number): void {
    this.db.run('UPDATE community_milestones SET announced = 1 WHERE guild_id = ? AND threshold = ?', [
      guildId,
      threshold,
    ]);
  }

  milestones(guildId: string) {
    return this.db.all<{ threshold: number; member_count: number; reached_at: number; announced: number }>(
      'SELECT threshold, member_count, reached_at, announced FROM community_milestones WHERE guild_id = ? AND threshold > 0 ORDER BY threshold',
      [guildId],
    );
  }
}
