import {
  ChannelType,
  Collection,
  OverwriteType,
  PermissionFlagsBits as P,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import type { AppContext } from '../../src/context.js';
import {
  handleStaffApplicationDm,
  normalizeAnswer,
  privateOverwrites,
  QUESTIONS,
  startStaffApplication,
  staffApplicationsCommand,
} from '../../src/commands/staffApplications.js';

const gid = '100000000000000001';
const owner = '100000000000000002';
const reviewer = '100000000000000003';
const bot = '100000000000000004';
const reviewId = '100000000000000005';
const cofounder = '100000000000000006';
const roles: Record<string, string> = {
  founder: 'founder-role',
  'co-founder': cofounder,
  'co-founder-trial': 'trial-role',
};
const allow = new Set([owner, reviewer, bot]);
const denyAll = { id: gid, type: OverwriteType.Role, allow: 0n, deny: P.ViewChannel };
const allowReviewer = { id: reviewer, type: OverwriteType.Member, allow: P.ViewChannel, deny: 0n };

describe('private staff applications', () => {
  it('requires the everyone view denial and rejects any other viewers', () => {
    expect(privateOverwrites(gid, allow, [denyAll, allowReviewer])).toBe(true);
    expect(privateOverwrites(gid, allow, [allowReviewer])).toBe(false);
    expect(privateOverwrites(gid, allow, [denyAll, { ...allowReviewer, type: OverwriteType.Role }])).toBe(
      false,
    );
    expect(privateOverwrites(gid, allow, [denyAll, { ...allowReviewer, id: 'outsider' }])).toBe(false);
  });
  it('allows founder roles as viewers, but no other role', () => {
    const role = { ...allowReviewer, id: cofounder, type: OverwriteType.Role };
    expect(privateOverwrites(gid, allow, [denyAll, role], new Set([cofounder]))).toBe(true);
    expect(privateOverwrites(gid, allow, [denyAll, { ...role, id: 'mods' }], new Set([cofounder]))).toBe(
      false,
    );
    // The founder list is for roles; it never admits a member.
    expect(
      privateOverwrites(gid, allow, [denyAll, { ...role, type: OverwriteType.Member }], new Set([cofounder])),
    ).toBe(false);
  });
  it('still accepts applications once co-founders can see the review channel', async () => {
    const f = fixture('100000000000000111');
    f.extra.push({ ...allowReviewer, id: cofounder, type: OverwriteType.Role });
    await f.open();
    expect(f.userSend).toHaveBeenCalledTimes(1);
    const g = fixture('100000000000000112');
    g.extra.push({ ...allowReviewer, id: '100000000000000099', type: OverwriteType.Role });
    await g.open();
    expect(g.userSend).not.toHaveBeenCalled();
  });
  it.each([
    [false, true, ['founder-role', cofounder]],
    [true, true, ['founder-role', cofounder, 'trial-role']],
    [true, false, []],
  ])('grants founders read access only (trial %s, private %s)', async (trial, isPrivate, expected) => {
    const f = fixture('100000000000000113');
    const edit = vi.fn((_id: string, _perms: unknown, _o: unknown) => Promise.resolve({}));
    const channel = {
      id: reviewId,
      type: ChannelType.GuildText,
      permissionOverwrites: { edit, cache: new Map([[gid, { deny: { has: () => isPrivate } }]]) },
    };
    const editReply = vi.fn();
    await staffApplicationsCommand.execute(
      f.ctx,
      {
        user: { id: owner },
        deferred: true,
        guild: {
          ...f.guild,
          channels: { fetch: () => Promise.resolve(channel) },
          roles: { fetch: (id: string) => Promise.resolve({ id }) },
        },
        deferReply: vi.fn(),
        editReply,
        options: {
          getSubcommand: () => 'access',
          getChannel: () => ({ id: reviewId }),
          getBoolean: () => trial,
        },
      } as unknown as ChatInputCommandInteraction<'cached'>,
      {} as never,
    );
    expect(edit.mock.calls.map((c) => c[0])).toEqual(expected);
    for (const c of edit.mock.calls) expect(c[1]).toEqual({ ViewChannel: true, ReadMessageHistory: true });
    expect(editReply).toHaveBeenCalledTimes(1);
  });
  it('validates the role and limits answers', () => {
    expect(normalizeAnswer(0, ' moderator ')).toBe('Moderator');
    expect(normalizeAnswer(0, 'founder')).toBe('Co-founder');
    expect(normalizeAnswer(0, '**Either**.')).toBe('Either');
    expect(normalizeAnswer(0, 'either is fine')).toBe('Either');
    expect(normalizeAnswer(0, 'co founder')).toBe('Co-founder');
    expect(normalizeAnswer(0, 'admin')).toBeNull();
    expect(normalizeAnswer(1, 'x'.repeat(801))).toBeNull();
    expect(normalizeAnswer(2, '   ')).toBeNull();
  });
  it('asks five questions and sends only after the exact confirmation reply', async () => {
    const f = fixture('100000000000000101');
    await f.open();
    expect(f.userSend.mock.calls[0]?.[0].content).toContain('Question 1');
    let lastId = 'first';
    for (const body of [
      'Founder',
      'Build constructive discussions.',
      'I ran a community.',
      'Weekends.',
      'Separate and de-escalate. @everyone',
    ]) {
      await f.message(body, lastId);
      lastId = `question-${f.dmSend.mock.calls.length}`;
    }
    expect(f.reviewSend).not.toHaveBeenCalled();
    expect(f.dmSend.mock.calls.at(-1)?.[0].content).toContain('SUBMIT');
    await f.message('SUBMIT', lastId);
    expect(f.reviewSend).toHaveBeenCalledTimes(1);
    const x = f.reviewSend.mock.calls[0]![0];
    expect(x.allowedMentions).toEqual({ parse: [], repliedUser: false });
    expect(x.embeds[0]!.data.fields).toHaveLength(QUESTIONS.length);
    expect(x.embeds[0]!.data.fields[4]!.value).not.toContain('@everyone');
    expect(f.dmSend.mock.calls.at(-1)?.[0].content).toContain('Application sent');
    await f.message('SUBMIT', lastId);
    expect(f.reviewSend).toHaveBeenCalledTimes(1);
  });
  it('accepts answers typed as normal messages, without Discord’s Reply', async () => {
    const f = fixture('100000000000000107');
    await f.open();
    await f.message('Either', null);
    expect(f.dmSend.mock.calls.at(-1)?.[0].content).toContain('Question 2');
    for (const body of ['Reasons', 'Experience', 'Weekends', 'De-escalate']) await f.message(body, null);
    const last = f.dmSend.mock.calls.at(-1)![0];
    expect(last.content).toContain('SUBMIT');
    // The applicant sees exactly what will be sent before confirming.
    expect(last.embeds?.[0]?.data.fields.map((x) => x.value)).toEqual([
      'Either',
      'Reasons',
      'Experience',
      'Weekends',
      'De-escalate',
    ]);
    expect(f.reviewSend).not.toHaveBeenCalled();
    await f.message('submit', null);
    expect(f.reviewSend).toHaveBeenCalledTimes(1);
  });
  it('repeats the current question for a reply to some other message instead of recording it', async () => {
    const f = fixture('100000000000000108');
    await f.open();
    await f.message('Founder', 'wrong-message');
    expect(f.dmSend).toHaveBeenCalledTimes(1);
    expect(f.dmSend.mock.calls[0]![0].content).toContain('Question 1');
    await f.message('Founder', null);
    expect(f.dmSend.mock.calls.at(-1)?.[0].content).toContain('Question 2');
  });
  it('sends the current question again when Apply is clicked twice, keeping earlier answers', async () => {
    const f = fixture('100000000000000109');
    await f.open();
    await f.message('Either', null);
    await f.open();
    expect(f.userSend).toHaveBeenCalledTimes(2);
    expect(f.userSend.mock.calls[1]![0].content).toContain('Question 2');
    await f.message('Reasons', null);
    expect(f.dmSend.mock.calls.at(-1)?.[0].content).toContain('Question 3');
  });
  it('says so when the application was lost to a restart, once, and ignores unrelated DMs', async () => {
    const f = fixture('100000000000000110');
    f.history.push({ author: { id: bot }, content: 'Welcome to the server!' });
    await f.message('hello', null);
    expect(f.dmSend).not.toHaveBeenCalled();
    f.history.unshift({ author: { id: bot }, content: `**Question 1 of 5**\n${QUESTIONS[0][1]}` });
    await f.message('Either', null);
    expect(f.dmSend).toHaveBeenCalledTimes(1);
    const notice = f.dmSend.mock.calls[0]![0].content;
    expect(notice).toContain('Apply for staff');
    f.history.unshift({ author: { id: bot }, content: notice });
    await f.message('Either', null);
    expect(f.dmSend).toHaveBeenCalledTimes(1);
  });
  it('can cancel a private draft without sending', async () => {
    const f = fixture('100000000000000102');
    await f.open();
    await f.message('CANCEL', 'first');
    expect(f.reviewSend).not.toHaveBeenCalled();
    expect(f.dmSend.mock.calls.at(-1)?.[0].content).toContain('Draft discarded');
  });
  it('refuses to send if channel privacy changes after the applicant starts', async () => {
    const f = fixture('100000000000000103');
    await f.open();
    let lastId = 'first';
    for (const body of ['Either', 'Reasons', 'Experience', 'Weekends', 'De-escalate']) {
      await f.message(body, lastId);
      lastId = `question-${f.dmSend.mock.calls.length}`;
    }
    f.openReviewToEveryone();
    await f.message('SUBMIT', lastId);
    expect(f.reviewSend).not.toHaveBeenCalled();
    expect(f.dmSend.mock.calls.at(-1)?.[0].content).toContain('wasn’t sent');
  });
  it('keeps DM failure private and does not create a submission', async () => {
    const f = fixture('100000000000000104');
    f.userSend.mockRejectedValueOnce(new Error('DMs closed'));
    await f.open();
    expect(f.interaction.editReply).toHaveBeenCalledWith(expect.stringContaining('couldn’t DM'));
    expect(f.reviewSend).not.toHaveBeenCalled();
  });
  it('posts the embed without pings and notifies everyone once in its reply', async () => {
    const f = fixture('100000000000000105');
    const reply = vi.fn((_payload: { content: string; allowedMentions: unknown }) =>
      Promise.resolve({ url: 'ping' }),
    );
    const send = vi.fn((_payload: { components: { toJSON: () => unknown }[]; allowedMentions: unknown }) =>
      Promise.resolve({ url: 'panel', reply }),
    );
    const channel = { id: 'announcements', permissionsFor: () => ({ has: () => true }), send };
    const i = {
      id: '100000000000000106',
      user: { id: owner },
      guild: f.guild,
      deferReply: vi.fn(),
      editReply: vi.fn(),
      options: {
        getSubcommand: () => 'announce',
        getChannel: (key: string) => (key === 'channel' ? channel : { id: reviewId }),
        getUser: () => ({ id: reviewer, bot: false }),
        getBoolean: () => true,
      },
    };
    await staffApplicationsCommand.execute(
      f.ctx,
      i as unknown as ChatInputCommandInteraction<'cached'>,
      {} as never,
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].allowedMentions).toEqual({ parse: [], repliedUser: false });
    expect(JSON.stringify(send.mock.calls[0]?.[0].components)).toContain('Apply for staff');
    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply.mock.calls[0]?.[0].content).toMatch(/^@everyone /);
    expect(reply.mock.calls[0]?.[0].allowedMentions).toEqual({ parse: ['everyone'], repliedUser: false });
  });
});

