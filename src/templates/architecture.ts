import { PermissionFlagsBits as P } from 'discord.js';

export type ChannelKind = 'text' | 'voice' | 'forum' | 'announcement';

/** Permission profile applied to a category or channel. See `provisioning/permissions.ts`. */
export type AccessProfile =
  | 'gate' // welcome/rules/verification: visible to everyone, read-only
  | 'verified-readonly' // announcements, guide, roles: verified members read, staff post
  | 'community' // normal discussion: verified members read/write
  | 'feed' // bot-published feeds: verified read, discuss in threads only
  | 'voice' // community voice
  | 'staff' // staff only
  | 'staff-log' // staff read, bot writes
  | 'utility'; // utility channels: verified members talk and run commands; no threads or files

export interface ChannelSpec {
  key: string;
  name: string;
  kind: ChannelKind;
  topic?: string;
  access?: AccessProfile;
  slowmodeSeconds?: number;
  /** Prefer forum when the guild supports it (Community servers); falls back to text. */
  preferForum?: boolean;
}

export interface CategorySpec {
  key: string;
  name: string;
  access: AccessProfile;
  channels: ChannelSpec[];
  /**
   * When EPOCH creates this category, place it directly above this category (e.g. UTILITIES sits above
   * ADMINISTRATION). Existing categories are never moved.
   */
  placeBefore?: string;
}

export type RoleGroup = 'staff' | 'membership' | 'interest' | 'notification' | 'recognition';

export interface RoleSpec {
  key: string;
  name: string;
  group: RoleGroup;
  color: number;
  hoist?: boolean;
  mentionable?: boolean;
  permissions: bigint[];
  aliases?: string[];
  description?: string;
  /** Created only when its feature is enabled (see `optionalRoleKeys`). */
  optional?: 'contribution-roles' | 'radar';
}

const text = (key: string, topic: string, extra: Partial<ChannelSpec> = {}): ChannelSpec => ({
  key,
  name: key,
  kind: 'text',
  topic,
  ...extra,
});
const voice = (key: string, name: string): ChannelSpec => ({ key, name, kind: 'voice', access: 'voice' });

