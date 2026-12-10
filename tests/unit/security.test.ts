import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PermissionFlagsBits as P } from 'discord.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CID, parseCustomId } from '../../src/components/ids.js';
import {
  atLeast,
  canModerate,
  canUseLimitedModeration,
  levelOf,
  requiredLevel,
  type Actor,
} from '../../src/security/authz.js';
import { assessLinks, skeleton } from '../../src/security/links.js';
import { isPrivateAddress, safeFetch, UnsafeUrlError, validateUrl } from '../../src/security/net.js';
import { RateLimiter } from '../../src/security/rateLimit.js';
import { ActionTokens } from '../../src/security/tokens.js';
import {
  computeOverwrites,
  grantablePermissions,
  missingPermissions,
  REQUIRED_PERMISSION_BITS,
  VIEW,
} from '../../src/provisioning/permissions.js';
import { scrubSecrets } from '../../src/services/logger.js';
import { inviteUrl } from '../../src/services/invite.js';
import { testEnv } from '../helpers/env.js';

const actor = (o: Partial<Actor> = {}): Actor => ({
  userId: '1',
  isOwner: false,
  permissions: 0n,
  roleIds: [],
  highestRolePosition: 5,
  ...o,
});

describe('authorization', () => {
  it('derives levels from server-side state only', () => {
    const staff = { founder: 'F', administrator: 'A', moderator: 'M', curator: 'C' };
    expect(levelOf(actor({ isOwner: true }), staff)).toBe('owner');
    expect(levelOf(actor({ permissions: P.Administrator }), staff)).toBe('admin');
    expect(levelOf(actor({ roleIds: ['A'] }), staff)).toBe('admin');
    expect(levelOf(actor({ roleIds: ['M'] }), staff)).toBe('moderator');
    expect(levelOf(actor({ roleIds: ['C'] }), staff)).toBe('curator');
    expect(levelOf(actor({ roleIds: ['interest-role'] }), staff)).toBe('member');
  });

  it('maps commands and subcommands to minimum levels', () => {
    expect(requiredLevel('setup', 'run')).toBe('admin');
    expect(requiredLevel('verification', 'config')).toBe('admin');
    expect(requiredLevel('verification', 'approve')).toBe('moderator');
    expect(requiredLevel('ban')).toBe('moderator');
    expect(requiredLevel('lockdown', 'enable')).toBe('admin');
    expect(requiredLevel('report')).toBe('member');
    expect(requiredLevel('intelligence', 'latest')).toBe('member');
    expect(requiredLevel('intelligence', 'pause')).toBe('admin');
    expect(requiredLevel('source', 'add')).toBe('admin');
    expect(requiredLevel('topic', 'random')).toBe('member');
    expect(requiredLevel('topic', 'add')).toBe('admin');
    expect(atLeast('moderator', 'admin')).toBe(false);
    expect(atLeast('owner', 'admin')).toBe(true);
  });

  it('limits delegated staff to routine moderation and protects staff targets', () => {
    const limited = actor({ protectedStaffRoleIds: ['staff'] });
    for (const command of ['warn', 'detain', 'undetain', 'timeout', 'untimeout'])
      expect(canUseLimitedModeration(limited, command)).toBe(true);
    for (const command of ['ban', 'kick', 'purge', 'case', 'review', 'lockdown'])
      expect(canUseLimitedModeration(limited, command)).toBe(false);
    expect(canUseLimitedModeration(actor(), 'detain')).toBe(false);
    const target = { userId: '2', isOwner: false, isBot: false, highestRolePosition: 3, isMember: true };
    expect(canModerate(limited, target, 'bot', 10).ok).toBe(true);
    expect(canModerate(limited, { ...target, roleIds: ['staff'] }, 'bot', 10).ok).toBe(false);
    expect(canModerate(limited, { ...target, permissions: P.Administrator }, 'bot', 10).ok).toBe(false);
  });

  it('enforces role hierarchy for moderation', () => {
    const t = { userId: '2', isOwner: false, isBot: false, highestRolePosition: 3, isMember: true };
    expect(canModerate(actor(), t, 'bot', 10).ok).toBe(true);
    expect(canModerate(actor(), { ...t, userId: '1' }, 'bot', 10)).toMatchObject({ ok: false });
    expect(canModerate(actor(), { ...t, isOwner: true }, 'bot', 10)).toMatchObject({ ok: false });
    expect(canModerate(actor(), { ...t, userId: 'bot' }, 'bot', 10)).toMatchObject({ ok: false });
    expect(canModerate(actor(), { ...t, highestRolePosition: 5 }, 'bot', 10)).toMatchObject({ ok: false }); // equal to actor
    expect(
      canModerate(actor({ highestRolePosition: 20 }), { ...t, highestRolePosition: 12 }, 'bot', 10),
    ).toMatchObject({ ok: false }); // above bot
    expect(
      canModerate(
        actor({ isOwner: true, highestRolePosition: 0 }),
        { ...t, highestRolePosition: 5 },
        'bot',
        10,
      ).ok,
    ).toBe(true);
    expect(canModerate(actor(), { ...t, isMember: false, highestRolePosition: 99 }, 'bot', 10).ok).toBe(true); // ban of departed user
  });
});

