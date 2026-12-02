import { emojiResolver } from '../emojis/registry.js';
import type { Guild, GuildMember } from 'discord.js';
import { CID } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { canModerate, type Actor, type ModerationCheck } from '../security/authz.js';
import { DiscordChannelPerms } from '../discord/ops.js';
import { kindOf, overwritesOf } from '../discord/guildGateway.js';
import { findChannel } from '../templates/architecture.js';
import { LockdownService, type LockableChannel } from './lockdown.js';
import { escalationFor, formatDuration, type CaseAction, type ModCase } from './cases.js';
import { detentionForCase, releaseMember } from './detention.js';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { field } from '../services/embeds.js';
import { logTo, ok, warn } from '../commands/util.js';

export async function hierarchyCheck(
  guild: Guild,
  actor: Actor,
  targetId: string,
): Promise<{ check: ModerationCheck; member: GuildMember | null }> {
  const me = await guild.members.fetchMe();
  const member = await guild.members.fetch(targetId).catch(() => null);
  const check = canModerate(
    actor,
    {
      userId: targetId,
      isOwner: guild.ownerId === targetId,
      isBot: member?.user.bot ?? false,
      highestRolePosition: member?.roles.highest.position ?? 0,
      isMember: !!member,
    },
    me.id,
    me.roles.highest.position,
  );
  return { check, member };
}

export function caseEmbed(ctx: AppContext, c: ModCase, guildId?: string) {
  const color = ['ban', 'kick'].includes(c.action)
    ? ctx.cfg.branding.colors.danger
    : ['warn', 'timeout', 'automod', 'detain'].includes(c.action)
      ? ctx.cfg.branding.colors.warning
      : ctx.cfg.branding.colors.cyan;
  const e = ok(
    ctx,
    `Case #${c.caseNumber} · ${c.action.toUpperCase()}${c.revertedAt ? ' (reverted)' : ''}`,
  ).setColor(color);
  field(e, 'Member', `<@${c.targetId}> (\`${c.targetId}\`)`, true);
  field(e, 'Moderator', c.automated ? 'EPOCH (automated)' : `<@${c.moderatorId}>`, true);
  if (c.durationMs) field(e, 'Duration', formatDuration(c.durationMs), true);
  const glyph = c.revertedAt
    ? 'confirmed'
    : ['ban', 'kick', 'timeout', 'warn', 'automod'].includes(c.action)
      ? 'ein_warning'
      : 'confirmed';
  field(e, 'Reason', `${emojiResolver.e(glyph, guildId)}${c.reason ?? 'No reason given'}`);
  e.setTimestamp(c.createdAt);
  return e;
}

/** Record a case, log it, and DM the member only when the moderator asked to notify them. */
export async function recordCase(
  ctx: AppContext,
  guild: Guild,
  c: Parameters<AppContext['cases']['create']>[1],
  notify: boolean,
): Promise<ModCase> {
  const created = ctx.cases.create(guild.id, c);
  await logTo(ctx, guild.id, 'moderation-logs', caseEmbed(ctx, created, guild.id));
  if (notify && ['warn', 'timeout', 'kick', 'ban', 'detain'].includes(c.action)) {
    const user = await ctx.client.users.fetch(c.targetId).catch(() => null);
    await user
      ?.send({
        embeds: [
          warn(
            ctx,
            `${guild.name}: ${c.action}`,
            `Case #${created.caseNumber}\nReason: ${c.reason ?? 'not specified'}${c.durationMs ? `\nDuration: ${formatDuration(c.durationMs)}` : ''}\n\nIf you believe this was a mistake, use \`/appeal case:${created.caseNumber}\` in the server${c.action === 'ban' || c.action === 'kick' ? ' (or contact the server owner)' : ''}.`,
          ),
        ],
      })
      .catch(() => undefined);
  }
  return created;
}

/** Apply configured escalation after a warning. Only reversible timeouts are automatic. */
export async function escalate(ctx: AppContext, guild: Guild, targetId: string): Promise<string | null> {
  const warnings = ctx.cases.activeWarnings(guild.id, targetId, Date.now() - 90 * 864e5);
  const decision = escalationFor(warnings, ctx.cfg.moderation.escalation);
  if (decision.action === 'none') return null;
  if (decision.action === 'timeout') {
    const member = await guild.members.fetch(targetId).catch(() => null);
    if (!member?.moderatable) return null;
    const ms = decision.durationMinutes * 60_000;
    await member.timeout(ms, `EPOCH escalation: ${warnings} active warnings`);
    await recordCase(
      ctx,
      guild,
      {
        action: 'timeout',
        targetId,
        moderatorId: ctx.client.user!.id,
        reason: `Automatic escalation after ${warnings} warnings`,
        durationMs: ms,
        automated: true,
      },
      false,
    );
    return `Escalation: automatic ${decision.durationMinutes}-minute timeout (${warnings} warnings).`;
  }
  const id = ctx.reviews.add(
    guild.id,
    'escalation',
    targetId,
    `<@${targetId}> reached ${warnings} active warnings — staff decision needed.`,
    { warnings },
  );
  await logTo(
    ctx,
    guild.id,
    'member-reports',
    warn(
      ctx,
      `Review #${id}: escalation`,
      `<@${targetId}> has ${warnings} active warnings. EPOCH does not apply heavier punishments automatically.`,
    ),
  );
  return `Escalation: queued for staff review (#${id}).`;
}

