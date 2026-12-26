import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits as P,
  SlashCommandBuilder,
  escapeMarkdown,
  type ButtonInteraction,
  type Guild,
  type Message,
} from 'discord.js';
import type { ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { field, sanitizeInline } from '../services/embeds.js';
import { FOUNDER_ROLE_KEYS, ROLE_BY_KEY } from '../templates/architecture.js';
import type { Command } from './types.js';
import { ok, replyError } from './util.js';

const MASS_PING = { parse: ['everyone'], repliedUser: false } as const;
const EMBED_TITLE = 'We’re still looking for staff';
const PING =
  '@everyone We’re still looking for 1–2 co-founders and moderators. Click **Apply for staff** in the announcement above to start your application in DMs with EPOCH.';
export const QUESTIONS = [
  ['Role', 'Which role are you applying for? Type **Co-founder**, **Moderator**, or **Either**.'],
  [
    'Why you’re applying',
    'What draws you to this community, and what would you like to help build or improve?',
  ],
  [
    'Experience',
    'What community, moderation, or project experience do you bring? It’s fine if this is new to you.',
  ],
  [
    'Availability',
    'What time zone or hours work for you, and how much time can you realistically give each week? A rough answer is fine.',
  ],
  [
    'Judgment',
    'Two members are getting personal in a heated AI debate. What would you do first, and when would you involve another staff member?',
  ],
] as const;
const MAX_ANSWER = 800;
const TTL = 30 * 60_000;
const MAX_DRAFTS = 500;
type Draft = {
  guildId: string;
  reviewId: string;
  reviewerId: string;
  ownerId: string;
  channelId?: string;
  /** Every copy sent of the current question, so a Reply to any of them counts. */
  questionIds: string[];
  answers: string[];
  busy: boolean;
};
const drafts = new Map<string, Draft>();
const snowflake = (v: string | undefined): v is string => !!v && /^\d{17,20}$/.test(v);

export function privateOverwrites(
  guildId: string,
  allowedMembers: ReadonlySet<string>,
  entries: readonly { id: string; type: OverwriteType; allow: bigint; deny: bigint }[],
  founderRoles: ReadonlySet<string> = new Set(),
): boolean {
  const everyone = entries.find((o) => o.id === guildId && o.type === OverwriteType.Role);
  return (
    !!everyone &&
    (everyone.deny & P.ViewChannel) !== 0n &&
    entries.every(
      (o) =>
        (o.allow & P.ViewChannel) === 0n ||
        (o.type === OverwriteType.Member ? allowedMembers.has(o.id) : founderRoles.has(o.id)),
    )
  );
}

const founderRoleIds = (ctx: AppContext, guildId: string) =>
  new Set(FOUNDER_ROLE_KEYS.map((key) => ctx.store.roleId(guildId, key)).filter((id) => id !== undefined));

async function reviewChannel(ctx: AppContext, guild: Guild, id: string, reviewer: string, ownerId: string) {
  if (guild.ownerId !== ownerId) return null;
  const channel = await guild.channels.fetch(id, { force: true }).catch(() => null);
  if (channel?.type !== ChannelType.GuildText || channel.guildId !== guild.id) return null;
  const me = guild.members.me;
  if (!me) return null;
  const staff = await guild.members.fetch({ user: reviewer, force: true }).catch(() => null);
  if (!staff || staff.user.bot || !channel.permissionsFor(staff).has([P.ViewChannel, P.ReadMessageHistory]))
    return null;
  const allowed = new Set([ownerId, reviewer, me.id]);
  if (
    !privateOverwrites(
      guild.id,
      allowed,
      channel.permissionOverwrites.cache.map((o) => ({
        id: o.id,
        type: o.type,
        allow: o.allow.bitfield,
        deny: o.deny.bitfield,
      })),
      founderRoleIds(ctx, guild.id),
    )
  )
    return null;
  return channel.permissionsFor(me).has([P.ViewChannel, P.SendMessages, P.EmbedLinks]) ? channel : null;
}

export function applicationPanel(ctx: AppContext, guildName: string) {
  const e = ok(
    ctx,
    EMBED_TITLE,
    'We’re growing the team that runs **' +
      escapeMarkdown(guildName) +
      '**. If you’ve been enjoying the discussions and want a hand in what we build next, we’d like to hear from you.',
  );
  field(
    e,
    'Co-founders (1–2 openings)',
    'Help set the direction, own projects, and build the community alongside the founding team.',
  );
  field(e, 'Moderators', 'Welcome new people, keep debates constructive, and help enforce the rules fairly.');
  field(
    e,
    'How to apply',
    'Click **Apply for staff** below. EPOCH will DM you five short questions, one at a time. Your answers go to founder review only after you confirm. No external form.',
  );
  return e;
}

const data = new SlashCommandBuilder()
  .setName('staff-applications')
  .setDescription('[Owner] Preview or post the staff recruitment panel')
  .setDefaultMemberPermissions(P.Administrator)
  .addSubcommand((s) => s.setName('preview').setDescription('Privately preview the recruitment embed'))
  .addSubcommand((s) =>
    s
      .setName('announce')
      .setDescription('Post an application button and optionally send one everyone reply')
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setDescription('Public announcement destination')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      )
      .addChannelOption((o) =>
        o
          .setName('review')
          .setDescription('Dedicated private founder review channel')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addUserOption((o) =>
        o
          .setName('reviewer')
          .setDescription('Other founder who can see the review channel')
          .setRequired(true),
      )
      .addBooleanOption((o) =>
        o.setName('notify').setDescription('Reply to the embed once with @everyone (default false)'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('access')
      .setDescription('Let every founder read the private review channel')
      .addChannelOption((o) =>
        o
          .setName('review')
          .setDescription('Private founder review channel')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addBooleanOption((o) =>
        o.setName('include-trial').setDescription('Also let trial co-founders in (default false)'),
      ),
  );

/** Grant by role, so people who become founders later get access too. Only view and history are granted. */
async function grantFounderAccess(ctx: AppContext, i: Parameters<Command['execute']>[1]) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const picked = i.options.getChannel('review', true, [ChannelType.GuildText]);
  const channel = await i.guild.channels.fetch(picked.id, { force: true }).catch(() => null);
  const everyone =
    channel?.type === ChannelType.GuildText ? channel.permissionOverwrites.cache.get(i.guild.id) : undefined;
  if (channel?.type !== ChannelType.GuildText || !everyone?.deny.has(P.ViewChannel))
    return replyError(
      ctx,
      i,
      'That channel isn’t private: it must deny View Channel to @everyone. Nothing was changed.',
    );
  const trial = i.options.getBoolean('include-trial') === true;
  const lines: string[] = [];
  for (const key of FOUNDER_ROLE_KEYS) {
    if (key === 'co-founder-trial' && !trial) continue;
    const name = ROLE_BY_KEY.get(key)?.name ?? key;
    const id = ctx.store.roleId(i.guild.id, key);
    if (!id || !(await i.guild.roles.fetch(id).catch(() => null))) {
      lines.push(`⚠️ **${name}**: EPOCH doesn’t know this role, so nothing was changed for it.`);
      continue;
    }
    const done = await channel.permissionOverwrites
      .edit(
        id,
        { ViewChannel: true, ReadMessageHistory: true },
        { type: OverwriteType.Role, reason: 'EPOCH: founder access to staff applications (server owner)' },
      )
      .catch(() => null);
    lines.push(
      done
        ? `✅ <@&${id}> can read <#${channel.id}>`
        : `⚠️ <@&${id}>: Discord refused the change. Check that EPOCH can manage permissions in <#${channel.id}>.`,
    );
  }
  return i.editReply({ content: lines.join('\n'), allowedMentions: { parse: [], repliedUser: false } });
}

export const staffApplicationsCommand: Command = {
  data: data.toJSON(),
  async execute(ctx, i) {
    if (i.guild.ownerId !== i.user.id)
      return replyError(ctx, i, 'Only the server owner can publish this panel.');
    const embed = applicationPanel(ctx, i.guild.name);
    if (i.options.getSubcommand() === 'preview') {
      return i.reply({
        embeds: [embed],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [], repliedUser: false },
      });
    }
    if (i.options.getSubcommand() === 'access') return grantFounderAccess(ctx, i);
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = i.options.getChannel('channel', true, [
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
    ]);
    const review = i.options.getChannel('review', true, [ChannelType.GuildText]);
    const reviewer = i.options.getUser('reviewer', true);
    const notify = i.options.getBoolean('notify') === true;
    const me = i.guild.members.me;
    if (
      channel.id === review.id ||
      reviewer.id === i.user.id ||
      reviewer.bot ||
      !(await reviewChannel(ctx, i.guild, review.id, reviewer.id, i.user.id))
    ) {
      return replyError(
        ctx,
        i,
        'Use a separate review channel that denies @everyone View Channel and grants access only to the other founder, the owner, EPOCH and the founder roles. Discord administrators can still bypass channel restrictions.',
      );
    }
    if (
      !me ||
      !channel
        .permissionsFor(me)
        ?.has([
          P.ViewChannel,
          P.SendMessages,
          P.EmbedLinks,
          P.ReadMessageHistory,
          ...(notify ? [P.MentionEveryone] : []),
        ])
    ) {
      return replyError(
        ctx,
        i,
        'EPOCH lacks the required permissions in the announcement channel. Nothing was posted.',
      );
    }
    if (!ctx.limiter.hit(`staff-panel:${i.guild.id}`, 1, 5 * 60_000).ok) {
      return replyError(
        ctx,
        i,
        'A panel was just attempted. Check the announcement channel before retrying in five minutes.',
      );
    }
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`ep:staffapply:open:${review.id}:${reviewer.id}:${i.user.id}`)
        .setLabel('Apply for staff')
        .setStyle(ButtonStyle.Primary),
    );
    const msg = await channel.send({
      embeds: [embed],
      components: [row],
      allowedMentions: { parse: [], repliedUser: false },
      nonce: i.id,
      enforceNonce: true,
    });
    let ping: Message | null = null;
    if (notify) {
      ping = await msg
        .reply({
          content: PING,
          allowedMentions: { parse: [...MASS_PING.parse], repliedUser: false },
          nonce: `p${i.id}`,
          enforceNonce: true,
          failIfNotExists: true,
        })
        .catch(() => null);
    }
    return i.editReply({
      content:
        `Panel posted: ${msg.url}` +
        (ping
          ? `\nNotification: ${ping.url}`
          : notify
            ? '\nThe notification reply was not confirmed. Check the post before retrying; do not repost the panel.'
            : ''),
      allowedMentions: { parse: [], repliedUser: false },
    });
  },
};

