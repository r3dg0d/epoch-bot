import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  ChannelType,
  OverwriteType,
  type Guild,
  type GuildBasedChannel,
  type GuildChannelCreateOptions,
  type OverwriteResolvable,
} from 'discord.js';
import { LISTING_BOTS, type Overwrite } from '../provisioning/permissions.js';
import type {
  AutoModInput,
  ChannelInput,
  GuildGateway,
  GuildSnapshot,
  MessagePayload,
  RoleInput,
  SnapChannelKind,
} from '../provisioning/types.js';

export function kindOf(ch: GuildBasedChannel): SnapChannelKind {
  switch (ch.type) {
    case ChannelType.GuildText:
      return 'text';
    case ChannelType.GuildVoice:
      return 'voice';
    case ChannelType.GuildForum:
      return 'forum';
    case ChannelType.GuildAnnouncement:
      return 'announcement';
    case ChannelType.GuildCategory:
      return 'category';
    default:
      return 'other';
  }
}

const typeFor = {
  text: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  forum: ChannelType.GuildForum,
  announcement: ChannelType.GuildAnnouncement,
  category: ChannelType.GuildCategory,
} as const;

export function overwritesOf(ch: GuildBasedChannel): Overwrite[] {
  if (!('permissionOverwrites' in ch)) return [];
  return [...ch.permissionOverwrites.cache.values()].map((o) => ({
    id: o.id,
    type: o.type === OverwriteType.Role ? ('role' as const) : ('member' as const),
    allow: o.allow.bitfield,
    deny: o.deny.bitfield,
  }));
}

export function toResolvable(o: Overwrite[]): OverwriteResolvable[] {
  return o.map((x) => ({
    id: x.id,
    type: x.type === 'role' ? OverwriteType.Role : OverwriteType.Member,
    allow: x.allow,
    deny: x.deny,
  }));
}

/** Production GuildGateway backed by discord.js (REST rate limits are queued by discord.js itself). */
export class DiscordGuildGateway implements GuildGateway {
  constructor(private readonly guild: Guild) {}

  async snapshot(): Promise<GuildSnapshot> {
    const g = this.guild;
    const [roles, channels, me] = await Promise.all([
      g.roles.fetch(),
      g.channels.fetch(),
      g.members.fetchMe(),
    ]);
    const automod = await g.autoModerationRules.fetch().catch(() => new Map());
    // One REST lookup per known listing bot (no member intent needed); absent bots simply 404.
    const listing = (
      await Promise.allSettled(
        Object.keys(LISTING_BOTS).map((user) => g.members.fetch({ user, force: true })),
      )
    ).flatMap((r) => (r.status === 'fulfilled' ? [r.value.id] : []));
    return {
      id: g.id,
      name: g.name,
      ownerId: g.ownerId,
      description: g.description,
      features: [...g.features],
      everyoneRoleId: g.roles.everyone.id,
      botUserId: me.id,
      botRoleId: me.roles.botRole?.id ?? null,
      botHighestPosition: me.roles.highest.position,
      botPermissions: me.permissions.bitfield,
      listingBotIds: listing,
      roles: [...roles.values()].map((r) => ({
        id: r.id,
        name: r.name,
        position: r.position,
        color: r.colors.primaryColor,
        hoist: r.hoist,
        mentionable: r.mentionable,
        permissions: r.permissions.bitfield,
        managed: r.managed,
      })),
      channels: [...channels.values()]
        .filter((c): c is NonNullable<typeof c> => c !== null)
        .map((c) => ({
          id: c.id,
          name: c.name,
          kind: kindOf(c),
          parentId: c.parentId,
          position: 'position' in c ? c.position : 0,
          topic: 'topic' in c ? (c.topic ?? null) : null,
          rateLimit: 'rateLimitPerUser' in c ? (c.rateLimitPerUser ?? 0) : 0,
          overwrites: overwritesOf(c),
        })),
      automodRules: [...automod.values()].map((r: { id: string; name: string; triggerType: number }) => ({
        id: r.id,
        name: r.name,
        triggerType: r.triggerType,
      })),
    };
  }

  async createRole(input: RoleInput, reason: string): Promise<string> {
    const r = await this.guild.roles.create({
      name: input.name,
      colors: { primaryColor: input.color },
      hoist: input.hoist,
      mentionable: input.mentionable,
      permissions: input.permissions,
      reason,
    });
    return r.id;
  }

