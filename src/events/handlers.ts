import { onMemberWelcome } from '../community/memberWelcome.js';
import { handleStaffApplicationDm } from '../commands/staffApplications.js';
import { openReminder } from '../commands/personalTools.js';
import { commandFeature, featureEnabled } from '../features/permissions.js';
import { FixReplies, fixXLinks } from '../services/linkFixer.js';
import type { GuildSettings } from '../configuration/guildSettings.js';
import {
  GuildScheduledEventStatus,
  MessageFlags,
  MessageType,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildMember,
  type ChatInputCommandInteraction,
  type Interaction,
  type Message,
  type NonThreadGuildBasedChannel,
  type PartialGuildMember,
} from 'discord.js';
import { syncGuildEmojis } from '../discord/emojiSync.js';
import { onAssistantMessage } from '../community/assistantChannel.js';
import { redirectFor } from '../community/channelPolicy.js';
import { scheduleRefresh } from '../initialization/auto.js';
import { COMMAND_MAP } from '../commands/index.js';
import { enableLockdown } from '../commands/moderation.js';
import { actorFrom, freshActor, logTo, ok, replyError, warn } from '../commands/util.js';
import { handleButton, handleModal, handleSelect } from '../components/router.js';
import { handleContextMenu } from '../features/contextMenus.js';
import type { AppContext } from '../context.js';
import { describeFinding } from '../moderation/antispam.js';
import { recordCase, reviewButtons } from '../moderation/actions.js';
import { atLeast, canUseLimitedModeration, requiredLevel } from '../security/authz.js';
import { HORIZON_CATEGORY } from '../horizon/model.js';
import type { WorkDrain } from '../services/drain.js';
import { field, relTime, sanitizeInline, truncate } from '../services/embeds.js';

async function onEmojisChanged(ctx: AppContext, guild: Guild, work: WorkDrain) {
  try {
    if (await syncGuildEmojis(guild))
      scheduleRefresh(ctx, guild, null, 'Custom emojis changed', undefined, work);
  } catch (err) {
    ctx.log.warn({ err: (err as Error).message, guildId: guild.id }, 'emoji sync failed');
  }
}

