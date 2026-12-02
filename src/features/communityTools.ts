import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits as P,
  type GuildBasedChannel,
  type GuildMember,
  type ThreadChannel,
} from 'discord.js';
import type { Database } from '../database/db.js';

export const jump = (guild: string, channel: string, message?: string) =>
  `https://discord.com/channels/${guild}/${channel}${message ? `/${message}` : ''}`;

export function toolChannels(db: Database, guild: string, tool: string): string[] {
  return db
    .all<{ channel_id: string }>(
      'SELECT channel_id FROM community_tool_channels WHERE guild_id = ? AND tool = ? ORDER BY channel_id',
      [guild, tool],
    )
    .map((r) => r.channel_id);
}

export async function canRead(channel: GuildBasedChannel, member: GuildMember): Promise<boolean> {
  const perms = channel.permissionsFor(member);
  if (!perms?.has([P.ViewChannel, P.ReadMessageHistory])) return false;
  return (
    !channel.isThread() ||
    channel.type !== ChannelType.PrivateThread ||
    perms.has(P.ManageThreads) ||
    (await channel.members.fetch({ member: member.id, force: true, cache: false }).catch(() => null)) !== null
  );
}

export function communityDestination(channel: GuildBasedChannel, verifiedRoleId?: string): boolean {
  if (channel.isThread()) return false;
  const { guild } = channel;
  const verified = verifiedRoleId ? guild.roles.cache.get(verifiedRoleId) : undefined;
  return [guild.roles.everyone, ...(verified ? [verified] : [])].some((role) =>
    channel.permissionsFor(role)?.has(P.ViewChannel),
  );
}

export function questionAudienceFits(thread: ThreadChannel, destination: GuildBasedChannel): boolean {
  if (thread.type === ChannelType.PrivateThread || !thread.parent || !('permissionOverwrites' in destination))
    return false;
  if (thread.parentId === destination.id) return true;
  // Member-specific overrides can create exceptions to role-based visibility in either channel.
  const memberOverride = (channel: typeof destination | typeof thread.parent) =>
    channel.permissionOverwrites.cache.some(
      (o) =>
        o.type === OverwriteType.Member &&
        (o.allow.any([P.ViewChannel, P.ReadMessageHistory]) ||
          o.deny.any([P.ViewChannel, P.ReadMessageHistory])),
    );
  if (memberOverride(destination) || memberOverride(thread.parent)) return false;
  return destination.guild.roles.cache.every(
    (role) =>
      !destination.permissionsFor(role)?.has(P.ViewChannel) ||
      !!thread.permissionsFor(role)?.has([P.ViewChannel, P.ReadMessageHistory]),
  );
}

export function summarizeChannel(messages: { text: string; id: string }[]) {
  const decisions = [];
  const questions = [];
  const links = [];
  for (const message of messages) {
    const text = message.text.trim();
    if (!text) continue;
    if (/\b(?:decided|agreed|confirmed|approved|we(?:'ll| will) go with|decision:)\b/i.test(text))
      decisions.push(message);
    if (/\?|\b(?:open question|still need to decide)\b/i.test(text)) questions.push(message);
    if (/\bhttps?:\/\//i.test(text)) links.push(message);
  }
  return {
    'Possible decisions': decisions.slice(0, 4),
    Questions: questions.slice(0, 4),
    Links: links.slice(0, 4),
  };
}