  async editRole(id: string, input: RoleInput, reason: string): Promise<void> {
    const role = await this.guild.roles.fetch(id);
    if (!role) throw Object.assign(new Error('Unknown Role'), { status: 404 });
    await role.edit({
      name: input.name,
      colors: { primaryColor: input.color },
      hoist: input.hoist,
      mentionable: input.mentionable,
      permissions: input.permissions,
      reason,
    });
  }

  async setRolePositions(order: Array<{ id: string; position: number }>): Promise<void> {
    // A full hierarchy plan includes integration-role slots, but Discord rejects
    // requests that include those immutable roles, even when their order stays the same.
    const editable = order.filter(({ id }) => this.guild.roles.cache.get(id)?.editable);
    if (editable.length)
      await this.guild.roles.setPositions(editable.map(({ id, position }) => ({ role: id, position })));
  }

  async createChannel(input: ChannelInput, reason: string): Promise<string> {
    const opts: GuildChannelCreateOptions = {
      name: input.name,
      type: typeFor[input.kind],
      permissionOverwrites: toResolvable(input.overwrites),
      reason,
      ...(input.parentId ? { parent: input.parentId } : {}),
      ...(input.position !== undefined ? { position: input.position } : {}),
      ...(input.topic && input.kind !== 'voice' && input.kind !== 'category' ? { topic: input.topic } : {}),
      ...(input.rateLimit && input.kind !== 'voice' && input.kind !== 'category'
        ? { rateLimitPerUser: input.rateLimit }
        : {}),
    };
    const ch = await this.guild.channels.create(
      opts as GuildChannelCreateOptions & { type: ChannelType.GuildText },
    );
    return ch.id;
  }

  async editChannel(id: string, input: ChannelInput, reason: string): Promise<void> {
    const ch = await this.guild.channels.fetch(id);
    if (!ch) throw Object.assign(new Error('Unknown Channel'), { status: 404 });
    await ch.edit({
      name: input.name,
      permissionOverwrites: toResolvable(input.overwrites),
      reason,
      ...(input.parentId !== undefined && input.kind !== 'category'
        ? { parent: input.parentId, lockPermissions: false }
        : {}),
      ...(input.topic !== undefined && 'topic' in ch ? { topic: input.topic } : {}),
      ...(input.rateLimit !== undefined && 'rateLimitPerUser' in ch
        ? { rateLimitPerUser: input.rateLimit }
        : {}),
    });
  }

  private async textChannel(id: string) {
    const ch = await this.guild.channels.fetch(id).catch(() => null);
    if (!ch || !ch.isTextBased()) throw Object.assign(new Error('Unknown Channel'), { status: 404 });
    return ch;
  }

  async messageExists(channelId: string, messageId: string): Promise<boolean> {
    try {
      const ch = await this.textChannel(channelId);
      await ch.messages.fetch(messageId);
      return true;
    } catch {
      return false;
    }
  }

  async sendMessage(channelId: string, payload: MessagePayload): Promise<string> {
    const ch = await this.textChannel(channelId);
    const m = await ch.send(payload);
    return m.id;
  }

  async editMessage(channelId: string, messageId: string, payload: MessagePayload): Promise<void> {
    const ch = await this.textChannel(channelId);
    const m = await ch.messages.fetch(messageId);
    await m.edit(payload);
  }

  async createAutoModRule(input: AutoModInput, reason: string): Promise<string> {
    const rule = await this.guild.autoModerationRules.create({
      name: input.name,
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: input.triggerType,
      triggerMetadata: input.triggerMetadata,
      actions: [
        {
          type: AutoModerationActionType.BlockMessage,
          metadata: { customMessage: input.blockMessage.slice(0, 150) },
        },
        ...(input.alertChannelId
          ? [{ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: input.alertChannelId } }]
          : []),
      ],
      enabled: true,
      exemptRoles: input.exemptRoles,
      reason,
    });
    return rule.id;
  }

  async editAutoModRule(id: string, input: AutoModInput, reason: string): Promise<void> {
    await this.guild.autoModerationRules.edit(id, {
      name: input.name,
      exemptRoles: input.exemptRoles,
      reason,
    });
  }

  async setIdentity(name: string, description: string | null, reason: string): Promise<void> {
    await this.guild.edit({ name, ...(description !== null ? { description } : {}), reason });
  }
}
