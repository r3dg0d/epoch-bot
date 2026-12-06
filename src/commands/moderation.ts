import { transcriptFile, transcriptForCase } from '../moderation/transcripts.js';
import {
  ActionRowBuilder,
  ChannelType,
  InteractionContextType,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Guild,
  type SlashCommandBooleanOption,
  type SlashCommandChannelOption,
  type SlashCommandStringOption,
} from 'discord.js';
import { CID } from '../components/ids.js';
import type { AppContext } from '../context.js';
import {
  caseEmbed,
  escalate,
  hierarchyCheck,
  lockableChannels,
  lockdownFor,
  lockTargets,
  recordCase,
  revertCase,
  reviewButtons,
} from '../moderation/actions.js';
import { formatDuration, MAX_TIMEOUT_MS, parseDuration } from '../moderation/cases.js';
import { field, relTime } from '../services/embeds.js';
import { overwritesOf, kindOf } from '../discord/guildGateway.js';
import {
  activeDetention,
  detainMember,
  DetentionError,
  detentionBlocker,
  releaseMember,
} from '../moderation/detention.js';
import type { Command } from './types.js';
import { audit, confirmRow, defer, logTo, ok, reply, replyError, warn } from './util.js';

const reasonOpt =
  (required = false) =>
  (o: SlashCommandStringOption) =>
    o
      .setName('reason')
      .setDescription('Reason (recorded in the case)')
      .setMaxLength(500)
      .setRequired(required);
const notifyOpt = (o: SlashCommandBooleanOption) =>
  o.setName('notify').setDescription('Send the member a DM about this action (default: yes)');
const base = (name: string, desc: string, perm: bigint) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(desc)
    .setDefaultMemberPermissions(perm)
    .setContexts(InteractionContextType.Guild);

export const warnCommand: Command = {
  data: base('warn', 'Warn a member', P.ModerateMembers)
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .addStringOption(reasonOpt(true))
    .addBooleanOption(notifyOpt)
    .toJSON(),
  async execute(ctx, i, who) {
    await defer(i);
    const user = i.options.getUser('member', true);
    const { check } = await hierarchyCheck(i.guild, who.actor, user.id);
    if (!check.ok) return replyError(ctx, i, check.reason);
    const c = await recordCase(
      ctx,
      i.guild,
      {
        action: 'warn',
        targetId: user.id,
        moderatorId: i.user.id,
        reason: i.options.getString('reason', true),
      },
      i.options.getBoolean('notify') ?? true,
    );
    const esc = await escalate(ctx, i.guild, user.id);
    return reply(i, caseEmbed(ctx, c, i.guildId).setDescription(esc ?? null));
  },
};

