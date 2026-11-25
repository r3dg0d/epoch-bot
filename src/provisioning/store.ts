import type { Database } from '../database/db.js';
import type { ManagedRecord } from './types.js';

/** Persistent registry of Discord objects EPOCH manages, keyed by stable template keys (not names). */
export class ResourceStore {
  constructor(private readonly db: Database) {}

  all(guildId: string): Map<string, ManagedRecord> {
    const rows = this.db.all<{ key: string; kind: string; discord_id: string; spec_hash: string | null }>(
      'SELECT key, kind, discord_id, spec_hash FROM managed_resources WHERE guild_id = ?',
      [guildId],
    );
    return new Map(
      rows.map((r) => [r.key, { key: r.key, kind: r.kind, discordId: r.discord_id, specHash: r.spec_hash }]),
    );
  }

  get(guildId: string, key: string): ManagedRecord | undefined {
    return this.all(guildId).get(key);
  }

  id(guildId: string, key: string): string | undefined {
    return this.db.get<{ discord_id: string }>(
      'SELECT discord_id FROM managed_resources WHERE guild_id = ? AND key = ?',
      [guildId, key],
    )?.discord_id;
  }

  /** Reverse lookup: which template key does this Discord object belong to? */
  keyFor(guildId: string, discordId: string): string | undefined {
    return this.db.get<{ key: string }>(
      'SELECT key FROM managed_resources WHERE guild_id = ? AND discord_id = ?',
      [guildId, discordId],
    )?.key;
  }

  set(guildId: string, key: string, kind: string, discordId: string, specHash: string | null = null): void {
    const t = Date.now();
    this.db.run(
      `INSERT INTO managed_resources (guild_id, key, kind, discord_id, spec_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, key) DO UPDATE SET kind = excluded.kind, discord_id = excluded.discord_id,
         spec_hash = excluded.spec_hash, updated_at = excluded.updated_at`,
      [guildId, key, kind, discordId, specHash, t, t],
    );
  }

  remove(guildId: string, key: string): void {
    this.db.run('DELETE FROM managed_resources WHERE guild_id = ? AND key = ?', [guildId, key]);
  }

  /** Channel ID for a template channel key, e.g. `channelId(g, 'moderation-logs')`. */
  channelId(guildId: string, channelKey: string): string | undefined {
    return this.id(guildId, `channel:${channelKey}`);
  }

  roleId(guildId: string, roleKey: string): string | undefined {
    return this.id(guildId, `role:${roleKey}`);
  }
}

export const roleKey = (k: string) => `role:${k}`;
export const categoryKey = (k: string) => `category:${k}`;
export const channelKey = (k: string) => `channel:${k}`;
export const messageKey = (k: string) => `message:${k}`;
export const automodKey = (k: string) => `automod:${k}`;
