import { ChannelType, MessageType, type Message } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { onMemberWelcome, safeWelcomeQuestion } from '../src/community/memberWelcome.js';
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
  it('posts one sticker and tailored no-ping message and sends only topic labels to SI', async () => {
    const f = fixture();
    await onMemberWelcome(f.ctx, f.msg);
    await onMemberWelcome(f.ctx, f.msg);
    expect(f.complete).toHaveBeenCalledOnce();
    expect(f.complete).toHaveBeenCalledWith(
      'assistant',
      'epoch',
      null,
      expect.objectContaining({
        messages: [{ role: 'user', content: 'Opt-in public topic labels: robotics.' }],
      }),
      { requireZeroCost: true },
    );
    expect(f.send).toHaveBeenCalledExactlyOnceWith({
      content:
        'Welcome to The Next Epoch, <@new-member>! What robotics project would you most like to see built?',
      stickers: ['sticker'],
      allowedMentions: { parse: [], repliedUser: false },
      nonce: f.data.id,
      enforceNonce: true,
    });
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

  it('does not post without the exact configured sticker or after being disabled mid-generation', async () => {
    const noSticker = fixture();
    noSticker.stickerId.mockReturnValueOnce('');
    await onMemberWelcome(noSticker.ctx, noSticker.msg);
    expect(noSticker.complete).not.toHaveBeenCalled();
    const paused = fixture();
    paused.complete.mockImplementationOnce(() => {
      paused.setting.mockReturnValue(undefined);
      return Promise.resolve({ text: 'What new technology are you most excited about?' });
    });
    await onMemberWelcome(paused.ctx, paused.msg);
    expect(paused.send).not.toHaveBeenCalled();
  });

  it('falls back without inventing personal interests when SI is unreachable', async () => {
    const f = fixture();
    f.guild.members.cache.set('new-member', { roles: { cache: new Set() } });
    f.complete.mockRejectedValueOnce(new Error('Unavailable'));
    await onMemberWelcome(f.ctx, f.msg);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.send.mock.calls[0]?.[0].content).toMatch(
      /^Welcome to The Next Epoch, <@new-member>! (What|Is there)/,
    );
    expect(JSON.stringify(f.complete.mock.calls)).not.toMatch(/new-member|robotics/);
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