const QUESTION_START = '**Question ';
const CONFIRM_START = '**Ready to send?**';
function prompt(index: number) {
  return index < QUESTIONS.length
    ? `${QUESTION_START}${index + 1} of ${QUESTIONS.length}**\n${QUESTIONS[index]![1]}`
    : CONFIRM_START +
        ' Your answers are below. Type **SUBMIT** to send them to the server’s founder review channel, or **CANCEL** to discard the draft.';
}
export function normalizeAnswer(index: number, body: string): string | null {
  const text = body.trim();
  if (!text || text.length > MAX_ANSWER) return null;
  if (index !== 0) return text;
  // People copy the bold, add a full stop, or write a short phrase.
  const words = text.toLowerCase().replace(/[^a-z\s]/g, '');
  if (/^(either|both)\b/.test(words)) return 'Either';
  switch (words.replace(/\s/g, '')) {
    case 'cofounder':
    case 'founder':
      return 'Co-founder';
    case 'moderator':
    case 'mod':
      return 'Moderator';
    default:
      return null;
  }
}
/** The current question, plus the applicant's own answers once they are ready to confirm. */
function promptPayload(ctx: AppContext, userId: string, answers: readonly string[], prefix = '') {
  return {
    content: prefix + prompt(answers.length),
    embeds:
      answers.length === QUESTIONS.length
        ? [applicantEmbed(ctx, userId, answers).setTitle('Your staff application')]
        : [],
    allowedMentions: { parse: [], repliedUser: false },
  };
}

