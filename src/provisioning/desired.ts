import { createHash } from 'node:crypto';
import { AutoModerationRuleKeywordPresetType, AutoModerationRuleTriggerType } from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';
import {
  activeRoles,
  type CategorySpec,
  type ChannelKind,
  type RoleSpec,
} from '../templates/architecture.js';

export const MESSAGE_TEMPLATE_VERSION = 3;

export interface DesiredChannel {
  key: string;
  name: string;
  kind: ChannelKind;
  topic?: string;
  rateLimit: number;
  access: CategorySpec['access'];
  categoryKey: string;
}

export interface DesiredCategory {
  key: string;
  name: string;
  access: CategorySpec['access'];
  channels: DesiredChannel[];
  placeBefore?: string;
}

export interface DesiredMessage {
  key: 'welcome' | 'rules' | 'verification' | 'server-guide' | 'roles-menu';
  channelKey: string;
  hash: string;
}

export interface DesiredAutoMod {
  key: string;
  name: string;
  triggerType: AutoModerationRuleTriggerType;
  /** Discord allows only one rule of these trigger types per guild; adopt an existing one instead. */
  singleton: boolean;
  triggerMetadata: Record<string, unknown>;
  blockMessage: string;
}

export interface DesiredState {
  roles: RoleSpec[];
  categories: DesiredCategory[];
  messages: DesiredMessage[];
  automod: DesiredAutoMod[];
  identity: { name: string; description: string } | null;
}

export function hashOf(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)))
    .digest('hex')
    .slice(0, 16);
}

export function buildDesiredState(
  architecture: CategorySpec[],
  cfg: AppConfig,
  features: string[],
  opts: { applyIdentity?: boolean; rulesText?: string[]; optionalFeatures?: ReadonlySet<string> } = {},
): DesiredState {
  const community = features.includes('COMMUNITY');
  const resolveKind = (kind: ChannelKind, preferForum?: boolean): ChannelKind => {
    if (preferForum && community) return 'forum';
    if (kind === 'announcement' && !community) return 'text';
    if (kind === 'forum' && !community) return 'text';
    return kind;
  };
  const categories: DesiredCategory[] = architecture.map((cat) => ({
    key: cat.key,
    name: cat.name,
    access: cat.access,
    ...(cat.placeBefore ? { placeBefore: cat.placeBefore } : {}),
    channels: cat.channels.map((ch) => ({
      key: ch.key,
      name: ch.name,
      kind: resolveKind(ch.kind, ch.preferForum),
      ...(ch.topic !== undefined ? { topic: ch.topic } : {}),
      rateLimit: ch.slowmodeSeconds ?? 0,
      access: ch.access ?? cat.access,
      categoryKey: cat.key,
    })),
  }));
  const present = new Set(categories.flatMap((c) => c.channels.map((ch) => ch.key)));
  const brandHash = hashOf({ v: MESSAGE_TEMPLATE_VERSION, b: cfg.branding, r: opts.rulesText ?? null });
  const messages: DesiredMessage[] = (
    [
      { key: 'welcome', channelKey: 'welcome' },
      { key: 'rules', channelKey: 'rules' },
      { key: 'verification', channelKey: 'verification' },
      { key: 'server-guide', channelKey: 'server-guide' },
      { key: 'roles-menu', channelKey: 'roles' },
    ] as const
  )
    .filter((m) => present.has(m.channelKey))
    .map((m) => ({
      ...m,
      hash:
        m.key === 'roles-menu' && opts.optionalFeatures?.has('radar')
          ? hashOf({ brandHash, radar: true })
          : brandHash,
    }));

  const automod: DesiredAutoMod[] = [
    {
      key: 'keyword-preset',
      name: 'EPOCH · Harmful content presets',
      triggerType: AutoModerationRuleTriggerType.KeywordPreset,
      singleton: true,
      triggerMetadata: {
        presets: [
          AutoModerationRuleKeywordPresetType.Slurs,
          AutoModerationRuleKeywordPresetType.SexualContent,
        ],
      },
      blockMessage: 'Blocked by community AutoMod. If this was a mistake, contact a moderator.',
    },
    {
      key: 'mention-spam',
      name: 'EPOCH · Mention spam',
      triggerType: AutoModerationRuleTriggerType.MentionSpam,
      singleton: true,
      triggerMetadata: { mentionTotalLimit: 8, mentionRaidProtectionEnabled: true },
      blockMessage: 'Too many mentions in one message.',
    },
    {
      key: 'spam',
      name: 'EPOCH · Suspected spam',
      triggerType: AutoModerationRuleTriggerType.Spam,
      singleton: true,
      triggerMetadata: {},
      blockMessage: 'This message looks like spam.',
    },
    {
      key: 'scam-phrases',
      name: 'EPOCH · Scam phrases',
      triggerType: AutoModerationRuleTriggerType.Keyword,
      singleton: false,
      triggerMetadata: {
        keywordFilter: [
          'free nitro',
          'nitro giveaway',
          '*discord-gift*',
          '*discordgift*',
          'steam gift card free',
          'claim your airdrop',
          'wallet connect airdrop',
          'seed phrase',
        ],
        allowList: [],
      },
      blockMessage: 'Blocked: this message matches a known scam pattern.',
    },
  ];

  return {
    roles: activeRoles(opts.optionalFeatures),
    categories,
    messages,
    automod,
    identity: opts.applyIdentity
      ? { name: cfg.branding.serverName, description: cfg.branding.description }
      : null,
  };
}
