/**
 * Recruitment attribution: which invite (and so which recruitment source) brought a member in.
 *
 * Discord does not tell bots which invite a member used. The supported method is comparing invite use
 * counts before and after a join (GET /guilds/{id}/invites, Manage Server). That is only reliable when
 * exactly one invite's count rose by exactly one. Simultaneous joins, deleted or expired invites, vanity
 * URLs and missing permissions all make it ambiguous — those joins are recorded as `unknown`, never guessed.
 */
import type { Database } from '../database/db.js';

export const BUILTIN_SOURCES: Array<[string, string]> = [
  ['disboard', 'DISBOARD'],
  ['topgg', 'Top.gg'],
  ['discadia', 'Discadia'],
  ['discordme', 'Discord.me'],
  ['discordservers', 'DiscordServers'],
  ['reddit', 'Reddit'],
  ['x-twitter', 'X'],
  ['bluesky', 'Bluesky'],
  ['grivio', 'Grivio'],
  ['youtube', 'YouTube'],
  ['forums', 'Forums'],
  ['partnerships', 'Community partnerships'],
  ['personal', 'Personal invitations'],
  ['website', 'Official website'],
  ['other', 'Other'],
];

export const VANITY = '__vanity__';

export interface LiveInvite {
  code: string;
  uses: number;
  maxUses: number | null;
  expiresAt: number | null;
  channelId: string | null;
  inviterId: string | null;
}

export interface Attribution {
  confidence: 'exact' | 'vanity' | 'unknown';
  code: string | null;
  reason: string;
}

/** Pure attribution from a before/after comparison of invite use counts. */
export function attribute(
  before: ReadonlyMap<string, { uses: number; maxUses: number | null }>,
  after: readonly LiveInvite[] | null,
  vanity: { before: number | null; after: number | null } = { before: null, after: null },
): Attribution {
  if (!after)
    return { confidence: 'unknown', code: null, reason: 'invites unavailable (missing Manage Server?)' };
  const increased: Array<{ code: string; delta: number }> = [];
  for (const inv of after) {
    const prev = before.get(inv.code)?.uses ?? 0;
    if (inv.uses > prev) increased.push({ code: inv.code, delta: inv.uses - prev });
  }
  const live = new Set(after.map((i) => i.code));
  // An invite that vanished may have been consumed by this join (e.g. its last use) — or simply deleted.
  const vanished = [...before.entries()].filter(
    ([code, b]) => code !== VANITY && !live.has(code) && b.uses >= 0,
  );
  const vanityDelta =
    vanity.before !== null && vanity.after !== null ? Math.max(0, vanity.after - vanity.before) : 0;
  const total = increased.reduce((a, x) => a + x.delta, 0) + vanityDelta;

  if (total === 1 && increased.length === 1 && !vanished.length)
    return { confidence: 'exact', code: increased[0]!.code, reason: 'single invite use' };
  if (total === 1 && vanityDelta === 1 && !vanished.length)
    return { confidence: 'vanity', code: null, reason: 'vanity URL' };
  if (total > 1)
    return {
      confidence: 'unknown',
      code: null,
      reason: `${total} uses since last check (simultaneous joins)`,
    };
  if (vanished.length)
    return { confidence: 'unknown', code: null, reason: 'an invite was deleted or expired' };
  return { confidence: 'unknown', code: null, reason: 'no invite use observed' };
}

export interface SourceStats {
  source: string;
  label: string;
  joins: number;
  verified: number;
  stayed: number;
}

export class RecruitmentService {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  seed(guildId: string): number {
    let n = 0;
    for (const [key, label] of BUILTIN_SOURCES)
      n += this.db.run(
        'INSERT OR IGNORE INTO recruitment_sources (guild_id, key, label, builtin, enabled, created_at) VALUES (?, ?, ?, 1, 1, ?)',
        [guildId, key, label, this.clock()],
      ).changes;
    return n;
  }

  sources(guildId: string) {
    return this.db.all<{ key: string; label: string; builtin: number; enabled: number }>(
      'SELECT key, label, builtin, enabled FROM recruitment_sources WHERE guild_id = ? ORDER BY builtin DESC, label',
      [guildId],
    );
  }