export const detainCommand: Command = {
  data: base(
    'detain',
    'Pause a member’s access and talk to them in a private staff thread',
    P.ModerateMembers,
  )
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .addStringOption(reasonOpt(true))
    .addBooleanOption(notifyOpt)
    .toJSON(),
  async execute(ctx, i, who) {
    await defer(i);
    const user = i.options.getUser('member', true);
    const { check, member } = await hierarchyCheck(i.guild, who.actor, user.id);
    if (!check.ok) return replyError(ctx, i, check.reason);
    if (!member) return replyError(ctx, i, 'That user is not in the server. Use /ban for non-members.');
    if (activeDetention(ctx.db, i.guildId, user.id))
      return replyError(ctx, i, 'That member is already detained. Use /undetain to release them.');
    const blocker = detentionBlocker(member);
    if (blocker) return replyError(ctx, i, blocker);
    const reason = i.options.getString('reason', true);
    const c = await recordCase(
      ctx,
      i.guild,
      { action: 'detain', targetId: user.id, moderatorId: i.user.id, reason },
      i.options.getBoolean('notify') ?? true,
    );
    try {
      const d = await detainMember(ctx, i.guild, member, {
        caseNumber: c.caseNumber,
        moderatorId: i.user.id,
        reason,
      });
      return reply(
        i,
        caseEmbed(ctx, c, i.guildId).setDescription(
          `Detained. ${d.savedRoles.length} role${d.savedRoles.length === 1 ? '' : 's'} saved for release.${d.threadId ? ` Talk to them in <#${d.threadId}>.` : ''}${
            d.canStillPost
              ? '\n\n**Warning:** Discord still lets this member post in #detention. Check the channel’s permissions and the member’s remaining roles.'
              : ''
          }`,
        ),
      );
    } catch (err) {
      ctx.cases.markReverted(i.guildId, c.caseNumber, ctx.client.user!.id);
      ctx.log.warn({ err: (err as Error).message, guildId: i.guildId }, 'detention failed');
      if (err instanceof DetentionError) return replyError(ctx, i, `${err.message} The case was voided.`);
      return replyError(
        ctx,
        i,
        'Detention failed. Check that EPOCH can manage roles and channels and that its role sits above the member’s roles. The case was voided.',
      );
    }
  },
};

export const undetainCommand: Command = {
  data: base('undetain', 'End a detention and restore the member’s roles', P.ModerateMembers)
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .addStringOption((o) =>
      o.setName('note').setDescription('Note for the log and the member').setMaxLength(500),
    )
    .addBooleanOption((o) =>
      o.setName('notify').setDescription('Tell the member they were released (default: yes)'),
    )
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const user = i.options.getUser('member', true);
    const d = activeDetention(ctx.db, i.guildId, user.id);
    if (!d) return replyError(ctx, i, 'That member is not detained.');
    const c = ctx.cases.get(i.guildId, d.caseNumber);
    const note = i.options.getString('note');
    const notify = i.options.getBoolean('notify') ?? true;
    const msg = c
      ? await revertCase(ctx, i.guild, c, i.user.id, { note, notify })
      : await releaseMember(ctx, i.guild, d, i.user.id, note);
    return reply(i, ok(ctx, `Detention · case #${d.caseNumber}`, msg));
  },
};

export const timeoutCommand: Command = {
  data: base('timeout', 'Time out a member', P.ModerateMembers)
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .addStringOption((o) =>
      o.setName('duration').setDescription('e.g. 10m, 2h, 1d (max 28d)').setRequired(true).setMaxLength(20),
    )
    .addStringOption(reasonOpt())
    .addBooleanOption(notifyOpt)
    .toJSON(),
  async execute(ctx, i, who) {
    await defer(i);
    const user = i.options.getUser('member', true);
    const ms = parseDuration(i.options.getString('duration', true));
    if (!ms || ms > MAX_TIMEOUT_MS)
      return replyError(ctx, i, 'Duration must be between 1s and 28d (e.g. `30m`, `12h`, `7d`).');
    const { check, member } = await hierarchyCheck(i.guild, who.actor, user.id);
    if (!check.ok) return replyError(ctx, i, check.reason);
    if (!member) return replyError(ctx, i, 'That user is not in the server.');
    const reason = i.options.getString('reason');
    await member.timeout(ms, `${i.user.tag}: ${reason ?? 'no reason'}`);
    const c = await recordCase(
      ctx,
      i.guild,
      { action: 'timeout', targetId: user.id, moderatorId: i.user.id, reason, durationMs: ms },
      i.options.getBoolean('notify') ?? true,
    );
    return reply(i, caseEmbed(ctx, c, i.guildId));
  },
};

export const untimeoutCommand: Command = {
  data: base('untimeout', 'Remove a member’s timeout', P.ModerateMembers)
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .addStringOption(reasonOpt())
    .toJSON(),
  async execute(ctx, i, who) {
    await defer(i);
    const user = i.options.getUser('member', true);
    const { check, member } = await hierarchyCheck(i.guild, who.actor, user.id);
    if (!check.ok) return replyError(ctx, i, check.reason);
    if (!member?.isCommunicationDisabled()) return replyError(ctx, i, 'That member is not timed out.');
    await member.timeout(null, `${i.user.tag}: ${i.options.getString('reason') ?? 'timeout removed'}`);
    const c = await recordCase(
      ctx,
      i.guild,
      {
        action: 'untimeout',
        targetId: user.id,
        moderatorId: i.user.id,
        reason: i.options.getString('reason'),
      },
      false,
    );
    return reply(i, caseEmbed(ctx, c, i.guildId));
  },
};

export const kickCommand: Command = {
  data: base('kick', 'Kick a member', P.KickMembers)
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .addStringOption(reasonOpt(true))
    .addBooleanOption(notifyOpt)
    .toJSON(),
  async execute(ctx, i, who) {
    await defer(i);
    const user = i.options.getUser('member', true);
    const { check, member } = await hierarchyCheck(i.guild, who.actor, user.id);
    if (!check.ok) return replyError(ctx, i, check.reason);
    if (!member) return replyError(ctx, i, 'That user is not in the server.');
    const reason = i.options.getString('reason', true);
    const c = await recordCase(
      ctx,
      i.guild,
      { action: 'kick', targetId: user.id, moderatorId: i.user.id, reason },
      i.options.getBoolean('notify') ?? true,
    );
    await member.kick(`${i.user.tag}: ${reason}`);
    return reply(i, caseEmbed(ctx, c, i.guildId));
  },
};

export const banCommand: Command = {
  data: base('ban', 'Ban a user', P.BanMembers)
    .addUserOption((o) => o.setName('user').setDescription('User (member or not)').setRequired(true))
    .addStringOption(reasonOpt(true))
    .addIntegerOption((o) =>
      o
        .setName('delete-messages')
        .setDescription('Delete their recent messages')
        .addChoices(
          { name: 'None', value: 0 },
          { name: 'Last hour', value: 3600 },
          { name: 'Last 24 hours', value: 86400 },
          { name: 'Last 7 days', value: 604800 },
        ),
    )
    .addBooleanOption(notifyOpt)
    .toJSON(),
  async execute(ctx, i, who) {
    await defer(i);
    const user = i.options.getUser('user', true);
    const { check } = await hierarchyCheck(i.guild, who.actor, user.id);
    if (!check.ok) return replyError(ctx, i, check.reason);
    const reason = i.options.getString('reason', true);
    const c = await recordCase(
      ctx,
      i.guild,
      { action: 'ban', targetId: user.id, moderatorId: i.user.id, reason },
      i.options.getBoolean('notify') ?? true,
    );
    await i.guild.members.ban(user.id, {
      reason: `${i.user.tag}: ${reason}`,
      deleteMessageSeconds: i.options.getInteger('delete-messages') ?? 0,
    });
    return reply(i, caseEmbed(ctx, c, i.guildId));
  },
};

export const unbanCommand: Command = {
  data: base('unban', 'Unban a user', P.BanMembers)
    .addStringOption((o) =>
      o.setName('user-id').setDescription('User ID').setRequired(true).setMinLength(17).setMaxLength(20),
    )
    .addStringOption(reasonOpt())
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const id = i.options.getString('user-id', true);
    if (!/^\d{17,20}$/.test(id)) return replyError(ctx, i, 'Invalid user ID.');
    const ban = await i.guild.bans.fetch(id).catch(() => null);
    if (!ban) return replyError(ctx, i, 'That user is not banned.');
    await i.guild.members.unban(id, `${i.user.tag}: ${i.options.getString('reason') ?? 'unbanned'}`);
    const c = await recordCase(
      ctx,
      i.guild,
      { action: 'unban', targetId: id, moderatorId: i.user.id, reason: i.options.getString('reason') },
      false,
    );
    return reply(i, caseEmbed(ctx, c, i.guildId));
  },
};

export const purgeCommand: Command = {
  data: base('purge', 'Bulk-delete recent messages in this channel', P.ManageMessages)
    .addIntegerOption((o) =>
      o
        .setName('count')
        .setDescription('Messages to scan (1–100)')
        .setMinValue(1)
        .setMaxValue(100)
        .setRequired(true),
    )
    .addUserOption((o) => o.setName('member').setDescription('Only delete messages from this member'))
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const ch = i.channel;
    if (!ch || !('bulkDelete' in ch))
      return replyError(ctx, i, 'This channel does not support bulk deletion.');
    const count = Math.min(i.options.getInteger('count', true), ctx.cfg.moderation.purgeMax);
    const target = i.options.getUser('member');
    const msgs = await ch.messages.fetch({ limit: count });
    const filtered = target ? msgs.filter((m) => m.author.id === target.id) : msgs;
    const deleted = await ch.bulkDelete(filtered, true);
    await recordCase(
      ctx,
      i.guild,
      {
        action: 'purge',
        targetId: target?.id ?? i.channelId,
        moderatorId: i.user.id,
        reason: `Purged ${deleted.size} message(s) in <#${i.channelId}>`,
        meta: { channelId: i.channelId, count: deleted.size },
      },
      false,
    );
    return reply(
      i,
      ok(
        ctx,
        'Purge complete',
        `Deleted ${deleted.size} message(s). Messages older than 14 days cannot be bulk-deleted by Discord.`,
      ),
    );
  },
};