export const CATEGORIES: CategorySpec[] = [
  {
    key: 'information',
    name: '◈ INFORMATION',
    access: 'verified-readonly',
    channels: [
      text('welcome', 'Welcome to The Next Epoch. Begin here.', { access: 'gate' }),
      text('rules', 'The community constitution.', { access: 'gate' }),
      text('verification', 'Verify your account to enter the community.', { access: 'gate' }),
      text('announcements', 'Official community announcements.', { kind: 'announcement' }),
      text('server-guide', 'How the server is organised and how to get around.'),
      text('roles', 'Choose interest and notification roles.'),
    ],
  },
  {
    key: 'commons',
    name: '◈ THE COMMONS',
    access: 'community',
    channels: [
      text('general', 'General conversation about the future and everything else.'),
      // Optional: not in the presets' explicit lists; created with `/setup update enable:reddit-feed`.
      text(
        'reddit-feed',
        'New discussions from r/TheNextEpoch, delivered by EPOCH Bridge. Join the conversation on Reddit.',
        {
          access: 'feed',
        },
      ),
      text('introductions', 'Introduce yourself — share only what you are comfortable sharing.', {
        slowmodeSeconds: 60,
      }),
      text('questions', 'Ask anything. Beginner questions are welcome.', { preferForum: true }),
      text('suggestions', 'Ideas to improve the community. Anonymous submissions: /suggest.', {
        preferForum: true,
      }),
      text('memes', 'Futurist humour.'),
      text('off-topic', 'Anything that does not fit elsewhere.'),
    ],
  },
  {
    key: 'synthetic-intelligence',
    name: '◈ SYNTHETIC INTELLIGENCE',
    access: 'community',
    channels: [
      text('si-discussion', 'Synthetic intelligence: capabilities, progress, and impact.'),
      text('agi-and-asi', 'Artificial general and superintelligence.'),
      text('singularity', 'The technological singularity and recursive self-improvement.'),
      text('local-models', 'Running language models locally: hardware, quantisation, tooling.'),
      text('si-development', 'Building with SI: code, agents, evaluation.'),
      text('robotics', 'Robotics, embodiment, and automation.'),
      text('alignment-and-safety', 'AI alignment, interpretability, and safety research.'),
    ],
  },
  {
    key: 'transhumanism',
    name: '◈ TRANSHUMANISM',
    access: 'community',
    channels: [
      text('transhumanism', 'Transhumanist philosophy and practice.'),
      text('longevity', 'Longevity science. Evidence first; not medical advice.'),
      text('anti-aging-research', 'Ageing biology and rejuvenation research.'),
      text('human-augmentation', 'Augmentation, prosthetics, and enhancement.'),
      text('biological-immortality', 'Negligible senescence and radical life extension.'),
      text('brain-computer-interfaces', 'BCIs, neurotechnology, and neural engineering.'),
    ],
  },
  {
    key: 'digital-transcendence',
    name: '◈ DIGITAL TRANSCENDENCE',
    access: 'community',
    channels: [
      text('consciousness', 'Consciousness research and philosophy of mind.'),
      text('mind-uploading', 'Whole-brain emulation and mind uploading.'),
      text('digital-immortality', 'Digital continuity of identity.'),
      text('simulation-theory', 'Simulation arguments and their critiques.'),
      text('full-dive-vr', 'Full-dive virtual reality and immersive interfaces.'),
      text('virtual-worlds', 'Virtual worlds, metaverses, and augmented reality.'),
    ],
  },
  {
    key: 'philosophy',
    name: '◈ PHILOSOPHY & CIVILIZATION',
    access: 'community',
    channels: [
      text('philosophy', 'Philosophy of technology, ethics, and meaning.'),
      text('accelerationism', 'Effective accelerationism and its critics.'),
      text('cosmism', 'Cosmism and long-term futures.'),
      text(
        'technological-spirituality',
        'Technology and spirituality — no one is pressured to adopt any belief.',
      ),
      text('future-economics', 'Post-scarcity, UBI, UHI, and the economics of automation.'),
      text('future-of-humanity', 'Long-term trajectories for civilization.'),
      text('debates', 'Structured debate. Argue ideas, not people.', { slowmodeSeconds: 15 }),
    ],
  },
  {
    key: 'science',
    name: '◈ SCIENCE & RESEARCH',
    access: 'community',
    channels: [
      text('scientific-discoveries', 'New discoveries — cite primary sources.'),
      text('research-papers', 'Paper discussion. Distinguish preprints from peer review.', {
        preferForum: true,
      }),
      text('space-exploration', 'Spaceflight, astronomy, and astrobiology.'),
      text('emerging-technologies', 'Quantum computing, fusion, nanotech, materials.'),
      // Optional (not in the standard preset's list): `/setup update enable:predictions`. Read-only at the top
      // level (EPOCH posts question cards); members predict with buttons and discuss in each card's thread.
      text(
        'predictions',
        'EPOCH Forecasts: one card per question. Predict with the button and discuss in each card’s thread. Brier-scored, no money.',
        { access: 'feed' },
      ),
    ],
  },
  {
    key: 'intelligence-network',
    name: '◈ INTELLIGENCE NETWORK',
    access: 'feed',
    channels: [
      text('daily-intelligence', 'EPOCH Intelligence Network briefings and reports.'),
      text('major-breakthroughs', 'Only developments meeting strict evidence requirements.'),
    ],
  },
  {
    key: 'radar',
    name: '◈ EPOCH RADAR',
    access: 'community',
    channels: [
      text('ai-radar', 'Moderator-approved discoveries and technical evidence from public AI software.', {
        access: 'feed',
      }),
      text('radar-discussion', 'Discuss Radar observations and compare possible interpretations.'),
      text('radar-review', 'Staff review of Radar evidence and publication revisions.', { access: 'staff' }),
    ],
  },
  {
    key: 'build',
    name: '◈ BUILD THE FUTURE',
    access: 'community',
    channels: [
      text('project-showcase', 'Show what you are building.', { preferForum: true }),
      text('developers', 'Developer discussion.'),
      text('collaboration', 'Find collaborators.'),
      text('open-source', 'Open-source projects and contributions.'),
      text('community-projects', 'Projects built by and for this community.'),
    ],
  },
  {
    key: 'voice',
    name: '◈ VOICE NETWORK',
    access: 'voice',
    channels: [
      voice('voice-commons', 'The Commons'),
      voice('voice-future-talk', 'Future Talk'),
      voice('voice-research-lab', 'Research Lab'),
      voice('voice-developer-lounge', 'Developer Lounge'),
      voice('voice-debate-chamber', 'Debate Chamber'),
      voice('voice-afk', 'AFK'),
    ],
  },
  {
    key: 'utilities',
    name: '◈ UTILITIES',
    access: 'utility',
    placeBefore: 'administration',
    channels: [
      text('bump', 'Help The Next Epoch grow: manual server-directory bumps, reminders and statistics.', {
        slowmodeSeconds: 5,
      }),
      text('bot-commands', 'General bot commands, statistics, roles and utilities.', { slowmodeSeconds: 3 }),
      text(
        'epoch-assistant',
        'Talk with EPOCH: research, explanations and scientific discussion. Mention @EPOCH or use /ask.',
        { slowmodeSeconds: 10 },
      ),
      text('server-partnerships', 'Official community partnerships. Apply with /partnership apply.', {
        access: 'verified-readonly',
      }),
    ],
  },
  {
    key: 'administration',
    name: '◈ ADMINISTRATION',
    access: 'staff',
    channels: [
      text('staff-chat', 'Staff coordination.'),
      text('moderation-logs', 'Moderation case log.', { access: 'staff-log' }),
      text('verification-logs', 'Verification events.', { access: 'staff-log' }),
      text('security-alerts', 'Raid, spam, and security alerts.', { access: 'staff-log' }),
      text('member-reports', 'Member reports and review queue.', { access: 'staff-log' }),
      text('intelligence-review', 'Intelligence network review queue and corrections.', {
        access: 'staff-log',
      }),
      text('bot-status', 'EPOCH health and provisioning reports.', { access: 'staff-log' }),
    ],
  },
];

