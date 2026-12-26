import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  Collection,
  MessageFlags,
  type Client,
  type ModalSubmitInteraction,
  type APIApplicationCommandOption,
} from 'discord.js';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { AppContext } from '../../src/context.js';
import { Look } from '../../src/community/render.js';
import { registerEvents } from '../../src/events/handlers.js';
import { WorkDrain } from '../../src/services/drain.js';
import { nullLogger } from '../../src/services/logger.js';
import { commandPayload } from '../../src/commands/index.js';

// Includes /horizon, which is withheld from Discord until the first teaser.
const AFTER_TEASER = Date.UTC(2027, 0, 2);
import { handleModal } from '../../src/components/router.js';
import { EngagementService } from '../../src/engagement/service.js';
import { parseCustomId } from '../../src/components/ids.js';
import { embedSize, LIMITS } from '../../src/services/embeds.js';
import {
  guideMessage,
  roleMenuMessage,
  rulesMessage,
  verificationPanel,
  welcomeMessage,
} from '../../src/templates/messages.js';
import { DEFAULT_RULES } from '../../src/templates/content.js';
import { requiredLevel } from '../../src/security/authz.js';
import { testConfig, testEnv } from '../helpers/env.js';
import type { EmbedBuilder, ActionRowBuilder } from 'discord.js';

// Validates command definitions against Discord's documented limits — no Discord connection.

describe('slash command definitions', () => {
  const cmds = commandPayload(AFTER_TEASER).filter((c) => 'description' in c);
  it('registers each right-click command once and stays within Discord’s five per type', () => {
    const menu = commandPayload(AFTER_TEASER).filter((c) => c.type === ApplicationCommandType.Message);
    expect(menu.map((c) => c.name)).toEqual(['Remind me', 'Check this claim', 'Save to library']);
    const user = commandPayload(AFTER_TEASER).filter((c) => c.type === ApplicationCommandType.User);
    expect(user.map((c) => c.name)).toEqual(['Shared interests']);
    expect(menu.length).toBeLessThanOrEqual(5);
    expect(user.length).toBeLessThanOrEqual(5);
  });
  it('has unique names within Discord limits', () => {
    const names = cmds.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(cmds.length).toBeLessThanOrEqual(100);
    for (const c of cmds) {
      expect(c.name).toMatch(/^[-_\p{L}\p{N}]{1,32}$/u);
      expect(c.description.length).toBeLessThanOrEqual(100);
      expect(JSON.stringify(c).length).toBeLessThan(8000);
    }
  });
  it('options respect Discord constraints', () => {
    const walk = (opts: APIApplicationCommandOption[] | undefined, path: string) => {
      if (!opts) return;
      expect(opts.length, path).toBeLessThanOrEqual(25);
      let seenOptional = false;
      for (const o of opts) {
        expect(o.name, path).toMatch(/^[-_\p{Ll}\p{N}]{1,32}$/u);
        expect(o.description.length, `${path}.${o.name}`).toBeLessThanOrEqual(100);
        if ('choices' in o && o.choices) {
          expect(o.choices.length).toBeLessThanOrEqual(25);
          for (const ch of o.choices) expect(ch.name.length, `${path}.${o.name}`).toBeLessThanOrEqual(100);
        }
        if (
          o.type === ApplicationCommandOptionType.Subcommand ||
          o.type === ApplicationCommandOptionType.SubcommandGroup
        ) {
          walk(o.options, `${path}.${o.name}`);
        } else {
          if (!o.required) seenOptional = true;
          else expect(seenOptional, `${path}.${o.name}: required after optional`).toBe(false);
        }
      }
    };
    for (const c of cmds) walk(c.options, c.name);
  });
  it('privileged commands default to staff-only visibility and have server-side levels', () => {
    for (const name of ['setup', 'warn', 'ban', 'kick', 'lockdown', 'source', 'config', 'verification']) {
      const c = cmds.find((x) => x.name === name)!;
      expect(c.default_member_permissions, name).not.toBeNull();
      expect(requiredLevel(name, 'x'), name).not.toBe('member');
    }
  });
  it('covers every command required by the specification', () => {
    const names = new Set(cmds.map((c) => c.name));
    for (const n of [
      'setup',
      'verify',
      'verification',
      'warn',
      'timeout',
      'untimeout',
      'kick',
      'ban',
      'unban',
      'purge',
      'lock',
      'unlock',
      'slowmode',
      'report',
      'case',
      'history',
      'appeal',
      'lockdown',
      'research',
      'intelligence',
      'source',
      'topic',
      'briefing',
      'ask',
      'explain',
      'summarize',
      'debate',
      'forecast',
      'poll',
      'event',
      'suggest',
      'stats',
      'profile',
      'feedback',
    ]) {
      expect(names.has(n), n).toBe(true);
    }
    const sub = (cmd: string) => (cmds.find((c) => c.name === cmd)!.options ?? []).map((o) => o.name);
    expect(sub('setup')).toEqual(
      expect.arrayContaining(['run', 'preview', 'repair', 'status', 'update', 'backup', 'restore']),
    );
    expect(sub('verification')).toEqual(
      expect.arrayContaining(['status', 'reset', 'approve', 'deny', 'config']),
    );
    expect(sub('intelligence')).toEqual(
      expect.arrayContaining([
        'status',
        'latest',
        'scan',
        'pause',
        'resume',
        'config',
        'budget',
        'sources',
        'history',
        'review',
        'correct',
      ]),
    );
    expect(sub('research')).toEqual(
      expect.arrayContaining([
        'latest',
        'search',
        'analyze',
        'related',
        'digest',
        'subscribe',
        'unsubscribe',
        'sources',
        'config',
      ]),
    );
    expect(sub('source')).toEqual(expect.arrayContaining(['add', 'remove', 'test', 'list']));
    expect(sub('topic')).toEqual(expect.arrayContaining(['add', 'remove', 'configure', 'random']));
    expect(sub('briefing')).toEqual(
      expect.arrayContaining(['daily', 'weekly', 'monthly', 'annual', 'latest', 'preview', 'schedule']),
    );
    // EPOCH 2.0
    expect(sub('research')).toEqual(expect.arrayContaining(['query', 'paper', 'verify', 'related']));
    expect(sub('intel')).toEqual(
      expect.arrayContaining(['topic', 'search', 'timeline', 'compare', 'watchlist', 'trending']),
    );
    expect(sub('source')).toEqual(
      expect.arrayContaining(['list', 'status', 'test', 'add', 'remove', 'enable', 'disable']),
    );
    expect(sub('epoch')).toEqual(
      expect.arrayContaining(['status', 'statistics', 'queue', 'health', 'budget', 'models', 'corrections']),
    );
    expect(sub('lockdown')).toEqual(expect.arrayContaining(['enable', 'disable']));
  });
});