export function registerEvents(ctx: AppContext, client: Client, work: WorkDrain) {
  const launch = (task: () => unknown, event: string) =>
    work.run(task, (err) => ctx.log.warn({ err, event }, 'Discord event handler failed'));
  client.on('interactionCreate', (i) => launch(() => onInteraction(ctx, i), 'interactionCreate'));
  client.on('guildMemberAdd', (m) => launch(() => onJoin(ctx, m), 'guildMemberAdd'));
  client.on('guildMemberRemove', (m) => launch(() => onLeave(ctx, m), 'guildMemberRemove'));
  client.on('guildMemberUpdate', (before, after) => {
    const verified = ctx.store.roleId(after.guild.id, 'verified');
    if (verified && !before.partial && !before.roles.cache.has(verified) && after.roles.cache.has(verified))
      ctx.community.onVerified(after.guild.id, after.id);
  });
  // Directory bots sometimes defer and then edit their reply: watch edits too (event IDs dedupe).
  client.on('messageUpdate', (_old, m) => {
    if (!m.author?.bot && !m.partial) return;
    launch(async () => {
      const full = m.partial ? await m.fetch().catch(() => null) : m;
      if (full?.author.bot) await ctx.community.onBotMessage(full);
    }, 'messageUpdate');
  });
  const inviteSync = new Map<string, NodeJS.Timeout>();
  const syncInvitesSoon = (g: Guild | null) => {
    if (!g) return;
    clearTimeout(inviteSync.get(g.id));
    inviteSync.set(
      g.id,
      setTimeout(() => {
        inviteSync.delete(g.id);
        launch(() => ctx.community.syncInvites(g), 'inviteSync');
      }, 3000).unref(),
    );
  };
  client.on('inviteCreate', (inv) => syncInvitesSoon(inv.guild && 'members' in inv.guild ? inv.guild : null));
  client.on('inviteDelete', (inv) => syncInvitesSoon(inv.guild && 'members' in inv.guild ? inv.guild : null));
  client.on('messageCreate', (m) => launch(() => onMessage(ctx, m), 'messageCreate'));
  client.on('channelCreate', (c) => launch(() => onChannelCreate(ctx, c), 'channelCreate'));
  client.on('emojiDelete', (e) => {
    const row = ctx.emoji.registry.markMissingById(e.id);
    if (row)
      ctx.log.info({ guildId: e.guild.id, name: row.name }, 'EPOCH emoji deleted on Discord; marked missing');
    launch(() => onEmojisChanged(ctx, e.guild, work), 'emojiChange');
  });
  client.on('emojiCreate', (e) => launch(() => onEmojisChanged(ctx, e.guild, work), 'emojiChange'));
  client.on('emojiUpdate', (_o, e) => launch(() => onEmojisChanged(ctx, e.guild, work), 'emojiChange'));
  client.on('messageDelete', (m) => {
    const fixReply = linkReplies.take(m.id);
    if (fixReply)
      void client.channels
        .fetch(fixReply.channelId)
        .then((c) => (c?.isTextBased() ? c.messages.delete(fixReply.replyId) : undefined))
        .catch(() => undefined);
    if (ctx.community.markDeleted(m.id))
      ctx.log.info({ messageId: m.id }, 'bump dashboard deleted; it is recreated on the next tick');
    if (ctx.init.markDeleted(m.id))
      ctx.log.info({ messageId: m.id }, 'managed channel message deleted; /initialize repair restores it');
  });
  const guideChanged = (g: Guild | null) =>
    g && scheduleRefresh(ctx, g, ['server-guide'], 'Server structure changed', 60_000, work);
  client.on('channelCreate', (c) => guideChanged(c.guild));
  client.on('channelDelete', (c) => guideChanged('guild' in c ? c.guild : null));
  client.on('channelUpdate', (o, c) => {
    if ('guild' in c && 'name' in o && (o.name !== c.name || ('parentId' in o && o.parentId !== c.parentId)))
      guideChanged(c.guild);
  });
  client.on('guildScheduledEventUpdate', (_before, event) => {
    if (event.status !== GuildScheduledEventStatus.Completed || !event.creatorId) return;
    ctx.db.run(
      `INSERT INTO community_event_hosts (guild_id, event_id, host_id, event_channel_id, title, completed_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (guild_id, event_id)
      DO UPDATE SET title = excluded.title, completed_at = COALESCE(community_event_hosts.completed_at, excluded.completed_at)`,
      [event.guildId, event.id, event.creatorId, event.channelId, event.name, Date.now()],
    );
  });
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
    if (i.isAutocomplete() || i.isChatInputCommand()) {
      const feature = commandFeature(i.commandName);
      if (feature && !featureEnabled(ctx.db, i.guildId, feature)) {
        if (i.isAutocomplete()) return void (await i.respond([]));
        return void (await replyError(ctx, i, `The ${feature} feature is paused in this server.`));
      }
    }
    if (i.isAutocomplete()) {
      const cmd = COMMAND_MAP.get(i.commandName);
      if (cmd?.autocomplete) await cmd.autocomplete(ctx, i);
      else await i.respond([]);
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
      const actor = actorFrom(ctx, i.guild, i.member);
      // These member commands also expose staff-only data or let staff act on another member's entry.
      const usesStaffAccess =
        atLeast(actor.level, 'moderator') &&
        ((i.commandName === 'promotion' && sub === 'listings') ||
          (i.commandName === 'project' && (sub === 'close' || sub === 'milestone')) ||
          (i.commandName === 'question-queue' && (sub === 'mark' || sub === 'accept' || sub === 'reopen')) ||
          (i.commandName === 'event-recap' && sub === 'post'));
      const who = needed !== 'member' || usesStaffAccess ? await freshActor(ctx, i) : actor;
      const limitedModeration = canUseLimitedModeration(who.actor, i.commandName);
      if (!atLeast(who.level, needed) && !limitedModeration)
        return void (await replyError(ctx, i, `This requires **${needed}** access.`));
      if (
        limitedModeration &&
        !ctx.limiter.hit(`limited-moderation:${i.guildId}:${i.user.id}`, 5, 600_000).ok
      )
        return void (await replyError(
          ctx,
          i,
          'Limited staff can take up to five moderation actions per ten minutes.',
        ));
      const community = ctx.settings.get(i.guildId).community;
      if (community.commands.restrict && !atLeast(who.level, 'moderator')) {
        const target = redirectFor(
          i.commandName,
          sub,
          {
            channelId: i.channelId,
            parentId:
              i.channel && 'parentId' in i.channel && i.channel.isThread() ? i.channel.parentId : null,
          },
          (k) => ctx.store.channelId(i.guildId, k),
        );
        if (target)
          return void (await i.reply({
            content: `That command lives in <#${target}> — run it there to keep the discussion channels clear.`,
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
          }));
      }
      await cmd.execute(ctx, i, who);
      await scheduleCleanup(ctx, i, community.commands.cleanupSeconds);
      ctx.log.debug({ cmd: i.commandName, sub, ms: Date.now() - started }, 'command handled');
      return;
    }
    if (i.isMessageContextMenuCommand() && i.commandName === 'Remind me') {
      const rl = ctx.limiter.hit(`reminder-menu:${i.guildId}:${i.user.id}`, 10, 60_000);
      if (!rl.ok) return void (await replyError(ctx, i, 'You are opening reminders too quickly.'));
      return void (await openReminder(ctx, i));
    }
    if (i.isMessageContextMenuCommand() || i.isUserContextMenuCommand())
      return void (await handleContextMenu(ctx, i));
    if (i.isButton()) return void (await handleButton(ctx, i));
    if (i.isStringSelectMenu()) return void (await handleSelect(ctx, i));
    if (i.isModalSubmit()) return void (await handleModal(ctx, i));
  } catch (err) {
    const error =
      typeof err === 'object' && err !== null
        ? (err as { name?: string; message?: string; code?: number | string })
        : { message: String(err) };
    const expired = error.code === 10062;
    // Discord REST errors can contain the callback URL with the interaction token and submitted content.
    const detail = {
      error: { name: error.name, message: error.message, code: error.code },
      kind: i.type,
      id: 'customId' in i ? i.customId : 'commandName' in i ? i.commandName : undefined,
      ms: Date.now() - started,
    };
    if (expired) ctx.log.warn(detail, 'Discord interaction expired before reply');
    else ctx.log.error(detail, 'interaction failed');
    if (!expired && i.isRepliable())
      await replyError(ctx, i, 'Something went wrong. The error has been logged.').catch(() => undefined);
  }
}