const channelOpt = (o: SlashCommandChannelOption) =>
  o
    .setName('channel')
    .setDescription('Channel (default: this one)')
    .addChannelTypes(
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
      ChannelType.GuildForum,
      ChannelType.GuildVoice,
    );

export const lockCommand: Command = {
  data: base('lock', 'Lock a channel (reversible with /unlock)', P.ManageChannels)
    .addChannelOption(channelOpt)
    .addStringOption(reasonOpt())
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const ch = i.options.getChannel('channel') ?? i.channel;
    if (!ch || !('permissionOverwrites' in ch)) return replyError(ctx, i, 'That channel cannot be locked.');
    const k = kindOf(ch);
    const done = await lockdownFor(ctx, i.guildId).lockChannel(
      i.guildId,
      { id: ch.id, kind: k === 'category' ? 'other' : k, overwrites: overwritesOf(ch) },
      lockTargets(ctx, i.guild),
      i.user.id,
      i.options.getString('reason') ?? 'locked',
    );
    if (!done) return replyError(ctx, i, 'That channel is already locked by EPOCH.');
    await recordCase(
      ctx,
      i.guild,
      { action: 'lock', targetId: ch.id, moderatorId: i.user.id, reason: i.options.getString('reason') },
      false,
    );
    return reply(
      i,
      ok(
        ctx,
        'Channel locked',
        `<#${ch.id}> is locked. Use \`/unlock\` to restore its previous permissions.`,
      ),
    );
  },
};

