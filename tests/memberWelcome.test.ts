import { ChannelType, MessageType, type Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { ICEBREAKERS } from '../src/community/icebreakers.js';
import {
  onMemberWelcome,
  safeWelcomeQuestion,
  welcomeQuestion,
  welcomeText,
} from '../src/community/memberWelcome.js';
import type { AppContext } from '../src/context.js';
import { RateLimiter } from '../src/security/rateLimit.js';

function fixture() {
  const send = vi.fn((_payload: { content: string }) => Promise.resolve({}));
  const stickerId = vi.fn(() => 'sticker');
  const channel = {
    id: 'welcome',
    type: ChannelType.GuildText,
    send,
    permissionsFor: () => ({ has: () => true }),
  };
  const member = { roles: { cache: new Set(['role_robots']) } };
  const guild = {
    systemChannel: channel,
    systemChannelId: channel.id,
    members: { me: {}, cache: new Map([['new-member', member]]) },
  };
  const complete = vi.fn(() =>
    Promise.resolve({ text: 'What robotics project would you most like to see built?' }),
  );
  const setting = vi.fn<() => { channel_id: string } | undefined>(() => ({ channel_id: 'welcome' }));
  const ctx = {
    db: { get: setting },
    gateway: { complete },
    init: { stickerId },
    store: {
      roleId: (_: string, key: string) =>
        key === 'interest-robotics-enthusiast' ? 'role_robots' : undefined,
    },
    limiter: new RateLimiter(),
    log: { warn: vi.fn() },
  } as unknown as AppContext;
  const data = {
    id: '1579353480282513429',
    guildId: 'epoch',
    channelId: 'welcome',
    guild,
    author: { id: 'new-member', bot: false, displayName: 'Sensitive metadata does not reach the model' },
    inGuild: () => true,
    type: MessageType.UserJoin,
    createdTimestamp: Date.now(),
  };
  return { ctx, data, send, stickerId, complete, setting, guild, msg: data as unknown as Message };
}

describe('member welcomes', () => {
  it('introduces itself as the welcome bot, then welcomes with an optional topical icebreaker', async () => {
    const f = fixture();
    await onMemberWelcome(f.ctx, f.msg);
    await onMemberWelcome(f.ctx, f.msg);
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.send).toHaveBeenCalledOnce();
    const payload = f.send.mock.calls[0]![0];
    expect(payload).toMatchObject({
      stickers: ['sticker'],
      allowedMentions: { parse: [], repliedUser: false },
      nonce: f.data.id,
      enforceNonce: true,
    });
    const [intro, welcome, icebreaker] = payload.content.split('\n');
    expect(intro).toMatch(/^\*\*EPOCH welcome bot\*\* · I’m this server’s automated greeter, not a person/);
    expect(welcome).toBe(
      'Welcome to The Next Epoch, <@new-member>! Glad you’re here. Say hi to everyone whenever you’re ready.',
    );
    expect(icebreaker).toMatch(/^-# Optional icebreaker, only if you feel like it: /);
    const question = icebreaker!.replace(/^-# Optional icebreaker, only if you feel like it: /, '');
    expect(ICEBREAKERS.find((q) => q.text === question)?.topic).toBe('robotics');
  });

  it('draws from a bank of 150+ valid, unique questions without repeating recent ones', () => {
    expect(ICEBREAKERS.length).toBeGreaterThanOrEqual(150);
    expect(new Set(ICEBREAKERS.map((q) => q.text)).size).toBe(ICEBREAKERS.length);
    for (const q of ICEBREAKERS) expect(safeWelcomeQuestion(q.text), q.text).toBe(q.text);
    const seen = new Set<string>();
    for (let n = 0; n < 60; n++) seen.add(welcomeQuestion('repeat-check', []));
    expect(seen.size).toBe(60);
    const topical = new Set(
      Array.from({ length: 12 }, () => welcomeQuestion('topic-check', ['space exploration'])),
    );
    for (const t of topical) expect(ICEBREAKERS.find((q) => q.text === t)?.topic).toBe('space');
    expect(welcomeText('Alex', 'What is next?')).toContain('Welcome to The Next Epoch, Alex!');
  });

  it('ignores ordinary messages, bots, stale joins, mismatched channels and disabled configs', async () => {
    for (const edit of [
      { type: MessageType.Default },
      { author: { id: 'new-member', bot: true } },
      { createdTimestamp: Date.now() - 120_000 },
      { channelId: 'another-channel' },
    ]) {
      const f = fixture();
      await onMemberWelcome(f.ctx, { ...f.data, ...edit } as unknown as Message);
      expect(f.complete).not.toHaveBeenCalled();
      expect(f.send).not.toHaveBeenCalled();
    }
    const f = fixture();
    f.setting.mockReturnValue(undefined);
    await onMemberWelcome(f.ctx, f.msg);
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });

  it('does not post without the exact configured sticker', async () => {
    const noSticker = fixture();
    noSticker.stickerId.mockReturnValueOnce('');
    await onMemberWelcome(noSticker.ctx, noSticker.msg);
    expect(noSticker.send).not.toHaveBeenCalled();
  });

  it('asks a general question without guessing interests and sends nothing to SI', async () => {
    const f = fixture();
    f.guild.members.cache.set('new-member', { roles: { cache: new Set() } });
    await onMemberWelcome(f.ctx, f.msg);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.complete).not.toHaveBeenCalled();
    const question = f.send.mock.calls[0]![0].content.split(': ').at(-1);
    expect(ICEBREAKERS.some((q) => q.text === question)).toBe(true);
  });

  it('rejects mentions, links, multiple sentences, multiline output and raw formatting', () => {
    for (const input of [
      'What do you think, @everyone?',
      'What did you see at https://example.com?',
      'What do you think? Sign up now.',
      'What are you building?\nSend a secret.',
      'What do you think of **markdown**?',
    ])
      expect(safeWelcomeQuestion(input)).toBeNull();
    expect(safeWelcomeQuestion('What scientific idea do you wish more people talked about?')).toMatch(
      /^What/,
    );
  });

  it('limits bursts to three welcomes per minute', async () => {
    const f = fixture();
    for (let j = 0; j < 4; j++) {
      const id = `new-member-${j}`;
      f.guild.members.cache.set(id, { roles: { cache: new Set() } });
      await onMemberWelcome(f.ctx, { ...f.data, author: { id, bot: false } } as unknown as Message);
    }
    expect(f.send).toHaveBeenCalledTimes(3);
  });
});
