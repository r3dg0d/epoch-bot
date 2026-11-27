/**
 * Interactive partnership workflow: a two-step modal application (Discord modals hold five inputs),
 * private forwarding to staff, and staff decisions from buttons or commands. Every decision re-checks
 * the actor's level server-side, is compare-and-set on the application status, and is audited.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { CID } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { freshActor, ok, replyError } from '../commands/util.js';
import { atLeast } from '../security/authz.js';
import { applicationEmbed, reviewButtons } from './render.js';
import { validateApplication, type ApplicationRow, type ApplicationStatus } from './partnerships.js';

const input = (
  id: string,
  label: string,
  style: TextInputStyle,
  opts: { min?: number; max: number; required?: boolean; placeholder?: string },
) => {
  const t = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setStyle(style)
    .setMaxLength(opts.max)
    .setRequired(opts.required ?? true);
  if (opts.min) t.setMinLength(opts.min);
  if (opts.placeholder) t.setPlaceholder(opts.placeholder);
  return new ActionRowBuilder<TextInputBuilder>().addComponents(t);
};

type Repliable = ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'>;

export async function openApplication(ctx: AppContext, i: Repliable) {
  if (!ctx.settings.get(i.guildId).community.partnerships.enabled)
    return replyError(ctx, i, 'Partnership applications are currently closed.');
  const limit = ctx.settings.get(i.guildId).community.partnerships.maxApplicationsPer30Days;
  if (
    ctx.community.partnerships.recentByApplicant(i.guildId, i.user.id, Date.now() - 30 * 86_400_000) >= limit
  )
    return replyError(
      ctx,
      i,
      `You can submit ${limit} application(s) per 30 days. Check \`/partnership status\`.`,
    );
  const modal = new ModalBuilder()
    .setCustomId(CID.partnerForm)
    .setTitle('Partnership application (1/2)')
    .addComponents(
      input('name', 'Community name', TextInputStyle.Short, { min: 2, max: 100 }),
      input('invite', 'Permanent Discord invite link', TextInputStyle.Short, {
        min: 8,
        max: 120,
        placeholder: 'https://discord.gg/…',
      }),
      input('members', 'Approximate member count', TextInputStyle.Short, {
        max: 9,
        required: false,
        placeholder: 'e.g. 350',
      }),
      input('topics', 'Primary topics', TextInputStyle.Short, {
        min: 2,
        max: 300,
        placeholder: 'longevity, robotics, open source…',
      }),
      input('description', 'Community description', TextInputStyle.Paragraph, { min: 20, max: 1000 }),
    );
  return i.showModal(modal);
}

export async function onForm(ctx: AppContext, i: ModalSubmitInteraction<'cached'>) {
  const f = (k: string) => i.fields.getTextInputValue(k);
  const membersRaw = f('members').replace(/[,\s_]/g, '');
  const draft = {
    communityName: f('name'),
    inviteUrl: f('invite'),
    memberCount: membersRaw ? Number(membersRaw) : null,
    topics: f('topics'),
    description: f('description'),
  };
  // Validate step one now (with placeholders for step two) so mistakes surface before more typing.
  const v = validateApplication({ ...draft, contact: 'pending', reason: 'pending step two' });
  if (!v.ok) return replyError(ctx, i, v.error);
  const token = ctx.tokens.issue(i.guildId, i.user.id, 'partner.draft', draft, 30 * 60_000);
  return i.reply({
    embeds: [
      ok(
        ctx,
        'Almost done',
        'Step 1 saved. Continue to tell us how to reach you and what you would like to do together.',
      ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CID.partnerNext(token))
          .setLabel('Continue (2/2)')
          .setStyle(ButtonStyle.Primary),
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

export async function onNext(ctx: AppContext, i: ButtonInteraction<'cached'>, token: string) {
  const info = ctx.tokens.peek(token);
  if (!info || info.guildId !== i.guildId || info.userId !== i.user.id || info.action !== 'partner.draft')
    return replyError(ctx, i, 'This application form belongs to someone else.');
  if (info.used || info.expired)
    return replyError(ctx, i, 'This draft expired. Start again with `/partnership apply`.');
  const modal = new ModalBuilder()
    .setCustomId(CID.partnerFinish(token))
    .setTitle('Partnership application (2/2)')
    .addComponents(
      input('contact', 'Representative contact (Discord username)', TextInputStyle.Short, {
        min: 2,
        max: 120,
      }),
      input('reason', 'Why partner with The Next Epoch?', TextInputStyle.Paragraph, { min: 10, max: 1000 }),
      input('collaboration', 'Proposed collaboration', TextInputStyle.Paragraph, {
        max: 1000,
        required: false,
      }),
      input('additional', 'Additional information', TextInputStyle.Paragraph, { max: 1000, required: false }),
    );
  return i.showModal(modal);
}

export async function onFinish(ctx: AppContext, i: ModalSubmitInteraction<'cached'>, token: string) {
  const draft = ctx.tokens.consume<{
    communityName: string;
    inviteUrl: string;
    memberCount: number | null;
    topics: string;
    description: string;
  }>(token, i.guildId, i.user.id, 'partner.draft');
  if (!draft) return replyError(ctx, i, 'This draft expired or was already submitted.');
  const v = validateApplication({
    ...draft,
    contact: i.fields.getTextInputValue('contact'),
    reason: i.fields.getTextInputValue('reason'),
    collaboration: i.fields.getTextInputValue('collaboration'),
    additional: i.fields.getTextInputValue('additional'),
  });
  if (!v.ok) return replyError(ctx, i, v.error);
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const hub = ctx.community;
  const resolved = await hub.resolveInvite(v.value.inviteCode);
  if (!resolved)
    return replyError(ctx, i, 'That invite is invalid or expired. Please submit a permanent invite link.');
  if (resolved.guildId === i.guildId)
    return replyError(ctx, i, 'That invite points to The Next Epoch itself.');
  const dup = hub.partnerships.duplicateOf(i.guildId, v.value.inviteCode, resolved.guildId);
  if (dup)
    return replyError(ctx, i, `An application for this community is already ${dup.status} (#${dup.id}).`);
  const app = hub.partnerships.submit(i.guildId, i.user.id, v.value, resolved);
  await forwardToStaff(ctx, app);
  return i.editReply({
    embeds: [
      ok(
        ctx,
        'Application submitted',
        `Thank you. Application **#${app.id}** for **${app.community_name}** is with our staff. Follow it with \`/partnership status\`. Partnerships are chosen for relevance and community quality, not size.`,
      ),
    ],
  });
}

async function forwardToStaff(ctx: AppContext, app: ApplicationRow) {
  const key = ctx.settings.get(app.guild_id).community.partnerships.reviewChannel;
  try {
    const sent = await ctx.community.send(app.guild_id, key, {
      embeds: [applicationEmbed(ctx.community.look(app.guild_id), app, true)],
      components: reviewButtons(app),
      allowedMentions: { parse: [] },
    });
    if (sent)
      ctx.community.partnerships.setReviewMessage(app.guild_id, app.id, sent.channelId, sent.messageId);
  } catch (err) {
    ctx.log.warn({ err: (err as Error).message }, 'could not forward partnership application');
  }
}

async function refreshReview(ctx: AppContext, app: ApplicationRow) {
  if (!app.review_channel_id || !app.review_message_id) return;
  await ctx.community
    .edit(app.guild_id, app.review_channel_id, app.review_message_id, {
      embeds: [applicationEmbed(ctx.community.look(app.guild_id), app, true)],
      components: reviewButtons(app),
      allowedMentions: { parse: [] },
    })
    .catch(() => undefined);
}

export type StaffAction = 'review' | 'approve' | 'reject' | 'suspend' | 'reinstate' | 'terminate';

const TARGET: Record<StaffAction, ApplicationStatus> = {
  review: 'under-review',
  approve: 'approved',
  reject: 'rejected',
  suspend: 'suspended',
  reinstate: 'active',
  terminate: 'terminated',
};

/** Apply a staff decision and its side effects. Returns a human-readable outcome or throws a message. */
export async function decide(
  ctx: AppContext,
  guildId: string,
  actorId: string,
  id: number,
  action: StaffAction,
  note: string | null,
): Promise<string> {
  const hub = ctx.community;
  const res = hub.partnerships.transition(guildId, id, TARGET[action], actorId, note);
  if (!res.ok) throw new Error(res.error);
  let app = res.app;
  let outcome = `Application #${id} → **${app.status}**.`;
  if (action === 'approve' && res.partnership) {
    const pub = await hub.publishPartnership(guildId, res.partnership);
    if (pub === 'no-channel')
      outcome +=
        ' Approved, but #server-partnerships is missing — run `/setup partnerships`, then `/partnership update`.';
    else {
      const act = hub.partnerships.transition(guildId, id, 'active', actorId);
      if (act.ok) app = act.app;
      outcome = `**${app.community_name}** is now an official partner; the announcement is in #server-partnerships.`;
    }
  }
  if ((action === 'suspend' || action === 'terminate') && res.partnership) {
    await hub.removeAnnouncement(guildId, res.partnership);
    outcome += ' The public announcement was removed.';
  }
  if (action === 'reinstate' && res.partnership) {
    await hub.publishPartnership(guildId, hub.partnerships.partnership(guildId, res.partnership.id)!);
    outcome += ' The announcement was republished.';
  }
  await refreshReview(ctx, hub.partnerships.application(guildId, id)!);
  return outcome;
}

