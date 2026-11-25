import { ApplicationCommandOptionType, type APIApplicationCommandOption } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { commandPayload } from '../../src/commands/index.js';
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
import { testConfig } from '../helpers/env.js';
import type { EmbedBuilder, ActionRowBuilder } from 'discord.js';

// Validates command definitions against Discord's documented limits — no Discord connection.

describe('slash command definitions', () => {
  const cmds = commandPayload();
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
    expect(sub('briefing')).toEqual(['daily', 'weekly', 'monthly']);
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
    expect(labels).toEqual(['Begin Verification', 'Read Community Rules', 'Explore Server Guide']);
  });
});
