import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { field, relTime } from '../services/embeds.js';
import { startVerification } from '../verification/flow.js';
import type { Command } from './types.js';
import { audit, defer, fmtUser, logTo, ok, reply, replyError } from './util.js';

export const verifyCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('verify')
    .setDescription('Start (or continue) verification to access the community')
    .setContexts(InteractionContextType.Guild)
    .toJSON(),
  execute: (ctx, i) => startVerification(ctx, i),
};

export const verificationCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('verification')
    .setDescription('Staff: manage member verification')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('status')
        .setDescription('Show a member’s verification state, or server statistics')
        .addUserOption((o) => o.setName('member').setDescription('Member')),
    )
    .addSubcommand((s) =>
      s
        .setName('reset')
        .setDescription('Reset a member’s verification so they can try again')
        .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
        .addBooleanOption((o) =>
          o.setName('remove-access').setDescription('Also remove Verified/Member roles (default: no)'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('approve')
        .setDescription('Approve a member’s verification (manual review)')
        .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('deny')
        .setDescription('Deny a member’s verification')
        .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
        .addStringOption((o) =>
          o.setName('reason').setDescription('Reason (logged)').setMaxLength(300).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('config')
        .setDescription('View or change verification settings')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Require verification'))
        .addIntegerOption((o) =>
          o
            .setName('min-account-age-days')
            .setDescription('Minimum Discord account age')
            .setMinValue(0)
            .setMaxValue(3650),
        )
        .addIntegerOption((o) =>
          o
            .setName('max-attempts')
            .setDescription('Failed attempts before cooldown')
            .setMinValue(1)
            .setMaxValue(20),
        )
        .addIntegerOption((o) =>
          o.setName('expiry-seconds').setDescription('Challenge lifetime').setMinValue(30).setMaxValue(3600),
        )
        .addIntegerOption((o) =>
          o
            .setName('cooldown-seconds')
            .setDescription('Cooldown after too many failures')
            .setMinValue(0)
            .setMaxValue(86400),
        )
        .addBooleanOption((o) =>
          o.setName('manual-review').setDescription('Send every verification to staff review'),
        )
        .addBooleanOption((o) =>
          o
            .setName('young-accounts-to-review')
            .setDescription('Young accounts go to review instead of waiting'),
        )
        .addIntegerOption((o) =>
          o
            .setName('raid-threshold')
            .setDescription('Joins within the window that count as a raid')
            .setMinValue(3)
            .setMaxValue(1000),
        )
        .addIntegerOption((o) =>
          o
            .setName('raid-window-seconds')
            .setDescription('Raid detection window')
            .setMinValue(10)
            .setMaxValue(3600),
        )
        .addBooleanOption((o) =>
          o
            .setName('raid-auto-lockdown')
            .setDescription('Automatically enable (reversible) lockdown on raids'),
        ),
    )
    .toJSON(),
  async execute(ctx, i, who) {
    const sub = i.options.getSubcommand();
    await defer(i);
    const user = i.options.getUser('member');
    switch (sub) {
      case 'status': {
        if (!user) {
          const stats = ctx.verification.stats(i.guildId, Date.now() - 7 * 864e5);
          const c = ctx.settings.verification(i.guildId);
          const e = ok(
            ctx,
            'Verification — last 7 days',
            stats.map((s) => `• ${s.event}: ${s.n}`).join('\n') || 'No events.',
          );
          field(
            e,
            'Configuration',
            `enabled: ${c.enabled} · min age: ${c.minAccountAgeDays}d · attempts: ${c.maxAttempts} · expiry: ${c.challengeTtlSeconds}s · cooldown: ${c.retryCooldownSeconds}s · manual review: ${c.manualReview}`,
          );
          field(
            e,
            'Raid protection',
            `${c.raid.joinThreshold} joins / ${c.raid.windowSeconds}s · auto-lockdown: ${c.raid.autoLockdown}`,
          );
          field(e, 'Pending reviews', String(ctx.reviews.counts(i.guildId).verification ?? 0));
          return reply(i, e);
        }
        const s = ctx.verification.status(i.guildId, user.id);
        const e = ok(
          ctx,
          `Verification — ${user.tag}`,
          s.state
            ? `Status: **${s.state.status}** · attempts: ${s.state.attempts}${s.state.cooldown_until && s.state.cooldown_until > Date.now() ? ` · cooldown until ${relTime(s.state.cooldown_until)}` : ''}`
            : 'No verification record.',
        );
        field(e, 'Account created', relTime(user.createdTimestamp));
        field(
          e,
          'Recent events',
          s.events
            .map(
              (ev) =>
                `• ${ev.event}${ev.detail ? ` — ${ev.detail}` : ''} ${relTime(ev.created_at)}${ev.actor_id ? ` by <@${ev.actor_id}>` : ''}`,
            )
            .join('\n'),
        );
        return reply(i, e);
      }
      case 'reset':
        await ctx.verification.reset(
          i.guildId,
          user!.id,
          i.user.id,
          i.options.getBoolean('remove-access') ?? false,
        );
        audit(ctx, i.guildId, i.user.id, 'verification.reset', { target: user!.id });
        await logTo(
          ctx,
          i.guildId,
          'verification-logs',
          ok(ctx, 'Verification reset', `${fmtUser(user!.id)} by ${fmtUser(i.user.id)}`),
        );
        return reply(i, ok(ctx, 'Verification reset', `${user!.tag} can verify again.`));
      case 'approve': {
        const member = await i.guild.members.fetch(user!.id).catch(() => null);
        if (!member) return replyError(ctx, i, 'That user is not a member of this server.');
        await ctx.verification.approve(i.guildId, user!.id, i.user.id);
        audit(ctx, i.guildId, i.user.id, 'verification.approve', { target: user!.id });
        await logTo(
          ctx,
          i.guildId,
          'verification-logs',
          ok(ctx, 'Verification approved', `${fmtUser(user!.id)} by ${fmtUser(i.user.id)}`),
        );
        return reply(i, ok(ctx, 'Approved', `${user!.tag} is now verified.`));
      }
      case 'deny': {
        const reason = i.options.getString('reason', true);
        await ctx.verification.deny(i.guildId, user!.id, i.user.id, reason);
        audit(ctx, i.guildId, i.user.id, 'verification.deny', { target: user!.id, reason });
        await logTo(
          ctx,
          i.guildId,
          'verification-logs',
          ok(ctx, 'Verification denied', `${fmtUser(user!.id)} by ${fmtUser(i.user.id)}: ${reason}`),
        );
        return reply(i, ok(ctx, 'Denied', `${user!.tag} cannot verify until reset.`));
      }
      case 'config': {
        const o = i.options;
        const changes: Record<string, unknown> = {};
        const set = <K extends string>(k: K, v: unknown) => {
          if (v !== null && v !== undefined) changes[k] = v;
        };
        set('enabled', o.getBoolean('enabled'));
        set('minAccountAgeDays', o.getInteger('min-account-age-days'));
        set('maxAttempts', o.getInteger('max-attempts'));
        set('challengeTtlSeconds', o.getInteger('expiry-seconds'));
        set('retryCooldownSeconds', o.getInteger('cooldown-seconds'));
        set('manualReview', o.getBoolean('manual-review'));
        set('youngAccountsToReview', o.getBoolean('young-accounts-to-review'));
        set('raidJoinThreshold', o.getInteger('raid-threshold'));
        set('raidWindowSeconds', o.getInteger('raid-window-seconds'));
        set('raidAutoLockdown', o.getBoolean('raid-auto-lockdown'));
        if (Object.keys(changes).length) {
          // verification.config requires admin (checked by the router before reaching here).
          void who;
          ctx.settings.update(i.guildId, (s) => Object.assign(s.verification, changes));
          audit(ctx, i.guildId, i.user.id, 'verification.config', changes);
        }
        const c = ctx.settings.verification(i.guildId);
        return reply(
          i,
          ok(
            ctx,
            Object.keys(changes).length ? 'Verification settings updated' : 'Verification settings',
            '```json\n' + JSON.stringify(c, null, 2) + '\n```',
          ),
        );
      }
    }
    return undefined;
  },
};
