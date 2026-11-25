import {
  MessageFlags,
  PermissionFlagsBits,
  type Client,
  type GuildMember,
  type Interaction,
  type Message,
  type NonThreadGuildBasedChannel,
  type PartialGuildMember,
} from 'discord.js';
import { COMMAND_MAP } from '../commands/index.js';
import { enableLockdown } from '../commands/moderation.js';
import { freshActor, logTo, ok, replyError, warn } from '../commands/util.js';
import { handleButton, handleModal, handleSelect } from '../components/router.js';
import type { AppContext } from '../context.js';
import { describeFinding } from '../moderation/antispam.js';
import { recordCase, reviewButtons } from '../moderation/actions.js';
import { atLeast, requiredLevel } from '../security/authz.js';
import { field, relTime, sanitizeInline, truncate } from '../services/embeds.js';

export function registerEvents(ctx: AppContext, client: Client) {
  client.on('interactionCreate', (i) => void onInteraction(ctx, i));
  client.on(
    'guildMemberAdd',
    (m) => void onJoin(ctx, m).catch((err: unknown) => ctx.log.error({ err }, 'join handler failed')),
  );
  client.on('guildMemberRemove', (m) => void onLeave(ctx, m));
  client.on(
    'messageCreate',
    (m) => void onMessage(ctx, m).catch((err: unknown) => ctx.log.warn({ err }, 'message handler failed')),
  );
  client.on('channelCreate', (c) => void onChannelCreate(ctx, c).catch(() => undefined));
  client.on('guildCreate', (g) => ctx.log.info({ guildId: g.id, name: g.name }, 'joined guild'));
  client.on('error', (err) => ctx.log.error({ err }, 'discord client error'));
  client.on('warn', (msg) => ctx.log.warn(msg));
}

async function onInteraction(ctx: AppContext, i: Interaction) {
  if (!i.inCachedGuild()) {
    if (i.isRepliable())
      await i
        .reply({ content: 'EPOCH works inside a server.', flags: MessageFlags.Ephemeral })
        .catch(() => undefined);
    return;
  }
  const started = Date.now();
  try {
    if (i.isAutocomplete()) {
      await COMMAND_MAP.get(i.commandName)?.autocomplete?.(ctx, i);
      return;
    }
    if (i.isChatInputCommand()) {
      const cmd = COMMAND_MAP.get(i.commandName);
      if (!cmd) return void (await replyError(ctx, i, 'Unknown command.'));
      const rl = ctx.limiter.hit(`cmd:${i.guildId}:${i.user.id}`, 20, 60_000);
      if (!rl.ok) return void (await replyError(ctx, i, 'You are sending commands too quickly.'));
      // Server-side authorisation: Discord's default_member_permissions is only a UI hint.
      const sub = i.options.getSubcommand(false);
      const needed = requiredLevel(i.commandName, sub);
      const who = await freshActor(ctx, i);
      if (!atLeast(who.level, needed))
        return void (await replyError(ctx, i, `This requires **${needed}** access.`));
      await cmd.execute(ctx, i, who);
      ctx.log.debug({ cmd: i.commandName, sub, ms: Date.now() - started }, 'command handled');
      return;
    }
    if (i.isButton()) return void (await handleButton(ctx, i));
    if (i.isStringSelectMenu()) return void (await handleSelect(ctx, i));
    if (i.isModalSubmit()) return void (await handleModal(ctx, i));
  } catch (err) {
    ctx.log.error(
      { err, kind: i.type, id: 'customId' in i ? i.customId : (i as { commandName?: string }).commandName },
      'interaction failed',
    );
    if (i.isRepliable())
      await replyError(ctx, i, 'Something went wrong. The error has been logged.').catch(() => undefined);
  }
}

async function onJoin(ctx: AppContext, m: GuildMember) {
  ctx.engagement.recordMembership(m.guild.id, 'joins');
  const res = await ctx.verification.onJoin(m.guild.id, m.id, m.user.createdTimestamp, m.user.bot);
  if (res.gated) {
    const e = ok(
      ctx,
      'Member joined',
      `<@${m.id}> (\`${m.id}\`) · account created ${relTime(m.user.createdTimestamp)}`,
    );
    if (res.young) field(e, '⚠ New account', 'Below the minimum account age.');
    await logTo(ctx, m.guild.id, 'verification-logs', e);
  }
  if (res.raid) {
    const cfg = ctx.settings.verification(m.guild.id);
    const key = `raid-alert:${m.guild.id}`;
    if (ctx.limiter.hit(key, 1, cfg.raid.windowSeconds * 1000).ok) {
      await logTo(
        ctx,
        m.guild.id,
        'security-alerts',
        warn(
          ctx,
          '◆ POSSIBLE RAID',
          `${res.recent} joins in the last ${cfg.raid.windowSeconds}s (threshold ${cfg.raid.joinThreshold}).\n${cfg.raid.autoLockdown ? 'Automatic lockdown is being enabled — lift it with `/lockdown disable`.' : 'Consider `/lockdown enable`.'}`,
        ),
      );
      if (cfg.raid.autoLockdown)
        await enableLockdown(
          ctx,
          m.guild,
          ctx.client.user!.id,
          `automatic raid lockdown (${res.recent} joins / ${cfg.raid.windowSeconds}s)`,
        );
    }
  }
}

