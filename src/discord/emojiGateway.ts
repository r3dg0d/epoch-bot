import {
  PermissionFlagsBits,
  Routes,
  type APIEmoji,
  type APIGuild,
  type APIGuildMember,
  type APIRole,
  type Client,
  type Guild,
  type REST,
} from 'discord.js';
import { APP_SCOPE } from '../emojis/registry.js';
import { guildSlots, type Slots } from '../emojis/presets.js';
import type { EmojiGateway, RemoteEmoji } from '../emojis/uploader.js';

/**
 * Guild emojis through the official API. Required permission (Discord docs): Create Guild Emoji needs
 * CREATE_GUILD_EXPRESSIONS; modifying/deleting emojis EPOCH created needs CREATE_GUILD_EXPRESSIONS or
 * MANAGE_GUILD_EXPRESSIONS. EPOCH never touches emojis created by anyone else, so it does not need
 * MANAGE_GUILD_EXPRESSIONS.
 */
export class DiscordGuildEmojiGateway implements EmojiGateway {
  readonly scope: string;
  readonly botUserId: string;

  constructor(private readonly guild: Guild) {
    this.scope = guild.id;
    this.botUserId = guild.client.user.id;
  }

  async list(): Promise<RemoteEmoji[]> {
    const emojis = await this.guild.emojis.fetch();
    return [...emojis.values()].map((e) => ({
      id: e.id,
      name: e.name ?? '',
      animated: !!e.animated,
      creatorId: e.author?.id ?? null,
      managed: !!e.managed,
    }));
  }

  async slots(): Promise<Slots> {
    const g = await this.guild.fetch();
    return guildSlots(g.premiumTier);
  }

  async canCreate(): Promise<boolean> {
    const me = await this.guild.members.fetchMe();
    return me.permissions.has(PermissionFlagsBits.CreateGuildExpressions);
  }

  async create(name: string, image: Buffer, reason: string): Promise<RemoteEmoji> {
    const e = await this.guild.emojis.create({ attachment: image, name, reason });
    return {
      id: e.id,
      name: e.name ?? name,
      animated: !!e.animated,
      creatorId: this.botUserId,
      managed: false,
    };
  }

  async rename(id: string, name: string, reason: string): Promise<void> {
    await this.guild.emojis.edit(id, { name, reason });
  }

  async delete(id: string, reason: string): Promise<void> {
    await this.guild.emojis.delete(id, reason);
  }
}

/**
 * The bot application's own emojis (up to 2000; usable by EPOCH in any server without using guild
 * slots — members cannot use them). Used for EPOCH's functional glyphs in its own messages.
 */
export class DiscordAppEmojiGateway implements EmojiGateway {
  readonly scope = APP_SCOPE;
  readonly botUserId: string;

  constructor(private readonly client: Client<true>) {
    this.botUserId = client.user.id;
  }

  private async app() {
    return this.client.application.fetch();
  }

  async list(): Promise<RemoteEmoji[]> {
    const app = await this.app();
    const emojis = await app.emojis.fetch();
    return [...emojis.values()].map((e) => ({
      id: e.id,
      name: e.name,
      animated: !!e.animated,
      creatorId: this.botUserId, // application emojis are owned by the application
      managed: false,
    }));
  }

  async slots(): Promise<Slots> {
    // 2000 shared between static and animated: each kind may use whatever the other leaves free.
    const all = await this.list();
    const animated = all.filter((e) => e.animated).length;
    return { static: 2000 - animated, animated: 2000 - (all.length - animated) };
  }

  canCreate(): Promise<boolean> {
    return Promise.resolve(true);
  }

  async create(name: string, image: Buffer): Promise<RemoteEmoji> {
    const app = await this.app();
    const e = await app.emojis.create({ attachment: image, name });
    return { id: e.id, name: e.name, animated: !!e.animated, creatorId: this.botUserId, managed: false };
  }

  async rename(id: string, name: string): Promise<void> {
    const app = await this.app();
    await app.emojis.edit(id, { name });
  }

  async delete(id: string): Promise<void> {
    const app = await this.app();
    await app.emojis.delete(id);
  }
}

/**
 * REST-only guild gateway for the operator CLI (scripts/emoji-install.ts): no gateway session needed.
 * Same API calls and permission model as DiscordGuildEmojiGateway.
 */
