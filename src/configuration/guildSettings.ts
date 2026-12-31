import { featureEnabled } from '../features/permissions.js';
import { z } from 'zod';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { PRESETS, type AppConfig } from './schema.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM');

/**
 * Community growth & utilities (promotion, reminders, growth analytics, assistant usage, partnerships).
 * Everything that could be noisy or that has policy implications defaults to off.
 */
export const communitySettingsSchema = z.object({
  promotion: z
    .object({
      reminders: z.boolean().default(true),
      /** Mention the Bump Reminder role on the first reminder of a cycle (never @everyone/@here). */
      mentionRole: z.boolean().default(true),
      /** Custom reminder text (markdown, no mentions). Unset = the house reminder. */
      message: z.string().min(10).max(600).optional(),
      /** Minutes after the first reminder to post follow-ups (no role mention). Empty = none. */
      followUpMinutes: z.array(z.number().int().min(15).max(1440)).max(3).default([]),
      /** Hard ceiling on reminder messages (first + follow-ups) per rolling 24 hours. */
      maxPerDay: z.number().int().min(1).max(48).default(12),
      quietHours: z
        .object({
          enabled: z.boolean().default(false),
          start: hhmm.default('23:00'),
          end: hhmm.default('08:00'),
        })
        .default({ enabled: false, start: '23:00', end: '08:00' }),
      /** Delete EPOCH's own previous reminder once the next bump lands. */
      cleanupReminders: z.boolean().default(true),
      /** Honorary contribution roles — off until administrators confirm directory-policy compliance. */
      milestoneRoles: z.boolean().default(false),
      thresholds: z
        .object({
          supporter: z.number().int().min(1).max(100_000).default(10),
          advocate: z.number().int().min(1).max(100_000).default(50),
          ambassador: z.number().int().min(1).max(100_000).default(100),
        })
        .default({ supporter: 10, advocate: 50, ambassador: 100 }),
    })
    .default({
      reminders: true,
      mentionRole: true,
      followUpMinutes: [],
      maxPerDay: 12,
      quietHours: { enabled: false, start: '23:00', end: '08:00' },
      cleanupReminders: true,
      milestoneRoles: false,
      thresholds: { supporter: 10, advocate: 50, ambassador: 100 },
    }),
  commands: z
    .object({
      /** Redirect nonessential EPOCH commands to #bot-commands (ephemeral notice with a link). */
      restrict: z.boolean().default(true),
      /** Delete EPOCH's own temporary messages in #bot-commands after this many seconds (0 = keep). */
      cleanupSeconds: z.number().int().min(0).max(3600).default(0),
    })
    .default({ restrict: true, cleanupSeconds: 0 }),
  assistant: z
    .object({
      /** Respond to every message in #epoch-assistant (default: only mentions, replies and commands). */
      conversational: z.boolean().default(false),
      perUserPerDay: z.number().int().min(1).max(1000).default(40),
      globalPerHour: z.number().int().min(1).max(10_000).default(120),
      maxConcurrent: z.number().int().min(1).max(8).default(2),
      maxQueue: z.number().int().min(0).max(50).default(6),
      /** Retrieve matching items from the EPOCH Intelligence Network archive as context. */
      archiveContext: z.boolean().default(true),
    })
    .default({
      conversational: false,
      perUserPerDay: 40,
      globalPerHour: 120,
      maxConcurrent: 2,
      maxQueue: 6,
      archiveContext: true,
    }),
  growth: z
    .object({
      dailySummary: z.boolean().default(true),
      weeklyReport: z.boolean().default(true),
      monthlyReport: z.boolean().default(true),
      /** Provisioning key of the private staff channel reports go to. */
      reportChannel: z.string().max(40).default('bot-status'),
      milestones: z
        .array(z.number().int().positive())
        .max(30)
        .default([25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000]),
      publicMilestones: z.boolean().default(false),
      /** Days join/leave records (user IDs) are kept before being pruned; aggregates are kept. */
      retentionDays: z.number().int().min(7).max(730).default(180),
    })
    .default({
      dailySummary: true,
      weeklyReport: true,
      monthlyReport: true,
      reportChannel: 'bot-status',
      milestones: [25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000],
      publicMilestones: false,
      retentionDays: 180,
    }),
  partnerships: z
    .object({
      enabled: z.boolean().default(true),
      /** Provisioning key of the private staff channel applications are forwarded to. */
      reviewChannel: z.string().max(40).default('staff-chat'),
      /** Applications one member may submit per 30 days. */
      maxApplicationsPer30Days: z.number().int().min(1).max(20).default(2),
    })
    .default({ enabled: true, reviewChannel: 'staff-chat', maxApplicationsPer30Days: 2 }),
  /** EPOCH Forecasts: where question cards are published, each with a discussion thread. */
  forecasts: z
    .object({
      channel: z.string().max(40).default('predictions'),
      threads: z.boolean().default(true),
    })
    .prefault({}),
  /** r/TheNextEpoch through EPOCH Bridge (Devvit). Off until the Bridge is installed and configured. */
  reddit: z
    .object({
      enabled: z.boolean().default(false),
      /** The only subreddit EPOCH accepts events from and publishes to. */
      subreddit: z
        .string()
        .regex(/^[A-Za-z0-9_]{2,21}$/)
        .default('TheNextEpoch'),
      /** Private staff channel the Bridge's webhook posts signed events into (EPOCH deletes them after reading). */
      ingestChannel: z.string().max(40).default('bot-status'),
      /** Public channel for new-post notifications (enable with /setup update enable:reddit-feed). */
      feedChannel: z.string().max(40).default('reddit-feed'),
      events: z
        .object({
          posts: z.boolean().default(true),
          comments: z.boolean().default(false),
          removals: z.boolean().default(true),
        })
        .default({ posts: true, comments: false, removals: true }),
      /** Only notify for these flairs (empty = every flair). */
      flairs: z.array(z.string().max(64)).max(50).default([]),
      ignoredAuthors: z.array(z.string().max(32)).max(100).default(['AutoModerator']),
      /** Minimum seconds between two Discord notifications (bursts are queued, not dropped). */
      minIntervalSeconds: z.number().int().min(0).max(3600).default(60),
      /** Allow approved drafts to target Reddit. */
      publishing: z.boolean().default(false),
      /** Existing post flair to use for Intelligence Network breakthroughs (null = none). */
      breakthroughFlair: z.string().max(64).nullable().default(null),
      schedule: z
        .array(z.object({ day: z.string().max(12), title: z.string().max(60) }))
        .max(7)
        .default([
          { day: 'Monday', title: 'Intelligence Monday' },
          { day: 'Tuesday', title: 'Transhumanist Tuesday' },
          { day: 'Wednesday', title: 'Future Horizons' },
          { day: 'Thursday', title: 'Beyond Biology' },
          { day: 'Friday', title: 'Frontier Friday' },
          { day: 'Saturday', title: 'Philosophical Saturday' },
          { day: 'Sunday', title: 'The Epoch Weekly' },
        ]),
      scheduleTime: z.string().max(40).default('9:00 AM Pacific Time'),
    })
    .prefault({}),
  /** Official Bluesky account: drafts are reviewed by an administrator before anything is posted. */
  bluesky: z
    .object({
      enabled: z.boolean().default(false),
      /** Provisioning key of the private staff channel drafts are reviewed in. */
      reviewChannel: z.string().max(40).default('bot-status'),
      drafts: z
        .object({
          announcements: z.boolean().default(true),
          milestones: z.boolean().default(true),
          breakthroughs: z.boolean().default(true),
        })
        .default({ announcements: true, milestones: true, breakthroughs: true }),
    })
    .default({
      enabled: false,
      reviewChannel: 'bot-status',
      drafts: { announcements: true, milestones: true, breakthroughs: true },
    }),
});
export type CommunitySettings = z.infer<typeof communitySettingsSchema>;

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
      /** Per-server escalation ladder; overrides the operator default when set. */
      escalation: z
        .array(
          z.object({
            warnings: z.number().int().min(1).max(100),
            action: z.enum(['timeout', 'review', 'detain', 'kick', 'ban']),
            durationMinutes: z.number().int().min(1).max(40_320).optional(),
          }),
        )
        .max(10)
        .optional(),
      escalationWindowDays: z.number().int().min(1).max(365).optional(),
      /** Weekly staff summary in #staff-chat (default on). */
      staffSummary: z.boolean().optional(),
    })
    .default({}),
  links: z
    .object({
      /** Reply to X/Twitter status links with an embed-friendly mirror (default on). */
      fixTwitter: z.boolean().default(true),
      service: z.enum(['fxtwitter', 'fixupx', 'vxtwitter']).default('fxtwitter'),
    })
    .default({ fixTwitter: true, service: 'fxtwitter' }),
  si: z
    .object({
      enabled: z.boolean().optional(),
      channelAllowlist: z.array(z.string()).max(100).default([]),
      historyEnabled: z.boolean().optional(),
      /** Include recent messages from the channel (default on). */
      channelContext: z.boolean().optional(),
      /** Search the web for /ask, /explain, /debate, /forecast ask (default on). */
      webSearch: z.boolean().optional(),
      /** Use the community knowledge base (default on). */
      knowledge: z.boolean().optional(),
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
  community: communitySettingsSchema.default(communitySettingsSchema.parse({})),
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

  /** Effective escalation ladder and window (guild overrides, else operator defaults). */
  escalation(guildId: string) {
    const g = this.get(guildId).moderation;
    return {
      steps: g.escalation ?? this.cfg.moderation.escalation,
      windowDays: g.escalationWindowDays ?? this.cfg.moderation.escalationWindowDays,
    };
  }

  preset(guildId: string) {
    return this.get(guildId).preset ?? this.cfg.setup.preset;
  }

  siEnabled(guildId: string): boolean {
    return this.cfg.si.enabled && (this.get(guildId).si.enabled ?? true);
  }

  intelligenceEnabled(guildId: string): boolean {
    return (
      featureEnabled(this.db, guildId, 'research') &&
      this.cfg.intelligence.enabled &&
      (this.get(guildId).intelligence.enabled ?? true)
    );
  }
}

export type EffectiveVerification = ReturnType<GuildSettingsStore['verification']>;
