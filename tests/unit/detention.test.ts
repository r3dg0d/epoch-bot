import {
  ChannelType,
  Collection,
  OverwriteType,
  PermissionFlagsBits as P,
  type Guild,
  type GuildMember,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { COMMAND_MAP } from '../../src/commands/index.js';
import type { AppContext } from '../../src/context.js';
import { notifyReverted, revertCase } from '../../src/moderation/actions.js';
import { CaseStore } from '../../src/moderation/cases.js';
import {
  activeDetention,
  DETAINED_ROLE_KEY,
  DETAINEE_ALLOW,
  DETAINEE_DENY,
  detainMember,
  DETENTION_CHANNEL_KEY,
  DetentionError,
  detentionBlocker,
  detentionOverwrites,
  overwriteOptions,
  releaseMember,
  removableRoles,
} from '../../src/moderation/detention.js';
import { ResourceStore } from '../../src/provisioning/store.js';
import { requiredLevel } from '../../src/security/authz.js';
import { VerificationService, type MemberRoleOps } from '../../src/verification/service.js';
import { testEnv } from '../helpers/env.js';
import { transcriptForCase } from '../../src/moderation/transcripts.js';

const G = '100000000000000001';
const U = '200000000000000002';

class FakeRoles implements MemberRoleOps {
  roles = new Map<string, Set<string>>();
  add(_g: string, u: string, ids: string[]) {
    const s = this.roles.get(u) ?? new Set();
    ids.forEach((i) => s.add(i));
    this.roles.set(u, s);
    return Promise.resolve();
  }
  remove(_g: string, u: string, ids: string[]) {
    ids.forEach((i) => this.roles.get(u)?.delete(i));
    return Promise.resolve();
  }
}

function detain(db: ReturnType<typeof testEnv>['db'], caseNumber = 1) {
  db.run(
    `INSERT INTO moderation_detentions (guild_id, user_id, case_number, thread_id, saved_roles, reason, detained_by, detained_at)
     VALUES (?, ?, ?, 'T1', '["R_VERIFIED","R_MEMBER"]', 'spam', 'MOD', 1)`,
    [G, U, caseNumber],
  );
}

describe('detention', () => {
  it('registers /detain and /undetain for moderators', () => {
    for (const name of ['detain', 'undetain']) {
      expect(COMMAND_MAP.has(name)).toBe(true);
      expect(requiredLevel(name)).toBe('moderator');
    }
    const revert = COMMAND_MAP.get('case')!.data.options?.find((o) => o.name === 'revert');
    expect(revert && 'options' in revert ? revert.options?.map((o) => o.name) : []).toEqual([
      'number',
      'note',
      'notify',
    ]);
  });

  it('keeps detainees out of the channel and out of each other’s threads', () => {
    const ow = detentionOverwrites('EVERYONE', 'DETAINED', ['MOD'], 'BOT');
    const find = (id: string) =>
      ow.find((o) => o.id === id) as { allow?: bigint[]; deny?: bigint[]; type: number };
    expect(find('EVERYONE').deny).toContain(P.ViewChannel);
    const detained = find('DETAINED');
    expect(detained.allow).toEqual(expect.arrayContaining([P.ViewChannel, P.SendMessagesInThreads]));
    // Detainees can only answer in a thread staff opened for them: no channel messages, no new threads.
    expect(detained.deny).toEqual(
      expect.arrayContaining([P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads]),
    );
    expect(find('MOD').allow).toContain(P.ManageThreads);
    expect(find('BOT').type).toBe(OverwriteType.Member);
    expect(find('BOT').allow).toEqual(expect.arrayContaining([P.CreatePrivateThreads, P.ManageThreads]));
  });

  it('only saves roles EPOCH can give back', () => {
    const role = (id: string, editable = true, managed = false) => [id, { id, editable, managed }] as const;
    const member = {
      guild: { id: G },
      roles: {
        cache: new Map([
          role(G),
          role('R_VERIFIED'),
          role('R_BOOST', true, true),
          role('R_ABOVE', false),
          role('R_DETAINED'),
        ]),
      },
    } as unknown as GuildMember;
    expect(removableRoles(member, ['R_DETAINED'])).toEqual(['R_VERIFIED']);
  });

  it('stops a detained member from verifying or rejoining their way out', async () => {
    const env = testEnv();
    const store = new ResourceStore(env.db);
    store.set(G, 'role:verified', 'role', 'R_VERIFIED');
    store.set(G, 'role:member', 'role', 'R_MEMBER');
    store.set(G, 'role:unverified', 'role', 'R_UNVERIFIED');
    store.set(G, DETAINED_ROLE_KEY, 'role', 'R_DETAINED');
    const roles = new FakeRoles();
    const svc = new VerificationService(env.db, env.settings, store, roles, env.log, () => Date.now());
    detain(env.db);
    await svc.approve(G, U, 'MOD');
    expect(roles.roles.get(U)?.has('R_VERIFIED') ?? false).toBe(false);
    const joined = await svc.onJoin(G, U, Date.now() - 400 * 864e5, false);
    expect(joined.gated).toBe(false);
    expect(roles.roles.get(U)?.has('R_DETAINED')).toBe(true);
    expect(roles.roles.get(U)?.has('R_UNVERIFIED') ?? false).toBe(false);
  });

  it('undoes a warning, logs it and tells the member', async () => {
    const env = testEnv();
    const cases = new CaseStore(env.db);
    const c = cases.create(G, { action: 'warn', targetId: U, moderatorId: 'MOD', reason: 'tone' });
    const send = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      cfg: env.cfg,
      db: env.db,
      cases,
      store: new ResourceStore(env.db),
      client: { users: { fetch: () => Promise.resolve({ send }) } },
    } as unknown as AppContext;
    const guild = { id: G, name: 'The Next Epoch' } as unknown as Guild;
    const msg = await revertCase(ctx, guild, c, 'ADMIN', { note: 'Misread the thread', notify: true });
    expect(msg).toContain('The member was notified.');
    expect(cases.get(G, c.caseNumber)?.revertedAt).not.toBeNull();
    expect(cases.activeWarnings(G, U, 0)).toBe(0);
    const embed = (send.mock.calls[0]![0] as { embeds: { data: { description: string } }[] }).embeds[0]!;
    expect(embed.data.description).toContain('A warning on your record has been removed.');
    expect(embed.data.description).toContain('Misread the thread');
    // Notes are not cases EPOCH announces to the member.
    const note = cases.create(G, { action: 'note', targetId: U, moderatorId: 'MOD' });
    expect(await notifyReverted(ctx, guild, note, null)).toBe(false);
  });

  it('ends a detention when its case is reverted for a member who has left', async () => {
    const env = testEnv();
    const cases = new CaseStore(env.db);
    const c = cases.create(G, { action: 'detain', targetId: U, moderatorId: 'MOD', reason: 'spam' });
    detain(env.db, c.caseNumber);
    const ctx = {
      cfg: env.cfg,
      db: env.db,
      cases,
      store: new ResourceStore(env.db),
      client: { users: { fetch: () => Promise.resolve(null) } },
    } as unknown as AppContext;
    const guild = {
      id: G,
      name: 'The Next Epoch',
      members: { fetch: () => Promise.reject(new Error('unknown member')) },
      channels: { fetch: () => Promise.resolve(null) },
      roles: { cache: new Map() },
    } as unknown as Guild;
    const msg = await revertCase(ctx, guild, c, 'ADMIN', { notify: false });
    expect(msg).toContain('The member has left');
    expect(activeDetention(env.db, G, U)).toBeUndefined();
  });
});