describe('provisioned messages', () => {
  const cfg = testConfig();
  const ctx = {
    guildId: 'g',
    channelId: (k: string) => (k === 'general' ? '123456789012345678' : undefined),
    roleId: () => undefined,
  };
  const payloads = {
    welcome: welcomeMessage(cfg),
    rules: rulesMessage(cfg, DEFAULT_RULES),
    verification: verificationPanel(cfg),
    guide: guideMessage(cfg, ctx),
    roles: roleMenuMessage(cfg),
  };
  it('fit Discord embed limits', () => {
    for (const [name, p] of Object.entries(payloads)) {
      for (const e of (p.embeds ?? []) as EmbedBuilder[]) {
        expect(embedSize(e), name).toBeLessThanOrEqual(LIMITS.total);
        expect(e.data.description?.length ?? 0, name).toBeLessThanOrEqual(LIMITS.description);
      }
    }
  });
  it('use persistent, parseable component IDs and never ping', () => {
    for (const [name, p] of Object.entries(payloads)) {
      expect(p.allowedMentions, name).toEqual({ parse: [] });
      for (const row of (p.components ?? []) as ActionRowBuilder[]) {
        for (const c of row.toJSON().components) {
          if ('custom_id' in c) expect(parseCustomId(c.custom_id), `${name}: ${c.custom_id}`).not.toBeNull();
          // Discord rejects non-emoji characters as component emoji (COMPONENT_INVALID_EMOJI), which
          // once stopped /setup before the verification panel was posted.
          const emoji = 'emoji' in c ? c.emoji : undefined;
          if (emoji?.name && !emoji.id) expect(emoji.name, name).toMatch(/^\p{Extended_Pictographic}/u);
        }
      }
    }
  });
  it('welcome contains the specified copy and buttons', () => {
    const e = (payloads.welcome.embeds as EmbedBuilder[])[0]!.data;
    expect(e.title).toBe('WELCOME TO THE NEXT EPOCH');
    expect(e.description).toContain('The future is not something we wait for. It is something we build.');
    const labels = (payloads.welcome.components as ActionRowBuilder[])[0]!
      .toJSON()
      .components.map((c) => ('label' in c ? c.label : ''));
    expect(labels).toEqual(['◈ Begin Verification', 'Read Community Rules', 'Explore Server Guide']);
  });
});