export class RestGuildEmojiGateway implements EmojiGateway {
  constructor(
    private readonly rest: REST,
    readonly scope: string,
    readonly botUserId: string,
  ) {}

  async list(): Promise<RemoteEmoji[]> {
    const emojis = (await this.rest.get(Routes.guildEmojis(this.scope))) as APIEmoji[];
    return emojis.map((e) => ({
      id: e.id!,
      name: e.name ?? '',
      animated: !!e.animated,
      creatorId: e.user?.id ?? null,
      managed: !!e.managed,
    }));
  }

  async slots(): Promise<Slots> {
    const g = (await this.rest.get(Routes.guild(this.scope))) as APIGuild;
    return guildSlots(g.premium_tier);
  }

  async canCreate(): Promise<boolean> {
    const member = (await this.rest.get(Routes.guildMember(this.scope, this.botUserId))) as APIGuildMember;
    const roles = (await this.rest.get(Routes.guildRoles(this.scope))) as APIRole[];
    let perms = 0n;
    for (const r of roles)
      if (r.id === this.scope || member.roles.includes(r.id)) perms |= BigInt(r.permissions);
    const g = (await this.rest.get(Routes.guild(this.scope))) as APIGuild;
    if (g.owner_id === this.botUserId) return true;
    return (
      (perms & PermissionFlagsBits.Administrator) !== 0n ||
      (perms & PermissionFlagsBits.CreateGuildExpressions) !== 0n
    );
  }

  async create(name: string, image: Buffer, reason: string): Promise<RemoteEmoji> {
    const mime = image.subarray(0, 3).toString('latin1') === 'GIF' ? 'image/gif' : 'image/png';
    const e = (await this.rest.post(Routes.guildEmojis(this.scope), {
      body: { name, image: `data:${mime};base64,${image.toString('base64')}` },
      reason,
    })) as APIEmoji;
    return {
      id: e.id!,
      name: e.name ?? name,
      animated: !!e.animated,
      creatorId: this.botUserId,
      managed: false,
    };
  }

  async rename(id: string, name: string, reason: string): Promise<void> {
    await this.rest.patch(Routes.guildEmoji(this.scope, id), { body: { name }, reason });
  }

  async delete(id: string, reason: string): Promise<void> {
    await this.rest.delete(Routes.guildEmoji(this.scope, id), { reason });
  }
}

/** REST-only application-emoji gateway for the operator CLI. */
export class RestAppEmojiGateway implements EmojiGateway {
  readonly scope = APP_SCOPE;

  constructor(
    private readonly rest: REST,
    readonly botUserId: string,
    private readonly applicationId: string,
  ) {}

  async list(): Promise<RemoteEmoji[]> {
    const res = (await this.rest.get(Routes.applicationEmojis(this.applicationId))) as { items: APIEmoji[] };
    return res.items.map((e) => ({
      id: e.id!,
      name: e.name ?? '',
      animated: !!e.animated,
      creatorId: this.botUserId,
      managed: false,
    }));
  }

  async slots(): Promise<Slots> {
    const all = await this.list();
    const animated = all.filter((e) => e.animated).length;
    return { static: 2000 - animated, animated: 2000 - (all.length - animated) };
  }

  canCreate(): Promise<boolean> {
    return Promise.resolve(true);
  }

  async create(name: string, image: Buffer): Promise<RemoteEmoji> {
    const mime = image.subarray(0, 3).toString('latin1') === 'GIF' ? 'image/gif' : 'image/png';
    const e = (await this.rest.post(Routes.applicationEmojis(this.applicationId), {
      body: { name, image: `data:${mime};base64,${image.toString('base64')}` },
    })) as APIEmoji;
    return {
      id: e.id!,
      name: e.name ?? name,
      animated: !!e.animated,
      creatorId: this.botUserId,
      managed: false,
    };
  }

  async rename(id: string, name: string): Promise<void> {
    await this.rest.patch(Routes.applicationEmoji(this.applicationId, id), { body: { name } });
  }

  async delete(id: string): Promise<void> {
    await this.rest.delete(Routes.applicationEmoji(this.applicationId, id));
  }
}