/** Review buttons in the staff channel. */
export async function onStaffButton(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  action: StaffAction,
  id: number,
) {
  const who = await freshActor(ctx, i);
  if (!atLeast(who.level, 'moderator'))
    return replyError(ctx, i, 'Partnership decisions require **moderator** access.');
  if (action === 'reject') {
    const modal = new ModalBuilder()
      .setCustomId(CID.partnerRejectModal(id))
      .setTitle(`Reject application #${id}`)
      .addComponents(
        input('note', 'Reason (kept private to staff)', TextInputStyle.Paragraph, {
          max: 500,
          required: false,
        }),
      );
    return i.showModal(modal);
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    return i.editReply({
      embeds: [ok(ctx, 'Partnership updated', await decide(ctx, i.guildId, i.user.id, id, action, null))],
    });
  } catch (err) {
    return replyError(ctx, i, (err as Error).message);
  }
}

export async function onRejectModal(ctx: AppContext, i: ModalSubmitInteraction<'cached'>, id: number) {
  const who = await freshActor(ctx, i);
  if (!atLeast(who.level, 'moderator'))
    return replyError(ctx, i, 'Partnership decisions require **moderator** access.');
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const note = i.fields.getTextInputValue('note') || null;
    return i.editReply({
      embeds: [ok(ctx, 'Partnership updated', await decide(ctx, i.guildId, i.user.id, id, 'reject', note))],
    });
  } catch (err) {
    return replyError(ctx, i, (err as Error).message);
  }
}
