import { z } from 'zod';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { PRESETS, type AppConfig } from './schema.js';

/**
 * Per-guild runtime configuration stored in SQLite and editable through slash commands.
 * Values left undefined fall back to the operator's file/env configuration.
 */
export const guildSettingsSchema = z.object({
  preset: z.enum(PRESETS).optional(),
  extras: z.array(z.string()).default([]),
  rules: z.array(z.string().min(3).max(300)).max(20).optional(),
  verification: z
    .object({
      enabled: z.boolean().optional(),
      minAccountAgeDays: z.number().int().min(0).max(3650).optional(),
      maxAttempts: z.number().int().min(1).max(20).optional(),
      challengeTtlSeconds: z.number().int().min(30).max(3600).optional(),
      retryCooldownSeconds: z.number().int().min(0).max(86_400).optional(),
      manualReview: z.boolean().optional(),
      youngAccountsToReview: z.boolean().optional(),
      raidJoinThreshold: z.number().int().min(3).max(1000).optional(),
      raidWindowSeconds: z.number().int().min(10).max(3600).optional(),
      raidAutoLockdown: z.boolean().optional(),
    })
    .default({}),
  moderation: z
    .object({
      antiSpam: z.boolean().optional(),
      allowedLinkDomains: z.array(z.string()).max(200).optional(),
    })
    .default({}),
  si: z
    .object({
      enabled: z.boolean().optional(),
      channelAllowlist: z.array(z.string()).max(100).default([]),
      historyEnabled: z.boolean().optional(),
    })
    .default({ channelAllowlist: [] }),
  intelligence: z
    .object({
      enabled: z.boolean().optional(),
      paused: z.boolean().default(false),
      publishThreshold: z.number().int().min(0).max(100).optional(),
      breakthroughMentions: z.boolean().optional(),
      maxPostsPerHour: z.number().int().min(1).max(200).optional(),
      crossReference: z.boolean().default(true),
    })
    .default({ paused: false, crossReference: true }),
  engagement: z
    .object({
      dailyTopic: z.boolean().default(false),
      milestones: z.array(z.number().int().positive()).default([100, 500, 1000, 5000]),
      milestoneAnnouncements: z.boolean().default(false),
    })
    .default({ dailyTopic: false, milestones: [100, 500, 1000, 5000], milestoneAnnouncements: false }),
});

export type GuildSettings = z.infer<typeof guildSettingsSchema>;

export class GuildSettingsStore {
  private readonly cache = new Map<string, GuildSettings>();
  constructor(
    private readonly db: Database,
    private readonly cfg: AppConfig,
  ) {}

  get(guildId: string): GuildSettings {
    const cached = this.cache.get(guildId);
    if (cached) return cached;
    const row = this.db.get<{ data: string }>('SELECT data FROM guild_settings WHERE guild_id = ?', [
      guildId,
    ]);
    const parsed = guildSettingsSchema.safeParse(parseJson(row?.data, {}));
    const value = parsed.success ? parsed.data : guildSettingsSchema.parse({});
    this.cache.set(guildId, value);
    return value;
  }

  update(guildId: string, mutate: (s: GuildSettings) => void): GuildSettings {
    const next = structuredClone(this.get(guildId));
    mutate(next);
    const valid = guildSettingsSchema.parse(next);
    this.db.run(
      `INSERT INTO guild_settings (guild_id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (guild_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      [guildId, JSON.stringify(valid), Date.now()],
    );
    this.cache.set(guildId, valid);
    return valid;
  }

  replace(guildId: string, data: unknown): GuildSettings {
    const valid = guildSettingsSchema.parse(data);
    this.cache.delete(guildId);
    return this.update(guildId, (s) => Object.assign(s, valid));
  }

  /** Effective verification config = operator defaults overlaid with guild overrides. */
  verification(guildId: string) {
    const g = this.get(guildId).verification;
    const base = this.cfg.verification;
    return {
      enabled: g.enabled ?? base.enabled,
      minAccountAgeDays: g.minAccountAgeDays ?? base.minAccountAgeDays,
      maxAttempts: g.maxAttempts ?? base.maxAttempts,
      challengeTtlSeconds: g.challengeTtlSeconds ?? base.challengeTtlSeconds,
      retryCooldownSeconds: g.retryCooldownSeconds ?? base.retryCooldownSeconds,
      manualReview: g.manualReview ?? base.manualReview,
      youngAccountsToReview: g.youngAccountsToReview ?? base.youngAccountsToReview,
      raid: {
        joinThreshold: g.raidJoinThreshold ?? base.raid.joinThreshold,
        windowSeconds: g.raidWindowSeconds ?? base.raid.windowSeconds,
        autoLockdown: g.raidAutoLockdown ?? base.raid.autoLockdown,
      },
    };
  }

  preset(guildId: string) {
    return this.get(guildId).preset ?? this.cfg.setup.preset;
  }

  siEnabled(guildId: string): boolean {
    return this.cfg.si.enabled && (this.get(guildId).si.enabled ?? true);
  }

  intelligenceEnabled(guildId: string): boolean {
    return this.cfg.intelligence.enabled && (this.get(guildId).intelligence.enabled ?? true);
  }
}

export type EffectiveVerification = ReturnType<GuildSettingsStore['verification']>;