const C = {
  founder: 0xe8ecf2,
  admin: 0x00e5ff,
  mod: 0x6a2cff,
  curator: 0x2ee6a6,
  verified: 0x8a94a6,
  recognition: 0xc9a45c,
  member: 0xc0c7d1,
  muted: 0x4a5060,
  interest: 0x5fd3ff,
  notify: 0x9b7bff,
};

const MOD_PERMS = [
  P.KickMembers,
  P.BanMembers,
  P.ModerateMembers,
  P.ManageMessages,
  P.ManageThreads,
  P.ViewAuditLog,
  P.MoveMembers,
  P.MuteMembers,
];
const ADMIN_PERMS = [
  ...MOD_PERMS,
  P.ManageChannels,
  P.ManageRoles,
  P.ManageGuild,
  P.ManageEvents,
  P.ManageWebhooks,
];

/**
 * Role order here is the intended hierarchy (top → bottom), placed beneath EPOCH's own integration role.
 * Interest and notification roles carry no permissions at all.
 */
export const ROLES: RoleSpec[] = [
  {
    key: 'founder',
    name: 'Founder',
    group: 'staff',
    color: C.founder,
    hoist: true,
    permissions: ADMIN_PERMS,
  },
  {
    key: 'administrator',
    name: 'Administrator',
    group: 'staff',
    color: C.admin,
    hoist: true,
    permissions: ADMIN_PERMS,
  },
  { key: 'moderator', name: 'Moderator', group: 'staff', color: C.mod, hoist: true, permissions: MOD_PERMS },
  {
    key: 'co-founder',
    name: 'Co-founder',
    aliases: ['Cofounder'],
    group: 'staff',
    color: C.founder,
    hoist: true,
    permissions: [],
  },
  {
    key: 'co-founder-trial',
    name: 'Co-founder (Trial)',
    aliases: ['Cofounder (Trial)'],
    group: 'staff',
    color: C.founder,
    hoist: true,
    permissions: [],
  },
  {
    key: 'moderator-trial',
    name: 'Moderator (Trial)',
    group: 'staff',
    color: C.mod,
    hoist: true,
    permissions: [],
  },
  {
    key: 'research-curator',
    name: 'Research Curator',
    group: 'staff',
    color: C.curator,
    hoist: true,
    permissions: [P.ManageThreads],
  },
  { key: 'verified', name: 'Verified', group: 'membership', color: C.verified, permissions: [] },
  { key: 'member', name: 'Member', group: 'membership', color: C.member, permissions: [] },
  { key: 'unverified', name: 'Unverified', group: 'membership', color: C.muted, permissions: [] },
  { key: 'restricted', name: 'Restricted', group: 'membership', color: C.muted, permissions: [] },
  ...[
    'Transhumanist',
    'Singularitarian',
    'Accelerationist',
    'Immortalist',
    'Cosmist',
    'Futurist',
    'Extropian',
    'Developer',
    'Researcher',
    'Robotics Enthusiast',
    'Longevity Enthusiast',
    'Digital Transcendence',
    'Space Enthusiast',
    'Technological Spirituality',
    'Skeptic',
  ].map((name): RoleSpec => ({
    key: `interest-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    group: 'interest',
    color: C.interest,
    permissions: [],
  })),
  ...[
    'Research Updates',
    'SI Announcements',
    'Longevity Updates',
    'Community Events',
    'Project Updates',
    'Weekly Briefing',
    'Bump Reminder',
  ].map((name): RoleSpec => ({
    key: `notify-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    group: 'notification',
    color: C.notify,
    permissions: [],
  })),
  {
    key: 'notify-radar',
    name: 'Radar Discoveries',
    group: 'notification',
    color: C.notify,
    mentionable: true,
    permissions: [],
    optional: 'radar',
  },
  // Honorary contribution roles: no permissions, never administrative, created only when enabled.
  ...['Epoch Ambassador', 'Community Advocate', 'Community Supporter'].map((name): RoleSpec => ({
    key: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    group: 'recognition',
    color: C.recognition,
    permissions: [],
    optional: 'contribution-roles',
  })),
];

