import {
  ChannelType,
  MessageType,
  PermissionFlagsBits as P,
  type Guild,
  type GuildBasedChannel,
} from 'discord.js';
import type { LiveChannel, LiveChannelType } from '../initialization/discovery.js';
import type { RenderedMessage } from '../initialization/compose.js';
import { hidden } from '../horizon/infrastructure.js';
import type { InitGateway, PostCheck } from '../initialization/service.js';

const typeOf = (c: GuildBasedChannel): LiveChannelType => {
  switch (c.type) {
    case ChannelType.GuildText:
      return 'text';
    case ChannelType.GuildAnnouncement:
      return 'announcement';
    case ChannelType.GuildVoice:
      return 'voice';
    case ChannelType.GuildStageVoice:
      return 'stage';
    case ChannelType.GuildForum:
    case ChannelType.GuildMedia:
      return 'forum';
    case ChannelType.GuildCategory:
      return 'category';
    default:
      return 'other';
  }
};

/** Initialization through discord.js. Mentions are always disabled on sends and edits. */
export class DiscordInitGateway implements InitGateway {
  readonly guildId: string;

  constructor(private readonly guild: Guild) {
    this.guildId = guild.id;
  }

  async channels(): Promise<LiveChannel[]> {
    const all = await this.guild.channels.fetch();
    const me = this.guild.client.user.id;
    return [...all.values()]
      .filter((c): c is NonNullable<typeof c> => !!c && !c.isThread())
      .map((c) => ({
        id: c.id,
        name: c.name,
        type: typeOf(c),
        parentId: c.parentId ?? null,
        topic: 'topic' in c ? (c.topic ?? null) : null,
        position: 'rawPosition' in c ? c.rawPosition : 0,
        ...(hidden(c, this.guild.id, me) ? { hidden: true } : {}),
      }));
  }

  private async textChannel(id: string) {
    const ch = await this.guild.channels.fetch(id);
    if (!ch || !ch.isTextBased() || !('messages' in ch)) throw new Error('channel unavailable');
    return ch;
  }

  async check(channelId: string): Promise<PostCheck> {
    const ch = await this.guild.channels.fetch(channelId);
    const me = await this.guild.members.fetchMe();
    if (!ch) return { ok: false, missing: ['channel not found'], canPin: false };
    const perms = ch.permissionsFor(me);
    const need: Array<[string, bigint]> = [
      ['View Channel', P.ViewChannel],
      ['Send Messages', P.SendMessages],
      ['Embed Links', P.EmbedLinks],
      ['Read Message History', P.ReadMessageHistory],
    ];
    const missing = need.filter(([, b]) => !perms.has(b)).map(([n]) => n);
    return {
      ok: missing.length === 0,
      missing,
      canPin: perms.has(P.PinMessages) || perms.has(P.ManageMessages),
    };
  }

  async messageExists(channelId: string, messageId: string): Promise<boolean> {
    try {
      const ch = await this.textChannel(channelId);
      await ch.messages.fetch({ message: messageId, force: true });
      return true;
    } catch {
      return false;
    }
  }

  async send(channelId: string, m: RenderedMessage): Promise<string> {
    const ch = await this.textChannel(channelId);
    const msg = await ch.send({
      embeds: m.embeds,
      components: m.components,
      ...(m.stickers?.length ? { stickers: m.stickers } : {}),
      allowedMentions: { parse: [] },
    });
    return msg.id;
  }

  async edit(channelId: string, messageId: string, m: RenderedMessage): Promise<void> {
    const ch = await this.textChannel(channelId);
    await ch.messages.edit(messageId, {
      embeds: m.embeds,
      components: m.components,
      allowedMentions: { parse: [] },
    });
  }

  async pin(channelId: string, messageId: string): Promise<void> {
    const ch = await this.textChannel(channelId);
    await ch.messages.pin(messageId, 'EPOCH initialization');
    // Remove the "EPOCH pinned a message" notice this pin just created, so panels stay clean.
    // Only the system message referencing this exact pin, authored by EPOCH, is ever deleted.
    try {
      const recent = await ch.messages.fetch({ limit: 5 });
      const notice = recent.find(
        (m) =>
          m.type === MessageType.ChannelPinnedMessage &&
          m.author.id === this.guild.client.user.id &&
          m.reference?.messageId === messageId,
      );
      if (notice) await notice.delete();
    } catch {
      // Cosmetic only.
    }
  }

  async delete(channelId: string, messageId: string): Promise<void> {
    const ch = await this.textChannel(channelId);
    await ch.messages.delete(messageId);
  }

  async findOwn(channelId: string, title: string): Promise<string | null> {
    const ch = await this.textChannel(channelId);
    const recent = await ch.messages.fetch({ limit: 25 });
    const me = this.guild.client.user.id;
    const hit = recent.find((m) => m.author.id === me && m.embeds[0]?.title === title);
    return hit?.id ?? null;
  }
}
