import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits as P } from 'discord.js';
import { ProvisioningService } from '../../src/provisioning/service.js';
import { REQUIRED_PERMISSION_BITS } from '../../src/provisioning/permissions.js';
import { loadPresetFile, resolveArchitecture } from '../../src/provisioning/presets.js';
import { ROLES, activeRoles } from '../../src/templates/architecture.js';
import { FakeGuild } from '../helpers/fakeGuild.js';
import { testEnv } from '../helpers/env.js';

// MOCKED: all tests here run against an in-memory FakeGuild, not a real Discord server.

function setup(preset = 'standard') {
  const env = testEnv({ SETUP_PRESET: preset });
  const svc = new ProvisioningService(env.db, env.cfg, env.settings, env.log, (key) => ({ content: key }));
  return { ...env, svc };
}

const expectedChannels = (preset: 'minimal' | 'standard' | 'full') => {
  const arch = resolveArchitecture(loadPresetFile(preset));
  return { categories: arch.length, channels: arch.reduce((a, c) => a + c.channels.length, 0) };
};

describe('provisioning', () => {
  it('provisions a fresh guild and converges (second plan is empty)', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    const { plan, report, remaining } = await svc.converge(g, 'owner', { mode: 'setup' });
    expect(plan.blockers).toEqual([]);
    expect(report?.status).toBe('completed');
    expect(remaining.steps).toEqual([]);
    const exp = expectedChannels('standard');
    expect(g.channels.filter((c) => c.kind === 'category')).toHaveLength(exp.categories);
    expect(g.channels.filter((c) => c.kind !== 'category')).toHaveLength(exp.channels);
    expect(g.roles).toHaveLength(activeRoles().length + 2);
    expect(g.messages.size).toBe(5);
    expect(g.automod).toHaveLength(4);
  });

  it('is idempotent: running setup three times creates nothing new', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    await svc.converge(g, 'owner', { mode: 'setup' });
    const counts = () => [g.channels.length, g.roles.length, g.messages.size, g.automod.length];
    const first = counts();
    await svc.converge(g, 'owner', { mode: 'setup' });
    await svc.converge(g, 'owner', { mode: 'setup' });
    expect(counts()).toEqual(first);
    expect(g.count('createChannel')).toBe(first[0]);
    expect(g.count('sendMessage')).toBe(5);
  });

  it('resumes after a hard failure mid-run without duplicating anything', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    g.failures.push({
      op: 'createChannel',
      nth: 7,
      error: Object.assign(new Error('Missing Access'), { status: 403 }),
    });
    const first = await svc.converge(g, 'owner', { mode: 'setup' });
    expect(first.report?.status).toBe('failed');
    expect(first.report?.failed?.error).toContain('Missing Access');
    const createdBefore = g.channels.length;
    expect(createdBefore).toBe(6);

    const second = await svc.converge(g, 'owner', { mode: 'repair' });
    expect(second.report?.status).toBe('completed');
    expect(second.remaining.steps).toEqual([]);
    const names = g.channels.map((c) => `${c.parentId}:${c.name}`);
    expect(new Set(names).size).toBe(names.length);
  });

  it('adopts an object created on Discord but never recorded (crash between create and DB write)', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    // The 3rd channel create succeeds on "Discord" and then the call throws — the DB never learns its ID.
    g.failures.push({
      op: 'createChannel',
      nth: 3,
      after: true,
      error: Object.assign(new Error('socket hang up'), { status: 400 }),
    });
    await svc.converge(g, 'owner', { mode: 'setup' });
    const { report, remaining } = await svc.converge(g, 'owner', { mode: 'repair' });
    expect(report?.status).toBe('completed');
    expect(remaining.steps).toEqual([]);
    const names = g.channels.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('retries transient Discord errors (5xx) transparently', async () => {
    const { svc } = setup('minimal');
    const g = new FakeGuild();
    g.failures.push({
      op: 'createRole',
      nth: 2,
      error: Object.assign(new Error('Internal Server Error'), { status: 500 }),
    });
    const { report } = await svc.converge(g, 'owner', { mode: 'setup' });
    expect(report?.status).toBe('completed');
    expect(g.roles).toHaveLength(activeRoles().length + 2);
  });

  it('adopts pre-existing channels and roles by name instead of duplicating them', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    await g.createChannel({ name: 'general', kind: 'text', overwrites: [] });
    await g.createRole({ name: 'Moderator', color: 0, hoist: false, mentionable: false, permissions: 0n });
    const { plan } = await svc.prepare(g, { mode: 'setup' });
    expect(plan.steps.find((s) => s.key === 'general')?.action).toBe('adopt');
    expect(plan.steps.find((s) => s.key === 'moderator')?.action).toBe('adopt');
    await svc.converge(g, 'owner', { mode: 'setup' });
    expect(g.channels.filter((c) => c.name === 'general')).toHaveLength(1);
    expect(g.roles.filter((r) => r.name === 'Moderator')).toHaveLength(1);
  });

  it('repair re-creates deleted managed channels and republishes lost messages', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    await svc.converge(g, 'owner', { mode: 'setup' });
    const welcome = g.channels.find((c) => c.name === 'welcome')!;
    g.deleteChannel(welcome.id);
    for (const k of [...g.messages.keys()]) if (k.startsWith(welcome.id)) g.messages.delete(k);
    const { plan } = await svc.prepare(g, { mode: 'repair' });
    expect(plan.steps.map((s) => s.id)).toEqual(
      expect.arrayContaining(['channel:welcome:recreate', 'message:welcome:publish']),
    );
    const { remaining } = await svc.converge(g, 'owner', { mode: 'repair' });
    expect(remaining.steps).toEqual([]);
    expect(g.channels.filter((c) => c.name === 'welcome')).toHaveLength(1);
  });

  it('detects permission drift and restores the computed overwrites', async () => {
    const { svc } = setup('minimal');
    const g = new FakeGuild();
    await svc.converge(g, 'owner', { mode: 'setup' });
    const staff = g.channels.find((c) => c.name === 'staff-chat')!;
    staff.overwrites = [];
    const { plan } = await svc.prepare(g, { mode: 'repair' });
    expect(plan.steps).toEqual([
      expect.objectContaining({ id: 'channel:staff-chat:update', changes: ['permissions'] }),
    ]);
  });

  it('grants server-listing bots (DISBOARD, Top.gg) access to public channels only, and keeps it on repair', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    await svc.converge(g, 'owner', { mode: 'setup' });
    const [disboard, topgg] = ['302050872383242240', '422087909634736160'];
    g.listingBots = [disboard, topgg];
    // Bots added after setup: repair plans permission updates, then converges to zero drift.
    const { plan } = await svc.prepare(g, { mode: 'repair' });
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.steps.every((s) => s.changes?.join() === 'permissions')).toBe(true);
    const { remaining } = await svc.converge(g, 'owner', { mode: 'repair' });
    expect(remaining.steps).toEqual([]);

    const ow = (name: string, id: string) =>
      g.channels.find((c) => c.name === name)!.overwrites.find((o) => o.id === id);
    for (const bot of [disboard, topgg]) {
      const general = ow('general', bot)!;
      expect(general.type).toBe('member');
      for (const p of [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])
        expect(general.allow & p).toBe(p);
      expect(general.allow & (P.ManageMessages | P.MentionEveryone | P.AttachFiles)).toBe(0n);
      const welcome = ow('welcome', bot)!;
      expect(welcome.allow & (P.ViewChannel | P.CreateInstantInvite)).toBe(
        P.ViewChannel | P.CreateInstantInvite,
      );
      expect(welcome.allow & P.SendMessages).toBe(0n);
      expect(ow('announcements', bot)!.allow & P.SendMessages).toBe(0n);
      expect(ow('announcements', bot)!.deny & P.SendMessages).toBe(P.SendMessages);
      expect(welcome.deny & P.SendMessages).toBe(P.SendMessages);
      expect(general.deny).toBe(0n);
      for (const staff of ['staff-chat', 'moderation-logs', 'member-reports'])
        expect(ow(staff, bot)).toBeUndefined();
    }
    // A listing bot leaving makes the stale overwrites drift, which repair cleans up.
    g.listingBots = [];
    expect((await svc.prepare(g, { mode: 'repair' })).plan.steps.length).toBeGreaterThan(0);
  });

  it('never deletes resources that leave the template — they are reported as orphaned', async () => {
    const env = setup('full');
    const g = new FakeGuild();
    await env.svc.converge(g, 'owner', { mode: 'setup' });
    const before = g.channels.length;
    env.settings.update(g.id, (s) => (s.preset = 'minimal'));
    const { plan } = await env.svc.prepare(g, { mode: 'update' });
    expect(plan.orphaned.length).toBeGreaterThan(10);
    await env.svc.converge(g, 'owner', { mode: 'update' });
    expect(g.channels.length).toBe(before);
  });

  it('blocks provisioning when the bot lacks required permissions', async () => {
    const { svc } = setup();
    const g = new FakeGuild(REQUIRED_PERMISSION_BITS & ~P.ManageRoles);
    const { plan, report } = await svc.converge(g, 'owner', { mode: 'setup' });
    expect(plan.blockers[0]).toContain('ManageRoles');
    expect(report).toBeNull();
    expect(g.calls).toHaveLength(0);
  });

  it('places managed roles beneath the bot in template order', async () => {
    const { svc } = setup('minimal');
    const g = new FakeGuild();
    await svc.converge(g, 'owner', { mode: 'setup' });
    const pos = (name: string) => g.roles.find((r) => r.name === name)!.position;
    expect(pos('EPOCH')).toBeGreaterThan(pos('Founder'));
    expect(pos('Founder')).toBeGreaterThan(pos('Administrator'));
    expect(pos('Administrator')).toBeGreaterThan(pos('Moderator'));
    expect(pos('Moderator')).toBeGreaterThan(pos('Verified'));
  });

  it('uses forum channels only on Community guilds', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    g.features = ['COMMUNITY'];
    await svc.converge(g, 'owner', { mode: 'setup' });
    expect(g.channels.find((c) => c.name === 'questions')?.kind).toBe('forum');
    expect(g.channels.find((c) => c.name === 'announcements')?.kind).toBe('announcement');
    const g2 = new FakeGuild();
    await setup().svc.converge(g2, 'owner', { mode: 'setup' });
    expect(g2.channels.find((c) => c.name === 'questions')?.kind).toBe('text');
  });

  it('interest and notification roles never carry permissions', () => {
    for (const r of ROLES.filter((x) => x.group === 'interest' || x.group === 'notification')) {
      expect(r.permissions).toEqual([]);
    }
  });
});
