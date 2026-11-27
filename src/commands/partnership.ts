import {
  AttachmentBuilder,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
  type SlashCommandIntegerOption,
} from 'discord.js';
import { decide, openApplication, type StaffAction } from '../community/partnerFlow.js';
import { APPLICATION_STATUSES, type ApplicationStatus } from '../community/partnerships.js';
import {
  STATUS_LABEL,
  applicationEmbed,
  partnershipAnnouncement,
  reviewButtons,
} from '../community/render.js';
import { field, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import { csv } from './promotion.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';

const idOpt = (o: SlashCommandIntegerOption, desc = 'Application number') =>
  o.setName('id').setDescription(desc).setRequired(true).setMinValue(1);

const data = new SlashCommandBuilder()
  .setName('partnership')
  .setDescription('Community partnerships of The Next Epoch')
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => s.setName('apply').setDescription('Apply for a partnership with The Next Epoch'))
  .addSubcommand((s) => s.setName('list').setDescription('Our official partner communities'))
  .addSubcommand((s) =>
    s
      .setName('info')
      .setDescription('Details of one partnership')
      .addIntegerOption((o) => idOpt(o, 'Partnership number')),
  )
  .addSubcommand((s) => s.setName('status').setDescription('Status of your applications'))
  // ── Staff ──
  .addSubcommand((s) =>
    s
      .setName('review')
      .setDescription('[Staff] Open applications, or one application by number')
      .addIntegerOption((o) => o.setName('id').setDescription('Application number').setMinValue(1)),
  )
  .addSubcommand((s) =>
    s
      .setName('approve')
      .setDescription('[Staff] Approve and publish an application')
      .addIntegerOption((o) => idOpt(o))
      .addStringOption((o) => o.setName('note').setDescription('Internal note').setMaxLength(500)),
  )
  .addSubcommand((s) =>
    s
      .setName('reject')
      .setDescription('[Staff] Reject an application')
      .addIntegerOption((o) => idOpt(o))
      .addStringOption((o) => o.setName('reason').setDescription('Internal reason').setMaxLength(500)),
  )
  .addSubcommand((s) =>
    s
      .setName('suspend')
      .setDescription('[Staff] Suspend an active partnership (removes the announcement)')
      .addIntegerOption((o) => idOpt(o))
      .addStringOption((o) => o.setName('reason').setDescription('Internal reason').setMaxLength(500)),
  )
  .addSubcommand((s) =>
    s
      .setName('terminate')
      .setDescription('[Staff] End a partnership permanently (removes the announcement)')
      .addIntegerOption((o) => idOpt(o))
      .addStringOption((o) => o.setName('reason').setDescription('Internal reason').setMaxLength(500)),
  )
  .addSubcommand((s) =>
    s
      .setName('update')
      .setDescription('[Staff] Edit a partnership’s public details and its announcement')
      .addIntegerOption((o) => idOpt(o, 'Partnership number'))
      .addStringOption((o) => o.setName('name').setDescription('Community name').setMaxLength(100))
      .addStringOption((o) => o.setName('description').setDescription('Description').setMaxLength(1000))
      .addStringOption((o) => o.setName('topics').setDescription('Shared interests').setMaxLength(300))
      .addStringOption((o) =>
        o.setName('collaboration').setDescription('Collaboration opportunities').setMaxLength(1000),
      )
      .addStringOption((o) => o.setName('invite').setDescription('Partner invite link').setMaxLength(120)),
  )
  .addSubcommand((s) =>
    s.setName('dashboard').setDescription('[Staff] Applications and partnerships at a glance'),
  )
  .addSubcommand((s) =>
    s.setName('export').setDescription('[Admin] Download applications and partnerships (CSV)'),
  )
  .toJSON();

const STAFF_ACTION: Record<string, StaffAction> = {
  approve: 'approve',
  reject: 'reject',
  suspend: 'suspend',
  terminate: 'terminate',
};