  addSource(guildId: string, key: string, label: string): void {
    if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(key))
      throw new Error('Source keys are 2–32 lowercase letters, digits or hyphens.');
    const r = this.db.run(
      'INSERT OR IGNORE INTO recruitment_sources (guild_id, key, label, builtin, enabled, created_at) VALUES (?, ?, ?, 0, 1, ?)',
      [guildId, key, label.slice(0, 60), this.clock()],
    );
    if (!r.changes) throw new Error(`Source \`${key}\` already exists.`);
  }

  /** Stored counts as a map (the "before" side of attribution). */
  snapshot(guildId: string): Map<string, { uses: number; maxUses: number | null }> {
    return new Map(
      this.db
        .all<{ code: string; uses: number; max_uses: number | null }>(
          "SELECT code, uses, max_uses FROM recruitment_invites WHERE guild_id = ? AND status != 'deleted'",
          [guildId],
        )
        .map((r) => [r.code, { uses: r.uses, maxUses: r.max_uses }]),
    );
  }

  /** Store the live invite list (new invites are tracked without a source; vanished ones marked deleted). */
  sync(guildId: string, live: readonly LiveInvite[], vanityUses: number | null = null): void {
    const t = this.clock();
    this.db.tx(() => {
      const seen = new Set<string>();
      for (const inv of live) {
        seen.add(inv.code);
        this.db.run(
          `INSERT INTO recruitment_invites (guild_id, code, channel_id, inviter_id, uses, max_uses, expires_at, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
           ON CONFLICT (guild_id, code) DO UPDATE SET uses = excluded.uses, max_uses = excluded.max_uses,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at,
             status = CASE WHEN recruitment_invites.status = 'deleted' THEN 'active' ELSE recruitment_invites.status END,
             last_used_at = CASE WHEN excluded.uses > recruitment_invites.uses THEN excluded.updated_at ELSE recruitment_invites.last_used_at END`,
          [guildId, inv.code, inv.channelId, inv.inviterId, inv.uses, inv.maxUses, inv.expiresAt, t, t],
        );
      }
      if (vanityUses !== null) {
        seen.add(VANITY);
        this.db.run(
          `INSERT INTO recruitment_invites (guild_id, code, uses, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)
           ON CONFLICT (guild_id, code) DO UPDATE SET uses = excluded.uses, updated_at = excluded.updated_at`,
          [guildId, VANITY, vanityUses, t, t],
        );
      }
      for (const code of this.snapshot(guildId).keys())
        if (!seen.has(code) && code !== VANITY)
          this.db.run(
            "UPDATE recruitment_invites SET status = 'deleted', updated_at = ? WHERE guild_id = ? AND code = ?",
            [t, guildId, code],
          );
    });
  }

  /** Attribute a join, record it, and refresh stored counts. */
  onJoin(
    guildId: string,
    userId: string,
    live: readonly LiveInvite[] | null,
    vanityUses: number | null,
  ): Attribution {
    const before = this.snapshot(guildId);
    const a = attribute(before, live, { before: before.get(VANITY)?.uses ?? null, after: vanityUses });
    const source =
      a.code !== null
        ? (this.db.get<{ source_key: string | null }>(
            'SELECT source_key FROM recruitment_invites WHERE guild_id = ? AND code = ?',
            [guildId, a.code],
          )?.source_key ?? null)
        : null;
    this.db.run(
      'INSERT INTO recruitment_events (guild_id, user_id, joined_at, invite_code, source_key, confidence, reason) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [guildId, userId, this.clock(), a.code, source, a.confidence, a.reason],
    );
    if (live) this.sync(guildId, live, vanityUses);
    return a;
  }

  markVerified(guildId: string, userId: string): void {
    this.db.run(
      `UPDATE recruitment_events SET verified_at = ? WHERE id = (SELECT id FROM recruitment_events WHERE guild_id = ? AND user_id = ?
         AND verified_at IS NULL ORDER BY joined_at DESC LIMIT 1)`,
      [this.clock(), guildId, userId],
    );
  }

  markLeft(guildId: string, userId: string): void {
    this.db.run(
      `UPDATE recruitment_events SET left_at = ? WHERE id = (SELECT id FROM recruitment_events WHERE guild_id = ? AND user_id = ?
         AND left_at IS NULL ORDER BY joined_at DESC LIMIT 1)`,
      [this.clock(), guildId, userId],
    );
  }

  /** Assign an existing invite code to a source (registering it if EPOCH has not seen it yet). */
  register(
    guildId: string,
    code: string,
    source: string,
    opts: { createdByEpoch?: boolean; channelId?: string | null } = {},
  ): void {
    if (!this.sources(guildId).some((s) => s.key === source))
      throw new Error(`Unknown source \`${source}\`.`);
    const t = this.clock();
    this.db.run(
      `INSERT INTO recruitment_invites (guild_id, code, source_key, channel_id, created_by_epoch, uses, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 'active', ?, ?)
       ON CONFLICT (guild_id, code) DO UPDATE SET source_key = excluded.source_key, status = 'active', updated_at = excluded.updated_at`,
      [guildId, code, source, opts.channelId ?? null, opts.createdByEpoch ?? false, t, t],
    );
  }

  disable(guildId: string, code: string): boolean {
    return (
      this.db.run(
        "UPDATE recruitment_invites SET status = 'disabled', updated_at = ? WHERE guild_id = ? AND code = ?",
        [this.clock(), guildId, code],
      ).changes > 0
    );
  }

  invites(guildId: string) {
    return this.db.all<{
      code: string;
      source_key: string | null;
      uses: number;
      status: string;
      created_at: number;
      last_used_at: number | null;
      created_by_epoch: number;
    }>(
      'SELECT code, source_key, uses, status, created_at, last_used_at, created_by_epoch FROM recruitment_invites WHERE guild_id = ? AND code != ? ORDER BY source_key IS NULL, uses DESC',
      [guildId, VANITY],
    );
  }

  /** Joins, verification and retention per source since `since`. Unknown joins are their own bucket. */
  sourceStats(guildId: string, since: number): SourceStats[] {
    const rows = this.db.all<{ source: string; joins: number; verified: number; stayed: number }>(
      `SELECT CASE WHEN confidence = 'vanity' THEN 'vanity' WHEN confidence = 'unknown' THEN 'unknown'
                   ELSE COALESCE(source_key, 'untracked') END AS source,
              COUNT(*) AS joins, SUM(CASE WHEN verified_at IS NOT NULL THEN 1 ELSE 0 END) AS verified,
              SUM(CASE WHEN left_at IS NULL THEN 1 ELSE 0 END) AS stayed
       FROM recruitment_events WHERE guild_id = ? AND joined_at >= ? GROUP BY 1 ORDER BY joins DESC`,
      [guildId, since],
    );
    const labels = new Map(this.sources(guildId).map((s) => [s.key, s.label]));
    const special: Record<string, string> = {
      unknown: 'Unknown (ambiguous)',
      vanity: 'Vanity URL',
      untracked: 'Untracked invites',
    };
    return rows.map((r) => ({ ...r, label: labels.get(r.source) ?? special[r.source] ?? r.source }));
  }

  /**
   * Aggregate retention: of members who joined between `days*2` and `days` ago (so everyone had `days`
   * to stay), the share still present after `days`. Aggregate only — no per-member output.
   */
  retention(guildId: string, days: number, now = this.clock()) {
    const span = days * 86_400_000;
    const r = this.db.get<{ cohort: number; stayed: number }>(
      `SELECT COUNT(*) AS cohort, SUM(CASE WHEN left_at IS NULL OR left_at - joined_at >= ? THEN 1 ELSE 0 END) AS stayed
       FROM recruitment_events WHERE guild_id = ? AND joined_at < ? AND joined_at >= ?`,
      [span, guildId, now - span, now - 2 * span],
    );
    return { days, cohort: r?.cohort ?? 0, stayed: r?.stayed ?? 0 };
  }

  /** Drop per-member join rows past the retention window (aggregate snapshots are kept). */
  prune(guildId: string, retentionDays: number): number {
    return this.db.run('DELETE FROM recruitment_events WHERE guild_id = ? AND joined_at < ?', [
      guildId,
      this.clock() - retentionDays * 86_400_000,
    ]).changes;
  }
}
