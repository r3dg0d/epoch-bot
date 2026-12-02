import { featureEnabled } from '../features/permissions.js';
import { emoji } from '../emojis/semantic.js';
import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { CID } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { defer, logTo, ok, warn } from '../commands/util.js';
import { rulesEmbed } from '../templates/messages.js';
import { DEFAULT_RULES } from '../templates/content.js';
import { relTime } from '../services/embeds.js';
import type { BeginResult, SubmitResult } from './service.js';

type Starter = ButtonInteraction<'cached'> | ChatInputCommandInteraction<'cached'>;

function challengePayload(ctx: AppContext, r: Extract<BeginResult, { kind: 'challenge' }>) {
  const e = ok(ctx, 'Human verification', `${r.challenge.prompt}\n\nExpires ${relTime(r.expiresAt)}.`);
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  if (r.challenge.options) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        r.challenge.options.map((o, idx) =>
          new ButtonBuilder()
            .setCustomId(CID.verifyPick(r.id, idx))
            .setEmoji(o.emoji)
            .setLabel(o.label)
            .setStyle(ButtonStyle.Secondary),
        ),
      ),
    );
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CID.verifyText(r.id))
          .setLabel('Use a text-only challenge instead')
          .setStyle(ButtonStyle.Primary),
      ),
    );
  } else {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CID.verifyText(r.id))
          .setLabel('Answer')
          .setStyle(ButtonStyle.Primary),
      ),
    );
  }
  return { embeds: [e], components: rows };
}

function beginMessage(ctx: AppContext, r: BeginResult) {
  switch (r.kind) {
    case 'disabled':
      return {
        embeds: [
          ok(ctx, 'Verification is not required', 'This server does not currently require verification.'),
        ],
        components: [],
      };
    case 'already-verified':
      return {
        embeds: [ok(ctx, 'Already verified', 'You already have access. Welcome back.')],
        components: [],
      };
    case 'denied':
      return {
        embeds: [
          warn(
            ctx,
            'Verification unavailable',
            'Your verification was declined by staff. You may contact a moderator or use `/appeal` if a case applies.',
          ),
        ],
        components: [],
      };
    case 'in-review':
      return {
        embeds: [
          ok(
            ctx,
            'Awaiting staff review',
            'Your verification is in the staff review queue. You do not need to do anything else.',
          ),
        ],
        components: [],
      };
    case 'cooldown':
      return { embeds: [warn(ctx, 'Please wait', `You can try again ${relTime(r.until)}.`)], components: [] };
    case 'needs-ack':
      return {
        embeds: [
          rulesEmbed(ctx.cfg, DEFAULT_RULES).setFooter({
            text: 'Step 1 of 2 — read and acknowledge the rules',
          }),
        ],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(CID.verifyAck)
              .setLabel('I have read and agree to the rules')
              .setStyle(ButtonStyle.Success),
          ),
        ],
      };
    case 'challenge':
      return challengePayload(ctx, r);
  }
}