function fixture(uid: string) {
  let visible = false;
  /** Extra overwrites on the review channel. */
  const extra: (typeof allowReviewer)[] = [];
  // Shape of the Discord objects is intentionally reduced to exactly what the handlers use.
  const reviewSend = vi.fn(
    (_payload: { embeds: { data: { fields: { value: string }[] } }[]; allowedMentions: unknown }) =>
      Promise.resolve({ id: 'received' }),
  );
  const userSend = vi.fn((_payload: { content: string }) =>
    Promise.resolve({ id: 'first', channelId: 'dm' }),
  );
  const dmSend = vi.fn(
    (_payload: { content: string; embeds?: { data: { fields: { value: string }[] } }[] }) =>
      Promise.resolve({ id: `question-${dmSend.mock.calls.length}` }),
  );
  /** Earlier messages in the DM, newest first, as Discord returns them. */
  const history: { author: { id: string }; content: string }[] = [];
  const review = {
    type: ChannelType.GuildText,
    guildId: gid,
    permissionsFor: () => ({ has: () => true }),
    permissionOverwrites: {
      cache: {
        map: (fn: (o: unknown) => unknown) =>
          [...(visible ? [] : [denyAll]), allowReviewer, ...extra].map((o) =>
            fn({ ...o, allow: { bitfield: o.allow }, deny: { bitfield: o.deny } }),
          ),
      },
    },
    send: reviewSend,
  };
  const guild = {
    id: gid,
    name: 'Fixture',
    ownerId: owner,
    channels: { fetch: vi.fn(() => Promise.resolve(review)) },
    members: { me: { id: bot }, fetch: vi.fn(() => Promise.resolve({ user: { bot: false } })) },
  };
  const ctx = {
    cfg: { branding: { serverName: 'Fixture', colors: { cyan: 123, danger: 1 } } },
    client: { user: { id: bot }, guilds: { cache: new Map([[gid, guild]]) } },
    store: { roleId: (_guild: string, key: string) => roles[key] },
    limiter: { hit: () => ({ ok: true }) },
  } as unknown as AppContext;
  const interaction = {
    user: { id: uid, send: userSend },
    guild,
    guildId: gid,
    message: { author: { id: bot } },
    deferReply: vi.fn(),
    editReply: vi.fn(),
  };
  const open = () =>
    startStaffApplication(ctx, interaction as unknown as ButtonInteraction<'cached'>, {
      ns: 'staffapply',
      action: 'open',
      args: [reviewId, reviewer, owner],
    });
  const message = (content: string, ref: string | null) =>
    handleStaffApplicationDm(ctx, {
      id: '100000000000000331',
      inGuild: () => false,
      author: { id: uid, bot: false },
      channelId: 'dm',
      reference: ref && { messageId: ref },
      content,
      attachments: { size: 0 },
      channel: {
        isSendable: () => true,
        send: dmSend,
        messages: {
          fetch: () => Promise.resolve(new Collection(history.map((x, n) => [String(n), x] as const))),
        },
      },
    } as unknown as Message);
  return {
    ctx,
    guild,
    review,
    open,
    message,
    dmSend,
    extra,
    history,
    userSend,
    reviewSend,
    interaction,
    openReviewToEveryone: () => {
      visible = true;
    },
  };
}