describe('detention keeps detainees out of the channel itself', () => {
  function fakes(opts: { keptAdmin?: boolean; canPost?: boolean } = {}) {
    const env = testEnv();
    const store = new ResourceStore(env.db);
    store.set(G, DETAINED_ROLE_KEY, 'role', 'R_DETAINED');
    store.set(G, DETENTION_CHANNEL_KEY, 'text', 'C_DET');
    store.set(G, 'role:moderator', 'role', 'R_MOD');
    const edits: { id: string; options: Record<string, boolean>; type: number }[] = [];
    const deletes: string[] = [];
    const makeThread = (id: string) => ({
      id,
      name: `detention-${id}`,
      messages: {
        fetch: vi.fn().mockResolvedValue(
          new Collection([
            [
              'M1',
              {
                id: 'M1',
                createdTimestamp: 1,
                author: { id: U, username: 'tester', bot: false },
                content: 'please let me out',
                attachments: new Collection(),
                embeds: [],
              },
            ],
          ]),
        ),
      },
      archived: false,
      members: { add: vi.fn().mockResolvedValue(undefined), cache: new Map<string, unknown>() },
      send: vi.fn().mockResolvedValue(undefined),
      setLocked: vi.fn().mockResolvedValue(undefined),
      setArchived: vi.fn().mockResolvedValue(undefined),
      isThread: () => true,
    });
    const thread = makeThread('T1');
    const older = makeThread('T0');
    const channel = {
      id: 'C_DET',
      type: ChannelType.GuildText,
      permissionOverwrites: {
        edit: vi.fn((id: string, options: Record<string, boolean>, o: { type: number }) => {
          edits.push({ id, options, type: o.type });
          return Promise.resolve();
        }),
        delete: vi.fn((id: string) => {
          deletes.push(id);
          return Promise.resolve();
        }),
      },
      threads: { create: vi.fn().mockResolvedValue(thread) },
      permissionsFor: () => ({ has: (p: bigint) => !!opts.canPost && p === P.SendMessages }),
    };
    const role = (id: string, perms: bigint[] = [], managed = false) => ({
      id,
      managed,
      editable: !managed,
      name: id,
      permissions: { has: (p: bigint) => perms.includes(p) },
    });
    const roles = new Map([
      [G, role(G)],
      ['R_VER', role('R_VER')],
      ['R_INTEGRATION', role('R_INTEGRATION', opts.keptAdmin ? [P.Administrator] : [], true)],
    ]);
    const member = {
      id: U,
      user: { username: 'tester' },
      guild: { id: G },
      roles: { cache: roles, add: vi.fn(), remove: vi.fn() },
    } as unknown as GuildMember;
    const guild = {
      id: G,
      roles: {
        everyone: { id: G },
        fetch: () => Promise.resolve(role('R_DETAINED')),
        cache: new Map([
          [
            'R_MOD',
            {
              members: new Map([
                ['STAFF1', { id: 'STAFF1', user: { bot: false } }],
                ['OTHERBOT', { id: 'OTHERBOT', user: { bot: true } }],
              ]),
            },
          ],
        ]),
      },
      channels: {
        fetch: (id: string) =>
          Promise.resolve(id === 'C_DET' ? channel : id === 'T1' ? thread : id === 'T0' ? older : null),
      },
      members: { fetchMe: () => Promise.resolve({ id: 'BOT' }), fetch: () => Promise.resolve(member) },
    } as unknown as Guild;
    const ctx = { cfg: env.cfg, db: env.db, store, cases: new CaseStore(env.db) } as unknown as AppContext;
    return { env, ctx, guild, member, edits, deletes, thread, older };
  }

  it('gives each detainee a member overwrite that blocks posting, and repairs the channel', async () => {
    const f = fakes();
    const d = await detainMember(f.ctx, f.guild, f.member, {
      caseNumber: 1,
      moderatorId: 'MOD',
      reason: 'spam',
    });
    const mine = f.edits.find((e) => e.id === U)!;
    expect(mine.type).toBe(OverwriteType.Member);
    expect(mine.options).toMatchObject({
      SendMessages: false,
      CreatePublicThreads: false,
      CreatePrivateThreads: false,
      ViewChannel: true,
      SendMessagesInThreads: true,
    });
    // The existing channel's role overwrites are re-applied, so edits or category syncs cannot loosen it.
    expect(f.edits.find((e) => e.id === 'R_DETAINED')?.options.SendMessages).toBe(false);
    expect(f.edits.find((e) => e.id === G)?.options.ViewChannel).toBe(false);
    expect(d.canStillPost).toBe(false);
    expect(d.savedRoles).toEqual(['R_VER']);
    await releaseMember(f.ctx, f.guild, d, 'MOD', null);
    expect(f.deletes).toEqual([U]);
    // The thread is saved before it is archived.
    const t = transcriptForCase(f.env.db, G, 1);
    expect(t?.messageCount).toBe(1);
    expect(t?.content).toContain('please let me out');
  });

  it('adds the moderator and staff to the new thread and to open older ones', async () => {
    const f = fakes();
    f.env.db.run(
      `INSERT INTO moderation_detentions (guild_id, user_id, case_number, thread_id, saved_roles, detained_by, detained_at)
       VALUES (?, 'OLDER', 9, 'T0', '[]', 'MOD', 1)`,
      [G],
    );
    await detainMember(f.ctx, f.guild, f.member, { caseNumber: 1, moderatorId: 'MOD', reason: null });
    const added = (t: typeof f.thread) => t.members.add.mock.calls.map((c) => c[0] as string);
    expect(added(f.thread)).toEqual([U, 'MOD', 'STAFF1']);
    expect(added(f.older)).toEqual(['MOD', 'STAFF1']);
  });

  it('warns when Discord would still let the member post', async () => {
    const f = fakes({ canPost: true });
    const d = await detainMember(f.ctx, f.guild, f.member, {
      caseNumber: 1,
      moderatorId: 'MOD',
      reason: null,
    });
    expect(d.canStillPost).toBe(true);
  });

  it('refuses members who keep an Administrator role EPOCH cannot remove', async () => {
    const f = fakes({ keptAdmin: true });
    expect(detentionBlocker(f.member)).toContain('Administrator');
    expect(detentionBlocker(fakes().member)).toBeNull();
    await expect(
      detainMember(f.ctx, f.guild, f.member, { caseNumber: 1, moderatorId: 'MOD', reason: null }),
    ).rejects.toBeInstanceOf(DetentionError);
    expect(f.edits.some((e) => e.id === U)).toBe(false);
  });

  it('maps bit arrays to the flag object discord.js expects', () => {
    expect(overwriteOptions(DETAINEE_ALLOW, DETAINEE_DENY)).toMatchObject({
      ViewChannel: true,
      ReadMessageHistory: true,
      SendMessagesInThreads: true,
      SendMessages: false,
      AddReactions: false,
    });
  });
});
