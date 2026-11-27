import { AttachmentBuilder, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { PRIMARY_PROVIDER } from '../community/hub.js';
import {
  LISTING_STATUSES,
  PROVIDER_METHODS,
  listings,
  updateListing,
  type ListingStatus,
  type ProviderDef,
  type ProviderMethod,
} from '../community/providers.js';
import { howToEmbed, leaderboard, listingsEmbed, memberStatsEmbed } from '../community/render.js';
import type { Period } from '../community/time.js';
import type { AppContext } from '../context.js';
import { atLeast } from '../security/authz.js';
import { absTime, field, relTime } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError, warn } from './util.js';
import type { ChatInputCommandInteraction, SlashCommandStringOption } from 'discord.js';

const providerOpt = (o: SlashCommandStringOption, required = true) =>
  o
    .setName('provider')
    .setDescription('Directory provider key (e.g. disboard)')
    .setRequired(required)
    .setAutocomplete(true);

const data = new SlashCommandBuilder()
  .setName('promotion')
  .setDescription('Community promotion: manual server-directory bumps, reminders and statistics')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => s.setName('status').setDescription('Is The Next Epoch ready for another bump?'))
  .addSubcommand((s) => s.setName('listings').setDescription('Where The Next Epoch is listed'))
  .addSubcommand((s) =>
    s
      .setName('leaderboard')
      .setDescription('Community contributors (reliably attributed manual bumps)')
      .addStringOption((o) =>
        o
          .setName('period')
          .setDescription('Time period (default: this week)')
          .addChoices(
            { name: 'Today', value: 'daily' },
            { name: 'This week', value: 'weekly' },
            { name: 'This month', value: 'monthly' },
            { name: 'All time', value: 'all' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('stats')
      .setDescription('Contribution statistics for you (or another member)')
      .addUserOption((o) => o.setName('member').setDescription('Member to look up (default: you)')),
  )
  .addSubcommand((s) =>
    s.setName('subscribe').setDescription('Get the Bump Reminder role (pinged when a bump is available)'),
  )
  .addSubcommand((s) => s.setName('unsubscribe').setDescription('Remove the Bump Reminder role'))
  .addSubcommand((s) => s.setName('help').setDescription('How bumping works and the rules'))
  // ── Administrators ──
  .addSubcommand((s) =>
    s.setName('setup').setDescription('[Admin] Seed providers, then post the #bump dashboard'),
  )
  .addSubcommand((s) =>
    s
      .setName('configure')
      .setDescription('[Admin] Reminder settings, or a provider/listing when `provider` is given')
      .addBooleanOption((o) =>
        o.setName('reminders').setDescription('Send reminders when a bump becomes available'),
      )
      .addBooleanOption((o) =>
        o.setName('mention-role').setDescription('Mention the Bump Reminder role on the first reminder'),
      )
      .addBooleanOption((o) => o.setName('quiet-hours').setDescription('Hold reminders during quiet hours'))
      .addStringOption((o) =>
        o.setName('quiet-start').setDescription('Quiet hours start, HH:MM (community time)').setMaxLength(5),
      )
      .addStringOption((o) => o.setName('quiet-end').setDescription('Quiet hours end, HH:MM').setMaxLength(5))
      .addStringOption((o) =>
        o
          .setName('follow-ups')
          .setDescription('Follow-up minutes after the first reminder, e.g. "60,180" ("none" clears)')
          .setMaxLength(20),
      )
      .addIntegerOption((o) =>
        o
          .setName('max-per-day')
          .setDescription('Most reminder messages per 24 hours')
          .setMinValue(1)
          .setMaxValue(48),
      )
      .addStringOption((o) =>
        o
          .setName('message')
          .setDescription('Reminder text ("default" restores the house text)')
          .setMaxLength(600),
      )
      .addBooleanOption((o) =>
        o.setName('cleanup').setDescription('Delete EPOCH’s previous reminder after the next bump'),
      )
      .addBooleanOption((o) =>
        o
          .setName('milestone-roles')
          .setDescription('Award honorary contribution roles (confirm directory policy first)'),
      )
      .addIntegerOption((o) =>
        o.setName('supporter').setDescription('Bumps for Community Supporter').setMinValue(1),
      )
      .addIntegerOption((o) =>
        o.setName('advocate').setDescription('Bumps for Community Advocate').setMinValue(1),
      )
      .addIntegerOption((o) =>
        o.setName('ambassador').setDescription('Bumps for Epoch Ambassador').setMinValue(1),
      )
      .addStringOption((o) => providerOpt(o, false))
      .addIntegerOption((o) =>
        o
          .setName('cooldown-minutes')
          .setDescription('Provider: actual cooldown in minutes (0 = unknown)')
          .setMinValue(0)
          .setMaxValue(43_200),
      )
      .addBooleanOption((o) =>
        o.setName('provider-reminders').setDescription('Provider: send reminders for it'),
      )
      .addBooleanOption((o) =>
        o.setName('policy-verified').setDescription('Provider: you reviewed its current official rules'),
      )
      .addStringOption((o) =>
        o.setName('listing-url').setDescription('Listing: public URL of our listing').setMaxLength(300),
      )
      .addStringOption((o) =>
        o
          .setName('listing-status')
          .setDescription('Listing: status (only you can mark it approved)')
          .addChoices(...LISTING_STATUSES.map((s) => ({ name: s, value: s }))),
      )
      .addStringOption((o) =>
        o.setName('listing-notes').setDescription('Listing: administrative notes').setMaxLength(500),
      )
      .addStringOption((o) =>
        o
          .setName('listing-source')
          .setDescription('Listing: recruitment source key for its invite')
          .setMaxLength(32),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('provider-add')
      .setDescription('[Admin] Register another server directory')
      .addStringOption((o) =>
        o.setName('key').setDescription('Short key, e.g. mydirectory').setRequired(true).setMaxLength(32),
      )
      .addStringOption((o) =>
        o.setName('name').setDescription('Display name').setRequired(true).setMaxLength(60),
      )
      .addStringOption((o) =>
        o
          .setName('method')
          .setDescription('How promotion works on this directory')
          .setRequired(true)
          .addChoices(...PROVIDER_METHODS.map((m) => ({ name: m, value: m }))),
      )
      .addStringOption((o) =>
        o.setName('website').setDescription('Official website (https://…)').setMaxLength(200),
      )
      .addStringOption((o) =>
        o
          .setName('bot-id')
          .setDescription('Directory bot user ID (for detecting its replies)')
          .setMaxLength(20),
      )
      .addStringOption((o) =>
        o.setName('command').setDescription('Its bump command name, e.g. bump').setMaxLength(32),
      )
      .addIntegerOption((o) =>
        o
          .setName('cooldown-minutes')
          .setDescription('Actual cooldown in minutes')
          .setMinValue(1)
          .setMaxValue(43_200),
      )
      .addBooleanOption((o) =>
        o.setName('detect').setDescription('Detect its bot’s success replies (slash-command + bot ID)'),
      )
      .addBooleanOption((o) =>
        o.setName('policy-verified').setDescription('You reviewed its current official rules'),
      )
      .addStringOption((o) =>
        o.setName('instructions').setDescription('Manual bump instructions for members').setMaxLength(500),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('provider-remove')
      .setDescription('[Admin] Remove a custom directory')
      .addStringOption((o) => providerOpt(o)),
  )
  .addSubcommand((s) =>
    s
      .setName('provider-enable')
      .setDescription('[Admin] Enable a directory')
      .addStringOption((o) => providerOpt(o)),
  )
  .addSubcommand((s) =>
    s
      .setName('provider-disable')
      .setDescription('[Admin] Disable a directory')
      .addStringOption((o) => providerOpt(o)),
  )
  .addSubcommand((s) =>
    s
      .setName('record')
      .setDescription('[Admin] Record a successful manual promotion EPOCH could not observe')
      .addStringOption((o) => providerOpt(o))
      .addUserOption((o) => o.setName('member').setDescription('Who did it (leave empty if unknown)'))
      .addIntegerOption((o) =>
        o
          .setName('minutes-ago')
          .setDescription('When it happened (default: now)')
          .setMinValue(0)
          .setMaxValue(10_080),
      )
      .addStringOption((o) => o.setName('note').setDescription('Note for the record').setMaxLength(200)),
  )
  .addSubcommand((s) => s.setName('dashboard').setDescription('[Admin] Post or refresh the #bump dashboard'))
  .addSubcommand((s) =>
    s.setName('repair').setDescription('[Admin] Re-seed providers, recover reminders, restore the dashboard'),
  )
  .addSubcommand((s) =>
    s.setName('export').setDescription('[Admin] Download promotion events and listings (CSV)'),
  )
  .toJSON();

const csv = (rows: Array<Record<string, unknown>>) => {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]!);
  const esc = (v: unknown) => {
    const s = typeof v === 'string' ? v : v === null || v === undefined ? '' : JSON.stringify(v);
    // Neutralise spreadsheet formula injection and quote everything.
    return `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
};
export { csv };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function safeHttps(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

async function status(ctx: AppContext, i: ChatInputCommandInteraction<'cached'>) {
  const look = ctx.community.look(i.guildId);
  const e = ok(ctx, '◈ PROMOTION STATUS');
  const lines: string[] = [];
  for (const p of ctx.community.providers.all(i.guildId).filter((x) => x.enabled)) {
    const a = ctx.community.promotion.availability(i.guildId, p.key);
    const next = ctx.community.promotion.nextEligible(i.guildId, p.key);
    const last = ctx.community.promotion.lastEvent(i.guildId, p.key);
    lines.push(
      `**${p.name}** — ${
        a === 'available'
          ? `${look.p('bump_success')}ready now`
          : a === 'cooldown'
            ? `next ${relTime(next!)}`
            : 'not yet tracked'
      }${last ? ` · last ${relTime(last.created_at)}` : ''}`,
    );
  }
  e.setDescription(lines.join('\n') || 'No directories are enabled.');
  const s = ctx.community.promotion.stats(i.guildId, ctx.community.tz);
  field(
    e,
    'Community bumps',
    `${s.total} all-time · ${s.week} this week · ${s.month} this month · ${s.contributors} contributors`,
  );
  return reply(i, e);
}

export const promotionCommand: Command = {
  data,
  async autocomplete(ctx, i) {
    const q = i.options.getFocused().toLowerCase();
    await i.respond(
      ctx.community.providers
        .all(i.guildId)
        .filter((p) => p.key.includes(q) || p.name.toLowerCase().includes(q))
        .slice(0, 25)
        .map((p) => ({ name: `${p.name} (${p.key})`, value: p.key })),
    );
  },
  async execute(ctx, i, who) {
    const sub = i.options.getSubcommand();
    const hub = ctx.community;
    const look = hub.look(i.guildId);
    const gid = i.guildId;
    hub.providers.seed(gid);
    switch (sub) {
      case 'status':
        return status(ctx, i);
      case 'listings': {
        const all = hub.providers.all(gid);
        const ls = listings(ctx.db, gid);
        const staff = atLeast(who.level, 'admin');
        return i.reply({
          embeds: [
            listingsEmbed(
              look,
              all.map((p) => ({ provider: p, listing: ls.find((l) => l.provider_key === p.key) })),
              staff,
            ),
          ],
          flags: 64,
          allowedMentions: { parse: [] },
        });
      }
      case 'leaderboard': {
        const period = (i.options.getString('period') ?? 'weekly') as Period;
        const s = hub.promotion.stats(gid, hub.tz);
        const p = leaderboard(look, period, hub.promotion.leaderboard(gid, period, hub.tz, 10), s);
        return i.reply({ ...p, flags: 64 });
      }
      case 'stats': {
        const user = i.options.getUser('member') ?? i.user;
        return i.reply({
          embeds: [memberStatsEmbed(look, user.id, hub.promotion.memberStats(gid, user.id, hub.tz))],
          flags: 64,
          allowedMentions: { parse: [] },
        });
      }
      case 'subscribe':
      case 'unsubscribe': {
        const verified = ctx.store.roleId(gid, 'verified');
        if (verified && !i.member.roles.cache.has(verified))
          return replyError(ctx, i, 'Verify your account first.');
        const rl = ctx.limiter.hit(`promo-sub:${gid}:${i.user.id}`, 4, 60_000);
        if (!rl.ok) return replyError(ctx, i, 'Too many changes — wait a minute.');
        const res = await hub.setSubscription(i.member, sub === 'subscribe');
        if (res === 'no-role')
          return replyError(
            ctx,
            i,
            'The Bump Reminder role has not been set up yet. Ask an administrator to run `/setup promotion`.',
          );
        return reply(
          i,
          ok(
            ctx,
            sub === 'subscribe' ? 'Subscribed' : 'Unsubscribed',
            sub === 'subscribe'
              ? 'You have the **Bump Reminder** role. EPOCH mentions it in #bump when the server can be bumped again. Unsubscribe any time.'
              : 'Bump reminders will no longer mention you.',
          ),
        );
      }
      case 'help':
        return i.reply({
          embeds: [howToEmbed(look, hub.providers.all(gid))],
          flags: 64,
          allowedMentions: { parse: [] },
        });

      // ── Administrators (authorised in events/handlers.ts via COMMAND_LEVELS) ──
      case 'setup':
      case 'dashboard':
      case 'repair': {
        await defer(i);
        const seeded = hub.seed(gid);
        const recovered = await hub.rescanBumps(gid).catch(() => 0);
        const dash = await hub.refreshDashboard(gid, { create: true });
        const synced = sub === 'repair' ? await hub.syncInvites(i.guild).catch(() => false) : null;
        audit(ctx, gid, i.user.id, `promotion.${sub}`, { ...seeded, recovered, dashboard: dash });
        const e = ok(ctx, sub === 'repair' ? 'Promotion repaired' : 'Promotion ready');
        field(e, 'Providers added', String(seeded.providers), true);
        field(e, 'Reminders recovered', String(seeded.reminders), true);
        field(e, 'Missed bumps recovered', String(recovered), true);
        field(
          e,
          'Dashboard',
          dash === 'skipped' ? 'not posted — #bump is missing (run `/setup promotion`)' : dash,
          true,
        );
        if (synced !== null)
          field(e, 'Invites', synced ? 'synchronised' : 'not readable (Manage Server needed)', true);
        return reply(i, e);
      }
      case 'configure': {
        const o = i.options;
        const providerKey = o.getString('provider');
        const changes: string[] = [];
        try {
          ctx.settings.update(gid, (s) => {
            const p = s.community.promotion;
            const set = <K extends keyof typeof p>(k: K, v: (typeof p)[K] | null, label: string) => {
              if (v === null) return;
              p[k] = v;
              changes.push(label);
            };
            set('reminders', o.getBoolean('reminders'), 'reminders');
            set('mentionRole', o.getBoolean('mention-role'), 'mention role');
            set('cleanupReminders', o.getBoolean('cleanup'), 'cleanup');
            set('milestoneRoles', o.getBoolean('milestone-roles'), 'milestone roles');
            set('maxPerDay', o.getInteger('max-per-day'), 'max per day');
            const qh = o.getBoolean('quiet-hours');
            const qs = o.getString('quiet-start');
            const qe = o.getString('quiet-end');
            if ((qs && !HHMM.test(qs)) || (qe && !HHMM.test(qe)))
              throw new Error('Quiet hours use HH:MM (24-hour).');
            if (qh !== null || qs || qe) {
              p.quietHours = {
                enabled: qh ?? p.quietHours.enabled,
                start: qs ?? p.quietHours.start,
                end: qe ?? p.quietHours.end,
              };
              changes.push('quiet hours');
            }
            const fu = o.getString('follow-ups');
            if (fu !== null) {
              const mins =
                fu.trim().toLowerCase() === 'none' ? [] : fu.split(',').map((x) => Number(x.trim()));
              if (mins.some((m) => !Number.isInteger(m) || m < 15 || m > 1440) || mins.length > 3)
                throw new Error('Follow-ups are up to three whole numbers of minutes between 15 and 1440.');
              p.followUpMinutes = [...mins].sort((a, b) => a - b);
              changes.push('follow-ups');
            }
            const msg = o.getString('message');
            if (msg !== null) {
              if (/@(everyone|here)|<@[!&]?\d+>/.test(msg))
                throw new Error('Reminder text cannot contain mentions.');
              if (msg.trim().toLowerCase() === 'default') delete p.message;
              else p.message = msg.trim();
              changes.push('message');
            }
            const th = {
              supporter: o.getInteger('supporter'),
              advocate: o.getInteger('advocate'),
              ambassador: o.getInteger('ambassador'),
            };
            if (th.supporter || th.advocate || th.ambassador) {
              p.thresholds = {
                supporter: th.supporter ?? p.thresholds.supporter,
                advocate: th.advocate ?? p.thresholds.advocate,
                ambassador: th.ambassador ?? p.thresholds.ambassador,
              };
              if (!(
                p.thresholds.supporter < p.thresholds.advocate &&
                p.thresholds.advocate < p.thresholds.ambassador
              ))
                throw new Error('Thresholds must increase: supporter < advocate < ambassador.');
              changes.push('thresholds');
            }
          });
          if (providerKey) {
            const p = hub.providers.get(gid, providerKey);
            if (!p) throw new Error(`Unknown provider \`${providerKey}\`.`);
            const patch: Partial<ProviderDef> = {};
            const cd = o.getInteger('cooldown-minutes');
            if (cd !== null) patch.cooldownSeconds = cd === 0 ? null : cd * 60;
            const pr = o.getBoolean('provider-reminders');
            if (pr !== null) patch.reminders = pr;
            const pv = o.getBoolean('policy-verified');
            if (pv !== null) patch.policyStatus = pv ? 'verified' : 'unverified';
            if (pv === false) patch.reminders = false;
            if (Object.keys(patch).length) {
              hub.providers.update(gid, providerKey, patch);
              changes.push(`provider ${providerKey}`);
            }
            const urlIn = o.getString('listing-url');
            const url = urlIn === null ? undefined : urlIn === '' ? null : safeHttps(urlIn);
            if (urlIn && !url) throw new Error('Listing URLs must be https:// links.');
            const st = o.getString('listing-status') as ListingStatus | null;
            const notes = o.getString('listing-notes');
            const src = o.getString('listing-source');
            if (src && !hub.recruitment.sources(gid).some((s) => s.key === src))
              throw new Error(`Unknown recruitment source \`${src}\`.`);
            if (url !== undefined || st || notes !== null || src) {
              updateListing(ctx.db, gid, providerKey, i.user.id, {
                ...(url !== undefined ? { url } : {}),
                ...(st ? { status: st } : {}),
                ...(notes !== null ? { notes } : {}),
                ...(src ? { source: src } : {}),
              });
              changes.push(`listing ${providerKey}`);
            }
          } else if (
            [
              'cooldown-minutes',
              'provider-reminders',
              'policy-verified',
              'listing-url',
              'listing-status',
              'listing-notes',
              'listing-source',
            ].some((n) => o.get(n))
          ) {
            throw new Error('Provider and listing options need `provider`.');
          }
        } catch (err) {
          return replyError(ctx, i, (err as Error).message);
        }
        if (!changes.length) {
          const c = ctx.settings.get(gid).community.promotion;
          const e = ok(ctx, 'Promotion configuration');
          field(
            e,
            'Reminders',
            `${c.reminders ? 'on' : 'off'} · role mention ${c.mentionRole ? 'on' : 'off'} · max ${c.maxPerDay}/day`,
            false,
          );
          field(
            e,
            'Quiet hours',
            c.quietHours.enabled ? `${c.quietHours.start}–${c.quietHours.end} (${hub.tz})` : 'off',
            true,
          );
          field(
            e,
            'Follow-ups',
            c.followUpMinutes.length ? c.followUpMinutes.map((m) => `${m} min`).join(', ') : 'none',
            true,
          );
          field(
            e,
            'Milestone roles',
            `${c.milestoneRoles ? 'on' : 'off'} · ${c.thresholds.supporter}/${c.thresholds.advocate}/${c.thresholds.ambassador}`,
            true,
          );
          return reply(i, e);
        }
        audit(ctx, gid, i.user.id, 'promotion.configure', { changes });
        await hub.refreshDashboard(gid).catch(() => undefined);
        const note =
          changes.includes('milestone roles') && ctx.settings.get(gid).community.promotion.milestoneRoles
            ? '\n\nHonorary roles are created by `/setup repair` (or `/setup promotion`). They carry no permissions.'
            : '';
        return reply(i, ok(ctx, 'Promotion updated', `Changed: ${changes.join(', ')}.${note}`));
      }
      case 'provider-add': {
        const o = i.options;
        const detect = o.getBoolean('detect') ?? false;
        const website = o.getString('website');
        if (website && !safeHttps(website))
          return replyError(ctx, i, 'The website must be an https:// link.');
        const botId = o.getString('bot-id');
        if (botId && !/^\d{17,20}$/.test(botId))
          return replyError(ctx, i, 'The bot ID must be a Discord user ID.');
        const verified = o.getBoolean('policy-verified') ?? false;
        const cooldown = o.getInteger('cooldown-minutes');
        const def: ProviderDef = {
          key: o.getString('key', true).toLowerCase(),
          name: o.getString('name', true),
          website: website ? safeHttps(website) : null,
          method: o.getString('method', true) as ProviderMethod,
          botId,
          command: o.getString('command'),
          cooldownSeconds: cooldown ? cooldown * 60 : null,
          verification: detect ? 'bot-message' : 'manual',
          policyStatus: verified ? 'verified' : 'unverified',
          policyNotes: verified
            ? `Rules reviewed by an administrator (${i.user.id}).`
            : 'Rules not yet reviewed.',
          instructions: o.getString('instructions') ?? 'Follow the directory’s own instructions.',
          reminders: false,
          // Unverified providers stay disabled: no provider-specific functionality until reviewed.
          enabled: verified,
        };
        try {
          hub.providers.add(gid, def);
        } catch (err) {
          return replyError(ctx, i, (err as Error).message);
        }
        audit(ctx, gid, i.user.id, 'promotion.provider-add', {
          key: def.key,
          method: def.method,
          detect,
          verified,
        });
        return reply(
          i,
          ok(
            ctx,
            'Provider added',
            `**${def.name}** (\`${def.key}\`) · ${def.method}${verified ? '' : '\nIt stays **disabled** until you mark its policy verified: `/promotion configure provider:' + def.key + ' policy-verified:true`, then `/promotion provider-enable`.'}`,
          ),
        );
      }
      case 'provider-remove':
      case 'provider-enable':
      case 'provider-disable': {
        const key = i.options.getString('provider', true);
        try {
          if (sub === 'provider-remove') {
            if (!hub.providers.remove(gid, key)) return replyError(ctx, i, `Unknown provider \`${key}\`.`);
          } else {
            const p = hub.providers.get(gid, key);
            if (!p) return replyError(ctx, i, `Unknown provider \`${key}\`.`);
            if (sub === 'provider-enable' && p.policyStatus !== 'verified')
              return replyError(
                ctx,
                i,
                `Review ${p.name}’s current official rules first, then mark them: \`/promotion configure provider:${key} policy-verified:true\`.`,
              );
            hub.providers.update(gid, key, { enabled: sub === 'provider-enable' });
          }
        } catch (err) {
          return replyError(ctx, i, (err as Error).message);
        }
        audit(ctx, gid, i.user.id, `promotion.${sub}`, { key });
        await hub.refreshDashboard(gid).catch(() => undefined);
        return reply(i, ok(ctx, 'Provider updated', `\`${key}\`: ${sub.replace('provider-', '')}d.`));
      }
      case 'record': {
        const key = i.options.getString('provider', true);
        const p = hub.providers.get(gid, key);
        if (!p) return replyError(ctx, i, `Unknown provider \`${key}\`.`);
        const member = i.options.getUser('member');
        if (member?.bot) return replyError(ctx, i, 'Promotions are made by members, not bots.');
        const minutes = i.options.getInteger('minutes-ago') ?? 0;
        const at = Date.now() - minutes * 60_000;
        const recorded = await hub.recordPromotion(gid, key, {
          eventId: `manual:${i.id}`,
          userId: member?.id ?? null,
          source: 'manual',
          recordedBy: i.user.id,
          ...(i.options.getString('note') ? { note: i.options.getString('note')! } : {}),
          at,
        });
        audit(ctx, gid, i.user.id, 'promotion.record', { key, member: member?.id ?? null, at });
        const next = hub.promotion.nextEligible(gid, key);
        return reply(
          i,
          recorded
            ? ok(
                ctx,
                'Promotion recorded',
                `${p.name} · ${absTime(at)}${member ? ` · <@${member.id}>` : ' · not attributed'}${next ? `\nNext eligible ${relTime(next)}.` : ''}`,
              )
            : warn(ctx, 'Already recorded'),
        );
      }
      case 'export': {
        const events = hub.promotion.exportEvents(gid).map((e) => ({
          id: e.id,
          provider: e.provider_key,
          event_id: e.event_id,
          user_id: e.user_id ?? '',
          source: e.source,
          recorded_by: e.recorded_by ?? '',
          note: e.note ?? '',
          at: new Date(e.created_at).toISOString(),
        }));
        const ls = listings(ctx.db, gid).map((l) => ({
          provider: l.provider_key,
          status: l.status,
          url: l.listing_url ?? '',
          submitted: l.submitted_at ? new Date(l.submitted_at).toISOString() : '',
          approved: l.approved_at ? new Date(l.approved_at).toISOString() : '',
          last_promotion: l.last_promotion_at ? new Date(l.last_promotion_at).toISOString() : '',
          source: l.recruitment_source ?? '',
          notes: l.notes ?? '',
        }));
        audit(ctx, gid, i.user.id, 'promotion.export', { events: events.length });
        return i.reply({
          embeds: [ok(ctx, 'Promotion export', `${events.length} events · ${ls.length} listings.`)],
          files: [
            new AttachmentBuilder(Buffer.from(csv(events)), { name: 'promotion-events.csv' }),
            new AttachmentBuilder(Buffer.from(csv(ls)), { name: 'promotion-listings.csv' }),
          ],
          flags: 64,
        });
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};

export { PRIMARY_PROVIDER };