/** The self-assignable role members use to opt in to bump reminders. */
export const BUMP_REMINDER_ROLE = 'notify-bump-reminder';
export const CONTRIBUTION_ROLE_KEYS = [
  'community-supporter',
  'community-advocate',
  'epoch-ambassador',
] as const;
export type ContributionTier = (typeof CONTRIBUTION_ROLE_KEYS)[number];

/** Roles of the template that exist for the given set of enabled optional features. */
export function activeRoles(features: ReadonlySet<string> = new Set()): RoleSpec[] {
  return ROLES.filter((r) => !r.optional || features.has(r.optional));
}

export const ROLE_BY_KEY = new Map(ROLES.map((r) => [r.key, r]));
export const LIMITED_STAFF_ROLE_KEYS = ['co-founder', 'co-founder-trial', 'moderator-trial'] as const;
export const FOUNDER_ROLE_KEYS = ['founder', 'co-founder', 'co-founder-trial'] as const;
export const STAFF_ROLE_KEYS = ['founder', 'administrator', 'moderator'] as const;
export const SELF_ASSIGNABLE_GROUPS: RoleGroup[] = ['interest', 'notification'];

export function allChannelKeys(): string[] {
  return CATEGORIES.flatMap((c) => c.channels.map((ch) => ch.key));
}

export function findChannel(key: string): { category: CategorySpec; channel: ChannelSpec } | undefined {
  for (const category of CATEGORIES) {
    const channel = category.channels.find((c) => c.key === key);
    if (channel) return { category, channel };
  }
  return undefined;
}
