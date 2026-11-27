/**
 * Buttons and modals of the community system. Persistent buttons (dashboard, reminders, partnership
 * panel) carry no secrets and re-check everything on each use; staff buttons re-check the actor's level.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type APIEmbed,
  type ButtonInteraction,
  type Guild,
  type ModalSubmitInteraction,
} from 'discord.js';
import { CID, intArg, type ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { freshActor, replyError } from '../commands/util.js';
import { atLeast } from '../security/authz.js';
import { field, relTime } from '../services/embeds.js';
import { PRIMARY_PROVIDER } from './hub.js';
import {
  onFinish,
  onForm,
  onNext,
  onRejectModal,
  onStaffButton,
  openApplication,
  type StaffAction,
} from './partnerFlow.js';
import { STATUS_LABEL, howToEmbed, leaderboard, listingsEmbed, memberStatsEmbed } from './render.js';
import { listings } from './providers.js';
import type { Period } from './time.js';

const PERIODS = new Set(['daily', 'weekly', 'monthly', 'all']);
const STAFF_ACTIONS = new Set(['review', 'approve', 'reject', 'suspend', 'reinstate', 'terminate']);

export async function handleCommunityButton(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  p: ParsedId,
): Promise<unknown> {
  const hub = ctx.community;
  const look = hub.look(i.guildId);
  const gid = i.guildId;
  const eph = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] as [] } } as const;
  if (p.ns === 'promo') {
    const rl = ctx.limiter.hit(`promo-btn:${gid}:${i.user.id}`, 10, 60_000);
    if (!rl.ok) return replyError(ctx, i, 'Slow down a little — try again in a moment.');
    switch (p.action) {
      case 'sub':
      case 'unsub': {
        const verified = ctx.store.roleId(gid, 'verified');
        if (verified && !i.member.roles.cache.has(verified))
          return replyError(ctx, i, 'Verify your account first.');
        const res = await hub.setSubscription(i.member, p.action === 'sub');
        if (res === 'no-role') return replyError(ctx, i, 'Bump reminders are not set up yet.');
        void hub.refreshDashboard(gid).catch(() => undefined);
        return i.reply({
          embeds: [
            {
              title: p.action === 'sub' ? 'Bump reminders on' : 'Bump reminders off',
              description:
                p.action === 'sub'
                  ? 'You now have the **Bump Reminder** role. You will be mentioned in #bump when the server can be bumped. Change this any time.'
                  : 'You will no longer be mentioned for bump reminders.',
              color: 0xc9a45c,
            },
          ],
          ...eph,
        });
      }
      case 'howto':
        return i.reply({ embeds: [howToEmbed(look, hub.providers.all(gid))], ...eph });
      case 'mine':
        return i.reply({
          embeds: [memberStatsEmbed(look, i.user.id, hub.promotion.memberStats(gid, i.user.id, hub.tz))],
          ...eph,
        });
      case 'listings': {
        const ls = listings(ctx.db, gid);
        return i.reply({
          embeds: [
            listingsEmbed(
              look,
              hub.providers
                .all(gid)
                .map((pr) => ({ provider: pr, listing: ls.find((l) => l.provider_key === pr.key) })),
              false,
            ),
          ],
          ...eph,
        });
      }
      case 'board': {
        const period = (PERIODS.has(p.args[0] ?? '') ? p.args[0] : 'weekly') as Period;
        const payload = leaderboard(
          look,
          period,
          hub.promotion.leaderboard(gid, period, hub.tz, 10),
          hub.promotion.stats(gid, hub.tz),
        );
        // From the leaderboard's own period buttons (an ephemeral message), switch in place.
        if (i.message.flags.has(MessageFlags.Ephemeral)) return i.update(payload);
        return i.reply({ ...payload, flags: MessageFlags.Ephemeral });
      }
    }
    return replyError(ctx, i, 'Unknown control.');
  }
  if (p.ns === 'partner') {
    if (p.action === 'apply') {
      const verified = ctx.store.roleId(gid, 'verified');
      if (verified && !i.member.roles.cache.has(verified))
        return replyError(ctx, i, 'Verify your account first.');
      return openApplication(ctx, i);
    }
    if (p.action === 'next' && p.args[0]) return onNext(ctx, i, p.args[0]);
    const id = intArg(p, 0);
    if (id !== null && STAFF_ACTIONS.has(p.action)) return onStaffButton(ctx, i, p.action as StaffAction, id);
    return replyError(ctx, i, 'Unknown control.');
  }
  if (p.ns === 'cdash' && p.action === 'view') {
    const who = await freshActor(ctx, i);
    if (!atLeast(who.level, 'admin'))
      return replyError(ctx, i, 'The community dashboard requires **admin** access.');
    return i.update(await communityDashboard(ctx, i.guild, (p.args[0] ?? 'overview') as Section));
  }
  return replyError(ctx, i, 'Unknown control.');
}

export async function handleCommunityModal(
  ctx: AppContext,
  i: ModalSubmitInteraction<'cached'>,
  p: ParsedId,
): Promise<unknown> {
  if (p.action === 'form') return onForm(ctx, i);
  if (p.action === 'finish' && p.args[0]) return onFinish(ctx, i, p.args[0]);
  if (p.action === 'rejectmodal') {
    const id = intArg(p, 0);
    if (id !== null) return onRejectModal(ctx, i, id);
  }
  return replyError(ctx, i, 'Unknown form.');
}

// ── /community dashboard ─────────────────────────────────────────────────────

export type Section = 'overview' | 'promotion' | 'growth' | 'partners' | 'assistant';
const SECTIONS: Array<[Section, string]> = [
  ['overview', 'Overview'],
  ['promotion', 'Promotion'],
  ['growth', 'Growth'],
  ['partners', 'Partnerships'],
  ['assistant', 'Assistant'],
];

/** Configuration problems an administrator should know about. */
export function configWarnings(ctx: AppContext, guild: Guild): string[] {
  const out: string[] = [];
  const gid = guild.id;
  for (const k of ['bump', 'bot-commands', 'epoch-assistant', 'server-partnerships'])
    if (!ctx.store.channelId(gid, k)) out.push(`#${k} is not provisioned — run \`/setup utilities\`.`);
  if (!ctx.store.roleId(gid, 'notify-bump-reminder'))
    out.push('The Bump Reminder role is missing — `/setup promotion`.');
  const disboard = ctx.community.providers.get(gid, PRIMARY_PROVIDER);
  if (disboard?.enabled && !guild.members.cache.has(disboard.botId ?? ''))
    out.push('DISBOARD is not in the server (or not cached) — bumps cannot be detected.');
  if (!guild.members.me?.permissions.has('ManageGuild'))
    out.push('EPOCH lacks Manage Server — invite attribution is off.');
  if (!ctx.community.dashboardRow(gid))
    out.push('The #bump dashboard has not been posted — `/promotion dashboard`.');
  const unverified = ctx.community.providers.all(gid).filter((p) => p.policyStatus === 'unverified');
  if (unverified.length)
    out.push(`${unverified.length} directory provider(s) have unverified rules and stay manual-only.`);
  if (!ctx.gateway.available) out.push('No SI provider is configured — EPOCH Assistant is unavailable.');
  return out;
}