describe('permission calculation', () => {
  const ids = { everyone: 'E', bot: 'B', verified: 'V', restricted: 'R', curator: 'C', staff: ['A', 'M'] };
  it('hides community channels from @everyone and opens them to Verified', () => {
    const ow = computeOverwrites('community', 'text', ids);
    const get = (id: string) => ow.find((o) => o.id === id)!;
    expect(get('E').deny & P.ViewChannel).toBe(P.ViewChannel);
    expect(get('V').allow & VIEW).toBe(VIEW);
    expect(get('R').deny & P.SendMessages).toBe(P.SendMessages);
    expect(get('B').allow & P.ViewChannel).toBe(P.ViewChannel);
  });
  it('makes gate channels readable but not writable by everyone', () => {
    const e = computeOverwrites('gate', 'text', ids).find((o) => o.id === 'E')!;
    expect(e.allow & P.ViewChannel).toBe(P.ViewChannel);
    expect(e.deny & P.SendMessages).toBe(P.SendMessages);
    // No thread creation of either kind: members verify with the button or /verify, not by posting.
    expect(e.deny & P.CreatePublicThreads).toBe(P.CreatePublicThreads);
    expect(e.deny & P.CreatePrivateThreads).toBe(P.CreatePrivateThreads);
    expect(e.allow & P.UseApplicationCommands).toBe(0n);
    expect(e.deny & P.UseApplicationCommands).toBe(0n); // /verify stays usable
  });
  it('keeps staff channels invisible to members', () => {
    const ow = computeOverwrites('staff', 'text', ids);
    expect(ow.find((o) => o.id === 'V')).toBeUndefined();
    expect(ow.find((o) => o.id === 'E')!.deny & P.ViewChannel).toBe(P.ViewChannel);
  });
  it('never has the same bit in allow and deny', () => {
    for (const p of [
      'gate',
      'verified-readonly',
      'community',
      'feed',
      'voice',
      'staff',
      'staff-log',
    ] as const) {
      for (const o of computeOverwrites(p, 'text', ids)) expect(o.allow & o.deny).toBe(0n);
    }
  });
  it('is deterministic (sorted) for drift detection', () => {
    expect(computeOverwrites('community', 'text', ids)).toEqual(
      computeOverwrites('community', 'text', { ...ids, staff: ['A', 'M'] }),
    );
  });
  it('requests least privilege (no Administrator) and reports missing permissions', () => {
    expect(REQUIRED_PERMISSION_BITS & P.Administrator).toBe(0n);
    expect(missingPermissions(REQUIRED_PERMISSION_BITS)).toEqual([]);
    expect(missingPermissions(REQUIRED_PERMISSION_BITS & ~P.BanMembers)).toEqual(['BanMembers']);
    expect(missingPermissions(P.Administrator)).toEqual([]);
    expect(grantablePermissions(P.BanMembers | P.ManageGuild, P.BanMembers)).toEqual({
      grant: P.BanMembers,
      dropped: P.ManageGuild,
    });
    const url = new URL(inviteUrl('123456789012345678'));
    expect(url.searchParams.get('permissions')).toBe(REQUIRED_PERMISSION_BITS.toString());
    expect(url.searchParams.get('scope')).toBe('bot applications.commands');
  });
});

describe('action tokens (component replay protection)', () => {
  it('is single-use, user-bound, guild-bound and expiring', () => {
    const { db } = testEnv();
    const t = new ActionTokens(db);
    const tok = t.issue('g', 'u', 'setup.apply', { mode: 'setup' });
    expect(t.consume(tok, 'g', 'other', 'setup.apply')).toBeNull();
    expect(t.consume(tok, 'other', 'u', 'setup.apply')).toBeNull();
    expect(t.consume(tok, 'g', 'u', 'lockdown.enable')).toBeNull();
    expect(t.consume(tok, 'g', 'u', 'setup.apply')).toEqual({ mode: 'setup' });
    expect(t.consume(tok, 'g', 'u', 'setup.apply')).toBeNull();
    const expired = t.issue('g', 'u', 'x', {}, -1);
    expect(t.consume(expired, 'g', 'u', 'x')).toBeNull();
  });
});

