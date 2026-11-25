import { randomBytes } from 'node:crypto';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';

/**
 * Single-use, user-bound, expiring confirmation tokens for privileged component actions
 * (e.g. "Confirm provisioning plan", "Confirm lockdown"). Defeats component replay: a token can be
 * consumed exactly once, only by the user it was issued to, only in the guild it was issued in.
 */
export class ActionTokens {
  constructor(private readonly db: Database) {}

  issue(guildId: string, userId: string, action: string, payload: unknown = {}, ttlMs = 10 * 60_000): string {
    const token = randomBytes(16).toString('base64url');
    this.db.run(
      'INSERT INTO action_tokens (token, guild_id, user_id, action, payload, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      [token, guildId, userId, action, JSON.stringify(payload), Date.now() + ttlMs],
    );
    return token;
  }

  /** Inspect without consuming (used to render "this belongs to someone else" errors). */
  peek(
    token: string,
  ): { guildId: string; userId: string; action: string; expired: boolean; used: boolean } | undefined {
    const r = this.db.get<{
      guild_id: string;
      user_id: string;
      action: string;
      expires_at: number;
      used_at: number | null;
    }>('SELECT guild_id, user_id, action, expires_at, used_at FROM action_tokens WHERE token = ?', [token]);
    if (!r) return undefined;
    return {
      guildId: r.guild_id,
      userId: r.user_id,
      action: r.action,
      expired: r.expires_at <= Date.now(),
      used: r.used_at !== null,
    };
  }

  /** Atomically consume. Returns the payload, or null if invalid/expired/used/wrong user or guild. */
  consume<T = unknown>(token: string, guildId: string, userId: string, action: string): T | null {
    const t = Date.now();
    const res = this.db.run(
      `UPDATE action_tokens SET used_at = ?
       WHERE token = ? AND guild_id = ? AND user_id = ? AND action = ? AND used_at IS NULL AND expires_at > ?`,
      [t, token, guildId, userId, action, t],
    );
    if (res.changes !== 1) return null;
    const row = this.db.get<{ payload: string }>('SELECT payload FROM action_tokens WHERE token = ?', [
      token,
    ]);
    return parseJson<T | null>(row?.payload, null);
  }

  /** Invalidate without performing the action (Cancel button). */
  revoke(token: string, guildId: string, userId: string): boolean {
    return (
      this.db.run(
        'UPDATE action_tokens SET used_at = ? WHERE token = ? AND guild_id = ? AND user_id = ? AND used_at IS NULL',
        [Date.now(), token, guildId, userId],
      ).changes === 1
    );
  }

  prune(): number {
    return this.db.run('DELETE FROM action_tokens WHERE expires_at < ?', [Date.now() - 86_400_000]).changes;
  }
}