describe('EPOCH 2.0 subcommand extension', () => {
  it('routes new subcommands to their handler and existing ones to the original command', async () => {
    const { extend } = await import('../../src/commands/epoch2.js');
    const calls: string[] = [];
    const base = {
      data: { name: 'x', description: 'x', options: [{ type: 1, name: 'old', description: 'old' }] },
      execute: () => Promise.resolve(void calls.push('original')),
    } as never;
    const ext = extend(base, [
      [(b) => b.setName('new').setDescription('new'), () => Promise.resolve(void calls.push('new'))],
    ]);
    expect((ext.data.options ?? []).map((o) => o.name)).toEqual(['old', 'new']);
    const fake = (n: string) => ({ options: { getSubcommand: () => n } }) as never;
    await ext.execute({} as never, fake('new'), {} as never);
    await ext.execute({} as never, fake('old'), {} as never);
    expect(calls).toEqual(['new', 'original']);
  });
});

it('acknowledges /epoch help privately before rendering and skips a live member lookup', async () => {
  const emitter = new EventEmitter();
  const work = new WorkDrain();
  const fetch = vi.fn().mockRejectedValue(new Error('Discord member API unavailable'));
  const respond = vi.fn();
  const render = vi.fn((id: string) => new Look(id));
  const i = {
    commandName: 'epoch',
    guildId: 'guild',
    options: { getSubcommand: () => 'help' },
    user: { id: 'member' },
    guild: { id: 'guild', ownerId: 'owner', members: { fetch } },
    member: {
      id: 'member',
      permissions: { bitfield: 0n },
      roles: { cache: new Collection(), highest: { position: 0 } },
    },
    inCachedGuild: () => true,
    isAutocomplete: () => false,
    isChatInputCommand: () => true,
    isRepliable: () => true,
    deferred: false,
    deferReply: vi.fn(() => {
      i.deferred = true;
    }),
    editReply: respond,
    reply: vi.fn(),
  };
  const ctx = {
    limiter: { hit: () => ({ ok: true }) },
    log: nullLogger,
    store: { channelId: () => undefined, roleId: () => undefined },
    settings: { get: () => ({ community: { commands: { restrict: false, cleanupSeconds: 0 } } }) },
    community: { look: render },
  } as unknown as AppContext;
  registerEvents(ctx, emitter as unknown as Client, work);
  emitter.emit('interactionCreate', i);
  await work.stop();
  expect(i.deferReply).toHaveBeenCalledExactlyOnceWith({ flags: MessageFlags.Ephemeral });
  expect(i.deferReply).toHaveBeenCalledBefore(render);
  expect(fetch).not.toHaveBeenCalled();
  expect(i.reply).not.toHaveBeenCalled();
  expect(respond).toHaveBeenCalledTimes(1);
  const payload = respond.mock.calls[0]?.[0] as { embeds: EmbedBuilder[] };
  expect(payload.embeds[0]?.toJSON().title).toBe('◈ EPOCH · HELP');
});

