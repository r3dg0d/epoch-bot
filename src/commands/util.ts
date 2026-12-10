import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type AttachmentBuilder,
  type EmbedBuilder,
  type Guild,
  type GuildMember,
  type Interaction,
  type MessageActionRowComponentBuilder,
  type RepliableInteraction,
} from 'discord.js';
import { LIMITED_STAFF_ROLE_KEYS, STAFF_ROLE_KEYS } from '../templates/architecture.js';
import { emoji } from '../emojis/semantic.js';
import { CID } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { atLeast, levelOf, type Actor, type Level } from '../security/authz.js';
import { brandEmbed } from '../services/embeds.js';

export interface ActorInfo {
  actor: Actor;
  level: Level;
}

export function actorFrom(ctx: AppContext, guild: Guild, member: GuildMember): ActorInfo {
  const actor: Actor = {
    userId: member.id,
    isOwner: guild.ownerId === member.id,
    permissions: member.permissions.bitfield,
    roleIds: [...member.roles.cache.keys()],
    highestRolePosition: member.roles.highest.position,
  };
  const r = (k: string) => ctx.store.roleId(guild.id, k);
  const level = levelOf(actor, {
    founder: r('founder'),
    administrator: r('administrator'),
    moderator: r('moderator'),
    curator: r('research-curator'),
  });
  if (
    !atLeast(level, 'moderator') &&
    LIMITED_STAFF_ROLE_KEYS.some((key) => {
      const id = r(key);
      return id !== undefined && actor.roleIds.includes(id);
    })
  ) {
    actor.protectedStaffRoleIds = [...STAFF_ROLE_KEYS, ...LIMITED_STAFF_ROLE_KEYS, 'research-curator']
      .map(r)
      .filter((id): id is string => id !== undefined);
  }
  return { actor, level };
}

/** Re-resolve the member from the API so authorisation never relies on stale client-supplied data. */
export async function freshActor(ctx: AppContext, i: Interaction<'cached'>): Promise<ActorInfo> {
  const member = await i.guild.members.fetch({ user: i.user.id, force: true });
  return actorFrom(ctx, i.guild, member);
}

export async function requireLevel(
  ctx: AppContext,
  i: RepliableInteraction<'cached'>,
  required: Level,
): Promise<ActorInfo | null> {
  const info = await freshActor(ctx, i);
  if (atLeast(info.level, required)) return info;
  await replyError(ctx, i, `This requires **${required}** access.`);
  return null;
}

export function ok(ctx: AppContext, title: string, description?: string): EmbedBuilder {
  return brandEmbed(ctx.cfg, {
    title,
    ...(description ? { description } : {}),
    color: ctx.cfg.branding.colors.cyan,
  });
}

export function warn(ctx: AppContext, title: string, description?: string): EmbedBuilder {
  return brandEmbed(ctx.cfg, {
    title,
    ...(description ? { description } : {}),
    color: ctx.cfg.branding.colors.warning,
  });
}

export async function reply(
  i: RepliableInteraction,
  embed: EmbedBuilder | EmbedBuilder[],
  opts: {
    ephemeral?: boolean;
    components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
    files?: AttachmentBuilder[];
  } = {},
) {
  const payload = {
    embeds: Array.isArray(embed) ? embed : [embed],
    components: opts.components ?? [],
    files: opts.files ?? [],
    allowedMentions: { parse: [] as [] },
  };
  if (i.deferred || i.replied) return i.editReply(payload);
  return i.reply({ ...payload, ...(opts.ephemeral !== false ? { flags: MessageFlags.Ephemeral } : {}) });
}

export async function replyError(ctx: AppContext, i: RepliableInteraction, message: string) {
  const e = brandEmbed(ctx.cfg, {
    title: 'Unable to complete',
    description: `${emoji.prefix('warning', i.guildId)}${message}`,
    color: ctx.cfg.branding.colors.danger,
  });
  if (i.deferred || i.replied)
    return i.editReply({ embeds: [e], components: [], allowedMentions: { parse: [] } });
  return i.reply({ embeds: [e], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export const defer = (i: RepliableInteraction, ephemeral = true) =>
  i.deferred || i.replied
    ? Promise.resolve()
    : i.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});

export function confirmRow(token: string, confirmLabel = 'Confirm', danger = false) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CID.confirm(token))
      .setLabel(confirmLabel)
      .setStyle(danger ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId(CID.cancel(token)).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
  );
}

/** Post an embed to a provisioned log channel (if it exists). Never throws. */
export async function logTo(
  ctx: AppContext,
  guildId: string,
  channelKey: string,
  embed: EmbedBuilder,
  components: ActionRowBuilder<ButtonBuilder>[] = [],
  files: AttachmentBuilder[] = [],
): Promise<void> {
  const id = ctx.store.channelId(guildId, channelKey);
  if (!id) return;
  try {
    const guild = await ctx.client.guilds.fetch(guildId);
    const ch = await guild.channels.fetch(id);
    if (ch?.isSendable())
      await ch.send({ embeds: [embed], components, files, allowedMentions: { parse: [] } });
  } catch (err) {
    ctx.log.warn({ err: (err as Error).message, guildId, channelKey }, 'failed to write to log channel');
  }
}

export function audit(
  ctx: AppContext,
  guildId: string,
  actorId: string | null,
  action: string,
  detail: Record<string, unknown> = {},
) {
  ctx.db.run(
    'INSERT INTO audit_log (guild_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    [guildId, actorId, action, JSON.stringify(detail), Date.now()],
  );
}

export const fmtUser = (id: string) => `<@${id}> (\`${id}\`)`;
