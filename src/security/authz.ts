import { PermissionFlagsBits as P } from 'discord.js';

export const LEVELS = ['member', 'curator', 'moderator', 'admin', 'owner'] as const;
export type Level = (typeof LEVELS)[number];

export interface Actor {
  userId: string;
  isOwner: boolean;
  permissions: bigint;
  roleIds: string[];
  highestRolePosition: number;
  protectedStaffRoleIds?: readonly string[];
}

export interface StaffRoleIds {
  founder?: string | undefined;
  administrator?: string | undefined;
  moderator?: string | undefined;
  curator?: string | undefined;
}

/**
 * Derive an actor's privilege level from server-side state only (guild ownership, resolved permissions,
 * and managed staff role IDs). Never from anything the client sends in an interaction payload.
 */
export function levelOf(actor: Actor, staff: StaffRoleIds): Level {
  if (actor.isOwner) return 'owner';
  const has = (id?: string) => !!id && actor.roleIds.includes(id);
  if (
    (actor.permissions & P.Administrator) === P.Administrator ||
    has(staff.founder) ||
    has(staff.administrator)
  )
    return 'admin';
  if (has(staff.moderator) || (actor.permissions & P.ModerateMembers) === P.ModerateMembers)
    return 'moderator';
  if (has(staff.curator)) return 'curator';
  return 'member';
}

export const atLeast = (level: Level, required: Level) => LEVELS.indexOf(level) >= LEVELS.indexOf(required);

export interface Target {
  userId: string;
  isOwner: boolean;
  isBot: boolean;
  highestRolePosition: number;
  roleIds?: readonly string[];
  permissions?: bigint;
  /** false when the user is not (or no longer) a guild member — e.g. ban of a departed user. */
  isMember: boolean;
}

export type ModerationCheck = { ok: true } | { ok: false; reason: string };

/**
 * Hierarchy rules for punitive actions (mirrors Discord's own rules, enforced before any API call):
 * nobody can act on themselves, the owner, EPOCH, or anyone at/above their own or EPOCH's top role.
 */
export function canModerate(
  actor: Actor,
  target: Target,
  botUserId: string,
  botHighestPosition: number,
): ModerationCheck {
  if (actor.userId === target.userId) return { ok: false, reason: 'You cannot moderate yourself.' };
  if (target.userId === botUserId) return { ok: false, reason: 'EPOCH cannot moderate itself.' };
  if (target.isOwner) return { ok: false, reason: 'The server owner cannot be moderated.' };
  if (
    actor.protectedStaffRoleIds &&
    (target.isBot ||
      ((target.permissions ?? 0n) &
        (P.Administrator | P.ManageGuild | P.BanMembers | P.KickMembers | P.ModerateMembers)) !==
        0n ||
      actor.protectedStaffRoleIds.some((id) => target.roleIds?.includes(id)))
  )
    return { ok: false, reason: 'Limited staff cannot moderate another staff member.' };
  if (!target.isMember) return { ok: true };
  if (!actor.isOwner && target.highestRolePosition >= actor.highestRolePosition) {
    return { ok: false, reason: 'That member’s highest role is equal to or above yours.' };
  }
  if (target.highestRolePosition >= botHighestPosition) {
    return { ok: false, reason: 'That member’s highest role is equal to or above EPOCH’s role.' };
  }
  return { ok: true };
}