export async function communityDashboard(
  ctx: AppContext,
  guild: Guild,
  section: Section,
): Promise<{ embeds: APIEmbed[]; components: ReturnType<ActionRowBuilder<ButtonBuilder>['toJSON']>[] }> {
  const hub = ctx.community;
  const gid = guild.id;
  const look = hub.look(gid);
  const e = look.embed(
    'staff',
    `◈ COMMUNITY CONTROL · ${SECTIONS.find(([s]) => s === section)![1].toUpperCase()}`,
  );
  const now = Date.now();
  switch (section) {
    case 'overview': {
      const cur = await hub.counts(guild);
      const w7 = hub.growth.window(gid, now - 7 * 86_400_000, now + 1);
      const s = hub.promotion.stats(gid, hub.tz);
      const pc = hub.partnerships.counts(gid);
      const u = hub.guard.usage(gid, hub.tz);
      e.setDescription(
        `**${cur.members}** members${cur.verified !== null ? ` · **${cur.verified}** verified` : ''}`,
      );
      field(e, 'Last 7 days', `+${w7.joins} / −${w7.leaves} · net ${w7.joins - w7.leaves}`, true);
      field(
        e,
        'Promotion',
        `${hub.promotion.availability(gid, PRIMARY_PROVIDER)} · ${s.total} bumps total`,
        true,
      );
      field(
        e,
        'Partnerships',
        `${(pc.pending ?? 0) + (pc['under-review'] ?? 0)} pending · ${pc.active ?? 0} active`,
        true,
      );
      field(
        e,
        'Assistant today',
        `${u.today} requests · ${u.users} members · ${u.running} running/${u.queued} queued`,
        true,
      );
      field(e, 'Scheduled reminders', String(hub.promotion.scheduled(gid).length), true);
      field(
        e,
        'Configuration warnings',
        configWarnings(ctx, guild)
          .map((w) => `⚠ ${w}`)
          .join('\n') || '✓ none',
      );
      break;
    }
    case 'promotion': {
      const ls = listings(ctx.db, gid);
      e.setDescription(
        listingsEmbed(
          look,
          hub.providers
            .all(gid)
            .map((p) => ({ provider: p, listing: ls.find((l) => l.provider_key === p.key) })),
          true,
        ).description ?? '',
      );
      field(
        e,
        'Scheduled reminders',
        hub.promotion
          .scheduled(gid)
          .map(
            (r) =>
              `• ${r.provider_key} · ${r.status === 'scheduled' ? `due ${relTime(r.due_at)}` : `follow-up ${relTime(r.next_followup_at!)}`}`,
          )
          .join('\n') || 'none',
      );
      break;
    }
    case 'growth': {
      const src = hub.recruitment.sourceStats(gid, now - 30 * 86_400_000);
      const snaps = hub.growth.snapshots(gid, 7);
      field(
        e,
        'Recruitment sources (30 days)',
        src.map((r) => `• ${r.label}: ${r.joins} joined · ${r.verified} verified`).join('\n') ||
          'No joins yet.',
      );
      field(
        e,
        'Recent snapshots',
        snaps.map((s) => `• ${s.day}: ${s.members} members (+${s.joins}/−${s.leaves})`).join('\n') || 'none',
      );
      field(
        e,
        'Milestones',
        hub.growth
          .milestones(gid)
          .map((m) => m.threshold.toLocaleString('en-US'))
          .join(', ') || 'none',
      );
      break;
    }
    case 'partners': {
      const c = hub.partnerships.counts(gid);
      e.setDescription(
        Object.entries(STATUS_LABEL)
          .map(([k, v]) => `${v}: **${c[k] ?? 0}**`)
          .join(' · '),
      );
      field(
        e,
        'Active',
        hub.partnerships
          .partnerships(gid)
          .map((p) => `• #${p.id} ${p.name}`)
          .join('\n') || 'none',
      );
      break;
    }
    case 'assistant': {
      const u = hub.guard.usage(gid, hub.tz);
      const a = ctx.settings.get(gid).community.assistant;
      field(
        e,
        'Today',
        `${u.today} requests · ${u.failures} failed · ${u.users} members · $${u.costUsd.toFixed(4)}`,
        false,
      );
      field(
        e,
        'Limits',
        `${a.perUserPerDay}/member/day · ${a.globalPerHour}/hour server-wide · ${ctx.cfg.si.perUserPerHour}/member/hour · ${a.maxConcurrent} concurrent, queue ${a.maxQueue}`,
      );
      field(
        e,
        'Mode',
        a.conversational ? 'conversational in #epoch-assistant' : 'mentions, replies and commands only',
        true,
      );
      field(
        e,
        'Inference routes',
        ctx.gateway
          .routeStatus('assistant')
          .map((r) => `• ${r.local ? 'local' : r.provider} · \`${r.model}\` — ${r.block ?? 'ready'}`)
          .join('\n') || 'no routes configured',
      );
      break;
    }
  }
  const nav = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...SECTIONS.map(([s, label]) =>
      new ButtonBuilder()
        .setCustomId(CID.communityView(s))
        .setLabel(label)
        .setStyle(s === section ? ButtonStyle.Primary : ButtonStyle.Secondary),
    ),
  );
  return { embeds: [e.toJSON()], components: [nav.toJSON()] };
}