describe('member command acknowledgement', () => {
  function harness(commandName: string, sub: string | null = null) {
    const emitter = new EventEmitter();
    const work = new WorkDrain();
    const fetch = vi.fn().mockRejectedValue(new Error('Discord member API unavailable'));
    const cfg = testConfig();
    const user = {
      id: 'member',
      displayName: 'Member',
      displayAvatarURL: () => 'https://example.com/avatar.png',
    };
    const guild = { id: 'guild', ownerId: 'owner', members: { fetch } };
    const initialReply = vi.fn().mockResolvedValue(undefined);
    const modal = vi.fn().mockResolvedValue(undefined);
    const i = {
      commandName,
      guildId: guild.id,
      channelId: 'commands',
      guild,
      user,
      options: {
        getSubcommand: () => sub,
        getUser: () => null,
        getString: () => null,
        getBoolean: () => null,
      },
      member: {
        id: user.id,
        permissions: { bitfield: 0n },
        roles: { cache: new Collection(), highest: { position: 0 } },
      },
      inCachedGuild: () => true,
      isAutocomplete: () => false,
      isChatInputCommand: () => true,
      isRepliable: () => true,
      reply: initialReply,
      showModal: modal,
    };
    const ctx = {
      cfg,
      limiter: { hit: () => ({ ok: true }) },
      log: nullLogger,
      store: {
        channelId: (guildId: string, key: string) =>
          guildId === guild.id && key === 'bot-commands' ? 'commands' : undefined,
        roleId: () => undefined,
      },
      settings: { get: () => ({ community: { commands: { restrict: true, cleanupSeconds: 0 } } }) },
      engagement: {
        profile: () => ({ messages: 2 }),
        pickTopic: () => ({ q: 'What should we explore?', c: 'science' }),
        suggestionsToday: () => 0,
      },
      community: {
        look: () => new Look(guild.id),
        providers: { seed: vi.fn() },
        socialModel: () => ({
          guildId: guild.id,
          platforms: [],
          listings: [],
          logoUrl: null,
          bannerUrl: null,
          bumpChannelId: null,
        }),
      },
    } as unknown as AppContext;
    registerEvents(ctx, emitter as unknown as Client, work);
    return {
      i,
      initialReply,
      modal,
      fetch,
      run: () => {
        emitter.emit('interactionCreate', i);
        return work.stop();
      },
    };
  }

  it.each([
    ['profile', null, 'Member', MessageFlags.Ephemeral],
    ['topic', 'random', '◈ DISCUSSION', undefined],
    ['listings', null, '◈ THE NEXT EPOCH · SERVER LISTINGS', MessageFlags.Ephemeral],
    ['support', null, '◈ SUPPORT THE NEXT EPOCH', MessageFlags.Ephemeral],
  ] as const)('replies to /%s without a live authorization lookup', async (name, sub, title, flags) => {
    const h = harness(name, sub);
    await h.run();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.initialReply).toHaveBeenCalledTimes(1);
    const payload = h.initialReply.mock.calls[0]?.[0] as {
      flags?: number;
      embeds: (EmbedBuilder | { title: string })[];
    };
    const embed = payload.embeds[0]!;
    expect('toJSON' in embed ? embed.toJSON().title : embed.title).toBe(title);
    expect(payload.flags).toBe(flags);
  });

  it('opens the /suggest modal as the initial response', async () => {
    const h = harness('suggest');
    await h.run();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.initialReply).not.toHaveBeenCalled();
    expect(h.modal).toHaveBeenCalledTimes(1);
  });

  it('redirects public topic prompts to the commands channel without a live lookup', async () => {
    const h = harness('topic', 'random');
    h.i.channelId = 'other';
    await h.run();
    expect(h.fetch).not.toHaveBeenCalled();
    const payload = h.initialReply.mock.calls[0]?.[0] as { flags?: number; content?: string };
    expect(payload.content).toContain('<#commands>');
    expect(payload.flags).toBe(MessageFlags.Ephemeral);
  });

  it('keeps forced member authorization for privileged commands', async () => {
    const h = harness('topic', 'add');
    await h.run();
    expect(h.fetch).toHaveBeenCalledExactlyOnceWith({ user: h.i.user.id, force: true });
  });
});

it('acknowledges a suggestion before channel delivery and confirms it is saved if posting fails', async () => {
  const { cfg, db, log } = testEnv();
  try {
    const deliver = vi.fn().mockRejectedValue(new Error('Discord channel unavailable'));
    const respond = vi.fn().mockResolvedValue(undefined);
    const i = {
      customId: 'ep:suggest:modal:1',
      guildId: 'guild',
      user: { id: 'member' },
      fields: { getTextInputValue: () => 'Add more discussion topics.' },
      guild: { channels: { fetch: deliver } },
      deferred: false,
      deferReply: vi.fn(() => {
        i.deferred = true;
        return Promise.resolve();
      }),
      editReply: respond,
    };
    const ctx = {
      cfg,
      db,
      log,
      engagement: new EngagementService(db),
      store: { channelId: () => 'suggestions' },
    } as unknown as AppContext;
    await handleModal(ctx, i as unknown as ModalSubmitInteraction<'cached'>);
    expect(i.deferReply).toHaveBeenCalledExactlyOnceWith({ flags: MessageFlags.Ephemeral });
    expect(i.deferReply).toHaveBeenCalledBefore(deliver);
    expect(db.get('SELECT content, anonymous, author_id, message_id FROM suggestions')).toEqual({
      content: 'Add more discussion topics.',
      anonymous: 1,
      author_id: null,
      message_id: null,
    });
    const payload = respond.mock.calls[0]?.[0] as { embeds: EmbedBuilder[] };
    expect(payload.embeds[0]?.toJSON().description).toContain('Your suggestion was saved');
  } finally {
    db.close();
  }
});