/** Optionally delete EPOCH's own public command replies in #bot-commands after a delay (never members'). */
async function scheduleCleanup(ctx: AppContext, i: ChatInputCommandInteraction<'cached'>, seconds: number) {
  if (!seconds || i.ephemeral || (!i.replied && !i.deferred)) return;
  if (!ctx.community.isChannel(i.guildId, i.channelId, null, 'bot-commands')) return;
  const msg = await i.fetchReply().catch(() => null);
  if (!msg || msg.flags.has(MessageFlags.Ephemeral) || msg.author.id !== ctx.client.user?.id) return;
  setTimeout(() => void msg.delete().catch(() => undefined), seconds * 1000).unref();
}

async function onJoin(ctx: AppContext, m: GuildMember) {
  ctx.engagement.recordMembership(m.guild.id, 'joins');
  await ctx.community
    .onJoin(m)
    .catch((err: unknown) => ctx.log.warn({ err }, 'recruitment attribution failed'));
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
  ctx.community.onLeave(m.guild.id, m.id);
}

const linkReplies = new FixReplies();

/** Reply with embed-friendly X/Twitter links (no pings) and hide the original's broken preview. */
async function fixLinks(ctx: AppContext, m: Message<true>, g: GuildSettings) {
  if (!g.links.fixTwitter || !m.content || !m.channel.isSendable()) return;
  const fixes = fixXLinks(m.content, g.links.service);
  if (!fixes.length) return;
  const me = m.guild.members.me;
  const perms = me ? m.channel.permissionsFor(me) : null;
  if (!perms?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) return;
  const reply = await m.reply({
    content: fixes.map((f) => f.fixed).join('\n'),
    allowedMentions: { parse: [], repliedUser: false },
  });
  linkReplies.set(m.id, m.channelId, reply.id);
  if (perms.has(PermissionFlagsBits.ManageMessages)) await m.suppressEmbeds(true).catch(() => undefined);
}

async function onMessage(ctx: AppContext, m: Message) {
  if (m.type === MessageType.UserJoin) return onMemberWelcome(ctx, m);
  if (!m.inGuild()) {
    await handleStaffApplicationDm(ctx, m).catch(() => undefined); // Never log answers or DM REST payloads.
    return;
  }
  // EPOCH Bridge: signed events posted by its webhook into the private ingest channel.
  if (m.inGuild() && m.webhookId && ctx.community.isBridgeMessage(m)) {
    await ctx.community.onBridgeMessage({
      guildId: m.guildId,
      channelId: m.channelId,
      id: m.id,
      content: m.content,
      postedAt: m.createdTimestamp,
      delete: () => m.delete(),
    });
    return;
  }
  // Directory bots' public replies to members' manual /bump (authenticity checked by the provider bot ID).
  // Interaction replies carry webhook_id === the bot's own ID; foreign webhooks are still excluded.
  if (
    m.inGuild() &&
    m.author.bot &&
    (!m.webhookId || m.webhookId === m.author.id) &&
    m.author.id !== ctx.client.user?.id
  ) {
    await ctx.community.onBotMessage(m);
    return;
  }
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
  const fix = async () => {
    await fixLinks(ctx, m, g).catch((err: unknown) => ctx.log.debug({ err }, 'link fix failed'));
    // Only messages that passed anti-spam reach the assistant.
    await onAssistantMessage(ctx, m).catch((err: unknown) =>
      ctx.log.warn({ err }, 'assistant message failed'),
    );
  };
  if (!(g.moderation.antiSpam ?? ctx.cfg.moderation.antiSpam.enabled)) return fix();
  const member = m.member ?? (await m.guild.members.fetch(m.author.id).catch(() => null));
  if (!member || member.permissions.has(PermissionFlagsBits.ManageMessages)) return fix();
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
  if (!findings.length) return fix();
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
  if (c.parent?.name === HORIZON_CATEGORY) return; // staged privately before its announcement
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