export const unlockCommand: Command = {
  data: base('unlock', 'Unlock a channel locked with /lock', P.ManageChannels)
    .addChannelOption(channelOpt)
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const ch = i.options.getChannel('channel') ?? i.channel;
    if (!ch || !('permissionOverwrites' in ch)) return replyError(ctx, i, 'Unknown channel.');
    const done = await lockdownFor(ctx, i.guildId).unlockChannel(
      i.guildId,
      ch.id,
      overwritesOf(ch),
      i.user.id,
    );
    if (!done) return replyError(ctx, i, 'That channel was not locked by EPOCH.');
    await recordCase(ctx, i.guild, { action: 'unlock', targetId: ch.id, moderatorId: i.user.id }, false);
    return reply(i, ok(ctx, 'Channel unlocked', `<#${ch.id}> permissions restored.`));
  },
};

export const slowmodeCommand: Command = {
  data: base('slowmode', 'Set channel slowmode', P.ManageChannels)
    .addIntegerOption((o) =>
      o
        .setName('seconds')
        .setDescription('0 to disable, max 21600')
        .setMinValue(0)
        .setMaxValue(21600)
        .setRequired(true),
    )
    .addChannelOption((o) =>
      o
        .setName('channel')
        .setDescription('Channel (default: this one)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildForum, ChannelType.GuildVoice),
    )
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const ch = i.options.getChannel('channel') ?? i.channel;
    if (!ch || !('setRateLimitPerUser' in ch))
      return replyError(ctx, i, 'That channel does not support slowmode.');
    const s = i.options.getInteger('seconds', true);
    await (ch as { setRateLimitPerUser: (n: number, r: string) => Promise<unknown> }).setRateLimitPerUser(
      s,
      `${i.user.tag} via /slowmode`,
    );
    audit(ctx, i.guildId, i.user.id, 'slowmode', { channel: ch.id, seconds: s });
    return reply(
      i,
      ok(ctx, 'Slowmode updated', s ? `<#${ch.id}>: ${formatDuration(s * 1000)}` : `<#${ch.id}>: disabled`),
    );
  },
};