/** Undo a case where Discord allows it. */
export async function revertCase(
  ctx: AppContext,
  guild: Guild,
  c: ModCase,
  actorId: string,
  opts: { note?: string | null; notify?: boolean } = {},
): Promise<string> {
  const reason = `Case #${c.caseNumber} reverted by ${actorId}`;
  let detail: string | null = null;
  if (c.action === 'detain') {
    const d = detentionForCase(ctx.db, guild.id, c.caseNumber);
    if (d && !d.releasedAt) detail = await releaseMember(ctx, guild, d, actorId, opts.note ?? null);
  } else if (c.action === 'timeout' || c.action === 'automod' || c.action === 'restrict') {
    const m = await guild.members.fetch(c.targetId).catch(() => null);
    if (m?.isCommunicationDisabled()) await m.timeout(null, reason);
    const restricted = ctx.store.roleId(guild.id, 'restricted');
    if (m && restricted && m.roles.cache.has(restricted)) await m.roles.remove(restricted, reason);
  } else if (c.action === 'ban') {
    await guild.members.unban(c.targetId, reason).catch(() => undefined);
  }
  ctx.cases.markReverted(guild.id, c.caseNumber, actorId);
  await logTo(
    ctx,
    guild.id,
    'moderation-logs',
    ok(
      ctx,
      `Case #${c.caseNumber} reverted`,
      `${c.action} on <@${c.targetId}> undone by <@${actorId}>${opts.note ? `\nNote: ${opts.note}` : ''}`,
    ),
  );
  const notified = opts.notify ? await notifyReverted(ctx, guild, c, opts.note ?? null) : false;
  const base =
    c.action === 'kick'
      ? 'Kick recorded as reverted (the member must rejoin with a new invite).'
      : (detail ?? 'Reverted.');
  return `${base}${opts.notify ? (notified ? ' The member was notified.' : ' The member could not be messaged.') : ''}`;
}

const REVERT_WORDING: Partial<Record<CaseAction, string>> = {
  warn: 'A warning on your record has been removed.',
  timeout: 'Your timeout has been lifted and removed from your record.',
  automod: 'An automatic moderation action has been reversed.',
  restrict: 'A restriction on your account has been lifted.',
  ban: 'Your ban has been lifted. You can rejoin with a new invite.',
  kick: 'A kick on your record has been reversed.',
  detain: 'Your detention has ended and your access has been restored.',
};

/** Tell the member that a decision about them was undone. Returns whether the DM was delivered. */
export async function notifyReverted(
  ctx: AppContext,
  guild: Guild,
  c: ModCase,
  note: string | null,
): Promise<boolean> {
  const wording = REVERT_WORDING[c.action];
  if (!wording) return false;
  const user = await ctx.client.users.fetch(c.targetId).catch(() => null);
  if (!user) return false;
  return user
    .send({
      embeds: [
        ok(
          ctx,
          `${guild.name}: decision reversed`,
          `${wording}\nCase #${c.caseNumber}${note ? `\n\n${note}` : ''}`,
        ),
      ],
    })
    .then(() => true)
    .catch(() => false);
}

export function lockdownFor(ctx: AppContext, guildId: string) {
  return new LockdownService(ctx.db, new DiscordChannelPerms(ctx.client, guildId));
}

/** Community-facing managed channels that lockdown applies to (staff and gate channels are excluded). */
export async function lockableChannels(ctx: AppContext, guild: Guild): Promise<LockableChannel[]> {
  const out: LockableChannel[] = [];
  for (const rec of ctx.store.all(guild.id).values()) {
    if (!rec.key.startsWith('channel:')) continue;
    const spec = findChannel(rec.key.slice('channel:'.length));
    const access = spec?.channel.access ?? spec?.category.access;
    if (!access || !['community', 'voice', 'feed'].includes(access)) continue;
    const ch = await guild.channels.fetch(rec.discordId).catch(() => null);
    if (!ch) continue;
    const k = kindOf(ch);
    out.push({ id: ch.id, kind: k === 'category' ? 'other' : k, overwrites: overwritesOf(ch) });
  }
  return out;
}

export function lockTargets(ctx: AppContext, guild: Guild): string[] {
  return [
    guild.roles.everyone.id,
    ctx.store.roleId(guild.id, 'verified'),
    ctx.store.roleId(guild.id, 'member'),
  ].filter((x): x is string => !!x);
}

export function reviewButtons(id: number) {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CID.review('approve', id))
        .setStyle(ButtonStyle.Success)
        .setLabel('Approve'),
      new ButtonBuilder()
        .setCustomId(CID.review('reject', id))
        .setStyle(ButtonStyle.Danger)
        .setLabel('Reject'),
    ),
  ];
}

export const PUNITIVE: CaseAction[] = ['warn', 'timeout', 'kick', 'ban'];