/** Minimum level per command (server-side source of truth; Discord default permissions are only a UI hint). */
export const COMMAND_LEVELS: Record<string, Level> = {
  setup: 'admin',
  'horizon.pause': 'admin',
  'horizon.resume': 'admin',
  'horizon.exclude-entry': 'admin',
  'horizon.exclude-voter': 'admin',
  'horizon.assess': 'admin',
  'staff-applications': 'owner',
  'member-welcomes': 'owner',
  radar: 'admin',
  'radar.server': 'admin',
  'radar.publication-mode': 'admin',
  'radar.auto-publish-threshold': 'admin',
  'radar.alert-channel': 'admin',
  'radar.flash-threshold': 'admin',
  'radar.notifications': 'admin',
  'radar.publications': 'moderator',
  'radar.retract': 'moderator',
  'radar.pause': 'admin',
  'radar.resume': 'admin',
  'radar.source-add': 'admin',
  'radar.source-enable': 'admin',
  'radar.source-disable': 'admin',
  'radar.rescan': 'admin',
  'radar.retention': 'admin',
  'radar.scan': 'moderator',
  'radar.status': 'moderator',
  'radar.sources': 'moderator',
  'radar.review': 'moderator',
  'radar.approve': 'moderator',
  'radar.reject': 'moderator',
  'radar.correct': 'moderator',
  'radar.interpret': 'moderator',
  'radar-intel': 'member',
  'radar-intel.review': 'moderator',
  'radar-intel.check': 'moderator',
  'radar-intel.add-researcher': 'admin',
  'radar-intel.researcher-status': 'admin',
  'radar-intel.alias': 'moderator',
  'radar-intel.debunk': 'moderator',
  'radar-intel.scan': 'moderator',
  'radar-intel.source-toggle': 'admin',
  'radar.latest': 'member',
  'radar.model': 'member',
  'radar.lab': 'member',
  'radar.evidence': 'member',
  'radar.timeline': 'member',
  'radar.compare': 'member',
  'radar.watch': 'member',
  'radar.unwatch': 'member',
  'radar.watchlist': 'member',
  'radar.report': 'member',
  emoji: 'admin',
  sticker: 'admin',
  soundboard: 'admin',
  expressions: 'admin',
  initialize: 'admin',
  'initialize.status': 'moderator',
  'emoji.list': 'member',
  'emoji.status': 'moderator',
  verification: 'moderator',
  'verification.status': 'moderator',
  'verification.reset': 'moderator',
  'verification.approve': 'moderator',
  'verification.deny': 'moderator',
  'verification.config': 'admin',
  warn: 'moderator',
  timeout: 'moderator',
  untimeout: 'moderator',
  detain: 'moderator',
  undetain: 'moderator',
  kick: 'moderator',
  ban: 'moderator',
  unban: 'moderator',
  purge: 'moderator',
  lock: 'moderator',
  unlock: 'moderator',
  slowmode: 'moderator',
  case: 'moderator',
  history: 'moderator',
  'case.revert': 'moderator',
  review: 'moderator',
  lockdown: 'admin',
  config: 'admin',
  'intelligence.status': 'curator',
  'intelligence.latest': 'member',
  'intelligence.scan': 'curator',
  'intelligence.pause': 'admin',
  'intelligence.resume': 'admin',
  'intelligence.config': 'admin',
  'intelligence.budget': 'curator',
  'intelligence.sources': 'curator',
  'intelligence.history': 'member',
  'intelligence.review': 'curator',
  'intelligence.correct': 'curator',
  'research.config': 'admin',
  'research.sources': 'member',
  source: 'admin',
  'topic.add': 'admin',
  'topic.remove': 'admin',
  'topic.configure': 'admin',
  'topic.list': 'member',
  'topic.random': 'member',
  'briefing.daily': 'curator',
  'briefing.weekly': 'curator',
  'briefing.monthly': 'curator',
  'briefing.annual': 'curator',
  'briefing.preview': 'curator',
  'briefing.latest': 'member',
  'briefing.schedule': 'member',
  'research.query': 'member',
  'research.paper': 'member',
  'research.verify': 'member',
  'epoch.statistics': 'member',
  'epoch.corrections': 'member',
  'epoch.queue': 'curator',
  'epoch.health': 'curator',
  'epoch.models': 'curator',
  'epoch.budget': 'curator',
  intel: 'member',
  'event.create': 'moderator',
  'event.list': 'member',
  poll: 'member',
  // Community growth & utilities
  'promotion.setup': 'admin',
  'promotion.configure': 'admin',
  'promotion.provider-add': 'admin',
  'promotion.provider-remove': 'admin',
  'promotion.provider-enable': 'admin',
  'promotion.provider-disable': 'admin',
  'promotion.record': 'admin',
  'promotion.dashboard': 'admin',
  'promotion.repair': 'admin',
  'promotion.export': 'admin',
  growth: 'moderator',
  'growth.configure': 'admin',
  'growth.report': 'admin',
  'growth.export': 'admin',
  'growth.repair': 'admin',
  recruitment: 'admin',
  'recruitment.sources': 'moderator',
  'recruitment.stats': 'moderator',
  'partnership.review': 'moderator',
  'partnership.approve': 'moderator',
  'partnership.reject': 'moderator',
  'partnership.suspend': 'moderator',
  'partnership.terminate': 'moderator',
  'partnership.update': 'moderator',
  'partnership.dashboard': 'moderator',
  'partnership.export': 'admin',
  community: 'admin',
  // Server listings (management only; /listings, /support are public)
  'listings-admin': 'admin',
  publish: 'admin',
  // Annual founder forecast: everyone browses and predicts; outcomes are recorded by founders and admins
  'forecast.review': 'curator',
  'forecast.evidence': 'curator',
  'forecast.resolve': 'admin',
  // Forecasts: members predict; staff create/resolve/annul (re-checked in the command)
  'predict.create': 'moderator',
  'predict.resolve': 'moderator',
  'predict.inbox': 'moderator',
  'predict.annul': 'moderator',
  'predict.post': 'moderator',
  'predict.proposals': 'moderator',
  'predict.proposal': 'moderator',
  'predict.evidence': 'curator',
  'reading-club.open': 'curator',
  'reading-club.schedule': 'curator',
  'research-tools': 'curator',
  'research-tools.snapshot': 'moderator',
  'staff-tools': 'moderator',
  'staff-tools.channel': 'admin',
  'staff-tools.preview-layout': 'admin',
  'start-here.set': 'moderator',
  'glossary.queue': 'curator',
  'glossary.decide': 'curator',
  'appeal-status.reviewing': 'moderator',
  features: 'admin',
  exchange: 'moderator',
  'exchange.configure': 'admin',
};

const LIMITED_MODERATION_COMMANDS = new Set(['warn', 'detain', 'undetain', 'timeout', 'untimeout']);

export function canUseLimitedModeration(actor: Actor, command: string): boolean {
  return !!actor.protectedStaffRoleIds && LIMITED_MODERATION_COMMANDS.has(command);
}

export function requiredLevel(command: string, sub?: string | null): Level {
  return (sub ? COMMAND_LEVELS[`${command}.${sub}`] : undefined) ?? COMMAND_LEVELS[command] ?? 'member';
}
