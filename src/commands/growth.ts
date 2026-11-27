import {
  AttachmentBuilder,
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandStringOption,
} from 'discord.js';
import { growthReport } from '../community/render.js';
import { periodStart } from '../community/time.js';
import type { Command } from './types.js';
import { audit, defer, freshActor, ok, reply, replyError } from './util.js';
import { atLeast } from '../security/authz.js';
import { csv } from './promotion.js';
import { field, relTime } from '../services/embeds.js';
import { CATEGORIES } from '../templates/architecture.js';

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

const growthData = new SlashCommandBuilder()
  .setName('growth')
  .setDescription('[Staff] Community growth analytics (aggregate)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s.setName('overview').setDescription('Members, joins, departures, verification and sources'),
  )
  .addSubcommand((s) => s.setName('daily').setDescription('Yesterday’s growth summary'))
  .addSubcommand((s) => s.setName('weekly').setDescription('Last week’s growth report'))
  .addSubcommand((s) => s.setName('monthly').setDescription('Last month’s growth report'))
  .addSubcommand((s) =>
    s
      .setName('sources')
      .setDescription('Recruitment source comparison')
      .addIntegerOption((o) =>
        o.setName('days').setDescription('Look-back window (default 30)').setMinValue(1).setMaxValue(365),
      ),
  )
  .addSubcommand((s) => s.setName('retention').setDescription('Aggregate retention after 7 and 30 days'))
  .addSubcommand((s) => s.setName('milestones').setDescription('Member-count milestones reached'))
  .addSubcommand((s) =>
    s
      .setName('configure')
      .setDescription('[Admin] Reports, milestones and data retention')
      .addBooleanOption((o) => o.setName('daily-summary').setDescription('Post a daily summary'))
      .addBooleanOption((o) => o.setName('weekly-report').setDescription('Post a weekly report'))
      .addBooleanOption((o) => o.setName('monthly-report').setDescription('Post a monthly report'))
      .addStringOption((o) =>
        o
          .setName('report-channel')
          .setDescription('Private staff channel for reports')
          .addChoices(
            ...CATEGORIES.find((c) => c.key === 'administration')!.channels.map((c) => ({
              name: c.name,
              value: c.key,
            })),
          ),
      )
      .addBooleanOption((o) =>
        o.setName('public-milestones').setDescription('Also announce milestones in #announcements'),
      )
      .addStringOption((o) =>
        o.setName('milestones').setDescription('Comma-separated member counts').setMaxLength(200),
      )
      .addIntegerOption((o) =>
        o
          .setName('retention-days')
          .setDescription('Days per-member join records are kept')
          .setMinValue(7)
          .setMaxValue(730),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('report')
      .setDescription('[Admin] Publish a report now (to the report channel)')
      .addStringOption((o) =>
        o
          .setName('period')
          .setDescription('Period')
          .setRequired(true)
          .addChoices(
            { name: 'daily', value: 'daily' },
            { name: 'weekly', value: 'weekly' },
            { name: 'monthly', value: 'monthly' },
          ),
      ),
  )
  .addSubcommand((s) =>
    s.setName('export').setDescription('[Admin] Download daily snapshots (CSV, aggregate only)'),
  )
  .addSubcommand((s) =>
    s.setName('repair').setDescription('[Admin] Re-sync invites, take a snapshot, re-check milestones'),
  )
  .toJSON();

export const growthCommand: Command = {
  data: growthData,
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const hub = ctx.community;
    const gid = i.guildId;
    const tz = hub.tz;
    await defer(i);
    switch (sub) {
      case 'overview': {
        const now = Date.now();
        const cur = await hub.counts(i.guild);
        const e = ok(ctx, '◈ COMMUNITY GROWTH');
        e.setDescription(
          `**${cur.members}** members${cur.verified !== null ? ` · **${cur.verified}** verified (${pct(cur.verified, cur.members)})` : ''}`,
        );
        for (const [label, days] of [
          ['24 hours', 1],
          ['7 days', 7],
          ['30 days', 30],
        ] as const) {
          const w = hub.growth.window(gid, now - days * 86_400_000, now + 1);
          field(
            e,
            label,
            `+${w.joins} / −${w.leaves} (net ${signed(w.joins - w.leaves)})\nverified ${pct(w.verifiedOfJoins, w.joins)} · bumps ${w.bumps}`,
            true,
          );
        }
        const src = hub.recruitment.sourceStats(gid, now - 30 * 86_400_000);
        field(
          e,
          'Top sources (30 days)',
          src
            .slice(0, 6)
            .map((s) => `• ${s.label}: ${s.joins}`)
            .join('\n') || 'No joins recorded yet.',
        );
        return reply(i, e);
      }
      case 'daily':
      case 'weekly':
      case 'monthly': {
        const { start, end } = hub.growth.previousPeriod(sub, tz);
        const s = hub.growth.summary(gid, sub, start, end, tz);
        return i.editReply({
          embeds: [
            growthReport(
              hub.look(gid),
              s,
              hub.recruitment.sourceStats(gid, start).filter((x) => x.joins),
              await hub.counts(i.guild),
            ),
          ],
          allowedMentions: { parse: [] },
        });
      }
      case 'sources': {
        const days = i.options.getInteger('days') ?? 30;
        const rows = hub.recruitment.sourceStats(gid, Date.now() - days * 86_400_000);
        const e = ok(ctx, `◈ RECRUITMENT SOURCES · ${days} DAYS`);
        e.setDescription(
          rows.length
            ? rows
                .map(
                  (r) =>
                    `**${r.label}** — ${r.joins} joined · ${r.verified} verified (${pct(r.verified, r.joins)}) · ${r.stayed} still here (${pct(r.stayed, r.joins)})`,
                )
                .join('\n')
            : 'No joins recorded in this window.',
        );
        e.setFooter({
          text: 'Unknown = ambiguous attribution (simultaneous joins, deleted invites, missing permissions). EPOCH never guesses.',
        });
        return reply(i, e);
      }
      case 'retention': {
        const e = ok(ctx, '◈ AGGREGATE RETENTION');
        for (const d of [7, 30]) {
          const r = hub.recruitment.retention(gid, d);
          field(
            e,
            `${d}-day`,
            r.cohort
              ? `${pct(r.stayed, r.cohort)} of ${r.cohort} members who joined ${d * 2}–${d} days ago stayed ≥ ${d} days`
              : 'Not enough data yet.',
          );
        }
        return reply(i, e);
      }
      case 'milestones': {
        const rows = hub.growth.milestones(gid);
        const g = ctx.settings.get(gid).community.growth;
        const next = g.milestones.filter((m) => m > i.guild.memberCount).sort((a, b) => a - b)[0];
        return reply(
          i,
          ok(
            ctx,
            '◈ MILESTONES',
            (rows
              .map((r) => `• **${r.threshold.toLocaleString('en-US')}** — ${relTime(r.reached_at)}`)
              .join('\n') || 'None recorded yet.') +
              (next
                ? `\n\nNext: **${next.toLocaleString('en-US')}** (${next - i.guild.memberCount} to go)`
                : ''),
          ),
        );
      }
      case 'configure': {
        const o = i.options;
        const changes: string[] = [];
        try {
          ctx.settings.update(gid, (s) => {
            const g = s.community.growth;
            const b = (
              name: string,
              key: 'dailySummary' | 'weeklyReport' | 'monthlyReport' | 'publicMilestones',
            ) => {
              const v = o.getBoolean(name);
              if (v !== null) {
                g[key] = v;
                changes.push(name);
              }
            };
            b('daily-summary', 'dailySummary');
            b('weekly-report', 'weeklyReport');
            b('monthly-report', 'monthlyReport');
            b('public-milestones', 'publicMilestones');
            const ch = o.getString('report-channel');
            if (ch) {
              g.reportChannel = ch;
              changes.push('report channel');
            }
            const ms = o.getString('milestones');
            if (ms) {
              const list = ms.split(',').map((x) => Number(x.trim().replace(/_/g, '')));
              if (list.some((n) => !Number.isInteger(n) || n < 1))
                throw new Error('Milestones are positive whole numbers.');
              g.milestones = [...new Set(list)].sort((a, b) => a - b).slice(0, 30);
              changes.push('milestones');
            }
            const rd = o.getInteger('retention-days');
            if (rd) {
              g.retentionDays = rd;
              changes.push('retention');
            }
          });
        } catch (err) {
          return replyError(ctx, i, (err as Error).message);
        }
        audit(ctx, gid, i.user.id, 'growth.configure', { changes });
        const g = ctx.settings.get(gid).community.growth;
        return reply(
          i,
          ok(
            ctx,
            changes.length ? 'Growth settings updated' : 'Growth settings',
            `Reports: daily ${g.dailySummary ? 'on' : 'off'} · weekly ${g.weeklyReport ? 'on' : 'off'} · monthly ${g.monthlyReport ? 'on' : 'off'} → #${g.reportChannel}\nMilestones: ${g.milestones.join(', ')} · public ${g.publicMilestones ? 'on' : 'off'}\nJoin records kept ${g.retentionDays} days.`,
          ),
        );
      }
      case 'report': {
        const period = i.options.getString('period', true) as 'daily' | 'weekly' | 'monthly';
        const posted = await hub.report(gid, period, undefined, true);
        audit(ctx, gid, i.user.id, 'growth.report', { period, posted });
        if (!posted)
          return replyError(
            ctx,
            i,
            `The report channel #${ctx.settings.get(gid).community.growth.reportChannel} is not available.`,
          );
        return reply(i, ok(ctx, 'Report published'));
      }
      case 'export': {
        const rows = hub.growth.snapshots(gid, 3650).map((s) => ({ ...s }));
        audit(ctx, gid, i.user.id, 'growth.export', { rows: rows.length });
        return i.editReply({
          embeds: [ok(ctx, 'Growth export', `${rows.length} daily snapshots (aggregate counts only).`)],
          files: [new AttachmentBuilder(Buffer.from(csv(rows)), { name: 'growth-snapshots.csv' })],
        });
      }
      case 'repair': {
        hub.seed(gid);
        const synced = await hub.syncInvites(i.guild);
        const cur = await hub.counts(i.guild);
        hub.growth.snapshot(gid, cur.members, cur.verified, tz);
        const reached = await hub.checkMilestones(i.guild);
        ctx.scheduler.ensure(gid, 'community:daily', '5 0 * * *', tz);
        audit(ctx, gid, i.user.id, 'growth.repair', { synced, reached });
        return reply(
          i,
          ok(
            ctx,
            'Growth repaired',
            `Invites ${synced ? 'synchronised' : 'not readable (EPOCH needs Manage Server)'} · snapshot taken · ${reached.length} new milestone(s) · daily job scheduled.`,
          ),
        );
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};

// ── /recruitment ─────────────────────────────────────────────────────────────

const sourceOpt = (o: SlashCommandStringOption) =>
  o.setName('source').setDescription('Recruitment source').setRequired(true).setAutocomplete(true);

const recruitmentData = new SlashCommandBuilder()
  .setName('recruitment')
  .setDescription('[Staff] Invite links per recruitment source')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('sources')
      .setDescription('List recruitment sources (or add one)')
      .addStringOption((o) => o.setName('add-key').setDescription('[Admin] New source key').setMaxLength(32))
      .addStringOption((o) =>
        o.setName('add-label').setDescription('[Admin] Its display name').setMaxLength(60),
      ),
  )
  .addSubcommand((s) => s.setName('stats').setDescription('Tracked invites and their usage'))
  .addSubcommand((s) =>
    s
      .setName('create')
      .setDescription('[Admin] Create a dedicated, permanent invite for a source')
      .addStringOption(sourceOpt)
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setDescription('Landing channel (default: #welcome)')
          .addChannelTypes(ChannelType.GuildText),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('register')
      .setDescription('[Admin] Assign an existing invite code to a source')
      .addStringOption((o) =>
        o.setName('code').setDescription('Invite code or URL').setRequired(true).setMaxLength(100),
      )
      .addStringOption(sourceOpt),
  )
  .addSubcommand((s) =>
    s
      .setName('disable')
      .setDescription('[Admin] Stop attributing a tracked invite (the invite itself is not deleted)')
      .addStringOption((o) =>
        o.setName('code').setDescription('Invite code').setRequired(true).setMaxLength(100),
      ),
  )
  .addSubcommand((s) => s.setName('export').setDescription('[Admin] Download tracked invites (CSV)'))
  .toJSON();

const codeOf = (input: string) =>
  /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,32})\/?$/i.exec(
    input.trim(),
  )?.[1] ?? (/^[A-Za-z0-9-]{2,32}$/.test(input.trim()) ? input.trim() : null);