export async function startVerification(ctx: AppContext, i: Starter) {
  const rl = ctx.limiter.hit(`verify-begin:${i.guildId}:${i.user.id}`, 6, 60_000);
  if (!rl.ok)
    return i.reply({
      embeds: [warn(ctx, 'Slow down', 'Too many attempts — try again in a minute.')],
      flags: MessageFlags.Ephemeral,
    });
  if (ctx.settings.get(i.guildId).verification.enabled === false && !ctx.cfg.verification.enabled) {
    return i.reply({ ...beginMessage(ctx, { kind: 'disabled' }), flags: MessageFlags.Ephemeral });
  }
  const lockdown = ctx.db.get<{ active: number }>('SELECT active FROM lockdown_state WHERE guild_id = ?', [
    i.guildId,
  ]);
  if (lockdown?.active === 1) {
    return i.reply({
      embeds: [
        warn(ctx, 'Verification paused', 'The server is in temporary lockdown. Please try again later.'),
      ],
      flags: MessageFlags.Ephemeral,
    });
  }
  const r = ctx.verification.begin(i.guildId, i.user.id, [...i.member.roles.cache.keys()]);
  const msg = beginMessage(ctx, r);
  if (r.kind === 'needs-ack')
    msg.embeds = [
      EmbedBuilder.from(ctx.init.renderProvisioned('rules', i.guildId).embeds[0]!).setFooter({
        text: 'Step 1 of 2 — read and acknowledge the rules',
      }),
    ];
  return i.reply({ ...msg, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

export async function acknowledgeRules(ctx: AppContext, i: ButtonInteraction<'cached'>) {
  ctx.verification.acknowledgeRules(i.guildId, i.user.id);
  const r = ctx.verification.issue(i.guildId, i.user.id, 'visual');
  return i.update(beginMessage(ctx, r));
}

export async function pickVisual(
  ctx: AppContext,
  i: ButtonInteraction<'cached'>,
  challengeId: string,
  option: number,
) {
  await i.deferUpdate();
  const res = await ctx.verification.submit(
    i.guildId,
    i.user.id,
    challengeId,
    String(option),
    i.user.createdTimestamp,
  );
  return finish(ctx, i, res);
}

export async function openTextChallenge(ctx: AppContext, i: ButtonInteraction<'cached'>, previousId: string) {
  // Switching to text invalidates the visual challenge and issues a fresh text one.
  void previousId;
  const r = ctx.verification.issue(i.guildId, i.user.id, 'text');
  if (r.kind !== 'challenge') return i.update(beginMessage(ctx, r));
  const modal = new ModalBuilder()
    .setCustomId(CID.verifyModal(r.id))
    .setTitle('Verification')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('answer')
          .setLabel(r.challenge.prompt.replace(/[*“”]/g, '').slice(0, 45))
          .setPlaceholder(r.challenge.prompt.replace(/[*]/g, '').slice(0, 100))
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(40),
      ),
    );
  return i.showModal(modal);
}

export async function submitTextChallenge(
  ctx: AppContext,
  i: ModalSubmitInteraction<'cached'>,
  challengeId: string,
) {
  const answer = i.fields.getTextInputValue('answer');
  await defer(i);
  const res = await ctx.verification.submit(
    i.guildId,
    i.user.id,
    challengeId,
    answer,
    i.user.createdTimestamp,
  );
  return finish(ctx, i, res);
}

async function finish(
  ctx: AppContext,
  i: ButtonInteraction<'cached'> | ModalSubmitInteraction<'cached'>,
  res: SubmitResult,
) {
  const respond = (payload: {
    embeds: EmbedBuilder[];
    components: MessageActionRowComponentBuilder[] | ActionRowBuilder<MessageActionRowComponentBuilder>[];
  }) => {
    const body = {
      embeds: payload.embeds,
      components: payload.components as ActionRowBuilder<MessageActionRowComponentBuilder>[],
      allowedMentions: { parse: [] as [] },
    };
    return i.editReply(body);
  };
  switch (res.kind) {
    case 'verified': {
      await logTo(
        ctx,
        i.guildId,
        'verification-logs',
        ok(
          ctx,
          'Member verified',
          `${emoji.prefix('verification', i.guildId)}<@${i.user.id}> (\`${i.user.id}\`) · account created ${relTime(i.user.createdTimestamp)}`,
        ),
      );
      const menu = ctx.init.renderProvisioned('roles-menu', i.guildId);
      return respond({
        embeds: [
          ok(
            ctx,
            '◈ Verified',
            `${emoji.prefix('verification', i.guildId)}Welcome to The Next Epoch. You now have access to the community.\n\nOptionally choose interest and notification roles below — entirely optional, and you can change them any time in the roles channel.${
              featureEnabled(ctx.db, i.guildId, 'community') &&
              ctx.db.get('SELECT 1 FROM onboarding_paths WHERE guild_id = ? LIMIT 1', [i.guildId])
                ? '\n\nTry `/start-here paths` to find a discussion, a resource, and a way to take part.'
                : ''
            }`,
          ),
        ],
        components: menu.components as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>[],
      });
    }
    case 'review':
      await logTo(
        ctx,
        i.guildId,
        'verification-logs',
        warn(
          ctx,
          'Verification needs review',
          `${emoji.prefix('warning', i.guildId)}<@${i.user.id}> (\`${i.user.id}\`): ${res.reason}\nUse \`/verification approve\` or \`/verification deny\`.`,
        ),
      );
      return respond({
        embeds: [
          ok(ctx, 'Submitted for review', 'Thanks! A staff member will review your verification shortly.'),
        ],
        components: [],
      });
    case 'wrong': {
      const next = ctx.verification.issue(i.guildId, i.user.id, 'visual');
      const msg = beginMessage(ctx, next);
      msg.embeds.unshift(
        warn(
          ctx,
          'Not quite',
          `${emoji.prefix('warning', i.guildId)}That was not correct. ${res.attemptsLeft} attempt(s) left.`,
        ),
      );
      return respond(msg);
    }
    case 'locked':
      await logTo(
        ctx,
        i.guildId,
        'verification-logs',
        warn(ctx, 'Verification locked', `<@${i.user.id}> must wait until ${relTime(res.until)}.`),
      );
      return respond({
        embeds: [
          warn(
            ctx,
            'Please wait',
            `${emoji.prefix('warning', i.guildId)}Too many attempts or the account is too new. You can try again ${relTime(res.until)}.`,
          ),
        ],
        components: [],
      });
    case 'expired': {
      const msg = beginMessage(ctx, ctx.verification.issue(i.guildId, i.user.id, 'visual'));
      msg.embeds.unshift(warn(ctx, 'Challenge expired', 'Here is a new one.'));
      return respond(msg);
    }
    case 'invalid':
      return respond({
        embeds: [
          warn(ctx, 'This challenge is no longer valid', 'Press **Begin Verification** to start again.'),
        ],
        components: [],
      });
  }
}
