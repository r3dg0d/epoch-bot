import {
  ChannelType,
  PermissionFlagsBits as P,
  type Guild,
  type GuildBasedChannel,
  type Role,
} from 'discord.js';
import type { Database } from '../database/db.js';

export const FEATURES = ['research', 'forecasts', 'community'] as const;
export type Feature = (typeof FEATURES)[number];

export function featureEnabled(db: Database, guild: string, feature: Feature): boolean {
  return (
    db.get<{ enabled: number }>('SELECT enabled FROM feature_switches WHERE guild_id = ? AND feature = ?', [
      guild,
      feature,
    ])?.enabled !== 0
  );
}

const groupedCommands: Record<Feature, readonly string[]> = {
  research: ['research', 'research-tools', 'source', 'intelligence', 'briefing', 'intel', 'reading-club'],
  forecasts: ['forecast-practice', 'predict', 'observatory'],
  community: [
    'project',
    'event-recap',
    'start-here',
    'catch-up',
    'question-queue',
    'introductions',
    'glossary',
    'define',
    'reminders',
    'exchange',
    'submit-case',
  ],
};

export function commandFeature(command: string): Feature | undefined {
  return FEATURES.find((feature) => groupedCommands[feature].includes(command));
}

type Action = 'post' | 'thread' | 'history';
const labels = new Map([
  [P.ViewChannel, 'View Channel'],
  [P.SendMessages, 'Send Messages'],
  [P.SendMessagesInThreads, 'Send Messages in Threads'],
  [P.ReadMessageHistory, 'Read Message History'],
  [P.EmbedLinks, 'Embed Links'],
  [P.CreatePublicThreads, 'Create Public Threads'],
]);

export function channelIssues(channel: GuildBasedChannel, action: Action): string[] {
  const me = channel.guild.members.me;
  if (!me) return ['EPOCH’s server member could not be resolved.'];
  const perms = channel.permissionsFor(me);
  const issues: string[] = [];
  const required = [P.ViewChannel];
  if (action === 'history') required.push(P.ReadMessageHistory);
  if (action === 'post')
    required.push(channel.isThread() ? P.SendMessagesInThreads : P.SendMessages, P.EmbedLinks);
  if (action === 'thread') {
    required.push(P.SendMessages);
    if (channel.type !== ChannelType.GuildForum && channel.type !== ChannelType.GuildMedia)
      required.push(P.CreatePublicThreads);
  }
  for (const bit of required) if (!perms?.has(bit)) issues.push(`Missing **${labels.get(bit)}**.`);
  if (action === 'post' && !channel.isSendable()) issues.push('This channel type cannot receive messages.');
  if (
    action === 'thread' &&
    ![
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
      ChannelType.GuildForum,
      ChannelType.GuildMedia,
    ].includes(channel.type)
  )
    issues.push('This channel type cannot start public threads.');
  if (channel.isThread()) {
    if (channel.type === ChannelType.PrivateThread && !perms?.has(P.ManageThreads) && !channel.joined)
      issues.push('EPOCH must join this private thread or have Manage Threads.');
    if (action === 'post' && channel.archived) issues.push('This thread is archived.');
    if (action === 'post' && channel.locked) issues.push('This thread is locked.');
  }
  return issues;
}

export function roleIssues(guild: Guild, role: Role): string[] {
  const me = guild.members.me;
  if (!me) return ['EPOCH’s server member could not be resolved.'];
  const issues: string[] = [];
  if (!me.permissions.has(P.ManageRoles)) issues.push('Missing **Manage Roles**.');
  if (role.id === guild.id) issues.push('Discord assigns the everyone role automatically.');
  if (role.managed) issues.push('An integration manages this role.');
  if (me.roles.highest.comparePositionTo(role) <= 0)
    issues.push('Place EPOCH’s highest role above the role it needs to grant.');
  return issues;
}