export const reportCommand: Command = {
  data: base('report', 'Report a member or message to the moderators (confidential)', 0n)
    .setDefaultMemberPermissions(null)
    .addUserOption((o) => o.setName('member').setDescription('Who are you reporting?').setRequired(true))
    .addStringOption((o) =>
      o.setName('reason').setDescription('What happened?').setRequired(true).setMaxLength(1000),
    )
    .addStringOption((o) =>
      o.setName('message-link').setDescription('Link to the message (optional)').setMaxLength(200),
    )
    .toJSON(),
  async execute(ctx, i) {
    const rl = ctx.limiter.hit(`report:${i.guildId}:${i.user.id}`, 5, 3_600_000);
    if (!rl.ok)
      return replyError(ctx, i, 'You have sent several reports recently. Please wait before sending more.');
    const target = i.options.getUser('member', true);
    const link = i.options.getString('message-link');
    if (link && !/^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/channels\/\d+\/\d+\/\d+$/.test(link))
      return replyError(ctx, i, 'That is not a Discord message link.');
    const reason = i.options.getString('reason', true);
    const id = ctx.db.run(
      'INSERT INTO mod_reports (guild_id, reporter_id, target_id, message_url, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [i.guildId, i.user.id, target.id, link, reason, Date.now()],
    ).lastInsertRowid;
    const reviewId = ctx.reviews.add(
      i.guildId,
      'report',
      String(id),
      `Report #${id} against <@${target.id}>`,
      { reportId: id },
    );
    const e = warn(ctx, `Member report #${id}`, reason);
    field(e, 'Reported', `<@${target.id}> (\`${target.id}\`)`, true);
    field(e, 'Reporter', `<@${i.user.id}>`, true);
    field(e, 'Message', link);
    await logTo(ctx, i.guildId, 'member-reports', e, reviewButtons(reviewId));
    return reply(
      i,
      ok(
        ctx,
        'Report received',
        'Thank you. The moderators have been notified; your report is confidential.',
      ),
    );
  },
};

export const caseCommand: Command = {
  data: base('case', 'View or revert a moderation case', P.ModerateMembers)
    .addSubcommand((s) =>
      s
        .setName('view')
        .setDescription('View a case')
        .addIntegerOption((o) =>
          o.setName('number').setDescription('Case number').setRequired(true).setMinValue(1),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('revert')
        .setDescription('Undo a decision: remove a warning, lift a timeout or ban, end a detention')
        .addIntegerOption((o) =>
          o.setName('number').setDescription('Case number').setRequired(true).setMinValue(1),
        )
        .addStringOption((o) =>
          o
            .setName('note')
            .setDescription('Why it was undone (logged, and shown to the member if notified)')
            .setMaxLength(500),
        )
        .addBooleanOption((o) =>
          o.setName('notify').setDescription('Tell the member it was undone (default: yes)'),
        ),
    )
    .addSubcommand((s) => s.setName('recent').setDescription('Recent cases'))
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const sub = i.options.getSubcommand();
    if (sub === 'recent') {
      const list = ctx.cases.recent(i.guildId, 15);
      return reply(
        i,
        ok(
          ctx,
          'Recent cases',
          list
            .map(
              (c) =>
                `#${c.caseNumber} · ${c.action} · <@${c.targetId}> · ${relTime(c.createdAt)}${c.revertedAt ? ' · reverted' : ''}`,
            )
            .join('\n') || 'No cases yet.',
        ),
      );
    }
    const c = ctx.cases.get(i.guildId, i.options.getInteger('number', true));
    if (!c) return replyError(ctx, i, 'No such case.');
    if (sub === 'view') {
      const t = c.action === 'detain' ? transcriptForCase(ctx.db, i.guildId, c.caseNumber) : undefined;
      const e = caseEmbed(ctx, c, i.guildId);
      if (t)
        field(e, 'Transcript', `${t.messageCount} message${t.messageCount === 1 ? '' : 's'} attached`, true);
      return reply(i, e, { files: t ? [transcriptFile(t)] : [] });
    }
    if (c.revertedAt) return replyError(ctx, i, 'That case has already been reverted.');
    const msg = await revertCase(ctx, i.guild, c, i.user.id, {
      note: i.options.getString('note'),
      notify: i.options.getBoolean('notify') ?? true,
    });
    return reply(i, ok(ctx, `Case #${c.caseNumber}`, msg));
  },
};