export const recruitmentCommand: Command = {
  data: recruitmentData,
  async autocomplete(ctx, i) {
    ctx.community.recruitment.seed(i.guildId);
    const q = i.options.getFocused().toLowerCase();
    await i.respond(
      ctx.community.recruitment
        .sources(i.guildId)
        .filter((s) => s.key.includes(q) || s.label.toLowerCase().includes(q))
        .slice(0, 25)
        .map((s) => ({ name: s.label, value: s.key })),
    );
  },
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const hub = ctx.community;
    const gid = i.guildId;
    hub.recruitment.seed(gid);
    await defer(i);
    switch (sub) {
      case 'sources': {
        const key = i.options.getString('add-key');
        if (key) {
          if (!atLeast((await freshActor(ctx, i)).level, 'admin'))
            return replyError(ctx, i, 'Adding sources requires **admin** access.');
          try {
            hub.recruitment.addSource(gid, key.toLowerCase(), i.options.getString('add-label') ?? key);
          } catch (err) {
            return replyError(ctx, i, (err as Error).message);
          }
          audit(ctx, gid, i.user.id, 'recruitment.source-add', { key });
        }
        const invites = hub.recruitment.invites(gid);
        return reply(
          i,
          ok(
            ctx,
            '◈ RECRUITMENT SOURCES',
            hub.recruitment
              .sources(gid)
              .map((s) => {
                const n = invites.filter((x) => x.source_key === s.key && x.status === 'active').length;
                return `• **${s.label}** \`${s.key}\` — ${n} invite(s)`;
              })
              .join('\n'),
          ),
        );
      }
      case 'stats': {
        await hub.syncInvites(i.guild).catch(() => undefined);
        const invites = hub.recruitment.invites(gid).filter((x) => x.source_key);
        const since = periodStart('monthly', hub.tz, Date.now());
        const e = ok(ctx, '◈ TRACKED INVITES');
        e.setDescription(
          invites.length
            ? invites
                .slice(0, 30)
                .map(
                  (x) =>
                    `\`${x.code}\` → **${x.source_key}** · ${x.uses} uses · ${x.status}${x.last_used_at ? ` · last ${relTime(x.last_used_at)}` : ''}`,
                )
                .join('\n')
            : 'No invites are assigned to sources yet. Use `/recruitment create` or `/recruitment register`.',
        );
        field(
          e,
          'Attributed joins this month',
          hub.recruitment
            .sourceStats(gid, since)
            .map((s) => `${s.label}: ${s.joins}`)
            .join(' · ') || '—',
        );
        return reply(i, e);
      }
      case 'create': {
        const source = i.options.getString('source', true);
        if (!hub.recruitment.sources(gid).some((s) => s.key === source))
          return replyError(ctx, i, `Unknown source \`${source}\`.`);
        const chId =
          i.options.getChannel('channel')?.id ?? ctx.store.channelId(gid, 'welcome') ?? i.channelId;
        const ch = await i.guild.channels.fetch(chId).catch(() => null);
        if (!ch || !('createInvite' in ch)) return replyError(ctx, i, 'That channel cannot hold invites.');
        try {
          const inv = await ch.createInvite({
            maxAge: 0,
            maxUses: 0,
            unique: true,
            reason: `EPOCH recruitment source: ${source} (by ${i.user.id})`,
          });
          hub.recruitment.register(gid, inv.code, source, { createdByEpoch: true, channelId: ch.id });
          await hub.syncInvites(i.guild).catch(() => undefined);
          audit(ctx, gid, i.user.id, 'recruitment.create', { source, code: inv.code });
          return reply(
            i,
            ok(
              ctx,
              'Invite created',
              `**${source}** → https://discord.gg/${inv.code}\nPermanent, unlimited uses, lands in <#${ch.id}>.`,
            ),
          );
        } catch (err) {
          return replyError(ctx, i, `Discord refused to create the invite: ${(err as Error).message}`);
        }
      }
      case 'register': {
        const code = codeOf(i.options.getString('code', true));
        if (!code) return replyError(ctx, i, 'That is not a Discord invite code or link.');
        const live = await i.guild.invites.fetch({ code, cache: false }).catch(() => null);
        if (!live || live.guild?.id !== gid)
          return replyError(
            ctx,
            i,
            'That invite does not exist on this server (vanity URLs are tracked automatically).',
          );
        try {
          hub.recruitment.register(gid, code, i.options.getString('source', true));
        } catch (err) {
          return replyError(ctx, i, (err as Error).message);
        }
        await hub.syncInvites(i.guild).catch(() => undefined);
        audit(ctx, gid, i.user.id, 'recruitment.register', {
          code,
          source: i.options.getString('source', true),
        });
        return reply(
          i,
          ok(ctx, 'Invite registered', `\`${code}\` → **${i.options.getString('source', true)}**`),
        );
      }
      case 'disable': {
        const code = codeOf(i.options.getString('code', true));
        if (!code || !hub.recruitment.disable(gid, code))
          return replyError(ctx, i, 'That invite is not tracked.');
        audit(ctx, gid, i.user.id, 'recruitment.disable', { code });
        return reply(
          i,
          ok(
            ctx,
            'Invite disabled',
            `\`${code}\` is no longer attributed. The invite link itself still works; delete it in Server Settings if needed.`,
          ),
        );
      }
      case 'export': {
        const rows = hub.recruitment.invites(gid).map((x) => ({
          code: x.code,
          source: x.source_key ?? '',
          uses: x.uses,
          status: x.status,
          created: new Date(x.created_at).toISOString(),
          last_used: x.last_used_at ? new Date(x.last_used_at).toISOString() : '',
          created_by_epoch: x.created_by_epoch,
        }));
        audit(ctx, gid, i.user.id, 'recruitment.export', { rows: rows.length });
        return i.editReply({
          embeds: [ok(ctx, 'Recruitment export', `${rows.length} invites. No member data included.`)],
          files: [new AttachmentBuilder(Buffer.from(csv(rows)), { name: 'recruitment-invites.csv' })],
        });
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};