/** Send the open question again: the applicant may have missed it or not known how to answer. */
async function resendQuestion(ctx: AppContext, i: ButtonInteraction<'cached'>, d: Draft) {
  if (d.busy) return i.editReply('Your application is being processed. Check your DMs with EPOCH.');
  if (!ctx.limiter.hit(`staff-resend:${i.guildId}:${i.user.id}`, 5, 10 * 60_000).ok)
    return i.editReply('You already have an application open. Check your DMs with EPOCH.');
  d.busy = true;
  try {
    const dm = await i.user.send(promptPayload(ctx, i.user.id, d.answers)).catch(() => null);
    if (!dm)
      return await i.editReply(
        'I couldn’t DM you. Enable DMs from server members for this server, then try the application button again.',
      );
    d.questionIds.push(dm.id);
    return await i.editReply(
      'You already have an application open, so I sent the current question again. Type your answer in your DMs with EPOCH.',
    );
  } finally {
    d.busy = false;
  }
}

export async function startStaffApplication(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  const [reviewId, reviewerId, ownerId] = p.args;
  if (
    p.action !== 'open' ||
    p.args.length !== 3 ||
    !snowflake(reviewId) ||
    !snowflake(reviewerId) ||
    !snowflake(ownerId) ||
    i.guild.ownerId !== ownerId ||
    i.message.author.id !== ctx.client.user?.id
  ) {
    return replyError(ctx, i, 'This application button is no longer available.');
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const open = drafts.get(i.user.id);
  if (open) return resendQuestion(ctx, i, open);
  if (drafts.size >= MAX_DRAFTS || !ctx.limiter.hit(`staff-dm:${i.guildId}:${i.user.id}`, 3, 3_600_000).ok) {
    return i.editReply('Applications are temporarily rate-limited. Try again later.');
  }
  const d: Draft = {
    guildId: i.guildId,
    reviewId,
    reviewerId,
    ownerId,
    questionIds: [],
    answers: [],
    busy: true,
  };
  drafts.set(i.user.id, d);
  setTimeout(() => {
    if (drafts.get(i.user.id) === d) drafts.delete(i.user.id);
  }, TTL).unref();
  if (!(await reviewChannel(ctx, i.guild, reviewId, reviewerId, ownerId))) {
    drafts.delete(i.user.id);
    return i.editReply('Applications are paused because the founder review channel is unavailable.');
  }
  const dm = await i.user
    .send({
      content: `**Staff application for ${escapeMarkdown(i.guild.name)}**\nType your answer to each question here as a normal message. Your answers are sent to founder review only if you confirm at the end. Don’t share personal contact details, passwords, or other sensitive information. Type **CANCEL** at any step to discard this draft. The session expires in 30 minutes.\n\n${prompt(0)}`,
      allowedMentions: { parse: [], repliedUser: false },
    })
    .catch(() => null);
  if (!dm) {
    drafts.delete(i.user.id);
    return i.editReply(
      'I couldn’t DM you. Enable DMs from server members for this server, then try the application button again.',
    );
  }
  d.channelId = dm.channelId;
  d.questionIds = [dm.id];
  d.busy = false;
  return i.editReply('Check your DMs with EPOCH for question 1, and type your answer there.');
}

export function applicantEmbed(ctx: AppContext, userId: string, values: readonly string[]) {
  const e = ok(ctx, 'New staff application', `Applicant: <@${userId}> (${userId})`);
  for (const [idx, [label]] of QUESTIONS.entries()) {
    field(e, label, escapeMarkdown(sanitizeInline(values[idx] ?? '')));
  }
  return e;
}
/**
 * Drafts live in memory, so a restart or the time limit ends them. If the last thing EPOCH said here
 * was an application question, tell the applicant rather than leaving their answer unanswered.
 * The notice then becomes the last message, so it is sent once; unrelated DMs stay ignored.
 */
async function explainLostDraft(ctx: AppContext, m: Message) {
  if (!m.channel.isSendable() || !ctx.limiter.hit(`staff-lost:${m.author.id}`, 5, 60_000).ok) return;
  const earlier = await m.channel.messages.fetch({ limit: 10, before: m.id }).catch(() => null);
  const last = earlier?.find((x) => x.author.id === ctx.client.user?.id);
  if (!last || (!last.content.includes(QUESTION_START) && !last.content.startsWith(CONFIRM_START))) return;
  await m.channel
    .send({
      content:
        'Your staff application is no longer open: it ran past 30 minutes or EPOCH restarted. Nothing was sent to the founders. Click **Apply for staff** in the server to start again.',
      allowedMentions: { parse: [], repliedUser: false },
    })
    .catch(() => null);
}

export async function handleStaffApplicationDm(ctx: AppContext, m: Message) {
  if (m.inGuild() || m.author.bot || m.webhookId) return;
  const d = drafts.get(m.author.id);
  if (!d) return explainLostDraft(ctx, m);
  // Never log answers. A message sent while the last one is being handled gets the next question anyway.
  if (d.busy || m.channelId !== d.channelId || !m.channel.isSendable()) return;
  const post = (content: string) =>
    m.channel.isSendable()
      ? m.channel.send({ content, allowedMentions: { parse: [], repliedUser: false } }).catch(() => null)
      : Promise.resolve(null);
  const ask = (answers: readonly string[], prefix = '') =>
    m.channel.isSendable()
      ? m.channel.send(promptPayload(ctx, m.author.id, answers, prefix)).catch(() => null)
      : Promise.resolve(null);
  d.busy = true;
  try {
    const value = m.content.trim();
    if (value.toLowerCase() === 'cancel') {
      drafts.delete(m.author.id);
      await post('Draft discarded. Nothing was sent to founder review.');
      return;
    }
    // A Reply to an older question would be recorded under the wrong one, so ask again instead.
    const repliedTo = m.reference?.messageId;
    if (repliedTo && !d.questionIds.includes(repliedTo)) {
      const again = await ask(d.answers, 'That was a reply to a different message, so I didn’t save it.\n\n');
      if (again) d.questionIds.push(again.id);
      return;
    }
    if (d.answers.length === QUESTIONS.length) {
      if (value.toLowerCase() !== 'submit') {
        const next = await ask(d.answers);
        if (next) d.questionIds.push(next.id);
        return;
      }
      const guild = ctx.client.guilds.cache.get(d.guildId);
      const eligible =
        guild && (await guild.members.fetch({ user: m.author.id, force: true }).catch(() => null));
      const channel =
        guild && eligible && (await reviewChannel(ctx, guild, d.reviewId, d.reviewerId, d.ownerId));
      if (!channel || drafts.get(m.author.id) !== d) {
        drafts.delete(m.author.id);
        await post(
          'Your application wasn’t sent. Founder review is unavailable or your session expired. Please try again from the server later.',
        );
        return;
      }
      const sent = await channel
        .send({
          embeds: [applicantEmbed(ctx, m.author.id, d.answers)],
          allowedMentions: { parse: [], repliedUser: false },
          nonce: m.id,
          enforceNonce: true,
        })
        .catch(() => null);
      if (!sent) {
        drafts.delete(m.author.id);
        await post('Delivery could not be confirmed. Please contact a founder before applying again.');
        return;
      }
      drafts.delete(m.author.id);
      await post('Application sent to founder review. Thanks for applying!');
      return;
    }
    const answer = normalizeAnswer(d.answers.length, value);
    if (!answer || m.attachments.size > 0) {
      const retry = await ask(
        d.answers,
        `Please answer with ${d.answers.length === 0 ? '**Co-founder**, **Moderator**, or **Either**' : 'a text answer of up to 800 characters'} (no attachments).\n\n`,
      );
      if (retry) d.questionIds.push(retry.id);
      return;
    }
    const next = await ask([...d.answers, answer]);
    if (!next) {
      drafts.delete(m.author.id);
      return;
    }
    d.answers.push(answer);
    d.questionIds = [next.id];
  } finally {
    d.busy = false;
  }
}
