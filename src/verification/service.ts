import type { Logger } from 'pino';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { Database } from '../database/db.js';
import type { ResourceStore } from '../provisioning/store.js';
import { ReviewQueue } from '../moderation/reviewQueue.js';
import { activeDetention, DETAINED_ROLE_KEY } from '../moderation/detention.js';
import {
  answerMatches,
  generateChallenge,
  hashAnswer,
  newChallengeId,
  newSalt,
  type ChallengeKind,
  type GeneratedChallenge,
} from './challenges.js';

export interface MemberRoleOps {
  add(guildId: string, userId: string, roleIds: string[], reason: string): Promise<void>;
  remove(guildId: string, userId: string, roleIds: string[], reason: string): Promise<void>;
}

export type VerificationStatus = 'pending' | 'verified' | 'review' | 'denied';

interface StateRow {
  status: VerificationStatus;
  attempts: number;
  rules_ack_at: number | null;
  cooldown_until: number | null;
}

export type BeginResult =
  | { kind: 'disabled' }
  | { kind: 'already-verified' }
  | { kind: 'denied' }
  | { kind: 'in-review' }
  | { kind: 'cooldown'; until: number }
  | { kind: 'needs-ack' }
  | { kind: 'challenge'; id: string; challenge: Omit<GeneratedChallenge, 'answer'>; expiresAt: number };

export type SubmitResult =
  | { kind: 'verified' }
  | { kind: 'review'; reason: string }
  | { kind: 'wrong'; attemptsLeft: number }
  | { kind: 'locked'; until: number }
  | { kind: 'expired' }
  | { kind: 'invalid' };

const DAY = 86_400_000;

/**
 * Verification state machine. All decisions are made server-side from persisted state; components
 * only carry an opaque challenge ID, which is bound to the user and guild that requested it.
 */
export class VerificationService {
  private readonly reviews: ReviewQueue;

  constructor(
    private readonly db: Database,
    private readonly settings: GuildSettingsStore,
    private readonly store: ResourceStore,
    private readonly roles: MemberRoleOps,
    private readonly log: Logger,
    private readonly clock: () => number = Date.now,
  ) {
    this.reviews = new ReviewQueue(db);
  }

  private state(guildId: string, userId: string): StateRow | undefined {
    return this.db.get<StateRow>(
      'SELECT status, attempts, rules_ack_at, cooldown_until FROM verification_state WHERE guild_id = ? AND user_id = ?',
      [guildId, userId],
    );
  }

  private upsert(guildId: string, userId: string, patch: Partial<StateRow>): void {
    const cur = this.state(guildId, userId) ?? {
      status: 'pending' as const,
      attempts: 0,
      rules_ack_at: null,
      cooldown_until: null,
    };
    const next = { ...cur, ...patch };
    this.db.run(
      `INSERT INTO verification_state (guild_id, user_id, status, attempts, rules_ack_at, cooldown_until, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
         rules_ack_at = excluded.rules_ack_at, cooldown_until = excluded.cooldown_until, updated_at = excluded.updated_at`,
      [guildId, userId, next.status, next.attempts, next.rules_ack_at, next.cooldown_until, this.clock()],
    );
  }

  event(guildId: string, userId: string, event: string, detail?: string, actorId?: string): void {
    this.db.run(
      'INSERT INTO verification_events (guild_id, user_id, event, detail, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [guildId, userId, event, detail ?? null, actorId ?? null, this.clock()],
    );
  }