function onLeave(ctx: AppContext, m: GuildMember | PartialGuildMember) {
  ctx.engagement.recordMembership(m.guild.id, 'leaves');
}

async function onMessage(ctx: AppContext, m: Message) {
  if (!m.inGuild() || m.author.bot || m.webhookId || m.system) return;
  const gid = m.guildId;
  const g = ctx.settings.get(gid);
  const milestone = ctx.engagement.recordMessage(gid, m.author.id, g.engagement.milestones);
  if (milestone && g.engagement.milestoneAnnouncements && m.channel.isSendable()) {
    await m.channel
      .send({
        embeds: [
          ok(
            ctx,
            '◈ Milestone',
            `${m.author.displayName} just sent their ${milestone}th message. Thank you for building the future with us.`,
          ),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => undefined);
  }
  if (!(g.moderation.antiSpam ?? ctx.cfg.moderation.antiSpam.enabled)) return;
  const member = m.member ?? (await m.guild.members.fetch(m.author.id).catch(() => null));
  if (!member || member.permissions.has(PermissionFlagsBits.ManageMessages)) return;
  const findings = ctx.spam.inspect(
    {
      guildId: gid,
      channelId: m.channelId,
      userId: m.author.id,
      content: m.content,
      mentionCount: m.mentions.users.size + m.mentions.roles.size + (m.mentions.everyone ? 5 : 0),
      hasAttachments: m.attachments.size > 0,
    },
    g.moderation.allowedLinkDomains ?? [],
  );
  if (!findings.length) return;
  const reasons = findings.map(describeFinding);
  const linkOnly = findings.every((f) => f.type === 'link');
  const shouldDelete = !linkOnly || ctx.cfg.moderation.antiSpam.suspiciousLinkAction === 'delete';
  if (shouldDelete) await m.delete().catch(() => undefined);
  let caseNumber: number | undefined;
  const burstMinutes = ctx.cfg.moderation.antiSpam.burstTimeoutMinutes;
  if (!linkOnly && burstMinutes > 0 && member.moderatable && !member.isCommunicationDisabled()) {
    const ms = burstMinutes * 60_000;
    await member.timeout(ms, `EPOCH anti-spam: ${reasons.join('; ')}`).catch(() => undefined);
    caseNumber = (
      await recordCase(
        ctx,
        m.guild,
        {
          action: 'automod',
          targetId: m.author.id,
          moderatorId: ctx.client.user!.id,
          reason: truncate(reasons.join('; '), 400),
          durationMs: ms,
          automated: true,
        },
        false,
      )
    ).caseNumber;
  }
  // Every automated action is reviewable; content is kept only for false-positive recovery (scrubbed after 30 days).
  const reviewId = ctx.reviews.add(
    gid,
    'automod',
    m.author.id,
    `Anti-spam on <@${m.author.id}> in <#${m.channelId}>: ${truncate(reasons.join('; '), 300)}`,
    {
      channelId: m.channelId,
      content: shouldDelete ? m.content.slice(0, 1800) : null,
      caseNumber,
    },
  );
  const e = warn(
    ctx,
    `Anti-spam · review #${reviewId}`,
    `<@${m.author.id}> in <#${m.channelId}>\n${reasons.map((r) => `• ${sanitizeInline(r)}`).join('\n')}`,
  );
  field(
    e,
    'Action',
    `${shouldDelete ? 'message removed' : 'flagged only'}${caseNumber ? ` · ${burstMinutes}-minute timeout (case #${caseNumber})` : ''}`,
  );
  field(e, 'False positive?', 'Press **Reject** to revert the timeout and restore the message.');
  await logTo(ctx, gid, 'security-alerts', e, reviewButtons(reviewId));
}

async function onChannelCreate(ctx: AppContext, c: NonThreadGuildBasedChannel) {
  if (!c.isTextBased() || !ctx.settings.intelligenceEnabled(c.guildId)) return;
  if (ctx.store.keyFor(c.guildId, c.id)) return; // created by EPOCH provisioning
  const suggested = ctx.intelligence.suggestForChannel(c.guildId, c.id, c.name);
  if (!suggested) return;
  const reviewId = ctx.reviews.add(
    c.guildId,
    'channel-suggestion',
    c.id,
    `New channel <#${c.id}> looks topical: route ${suggested.join(', ')} here?`,
  );
  await logTo(
    ctx,
    c.guildId,
    'intelligence-review',
    ok(
      ctx,
      `Monitoring suggestion · review #${reviewId}`,
      `New channel <#${c.id}> matches topics: **${suggested.join(', ')}**.\nApprove to add it as a destination for those topics.`,
    ),
    reviewButtons(reviewId),
  );
}
