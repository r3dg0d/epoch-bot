/**
 * Guild stickers and soundboard sounds through the official API (discord.js managers → REST):
 *   POST /guilds/{id}/stickers            (multipart; CREATE_GUILD_EXPRESSIONS)
 *   POST /guilds/{id}/soundboard-sounds   (data URI; CREATE_GUILD_EXPRESSIONS)
 *   DELETE …/{asset}                      (own assets: CREATE_ or MANAGE_GUILD_EXPRESSIONS)
 * EPOCH only deletes assets it created (enforced by the planner), so MANAGE is never required.
 */
import {
  PermissionFlagsBits,
  Routes,
  type APIGuild,
  type APIGuildMember,
  type APIRole,
  type APISoundboardSound,
  type APISticker,
  type Guild,
  type REST,
} from 'discord.js';
import { expressionSlots, type ExpressionAsset, type ExpressionKind } from '../expressions/catalog.js';
import type { EmojiChoice, ExpressionGateway, RemoteExpression } from '../expressions/deploy.js';

abstract class Base implements ExpressionGateway {
  abstract readonly kind: ExpressionKind;
  readonly guildId: string;
  readonly botUserId: string;

  constructor(protected readonly guild: Guild) {
    this.guildId = guild.id;
    this.botUserId = guild.client.user.id;
  }

  abstract list(): Promise<RemoteExpression[]>;
  abstract create(
    asset: ExpressionAsset,
    data: Buffer,
    emoji: EmojiChoice,
    reason: string,
  ): Promise<RemoteExpression>;
  abstract delete(id: string, reason: string): Promise<void>;

  async capacity(): Promise<number> {
    const g = await this.guild.fetch();
    return expressionSlots(this.kind, g.premiumTier, g.features);
  }

  async canCreate(): Promise<boolean> {
    const me = await this.guild.members.fetchMe();
    return me.permissions.has(PermissionFlagsBits.CreateGuildExpressions);
  }
}

export class DiscordStickerGateway extends Base {
  readonly kind = 'sticker' as const;

  async list(): Promise<RemoteExpression[]> {
    const all = await this.guild.stickers.fetch();
    return [...all.values()].map((s) => ({ id: s.id, name: s.name, creatorId: s.user?.id ?? null }));
  }

  async create(
    asset: ExpressionAsset,
    data: Buffer,
    emoji: EmojiChoice,
    reason: string,
  ): Promise<RemoteExpression> {
    const s = await this.guild.stickers.create({
      file: { attachment: data, name: `${asset.slug}.png` },
      name: asset.name,
      tags: emoji.name ?? asset.tag ?? 'robot',
      description: asset.description,
      reason,
    });
    return { id: s.id, name: s.name, creatorId: this.botUserId };
  }

  async delete(id: string, reason: string): Promise<void> {
    await this.guild.stickers.delete(id, reason);
  }
}

export class DiscordSoundboardGateway extends Base {
  readonly kind = 'sound' as const;

  async list(): Promise<RemoteExpression[]> {
    const all = await this.guild.soundboardSounds.fetch();
    return [...all.values()].map((s) => ({ id: s.soundId, name: s.name, creatorId: s.user?.id ?? null }));
  }

  async create(
    asset: ExpressionAsset,
    data: Buffer,
    emoji: EmojiChoice,
    reason: string,
  ): Promise<RemoteExpression> {
    const s = await this.guild.soundboardSounds.create({
      file: data,
      name: asset.name,
      contentType: 'audio/mpeg',
      volume: 1,
      ...(emoji.id ? { emojiId: emoji.id } : emoji.name ? { emojiName: emoji.name } : {}),
      reason,
    });
    return { id: s.soundId, name: s.name, creatorId: this.botUserId };
  }

  async delete(id: string, reason: string): Promise<void> {
    await this.guild.client.rest.delete(Routes.guildSoundboardSound(this.guildId, id), { reason });
  }
}