describe('custom IDs', () => {
  it('round-trips EPOCH IDs and rejects foreign or malformed ones', () => {
    expect(parseCustomId(CID.confirm('AbC_d-123'))).toEqual({
      ns: 'token',
      action: 'confirm',
      args: ['AbC_d-123'],
    });
    expect(parseCustomId(CID.verifyPick('xyz', 3))).toEqual({
      ns: 'verify',
      action: 'pick',
      args: ['xyz', '3'],
    });
    expect(parseCustomId('other-bot:thing')).toBeNull();
    expect(parseCustomId('ep:verify:pick:a b')).toBeNull();
    expect(parseCustomId('ep:x:y:' + 'a'.repeat(100))).toBeNull();
  });
});

describe('rate limiter', () => {
  it('allows N per window and reports retry time', () => {
    let t = 0;
    const rl = new RateLimiter(() => t);
    expect(rl.hit('k', 2, 1000).ok).toBe(true);
    expect(rl.hit('k', 2, 1000).ok).toBe(true);
    const third = rl.hit('k', 2, 1000);
    expect(third.ok).toBe(false);
    expect(third.retryAfterMs).toBe(1000);
    t = 1001;
    expect(rl.hit('k', 2, 1000).ok).toBe(true);
  });
});

describe('SSRF protection', () => {
  it('classifies private and reserved addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it('rejects dangerous URLs statically', () => {
    expect(() => validateUrl('file:///etc/passwd')).toThrow(UnsafeUrlError);
    expect(() => validateUrl('http://user:pw@example.com')).toThrow(UnsafeUrlError);
    expect(() => validateUrl('http://localhost:8080')).toThrow(UnsafeUrlError);
    expect(() => validateUrl('http://169.254.169.254/latest/meta-data')).toThrow(UnsafeUrlError);
    expect(() => validateUrl('http://[::1]/')).toThrow(UnsafeUrlError);
    expect(validateUrl('https://export.arxiv.org/api/query').hostname).toBe('export.arxiv.org');
  });

  let server: ReturnType<typeof createServer>;
  let port = 0;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/big') res.end('x'.repeat(5000));
      else res.end('hello');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server.close());

  it('blocks private endpoints at connect time unless explicitly allowed', async () => {
    await expect(safeFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(UnsafeUrlError);
    const ok = await safeFetch(`http://127.0.0.1:${port}/`, { allowPrivate: true });
    expect(ok.body).toBe('hello');
  });
  it('enforces response size caps', async () => {
    await expect(
      safeFetch(`http://127.0.0.1:${port}/big`, { allowPrivate: true, maxBytes: 100 }),
    ).rejects.toThrow(/exceeded/);
  });
});

describe('link safety heuristics', () => {
  it('flags phishing look-alikes and masked links, not legitimate domains', () => {
    expect(skeleton('dlscord')).toBe('discord');
    expect(assessLinks('free nitro https://dlscord-gift.com/claim')[0]?.reasons.join()).toMatch(
      /imitates discord/,
    );
    expect(assessLinks('https://discorcl.gg/abc')[0]?.reasons.join()).toMatch(/imitates discord/);
    expect(assessLinks('[discord.com](https://evil.example/login)')[0]?.reasons.join()).toMatch(
      /masked link/,
    );
    expect(assessLinks('http://45.12.3.4/payload')[0]?.reasons.join()).toMatch(/raw IP/);
    expect(assessLinks('see https://discord.com/channels/1/2 and https://arxiv.org/abs/2401.00001')).toEqual(
      [],
    );
    expect(assessLinks('recipe at https://steamy-recipes.com/soup')).toEqual([]);
    expect(assessLinks('https://dlscord.gift/x', ['dlscord.gift'])).toEqual([]);
  });
});

describe('secret hygiene', () => {
  it('scrubs tokens and API keys from log text', () => {
    const fakeToken = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GaBcDe', 'abcdefghijklmnopqrstuvwxyz0123456789'].join(
      '.',
    );
    expect(scrubSecrets(`token ${fakeToken}`)).not.toContain('GaBcDe');
    expect(scrubSecrets('key sk-or-v1-abcdefghijklmnopqrstuvwxyz')).toContain('[redacted]');
    expect(scrubSecrets('Authorization: Bearer abc.def')).toBe('Authorization: [redacted]');
    expect(scrubSecrets('api_key=abc123')).toBe('api_key=[redacted]');
    expect(scrubSecrets('DISCORD_TOKEN is not set')).toBe('DISCORD_TOKEN is not set');
  });
});
