import type { ChannelKind } from '../templates/architecture.js';
import type { Overwrite } from './permissions.js';

export interface SnapRole {
  id: string;
  name: string;
  position: number;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  permissions: bigint;
  managed: boolean;
}

export type SnapChannelKind = ChannelKind | 'category' | 'other';

export interface SnapChannel {
  id: string;
  name: string;
  kind: SnapChannelKind;
  parentId: string | null;
  position: number;
  topic: string | null;
  rateLimit: number;
  overwrites: Overwrite[];
}

export interface SnapAutoModRule {
  id: string;
  name: string;
  triggerType: number;
}

export interface GuildSnapshot {
  id: string;
  name: string;
  ownerId: string;
  description: string | null;
  features: string[];
  everyoneRoleId: string;
  botUserId: string;
  botRoleId: string | null;
  botHighestPosition: number;
  botPermissions: bigint;
  /** Server-listing bots (LISTING_BOTS) that are members of the guild. */
  listingBotIds?: string[];
  roles: SnapRole[];
  channels: SnapChannel[];
  automodRules: SnapAutoModRule[];
}

export interface RoleInput {
  name: string;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  permissions: bigint;
}

export interface ChannelInput {
  name: string;
  kind: ChannelKind | 'category';
  parentId?: string | null;
  topic?: string;
  rateLimit?: number;
  overwrites: Overwrite[];
  /** Initial position (categories placed relative to an existing one). */
  position?: number;
}

export interface AutoModInput {
  name: string;
  triggerType: number;
  triggerMetadata: Record<string, unknown>;
  alertChannelId?: string;
  blockMessage: string;
  exemptRoles: string[];
}

/** Opaque message payload (discord.js MessageCreateOptions in production). */
export type MessagePayload = Record<string, unknown>;

/**
 * Everything provisioning needs from Discord. The production implementation wraps discord.js;
 * tests use an in-memory fake, so idempotency and recovery are verified without a live server.
 */
export interface GuildGateway {
  snapshot(): Promise<GuildSnapshot>;
  createRole(input: RoleInput, reason: string): Promise<string>;
  editRole(id: string, input: RoleInput, reason: string): Promise<void>;
  setRolePositions(order: Array<{ id: string; position: number }>, reason: string): Promise<void>;
  createChannel(input: ChannelInput, reason: string): Promise<string>;
  editChannel(id: string, input: ChannelInput, reason: string): Promise<void>;
  messageExists(channelId: string, messageId: string): Promise<boolean>;
  sendMessage(channelId: string, payload: MessagePayload): Promise<string>;
  editMessage(channelId: string, messageId: string, payload: MessagePayload): Promise<void>;
  createAutoModRule(input: AutoModInput, reason: string): Promise<string>;
  editAutoModRule(id: string, input: AutoModInput, reason: string): Promise<void>;
  setIdentity(name: string, description: string | null, reason: string): Promise<void>;
}

export type StepKind =
  'role' | 'role-positions' | 'category' | 'channel' | 'message' | 'automod' | 'identity';
export type StepAction =
  'create' | 'adopt' | 'update' | 'recreate' | 'publish' | 'republish' | 'reorder' | 'set';

export interface PlanStep {
  id: string;
  kind: StepKind;
  action: StepAction;
  key: string;
  description: string;
  adoptId?: string;
  changes?: string[];
}

export interface Plan {
  guildId: string;
  preset: string;
  mode: 'setup' | 'repair' | 'update';
  steps: PlanStep[];
  blockers: string[];
  warnings: string[];
  /** Managed resources that are no longer part of the desired architecture. Never auto-deleted. */
  orphaned: Array<{ key: string; kind: string; discordId: string }>;
  unchanged: number;
}

export interface ManagedRecord {
  key: string;
  kind: string;
  discordId: string;
  specHash: string | null;
}