export function expressionGateway(guild: Guild, kind: ExpressionKind): ExpressionGateway {
  return kind === 'sticker' ? new DiscordStickerGateway(guild) : new DiscordSoundboardGateway(guild);
}

// ── REST-only gateways (operator CLI; no gateway connection needed) ──────────────────────

abstract class RestBase implements ExpressionGateway {
  abstract readonly kind: ExpressionKind;
  constructor(
    protected readonly rest: REST,
    readonly guildId: string,
    readonly botUserId: string,
  ) {}

  abstract list(): Promise<RemoteExpression[]>;
  abstract create(
    asset: ExpressionAsset,
    data: Buffer,
    emoji: EmojiChoice,
    reason: string,
  ): Promise<RemoteExpression>;
  abstract delete(id: string, reason: string): Promise<void>;

  async capacity(): Promise<number> {
    const g = (await this.rest.get(Routes.guild(this.guildId))) as APIGuild;
    return expressionSlots(this.kind, g.premium_tier, g.features);
  }

  async canCreate(): Promise<boolean> {
    const g = (await this.rest.get(Routes.guild(this.guildId))) as APIGuild;
    if (g.owner_id === this.botUserId) return true;
    const member = (await this.rest.get(Routes.guildMember(this.guildId, this.botUserId))) as APIGuildMember;
    const roles = (await this.rest.get(Routes.guildRoles(this.guildId))) as APIRole[];
    let perms = 0n;
    for (const r of roles)
      if (r.id === this.guildId || member.roles.includes(r.id)) perms |= BigInt(r.permissions);
    return (
      (perms & PermissionFlagsBits.Administrator) !== 0n ||
      (perms & PermissionFlagsBits.CreateGuildExpressions) !== 0n
    );
  }
}

export class RestStickerGateway extends RestBase {
  readonly kind = 'sticker' as const;

  async list(): Promise<RemoteExpression[]> {
    const all = (await this.rest.get(Routes.guildStickers(this.guildId))) as APISticker[];
    return all.map((s) => ({ id: s.id, name: s.name, creatorId: s.user?.id ?? null }));
  }

  async create(
    asset: ExpressionAsset,
    data: Buffer,
    emoji: EmojiChoice,
    reason: string,
  ): Promise<RemoteExpression> {
    const s = (await this.rest.post(Routes.guildStickers(this.guildId), {
      files: [{ key: 'file', name: `${asset.slug}.png`, data, contentType: 'image/png' }],
      body: { name: asset.name, description: asset.description, tags: emoji.name ?? asset.tag ?? 'robot' },
      appendToFormData: true,
      reason,
    })) as APISticker;
    return { id: s.id, name: s.name, creatorId: this.botUserId };
  }

  async delete(id: string, reason: string): Promise<void> {
    await this.rest.delete(Routes.guildSticker(this.guildId, id), { reason });
  }
}

export class RestSoundboardGateway extends RestBase {
  readonly kind = 'sound' as const;

  async list(): Promise<RemoteExpression[]> {
    const res = (await this.rest.get(Routes.guildSoundboardSounds(this.guildId))) as {
      items: APISoundboardSound[];
    };
    return res.items.map((s) => ({ id: s.sound_id, name: s.name, creatorId: s.user?.id ?? null }));
  }

  async create(
    asset: ExpressionAsset,
    data: Buffer,
    emoji: EmojiChoice,
    reason: string,
  ): Promise<RemoteExpression> {
    const s = (await this.rest.post(Routes.guildSoundboardSounds(this.guildId), {
      body: {
        name: asset.name,
        sound: `data:audio/mpeg;base64,${data.toString('base64')}`,
        volume: 1,
        ...(emoji.id ? { emoji_id: emoji.id } : emoji.name ? { emoji_name: emoji.name } : {}),
      },
      reason,
    })) as APISoundboardSound;
    return { id: s.sound_id, name: s.name, creatorId: this.botUserId };
  }

  async delete(id: string, reason: string): Promise<void> {
    await this.rest.delete(Routes.guildSoundboardSound(this.guildId, id), { reason });
  }
}