export const historyCommand: Command = {
  data: base('history', 'Moderation history for a member', P.ModerateMembers)
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .toJSON(),
  async execute(ctx, i) {
    await defer(i);
    const user = i.options.getUser('member', true);
    const list = ctx.cases.history(i.guildId, user.id);
    const warnings = ctx.cases.activeWarnings(i.guildId, user.id, Date.now() - 90 * 864e5);
    const e = ok(
      ctx,
      `History — ${user.tag}`,
      list
        .map(
          (c) =>
            `#${c.caseNumber} · **${c.action}**${c.revertedAt ? ' ~~reverted~~' : ''} · ${relTime(c.createdAt)} · ${c.reason?.slice(0, 80) ?? ''}`,
        )
        .join('\n') || 'No cases.',
    );
    field(e, 'Active warnings (90 days)', String(warnings), true);
    return reply(i, e);
  },
};

export const appealCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('appeal')
    .setDescription('Appeal a moderation case issued to you')
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((o) => o.setName('case').setDescription('Case number').setRequired(true).setMinValue(1))
    .toJSON(),
  async execute(ctx, i) {
    const n = i.options.getInteger('case', true);
    const c = ctx.cases.get(i.guildId, n);
    if (!c || c.targetId !== i.user.id) return replyError(ctx, i, 'You can only appeal your own cases.');
    if (c.revertedAt) return replyError(ctx, i, 'That case has already been reverted.');
    if (
      ctx.db.get('SELECT 1 FROM appeals WHERE guild_id = ? AND case_number = ? AND user_id = ?', [
        i.guildId,
        n,
        i.user.id,
      ])
    )
      return replyError(ctx, i, 'You have already appealed this case.');
    const modal = new ModalBuilder()
      .setCustomId(CID.appealModal(n))
      .setTitle(`Appeal case #${n}`)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('statement')
            .setLabel('Why should this case be reconsidered?')
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(20)
            .setMaxLength(1500)
            .setRequired(true),
        ),
      );
    return i.showModal(modal);
  },
};

export const lockdownCommand: Command = {
  data: base('lockdown', 'Server-wide raid lockdown (reversible)', P.ManageGuild)
    .addSubcommand((s) =>
      s.setName('enable').setDescription('Lock all community channels').addStringOption(reasonOpt(true)),
    )
    .addSubcommand((s) => s.setName('disable').setDescription('Restore pre-lockdown permissions'))
    .addSubcommand((s) => s.setName('status').setDescription('Show lockdown status'))
    .toJSON(),
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const svc = lockdownFor(ctx, i.guildId);
    if (sub === 'status') {
      const st = svc.state(i.guildId);
      return reply(
        i,
        ok(
          ctx,
          'Lockdown status',
          st?.active
            ? `**ACTIVE** since ${relTime(st.started_at ?? Date.now())} by <@${st.started_by}>: ${st.reason ?? ''}`
            : 'Not active.',
        ),
      );
    }
    if (sub === 'enable') {
      if (svc.isActive(i.guildId)) return replyError(ctx, i, 'Lockdown is already active.');
      const token = ctx.tokens.issue(
        i.guildId,
        i.user.id,
        'lockdown.enable',
        { reason: i.options.getString('reason', true) },
        5 * 60_000,
      );
      return reply(
        i,
        warn(
          ctx,
          'Confirm lockdown',
          'All community channels will become read-only for members, and new verifications will pause. Current permissions are snapshotted and restored exactly by `/lockdown disable`.',
        ),
        { components: [confirmRow(token, 'Enable lockdown', true)] },
      );
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await ctx.mutex.run(`lockdown:${i.guildId}`, () =>
      svc.disable(
        i.guildId,
        async (id) => {
          const ch = await i.guild.channels.fetch(id).catch(() => null);
          return ch ? overwritesOf(ch) : null;
        },
        i.user.id,
      ),
    );
    if (!res.wasActive) return reply(i, ok(ctx, 'Lockdown', 'No lockdown was active.'));
    await recordCase(
      ctx,
      i.guild,
      {
        action: 'lockdown',
        targetId: i.guildId,
        moderatorId: i.user.id,
        reason: 'Lockdown lifted',
        meta: res,
      },
      false,
    );
    const e = res.failed.length
      ? warn(
          ctx,
          'Lockdown partially lifted',
          `${res.restored} restored, ${res.failed.length} failed — run \`/lockdown disable\` again.`,
        )
      : ok(
          ctx,
          'Lockdown lifted',
          `${res.restored} channel(s) restored to their previous permissions.${res.missing ? ` ${res.missing} channel(s) no longer exist.` : ''}`,
        );
    await logTo(ctx, i.guildId, 'security-alerts', e);
    return reply(i, e);
  },
};