  /** New member: mark unverified and evaluate join-rate. Returns raid/suspicion signals for the caller. */
  async onJoin(guildId: string, userId: string, accountCreatedAt: number, isBot: boolean) {
    const t = this.clock();
    const cfg = this.settings.verification(guildId);
    this.db.run(
      'INSERT INTO join_events (guild_id, user_id, account_created_at, joined_at) VALUES (?, ?, ?, ?)',
      [guildId, userId, accountCreatedAt, t],
    );
    const recent =
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM join_events WHERE guild_id = ? AND joined_at > ?',
        [guildId, t - cfg.raid.windowSeconds * 1000],
      )?.n ?? 0;
    const young = t - accountCreatedAt < cfg.minAccountAgeDays * DAY;
    if (!cfg.enabled || isBot) return { raid: false, recent, young, gated: false };
    const detained = activeDetention(this.db, guildId, userId);
    const detainedRole = detained ? this.store.id(guildId, DETAINED_ROLE_KEY) : undefined;
    if (detainedRole) {
      // Leaving and rejoining does not end a detention.
      await this.roles.add(guildId, userId, [detainedRole], 'EPOCH: returning detained member');
      this.event(guildId, userId, 'joined', 'detained');
      return { raid: recent >= cfg.raid.joinThreshold, recent, young, gated: false };
    }
    const prior = this.state(guildId, userId);
    if (prior?.status === 'verified') {
      // Returning verified member: restore access rather than forcing re-verification.
      await this.grantRoles(guildId, userId, 'EPOCH: returning verified member');
      return { raid: recent >= cfg.raid.joinThreshold, recent, young, gated: false };
    }
    this.upsert(guildId, userId, { status: prior?.status === 'denied' ? 'denied' : 'pending' });
    const unverified = this.store.roleId(guildId, 'unverified');
    if (unverified)
      await this.roles.add(guildId, userId, [unverified], 'EPOCH: new member awaiting verification');
    this.event(guildId, userId, 'joined', young ? 'young-account' : undefined);
    return { raid: recent >= cfg.raid.joinThreshold, recent, young, gated: true };
  }

  begin(guildId: string, userId: string, memberRoleIds: string[]): BeginResult {
    const cfg = this.settings.verification(guildId);
    if (!cfg.enabled) return { kind: 'disabled' };
    const verifiedRole = this.store.roleId(guildId, 'verified');
    const st = this.state(guildId, userId);
    if (st?.status === 'verified' || (verifiedRole && memberRoleIds.includes(verifiedRole)))
      return { kind: 'already-verified' };
    if (st?.status === 'denied') return { kind: 'denied' };
    if (st?.status === 'review') return { kind: 'in-review' };
    if (st?.cooldown_until && st.cooldown_until > this.clock())
      return { kind: 'cooldown', until: st.cooldown_until };
    if (!st?.rules_ack_at) return { kind: 'needs-ack' };
    return this.issue(guildId, userId, 'visual');
  }

  acknowledgeRules(guildId: string, userId: string): void {
    this.upsert(guildId, userId, { rules_ack_at: this.clock() });
    this.event(guildId, userId, 'rules-acknowledged');
  }

  /** Issue a fresh challenge, invalidating any outstanding one for this user. */
  issue(guildId: string, userId: string, kind: ChallengeKind): BeginResult {
    const st = this.state(guildId, userId);
    if (!st?.rules_ack_at) return { kind: 'needs-ack' };
    if (st.status === 'verified') return { kind: 'already-verified' };
    if (st.cooldown_until && st.cooldown_until > this.clock())
      return { kind: 'cooldown', until: st.cooldown_until };
    const cfg = this.settings.verification(guildId);
    const t = this.clock();
    this.db.run(
      'UPDATE verification_challenges SET consumed_at = ? WHERE guild_id = ? AND user_id = ? AND consumed_at IS NULL',
      [t, guildId, userId],
    );
    const ch = generateChallenge(kind);
    const id = newChallengeId();
    const salt = newSalt();
    const expiresAt = t + cfg.challengeTtlSeconds * 1000;
    this.db.run(
      `INSERT INTO verification_challenges (id, guild_id, user_id, kind, answer_hash, salt, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, guildId, userId, kind, hashAnswer(ch.answer, salt), salt, expiresAt, t],
    );
    const { answer: _omit, ...publicPart } = ch;
    return { kind: 'challenge', id, challenge: publicPart, expiresAt };
  }

  async submit(
    guildId: string,
    userId: string,
    challengeId: string,
    answer: string,
    accountCreatedAt: number,
  ): Promise<SubmitResult> {
    const t = this.clock();
    const cfg = this.settings.verification(guildId);
    const row = this.db.get<{
      user_id: string;
      guild_id: string;
      answer_hash: string;
      salt: string;
      expires_at: number;
      consumed_at: number | null;
    }>(
      'SELECT user_id, guild_id, answer_hash, salt, expires_at, consumed_at FROM verification_challenges WHERE id = ?',
      [challengeId],
    );
    // Bound to requester: someone else pressing a challenge button gets nothing.
    if (!row || row.user_id !== userId || row.guild_id !== guildId) return { kind: 'invalid' };
    if (row.consumed_at !== null) return { kind: 'invalid' };
    // Single use: consume atomically before evaluating, so a replayed submission cannot be re-scored.
    const consumed = this.db.run(
      'UPDATE verification_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
      [t, challengeId],
    );
    if (consumed.changes !== 1) return { kind: 'invalid' };
    if (row.expires_at <= t) {
      this.event(guildId, userId, 'challenge-expired');
      return { kind: 'expired' };
    }
    const st = this.state(guildId, userId);
    if (st?.cooldown_until && st.cooldown_until > t) return { kind: 'locked', until: st.cooldown_until };

    if (!answerMatches(answer, row.answer_hash, row.salt)) {
      const attempts = (st?.attempts ?? 0) + 1;
      if (attempts >= cfg.maxAttempts) {
        const until = t + cfg.retryCooldownSeconds * 1000;
        this.upsert(guildId, userId, { attempts: 0, cooldown_until: until });
        this.event(guildId, userId, 'locked-out', `after ${attempts} failed attempts`);
        return { kind: 'locked', until };
      }
      this.upsert(guildId, userId, { attempts });
      this.event(guildId, userId, 'challenge-failed', `attempt ${attempts}`);
      return { kind: 'wrong', attemptsLeft: cfg.maxAttempts - attempts };
    }

    const ageDays = (t - accountCreatedAt) / DAY;
    if (ageDays < cfg.minAccountAgeDays) {
      if (cfg.youngAccountsToReview) {
        return this.toReview(
          guildId,
          userId,
          `account is ${ageDays.toFixed(1)} days old (minimum ${cfg.minAccountAgeDays})`,
        );
      }
      const until = accountCreatedAt + cfg.minAccountAgeDays * DAY;
      this.upsert(guildId, userId, { attempts: 0, cooldown_until: until });
      this.event(guildId, userId, 'account-too-new', `eligible ${new Date(until).toISOString()}`);
      return { kind: 'locked', until };
    }
    if (cfg.manualReview) return this.toReview(guildId, userId, 'manual review is enabled');
    await this.complete(guildId, userId, 'challenge-passed');
    return { kind: 'verified' };
  }

  private toReview(guildId: string, userId: string, reason: string): SubmitResult {
    this.upsert(guildId, userId, { status: 'review', attempts: 0 });
    this.reviews.add(guildId, 'verification', userId, `Verification review for <@${userId}>: ${reason}`, {
      reason,
    });
    this.event(guildId, userId, 'sent-to-review', reason);
    return { kind: 'review', reason };
  }

  private async grantRoles(guildId: string, userId: string, reason: string) {
    // A detained member keeps only the detention role until staff release them.
    if (activeDetention(this.db, guildId, userId)) return;
    const add = ['verified', 'member']
      .map((k) => this.store.roleId(guildId, k))
      .filter((x): x is string => !!x);
    const remove = ['unverified'].map((k) => this.store.roleId(guildId, k)).filter((x): x is string => !!x);
    if (add.length) await this.roles.add(guildId, userId, add, reason);
    if (remove.length) await this.roles.remove(guildId, userId, remove, reason);
  }

  private async complete(guildId: string, userId: string, event: string, actorId?: string) {
    await this.grantRoles(
      guildId,
      userId,
      actorId ? `EPOCH: verification approved by ${actorId}` : 'EPOCH: verification passed',
    );
    this.upsert(guildId, userId, { status: 'verified', attempts: 0, cooldown_until: null });
    this.event(guildId, userId, event, undefined, actorId);
    this.db.run(
      `INSERT INTO daily_stats (guild_id, day, verified) VALUES (?, ?, 1)
       ON CONFLICT (guild_id, day) DO UPDATE SET verified = verified + 1`,
      [guildId, new Date(this.clock()).toISOString().slice(0, 10)],
    );
  }

  async approve(guildId: string, userId: string, actorId: string): Promise<void> {
    await this.complete(guildId, userId, 'approved', actorId);
    this.reviews.resolveSubject(guildId, 'verification', userId, 'approved', actorId);
  }

  deny(guildId: string, userId: string, actorId: string, reason: string): Promise<void> {
    this.upsert(guildId, userId, { status: 'denied' });
    this.event(guildId, userId, 'denied', reason, actorId);
    this.reviews.resolveSubject(guildId, 'verification', userId, 'rejected', actorId);
    return Promise.resolve();
  }

  /** Clear state so the member can verify again (also removes Verified/Member roles if present). */
  async reset(guildId: string, userId: string, actorId: string, stripRoles: boolean): Promise<void> {
    this.db.run('DELETE FROM verification_state WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
    this.db.run(
      'UPDATE verification_challenges SET consumed_at = ? WHERE guild_id = ? AND user_id = ? AND consumed_at IS NULL',
      [this.clock(), guildId, userId],
    );
    if (stripRoles) {
      const remove = ['verified', 'member']
        .map((k) => this.store.roleId(guildId, k))
        .filter((x): x is string => !!x);
      const unverified = this.store.roleId(guildId, 'unverified');
      if (remove.length)
        await this.roles.remove(guildId, userId, remove, `EPOCH: verification reset by ${actorId}`);
      if (unverified)
        await this.roles.add(guildId, userId, [unverified], `EPOCH: verification reset by ${actorId}`);
    }
    this.event(guildId, userId, 'reset', undefined, actorId);
  }

  status(guildId: string, userId: string) {
    const st = this.state(guildId, userId);
    const events = this.db.all<{
      event: string;
      detail: string | null;
      actor_id: string | null;
      created_at: number;
    }>(
      'SELECT event, detail, actor_id, created_at FROM verification_events WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 8',
      [guildId, userId],
    );
    return { state: st ?? null, events };
  }

  stats(guildId: string, sinceMs: number) {
    return this.db.all<{ event: string; n: number }>(
      'SELECT event, COUNT(*) AS n FROM verification_events WHERE guild_id = ? AND created_at > ? GROUP BY event',
      [guildId, sinceMs],
    );
  }
}
