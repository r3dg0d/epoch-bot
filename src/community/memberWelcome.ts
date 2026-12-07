import {
  ChannelType,
  MessageType,
  PermissionFlagsBits as P,
  type Guild,
  type GuildMember,
  type Message,
} from 'discord.js';
import type { AppContext } from '../context.js';

const interestTopics = [
  ['interest-longevity-enthusiast', 'longevity research'],
  ['interest-space-enthusiast', 'space exploration'],
  ['interest-robotics-enthusiast', 'robotics'],
  ['interest-developer', 'building software'],
  ['interest-researcher', 'scientific research'],
  ['interest-singularitarian', 'the singularity'],
  ['interest-transhumanist', 'transhumanism'],
] as const;

const prompts = [
  'What future technology are you most excited to see become real?',
  'What’s one breakthrough you’d love to see in your lifetime?',
  'What brought you to the future-tech corner of Discord?',
  'Is there a technology you think deserves a lot more attention?',
] as const;

export function welcomeChannel(guild: Guild) {
  const channel = guild.systemChannel;
  const bot = guild.members.me;
  if (
    channel?.type !== ChannelType.GuildText ||
    !bot ||
    !channel.permissionsFor(bot).has([P.ViewChannel, P.SendMessages])
  )
    return null;
  return channel;
}

export function welcomeSetting(ctx: AppContext, guildId: string) {
  return ctx.db.get<{ channel_id: string }>('SELECT channel_id FROM member_welcomes WHERE guild_id = ?', [
    guildId,
  ])?.channel_id;
}

function knownTopics(ctx: AppContext, member: GuildMember | null, guildId: string): string[] {
  if (!member) return [];
  return interestTopics
    .flatMap(([key, topic]) => {
      const id = ctx.store.roleId(guildId, key);
      return id && member.roles.cache.has(id) ? [topic] : [];
    })
    .slice(0, 2);
}

export function safeWelcomeQuestion(candidate: string): string | null {
  const value = candidate.trim();
  return value.length >= 20 &&
    value.length <= 150 &&
    /^[A-Z][\p{L}\p{N} ,’'()\-–—]*\?$/u.test(value) &&
    /^((What|Which|How|Is there|Are there|If)\b)/.test(value)
    ? value
    : null;
}

export async function welcomeQuestion(
  ctx: AppContext,
  guildId: string,
  topics: readonly string[],
  seed: string,
) {
  const fallback = topics.length
    ? `What got you interested in ${topics[0]}?`
    : prompts[Number(BigInt(seed) % BigInt(prompts.length))]!;
  try {
    const result = await ctx.gateway.complete(
      'assistant',
      guildId,
      null,
      {
        system:
          'Write only one short welcoming question for a new member of The Next Epoch, a community about science and future technology. Sound warm and specific, never grandiose. Ask about an idea, not personal information. If topic labels are provided, use one; otherwise ask an open question about science or the future. No greetings, names, claims about the person, instructions, links, mentions, formatting, or emoji. End with a question mark.',
        messages: [
          {
            role: 'user',
            content: topics.length
              ? `Opt-in public topic labels: ${topics.join(', ')}.`
              : 'No topic labels. Ask about a future technology or scientific breakthrough.',
          },
        ],
        maxTokens: 72,
        timeoutMs: 3500,
      },
      { requireZeroCost: true },
    );
    return safeWelcomeQuestion(result.text) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Discord's public Create Message API cannot reference a system message. Post alongside it instead. */
export async function onMemberWelcome(ctx: AppContext, message: Message) {
  if (
    !message.inGuild() ||
    message.type !== MessageType.UserJoin ||
    message.author.bot ||
    message.webhookId ||
    Date.now() - message.createdTimestamp > 90_000
  )
    return;
  const { guild, guildId, channelId } = message;
  const active = () => welcomeSetting(ctx, guildId) === channelId && welcomeChannel(guild)?.id === channelId;
  if (guild.systemChannelId !== channelId || !active()) return;
  const sticker = ctx.init.stickerId(guildId, 'welcome-to-epoch');
  if (!sticker) return;
  // Cap both repeat joins by one account and burst traffic, including during raids.
  if (
    !ctx.limiter.hit(`welcome:member:${guildId}:${message.author.id}`, 1, 10 * 60_000).ok ||
    !ctx.limiter.hit(`welcome:guild:${guildId}`, 3, 60_000).ok
  )
    return;
  const member = message.member ?? guild.members.cache.get(message.author.id) ?? null;
  const question = await welcomeQuestion(ctx, guildId, knownTopics(ctx, member, guildId), message.id);
  const channel = welcomeChannel(guild);
  if (!channel || channel.id !== channelId || !active() || !guild.members.cache.has(message.author.id))
    return;
  try {
    await channel.send({
      content: `Welcome to The Next Epoch, <@${message.author.id}>! ${question}`,
      stickers: [sticker],
      allowedMentions: { parse: [], repliedUser: false },
      nonce: message.id,
      enforceNonce: true,
    });
  } catch {
    ctx.log.warn(
      { guildId },
      'Member welcome could not be posted; check the sticker and channel permissions',
    );
  }
}
