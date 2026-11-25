import type { Client } from 'discord.js';
import type { ChannelPermOps } from '../moderation/lockdown.js';
import type { Overwrite } from '../provisioning/permissions.js';
import type { MemberRoleOps } from '../verification/service.js';
import { withRetry } from '../services/retry.js';
import { overwritesOf, toResolvable } from './guildGateway.js';

export class DiscordMemberRoles implements MemberRoleOps {
  constructor(private readonly client: Client) {}

  private async member(guildId: string, userId: string) {
    const guild = await this.client.guilds.fetch(guildId);
    return guild.members.fetch(userId);
  }

  async add(guildId: string, userId: string, roleIds: string[], reason: string): Promise<void> {
    const m = await this.member(guildId, userId);
    const missing = roleIds.filter((r) => !m.roles.cache.has(r));
    if (missing.length) await withRetry(() => m.roles.add(missing, reason));
  }

  async remove(guildId: string, userId: string, roleIds: string[], reason: string): Promise<void> {
    const m = await this.member(guildId, userId);
    const present = roleIds.filter((r) => m.roles.cache.has(r));
    if (present.length) await withRetry(() => m.roles.remove(present, reason));
  }
}

export class DiscordChannelPerms implements ChannelPermOps {
  constructor(
    private readonly client: Client,
    private readonly guildId: string,
  ) {}

  async setOverwrites(channelId: string, overwrites: Overwrite[], reason: string): Promise<void> {
    const guild = await this.client.guilds.fetch(this.guildId);
    const ch = await guild.channels.fetch(channelId);
    if (!ch || !('permissionOverwrites' in ch)) throw new Error('channel unavailable');
    await withRetry(() => ch.permissionOverwrites.set(toResolvable(overwrites), reason));
  }

  async current(channelId: string): Promise<Overwrite[] | null> {
    const guild = await this.client.guilds.fetch(this.guildId);
    const ch = await guild.channels.fetch(channelId).catch(() => null);
    return ch ? overwritesOf(ch) : null;
  }
}
