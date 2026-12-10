import {
  ChannelType,
  MessageType,
  PermissionFlagsBits as P,
  type Guild,
  type GuildMember,
  type Message,
} from 'discord.js';
import { randomInt } from 'node:crypto';
import type { AppContext } from '../context.js';
import { ICEBREAKERS, TOPIC_OF_INTEREST } from './icebreakers.js';

const interestTopics = [
  ['interest-longevity-enthusiast', 'longevity research'],
  ['interest-space-enthusiast', 'space exploration'],
  ['interest-robotics-enthusiast', 'robotics'],
  ['interest-developer', 'building software'],
  ['interest-researcher', 'scientific research'],
  ['interest-singularitarian', 'the singularity'],
  ['interest-transhumanist', 'transhumanism'],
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
    /^((What|Which|How|Is there|Are there|If|Would|When|Who)\b)/.test(value)
    ? value
    : null;
}

const recent = new Map<string, number[]>();
const RECENT = 60;

/**
 * An optional icebreaker from the curated bank (150+ questions), chosen at random. A member who
 * already holds a public interest role gets a question on that topic; nobody gets a question that
 * was used in the last 60 welcomes in the same server.
 */
export function welcomeQuestion(
  guildId: string,
  topics: readonly string[],
  random: (n: number) => number = (n) => randomInt(n),
): string {
  const wanted = new Set(topics.map((t) => TOPIC_OF_INTEREST[t]).filter(Boolean));
  const all = ICEBREAKERS.map((q, i) => ({ ...q, i }));
  const topical = wanted.size ? all.filter((q) => wanted.has(q.topic)) : [];
  const used = recent.get(guildId) ?? [];
  const pool = (topical.length ? topical : all).filter((q) => !used.includes(q.i));
  const pick = (pool.length ? pool : all)[random(pool.length || all.length)]!;
  recent.set(guildId, [...used, pick.i].slice(-RECENT));
  return pick.text;
}

/** The greeting: who is speaking first (an automated welcomer), then the welcome, then an optional question. */
export function welcomeText(mention: string, question: string): string {
  return [
    '**EPOCH welcome bot** · I’m this server’s automated greeter, not a person, so there’s no need to reply to me.',
    `Welcome to The Next Epoch, ${mention}! Glad you’re here. Say hi to everyone whenever you’re ready.`,
    `-# Optional icebreaker, only if you feel like it: ${question}`,
  ].join('\n');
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
  const question = welcomeQuestion(guildId, knownTopics(ctx, member, guildId));
  const channel = welcomeChannel(guild);
  if (!channel || channel.id !== channelId || !active() || !guild.members.cache.has(message.author.id))
    return;
  try {
    await channel.send({
      content: welcomeText(`<@${message.author.id}>`, question),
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
