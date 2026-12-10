import { z } from 'zod';

/** Hex colour like `#00e5ff` → integer understood by Discord embeds. */
const hexColor = z
  .string()
  .regex(/^#?[0-9a-fA-F]{6}$/, 'expected a 6-digit hex colour')
  .transform((v) => Number.parseInt(v.replace('#', ''), 16));

export const PRESETS = ['minimal', 'standard', 'full'] as const;
export type PresetName = (typeof PRESETS)[number];

export const SI_PROVIDERS = [
  'openrouter',
  'anthropic',
  'openai',
  'openai-compatible',
  'ollama',
  'llamacpp',
] as const;
export type SiProviderKind = (typeof SI_PROVIDERS)[number];

const boolish = z.union([z.boolean(), z.enum(['true', 'false', '1', '0', 'yes', 'no'])]).transform((v) => {
  if (typeof v === 'boolean') return v;
  return v === 'true' || v === '1' || v === 'yes';
});
const intish = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const numish = (min: number, max: number) => z.coerce.number().min(min).max(max);

const brandingSchema = z.object({
  serverName: z.string().min(2).max(100).default('The Next Epoch'),
  description: z
    .string()
    .max(300)
    .default(
      'A community exploring synthetic intelligence, transhumanism, technological transcendence, and the future of intelligent life.',
    ),
  motto: z.string().max(200).default('The future is not something we wait for. It is something we build.'),
  colors: z
    .object({
      obsidian: hexColor.default(0x0b0d12),
      cyan: hexColor.default(0x00e5ff),
      violet: hexColor.default(0x6a2cff),
      silver: hexColor.default(0xc0c7d1),
      success: hexColor.default(0x2ee6a6),
      warning: hexColor.default(0xffb020),
      danger: hexColor.default(0xff3d71),
    })
    .default({
      obsidian: 0x0b0d12,
      cyan: 0x00e5ff,
      violet: 0x6a2cff,
      silver: 0xc0c7d1,
      success: 0x2ee6a6,
      warning: 0xffb020,
      danger: 0xff3d71,
    }),
});

const verificationSchema = z.object({
  enabled: boolish.default(true),
  minAccountAgeDays: intish(0, 3650).default(7),
  maxAttempts: intish(1, 20).default(3),
  challengeTtlSeconds: intish(30, 3600).default(300),
  retryCooldownSeconds: intish(0, 86_400).default(600),
  /** When true, every completed challenge lands in the staff review queue instead of auto-granting. */
  manualReview: boolish.default(false),
  /** Accounts younger than minAccountAgeDays go to manual review (true) or are refused (false). */
  youngAccountsToReview: boolish.default(true),
  raid: z
    .object({
      windowSeconds: intish(10, 3600).default(60),
      joinThreshold: intish(3, 1000).default(10),
      /** Automatically enable lockdown when a raid is detected (reversible; staff are alerted). */
      autoLockdown: boolish.default(false),
    })
    .default({ windowSeconds: 60, joinThreshold: 10, autoLockdown: false }),
});

const escalationStep = z.object({
  warnings: intish(1, 100),
  action: z.enum(['timeout', 'review', 'detain', 'kick', 'ban']),
  durationMinutes: intish(1, 40_320).optional(),
});

const moderationSchema = z.object({
  escalation: z.array(escalationStep).default([
    { warnings: 3, action: 'timeout', durationMinutes: 60 },
    { warnings: 5, action: 'review' },
  ]),
  /** Only warnings from the last N days count toward escalation. */
  escalationWindowDays: intish(1, 365).default(90),
  antiSpam: z
    .object({
      enabled: boolish.default(true),
      windowSeconds: intish(2, 120).default(8),
      maxMessages: intish(3, 100).default(7),
      maxMentions: intish(2, 100).default(6),
      duplicateThreshold: intish(2, 50).default(4),
      /** Suspicious links are deleted and queued for review — never auto-ban. */
      suspiciousLinkAction: z.enum(['delete', 'flag']).default('delete'),
      /** Short, reversible timeout applied on spam bursts. 0 disables. */
      burstTimeoutMinutes: intish(0, 60).default(5),
    })
    .default({
      enabled: true,
      windowSeconds: 8,
      maxMessages: 7,
      maxMentions: 6,
      duplicateThreshold: 4,
      suspiciousLinkAction: 'delete',
      burstTimeoutMinutes: 5,
    }),
  purgeMax: intish(1, 100).default(100),
});

const modelRoles = z.object({
  classification: z.string().optional(),
  summarization: z.string().optional(),
  verification: z.string().optional(),
  analysis: z.string().optional(),
});

const siSchema = z.object({
  enabled: boolish.default(false),
  provider: z.enum(SI_PROVIDERS).default('openrouter'),
  apiKey: z.string().optional(),
  model: z.string().optional(),
  baseUrl: z.url().optional(),
  /** Allow loopback/LAN endpoints (llama.cpp, Ollama on localhost). Set only by the operator. */
  allowPrivateEndpoint: boolish.default(false),
  models: modelRoles.default({}),
  fallbackModels: z.array(z.string()).default([]),
  /**
   * Zero-cost mode: every remote model must be verified as free (all published price components = 0)
   * in OpenRouter's live model catalog before each call; unknown pricing fails closed.
   */
  zeroCost: boolish.default(true),
  /** Purposes the small local model may serve (never deep analysis). */
  localPurposes: z
    .array(
      z.enum([
        'assistant',
        'classification',
        'summarization',
        'verification',
        'analysis',
        'briefing',
        'radar',
      ]),
    )
    .default(['classification']),
  /** Request budgets (free tiers are rate-limited per day): attempts, including failures. */
  requestBudgets: z
    .object({
      perProviderPerDay: intish(1, 100_000).default(800),
      perModelPerDay: intish(1, 100_000).default(250),
    })
    .default({ perProviderPerDay: 800, perModelPerDay: 250 }),
  /** OpenRouter reasoning: 'off' keeps reasoning models from spending max_tokens on hidden thoughts. */
  reasoning: z.enum(['off', 'low', 'medium', 'high', 'default']).default('off'),
  /** Optional secondary local provider used when the primary is down or the budget is exhausted. */
  localFallback: z
    .object({
      provider: z.enum(SI_PROVIDERS),
      baseUrl: z.url(),
      model: z.string(),
    })
    .optional(),
  /**
   * Additional local models, tried in order after the remote chain (before `localFallback`). Each may
   * declare the purposes it is trusted with; without `purposes` it uses `localPurposes`.
   */
  localModels: z
    .array(
      z.object({
        provider: z.enum(SI_PROVIDERS),
        baseUrl: z.url(),
        model: z.string(),
        purposes: z
          .array(
            z.enum([
              'assistant',
              'classification',
              'summarization',
              'verification',
              'analysis',
              'briefing',
              'radar',
            ]),
          )
          .optional(),
      }),
    )
    .max(4)
    .default([]),
  perUserPerHour: intish(1, 1000).default(12),
  maxInputChars: intish(200, 32_000).default(4000),
  maxOutputTokens: intish(64, 8192).default(2500),
  dailyBudgetUsd: numish(0, 100_000).default(1),
  monthlyBudgetUsd: numish(0, 1_000_000).default(20),
  pricing: z
    .object({ inputPerMTokUsd: numish(0, 1000).default(0), outputPerMTokUsd: numish(0, 1000).default(0) })
    .default({ inputPerMTokUsd: 0, outputPerMTokUsd: 0 }),
  historyEnabled: boolish.default(true),
  historyTurns: intish(0, 20).default(6),
  /** Characters of retrieved context (chat, knowledge base, archive, web) added to a request. */
  retrievalChars: intish(0, 40_000).default(10_000),
  webSearch: z
    .object({
      /** wikipedia needs no key; brave needs braveApiKey; searxng needs searxngUrl; none disables. */
      provider: z.enum(['wikipedia', 'brave', 'searxng', 'none']).default('wikipedia'),
      braveApiKey: z.string().optional(),
      searxngUrl: z.url({ protocol: /^https?$/ }).optional(),
      searxngAllowPrivate: boolish.optional(),
      results: intish(1, 8).default(4),
    })
    .default({ provider: 'wikipedia', results: 4 }),
  /** /search research pipeline: planning, parallel searches, page reading and synthesis. */
  search: z
    .object({
      maxSubqueries: intish(1, 12).default(6),
      deepMaxSubqueries: intish(1, 16).default(10),
      concurrency: intish(1, 8).default(4),
      perProviderConcurrency: intish(1, 6).default(3),
      providerTimeoutMs: intish(1000, 60_000).default(10_000),
      timeoutMs: intish(5000, 180_000).default(45_000),
      deepTimeoutMs: intish(5000, 300_000).default(90_000),
      resultsPerQuery: intish(2, 16).default(6),
      evidencePages: intish(0, 8).default(3),
      deepEvidencePages: intish(0, 12).default(6),
      followUpQueries: intish(0, 4).default(3),
      synthesisSources: intish(3, 20).default(12),
      cacheMinutes: intish(0, 1440).default(15),
      /** Research (planned) searches per member per hour; quick searches are limited separately. */
      perUserPerHour: intish(1, 200).default(10),
      deepPerUserPerHour: intish(1, 100).default(4),
      guildPerHour: intish(1, 2000).default(60),
    })
    .default({
      maxSubqueries: 6,
      deepMaxSubqueries: 10,
      concurrency: 4,
      perProviderConcurrency: 3,
      providerTimeoutMs: 10_000,
      timeoutMs: 45_000,
      deepTimeoutMs: 90_000,
      resultsPerQuery: 6,
      evidencePages: 3,
      deepEvidencePages: 6,
      followUpQueries: 3,
      synthesisSources: 12,
      cacheMinutes: 15,
      perUserPerHour: 10,
      deepPerUserPerHour: 4,
      guildPerHour: 60,
    }),
  timeoutMs: intish(1000, 600_000).default(60_000),
});

const intelligenceSchema = z.object({
  enabled: boolish.default(false),
  thresholds: z
    .object({
      publish: intish(0, 100).default(40),
      breakthrough: intish(0, 100).default(85),
      exceptionalReview: intish(0, 100).default(95),
    })
    .default({ publish: 40, breakthrough: 85, exceptionalReview: 95 }),
  maxPostsPerHour: intish(1, 200).default(12),
  /** Use SI analysis when available; deterministic analysis is always the fallback. */
  useSiAnalysis: boolish.default(true),
  deepAnalysisMinScore: intish(0, 100).default(60),
  breakthroughMentions: boolish.default(false),
  schedules: z
    .object({
      daily: z.string().default('0 9 * * *'),
      weekly: z.string().default('0 10 * * 0'),
      monthly: z.string().default('0 10 1 * *'),
      annual: z.string().default('0 10 1 1 *'),
    })
    .default({ daily: '0 9 * * *', weekly: '0 10 * * 0', monthly: '0 10 1 * *', annual: '0 10 1 1 *' }),
  /** Time zone for briefing schedules and reporting periods (DST-aware). */
  briefingTimezone: z.string().default('America/Los_Angeles'),
  /** On a day with no qualifying developments: post a compact edition, or skip. */
  quietDay: z.enum(['compact', 'skip']).default('compact'),
  /** EPOCH 2.0 editorial priority: dimension weights (sum to 1) and publication bands. */
  editorial: z
    .object({
      weights: z
        .object({
          impact: numish(0, 1).default(0.3),
          evidence: numish(0, 1).default(0.25),
          novelty: numish(0, 1).default(0.2),
          relevance: numish(0, 1).default(0.15),
          maturity: numish(0, 1).default(0.1),
        })
        .default({ impact: 0.3, evidence: 0.25, novelty: 0.2, relevance: 0.15, maturity: 0.1 }),
      bands: z
        .object({
          archive: intish(0, 100).default(40),
          topic: intish(0, 100).default(60),
          daily: intish(0, 100).default(75),
          major: intish(0, 100).default(85),
          flash: intish(0, 100).default(92),
        })
        .default({ archive: 40, topic: 60, daily: 75, major: 85, flash: 92 }),
    })
    .default({
      weights: { impact: 0.3, evidence: 0.25, novelty: 0.2, relevance: 0.15, maturity: 0.1 },
      bands: { archive: 40, topic: 60, daily: 75, major: 85, flash: 92 },
    }),
  /** Ordinary topic posts per hour across the server (target ceiling; maxPostsPerHour stays the hard cap). */
  ordinaryPerHour: intish(1, 200).default(4),
  perChannelPerHour: intish(1, 60).default(2),
  /** Per-source posts per hour — prevents one organisation dominating a channel. */
  perSourcePerHour: intish(1, 60).default(2),
  /** Items older than this are not announced in topic channels (still archived and briefing-eligible). */
  staleHours: intish(1, 24 * 60).default(72),
  flashCooldownHours: intish(0, 168).default(6),
  /** Ordinary posts wait out quiet hours (briefing timezone); FLASH and briefings are unaffected. */
  quietHours: z
    .object({
      enabled: boolish.default(false),
      start: z.string().default('23:00'),
      end: z.string().default('07:00'),
    })
    .default({ enabled: false, start: '23:00', end: '07:00' }),
  contactEmail: z.email().optional(),
  apiKeys: z
    .object({
      ncbi: z.string().optional(),
      nasa: z.string().optional(),
      semanticScholar: z.string().optional(),
      github: z.string().optional(),
    })
    .default({}),
  maxItemsPerPoll: intish(1, 500).default(50),
  workerConcurrency: intish(1, 16).default(2),
});

const radarSchema = z
  .strictObject({
    enabled: boolish.default(false),
    maxConcurrentScans: intish(1, 4).default(2),
    maxArtifactBytes: intish(1_000_000, 64_000_000).default(32_000_000),
    maxExtractedBytes: intish(1_000_000, 160_000_000).default(96_000_000),
    maxCacheBytes: intish(1_000_000, 8_000_000_000).default(512_000_000),
    /** Native platform builds (e.g. the Codex CLI binary) are streamed, not cached: compressed transfer cap. */
    maxNativeBytes: intish(1_000_000, 1_000_000_000).default(400_000_000),
    /** Unpacked bytes scanned per native build. */
    maxNativeUnpackedBytes: intish(1_000_000, 4_000_000_000).default(1_500_000_000),
    artifactRetentionDays: intish(1, 365).default(30),
    evidenceRetentionDays: intish(30, 3650).default(365),
    npmIntervalMinutes: intish(5, 1440).default(15),
    pypiIntervalMinutes: intish(5, 1440).default(30),
    githubIntervalMinutes: intish(30, 10080).default(360),
    sources: z
      .array(z.string().regex(/^[a-z0-9-]{1,60}$/))
      .max(100)
      .optional(),
    interpretation: boolish.default(false),
    /** Radar Intel: researcher findings and primary sources (needs radar.enabled). */
    intel: z
      .strictObject({
        enabled: boolish.default(true),
        /** Read text in publicly published screenshots with Tesseract when it is installed. */
        ocr: boolish.default(true),
        ocrPerTick: intish(0, 20).default(4),
        maxSourcesPerTick: intish(1, 20).default(8),
        xPollsPerTick: intish(0, 10).default(2),
      })
      .default({ enabled: true, ocr: true, ocrPerTick: 4, maxSourcesPerTick: 8, xPollsPerTick: 2 }),
  })
  .refine((cfg) => cfg.maxCacheBytes >= cfg.maxArtifactBytes, {
    path: ['maxCacheBytes'],
    message: 'must cover at least one maximum-size artifact',
  });

const retentionSchema = z.object({
  verificationEventsDays: intish(1, 3650).default(180),
  joinEventsDays: intish(1, 365).default(14),
  conversationDays: intish(0, 365).default(7),
  auditDays: intish(30, 3650).default(365),
  challengeHours: intish(1, 720).default(24),
});

export const appConfigSchema = z.object({
  discord: z.object({
    token: z.string().optional(),
    clientId: z
      .string()
      .regex(/^\d{17,20}$/)
      .optional(),
    guildId: z
      .string()
      .regex(/^\d{17,20}$/)
      .optional(),
  }),
  database: z
    .object({ path: z.string().min(1).default('./data/epoch.db') })
    .default({ path: './data/epoch.db' }),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  timezone: z.string().default('UTC'),
  branding: brandingSchema.default(brandingSchema.parse({})),
  setup: z.object({ preset: z.enum(PRESETS).default('standard') }).default({ preset: 'standard' }),
  verification: verificationSchema.default(verificationSchema.parse({})),
  moderation: moderationSchema.default(moderationSchema.parse({})),
  si: siSchema.default(siSchema.parse({})),
  radar: radarSchema.default(radarSchema.parse({})),
  research: z.object({ enabled: boolish.default(false) }).default({ enabled: false }),
  xearch: z
    .object({
      command: z.string().regex(/^\//, 'expected an absolute executable path').optional(),
      args: z.array(z.string()).max(16).default([]),
      assistant: boolish.default(true),
      monitoring: boolish.default(true),
      forecastChecks: boolish.default(false),
      pollsPerMinute: intish(1, 4).default(2),
    })
    .prefault({}),
  intelligence: intelligenceSchema.default(intelligenceSchema.parse({})),
  retention: retentionSchema.default(retentionSchema.parse({})),
  backups: z.object({ dir: z.string().default('./data/backups') }).default({ dir: './data/backups' }),
  http: z
    .object({
      userAgent: z.string().default('EPOCH-bot/1.0'),
      timeoutMs: intish(1000, 120_000).default(20_000),
      maxResponseBytes: intish(10_000, 50_000_000).default(5_000_000),
    })
    .default({
      userAgent: 'EPOCH-bot/1.0',
      timeoutMs: 20_000,
      maxResponseBytes: 5_000_000,
    }),
});

export type AppConfig = z.infer<typeof appConfigSchema>;
export type BrandColors = AppConfig['branding']['colors'];