/** Confirmed via button (components/router.ts). Also used by automatic raid lockdown. */
export async function enableLockdown(ctx: AppContext, guild: Guild, actorId: string, reason: string) {
  return ctx.mutex.run(`lockdown:${guild.id}`, async () => {
    const res = await lockdownFor(ctx, guild.id).enable(
      guild.id,
      await lockableChannels(ctx, guild),
      lockTargets(ctx, guild),
      actorId,
      reason,
    );
    if (!res.already) {
      await recordCase(
        ctx,
        guild,
        {
          action: 'lockdown',
          targetId: guild.id,
          moderatorId: actorId,
          reason,
          meta: res,
          automated: actorId === ctx.client.user?.id,
        },
        false,
      );
      await logTo(
        ctx,
        guild.id,
        'security-alerts',
        warn(
          ctx,
          '◆ LOCKDOWN ENABLED',
          `${res.locked} channel(s) locked${res.failed.length ? `, ${res.failed.length} failed` : ''}.\nReason: ${reason}\nLift with \`/lockdown disable\`.`,
        ),
      );
    }
    return res;
  });
}

export const reviewCommand: Command = {
  data: base('review', 'Moderator review queue', P.ModerateMembers)
    .addSubcommand((s) =>
      s
        .setName('list')
        .setDescription('Open review items')
        .addStringOption((o) =>
          o
            .setName('kind')
            .setDescription('Filter')
            .addChoices(
              ...[
                'verification',
                'automod',
                'escalation',
                'intelligence',
                'radar',
                'report',
                'appeal',
                'channel-suggestion',
                'case-submission',
              ].map((k) => ({ name: k, value: k })),
            ),
        ),
    )
    .toJSON(),
  async execute(ctx, i) {
    const kind = i.options.getString('kind') as Parameters<typeof ctx.reviews.list>[1] | null;
    const items = ctx.reviews.list(i.guildId, kind ?? undefined, 10);
    if (!items.length) return reply(i, ok(ctx, 'Review queue', 'Nothing waiting. ✓'));
    await reply(
      i,
      ok(
        ctx,
        `Review queue (${items.length})`,
        items.map((r) => `**#${r.id}** · ${r.kind} · ${relTime(r.createdAt)}\n${r.summary}`).join('\n\n'),
      ),
      { components: reviewButtons(items[0]!.id) },
    );
    return undefined;
  },
};

export const moderationCommands: Command[] = [
  warnCommand,
  detainCommand,
  undetainCommand,
  timeoutCommand,
  untimeoutCommand,
  kickCommand,
  banCommand,
  unbanCommand,
  purgeCommand,
  lockCommand,
  unlockCommand,
  slowmodeCommand,
  reportCommand,
  caseCommand,
  historyCommand,
  appealCommand,
  lockdownCommand,
  reviewCommand,
];