export const partnershipCommand: Command = {
  data,
  async execute(ctx, i) {
    const sub = i.options.getSubcommand();
    const hub = ctx.community;
    const gid = i.guildId;
    const look = hub.look(gid);
    if (sub === 'apply') return openApplication(ctx, i);
    switch (sub) {
      case 'list': {
        const ps = hub.partnerships.partnerships(gid, ['active']);
        const e = ok(ctx, '◈ COMMUNITY PARTNERS');
        e.setDescription(
          ps.length
            ? ps
                .map(
                  (p) =>
                    `**#${p.id} ${sanitizeInline(p.name)}** — ${truncate(sanitizeInline(p.topics), 120)}\n${p.invite_url}`,
                )
                .join('\n\n')
            : 'No partnerships yet. Interested? `/partnership apply`.',
        );
        return reply(i, e);
      }
      case 'info': {
        const p = hub.partnerships.partnership(gid, i.options.getInteger('id', true));
        if (!p || p.status !== 'active') return replyError(ctx, i, 'No active partnership with that number.');
        return i.reply({ ...partnershipAnnouncement(look, p), flags: MessageFlags.Ephemeral });
      }
      case 'status': {
        const apps = hub.partnerships.byApplicant(gid, i.user.id);
        return reply(
          i,
          ok(
            ctx,
            'Your applications',
            apps.length
              ? apps
                  .map(
                    (a) =>
                      `**#${a.id} ${sanitizeInline(a.community_name)}** — ${STATUS_LABEL[a.status]} · ${relTime(a.updated_at)}`,
                  )
                  .join('\n')
              : 'You have not applied yet.',
          ),
        );
      }
      case 'review': {
        const id = i.options.getInteger('id');
        if (id) {
          const a = hub.partnerships.application(gid, id);
          if (!a) return replyError(ctx, i, `Application #${id} not found.`);
          const e = applicationEmbed(look, a, true);
          const hist = hub.partnerships.history(gid, id);
          return i.reply({
            embeds: [
              e,
              ok(
                ctx,
                'History',
                hist.map((h) => `• ${h.action} by <@${h.actor_id}> ${relTime(h.created_at)}`).join('\n') ||
                  '—',
              ).toJSON(),
            ],
            components: reviewButtons(a),
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] },
          });
        }
        const open = hub.partnerships.applications(gid, ['pending', 'under-review']);
        return reply(
          i,
          ok(
            ctx,
            'Open applications',
            open.length
              ? open
                  .map(
                    (a) =>
                      `**#${a.id} ${sanitizeInline(a.community_name)}** — ${STATUS_LABEL[a.status]} · <@${a.applicant_id}> · ${relTime(a.created_at)}`,
                  )
                  .join('\n')
              : 'Nothing waiting for review.',
          ),
        );
      }
      case 'approve':
      case 'reject':
      case 'suspend':
      case 'terminate': {
        await defer(i);
        const id = i.options.getInteger('id', true);
        const note = i.options.getString('note') ?? i.options.getString('reason');
        try {
          return reply(
            i,
            ok(ctx, 'Partnership updated', await decide(ctx, gid, i.user.id, id, STAFF_ACTION[sub]!, note)),
          );
        } catch (err) {
          return replyError(ctx, i, (err as Error).message);
        }
      }
      case 'update': {
        await defer(i);
        const id = i.options.getInteger('id', true);
        const o = i.options;
        const patch = {
          ...(o.getString('name') !== null ? { name: o.getString('name')! } : {}),
          ...(o.getString('description') !== null ? { description: o.getString('description')! } : {}),
          ...(o.getString('topics') !== null ? { topics: o.getString('topics')! } : {}),
          ...(o.getString('collaboration') !== null ? { collaboration: o.getString('collaboration') } : {}),
          ...(o.getString('invite') !== null ? { inviteUrl: o.getString('invite')! } : {}),
        };
        const res = hub.partnerships.update(gid, id, i.user.id, patch);
        if (!res.ok) return replyError(ctx, i, res.error);
        const p = res.partnership;
        const pub = p.status === 'active' ? await hub.publishPartnership(gid, p) : 'not active';
        return reply(i, ok(ctx, 'Partnership updated', `#${id} · announcement: ${pub}`));
      }
      case 'dashboard': {
        const counts = hub.partnerships.counts(gid);
        const e = ok(ctx, '◈ PARTNERSHIPS DASHBOARD');
        e.setDescription(
          APPLICATION_STATUSES.map((s) => `${STATUS_LABEL[s]}: **${counts[s] ?? 0}**`).join(' · '),
        );
        field(
          e,
          'Active partners',
          hub.partnerships
            .partnerships(gid, ['active'])
            .map(
              (p) =>
                `• #${p.id} ${sanitizeInline(p.name)}${p.message_id ? '' : ' (announcement missing — `/partnership update`)'}`,
            )
            .join('\n') || '—',
        );
        field(
          e,
          'Waiting for review',
          hub.partnerships
            .applications(gid, ['pending', 'under-review'] as ApplicationStatus[])
            .slice(0, 10)
            .map((a) => `• #${a.id} ${sanitizeInline(a.community_name)} · ${relTime(a.created_at)}`)
            .join('\n') || '—',
        );
        return reply(i, e);
      }
      case 'export': {
        await defer(i);
        const apps = hub.partnerships.applications(gid).map((a) => ({
          id: a.id,
          community: a.community_name,
          status: a.status,
          invite: `https://discord.gg/${a.invite_code}`,
          stated_members: a.member_count ?? '',
          topics: a.topics,
          reviewer: a.reviewer_id ?? '',
          submitted: new Date(a.created_at).toISOString(),
          updated: new Date(a.updated_at).toISOString(),
        }));
        audit(ctx, gid, i.user.id, 'partnership.export', { rows: apps.length });
        return i.editReply({
          embeds: [
            ok(
              ctx,
              'Partnership export',
              `${apps.length} application(s). Applicant contact details are not included.`,
            ),
          ],
          files: [new AttachmentBuilder(Buffer.from(csv(apps)), { name: 'partnership-applications.csv' })],
        });
      }
    }
    return replyError(ctx, i, 'Unknown subcommand.');
  },
};
