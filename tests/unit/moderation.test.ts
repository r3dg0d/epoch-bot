import { PermissionFlagsBits as P } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { SpamDetector } from '../../src/moderation/antispam.js';
import { CaseStore, escalationFor, formatDuration, parseDuration } from '../../src/moderation/cases.js';
import {
  applyLock,
  LockdownService,
  restoreTargets,
  type ChannelPermOps,
} from '../../src/moderation/lockdown.js';
import { ReviewQueue } from '../../src/moderation/reviewQueue.js';
import type { Overwrite } from '../../src/provisioning/permissions.js';
import { testConfig, testEnv } from '../helpers/env.js';

// MOCKED: channel permission writes go to an in-memory map.

class FakePerms implements ChannelPermOps {
  state = new Map<string, Overwrite[]>();
  failOn = new Set<string>();
  setOverwrites(id: string, o: Overwrite[]) {
    if (this.failOn.has(id)) return Promise.reject(new Error('Missing Access'));
    this.state.set(id, structuredClone(o));
    return Promise.resolve();
  }
}

const V: Overwrite = { id: 'VERIFIED', type: 'role', allow: P.ViewChannel | P.SendMessages, deny: 0n };
const E: Overwrite = { id: 'EVERYONE', type: 'role', allow: 0n, deny: P.ViewChannel };
const STAFF: Overwrite = { id: 'MOD', type: 'role', allow: P.SendMessages, deny: 0n };

describe('cases and escalation', () => {
  it('numbers cases per guild and tracks active warnings', () => {
    const { db } = testEnv();
    const cases = new CaseStore(db);
    expect(cases.create('g1', { action: 'warn', targetId: 'u', moderatorId: 'm' }).caseNumber).toBe(1);
    expect(cases.create('g1', { action: 'warn', targetId: 'u', moderatorId: 'm' }).caseNumber).toBe(2);
    expect(cases.create('g2', { action: 'warn', targetId: 'u', moderatorId: 'm' }).caseNumber).toBe(1);
    expect(cases.activeWarnings('g1', 'u')).toBe(2);
    expect(cases.markReverted('g1', 1, 'm')).toBe(true);
    expect(cases.markReverted('g1', 1, 'm')).toBe(false);
    expect(cases.activeWarnings('g1', 'u')).toBe(1);
    expect(cases.history('g1', 'u').map((c) => c.caseNumber)).toEqual([2, 1]);
  });

  it('escalates exactly at configured thresholds, never beyond a reversible timeout', () => {
    const steps = testConfig().moderation.escalation;
    expect(escalationFor(1, steps)).toEqual({ action: 'none' });
    expect(escalationFor(3, steps)).toEqual({ action: 'timeout', durationMinutes: 60, warnings: 3 });
    expect(escalationFor(4, steps)).toEqual({ action: 'none' });
    expect(escalationFor(5, steps)).toEqual({ action: 'review', warnings: 5 });
  });

  it('parses and formats durations', () => {
    expect(parseDuration('10m')).toBe(600_000);
    expect(parseDuration('1h30m')).toBe(5_400_000);
    expect(parseDuration('7d')).toBe(604_800_000);
    expect(parseDuration('banana')).toBeNull();
    expect(parseDuration('10m banana')).toBeNull();
    expect(formatDuration(5_400_000)).toBe('1h 30m');
  });

  it('review queue resolves atomically (no double processing)', () => {
    const q = new ReviewQueue(testEnv().db);
    const id = q.add('g', 'automod', 'u', 'x');
    expect(q.add('g', 'automod', 'u', 'dupe')).toBe(id);
    expect(q.resolve('g', id, 'approved', 'm1')).toBe(true);
    expect(q.resolve('g', id, 'rejected', 'm2')).toBe(false);
  });
});

describe('lockdown', () => {
  it('applyLock denies sending for targets only', () => {
    const locked = applyLock([V, E, STAFF], ['VERIFIED', 'EVERYONE'], 'text');
    expect(locked.find((o) => o.id === 'VERIFIED')!.deny & P.SendMessages).toBe(P.SendMessages);
    expect(locked.find((o) => o.id === 'VERIFIED')!.allow & P.SendMessages).toBe(0n);
    expect(locked.find((o) => o.id === 'MOD')).toEqual(STAFF);
  });

  it('restores the exact previous overwrites and preserves staff edits made during lockdown', () => {
    const locked = applyLock([V, E], ['VERIFIED', 'EVERYONE'], 'text');
    const duringLockdown = [
      ...locked,
      { id: 'NEWROLE', type: 'role' as const, allow: P.ViewChannel, deny: 0n },
    ];
    const restored = restoreTargets(duringLockdown, [V, E], ['VERIFIED', 'EVERYONE']);
    expect(restored.find((o) => o.id === 'VERIFIED')).toEqual(V);
    expect(restored.find((o) => o.id === 'EVERYONE')).toEqual(E);
    expect(restored.find((o) => o.id === 'NEWROLE')).toBeDefined();
  });

  it('removes overwrites lockdown created for targets that had none before', () => {
    const locked = applyLock([E], ['VERIFIED', 'EVERYONE'], 'text');
    expect(locked.find((o) => o.id === 'VERIFIED')).toBeDefined();
    expect(
      restoreTargets(locked, [E], ['VERIFIED', 'EVERYONE']).find((o) => o.id === 'VERIFIED'),
    ).toBeUndefined();
  });

  it('enable → disable round-trips every channel; recovers after partial failure', async () => {
    const { db } = testEnv();
    const perms = new FakePerms();
    const svc = new LockdownService(db, perms);
    const channels = ['c1', 'c2', 'c3'].map((id) => ({ id, kind: 'text' as const, overwrites: [V, E] }));
    channels.forEach((c) => perms.state.set(c.id, c.overwrites));
    perms.failOn.add('c3');
    const res = await svc.enable('g', channels, ['VERIFIED', 'EVERYONE'], 'admin', 'raid');
    expect(res).toMatchObject({ locked: 2, failed: ['c3'] });
    expect((await svc.enable('g', channels, ['VERIFIED'], 'admin', 'again')).already).toBe(true);
    perms.failOn.clear();
    const off = await svc.disable('g', (id) => Promise.resolve(perms.state.get(id) ?? null), 'admin');
    expect(off.restored).toBe(3);
    for (const c of channels)
      expect(perms.state.get(c.id)).toEqual([V, E].sort((a, b) => a.id.localeCompare(b.id)));
    expect(svc.isActive('g')).toBe(false);
  });

  it('keeps lockdown active (and retryable) when a restore fails', async () => {
    const { db } = testEnv();
    const perms = new FakePerms();
    const svc = new LockdownService(db, perms);
    await svc.enable('g', [{ id: 'c1', kind: 'text', overwrites: [V] }], ['VERIFIED'], 'a', 'r');
    perms.failOn.add('c1');
    const first = await svc.disable('g', (id) => Promise.resolve(perms.state.get(id) ?? null), 'a');
    expect(first.failed).toEqual(['c1']);
    expect(svc.isActive('g')).toBe(true);
    perms.failOn.clear();
    const second = await svc.disable('g', (id) => Promise.resolve(perms.state.get(id) ?? null), 'a');
    expect(second.restored).toBe(1);
    expect(svc.isActive('g')).toBe(false);
  });

  it('single-channel lock/unlock', async () => {
    const { db } = testEnv();
    const perms = new FakePerms();
    const svc = new LockdownService(db, perms);
    expect(
      await svc.lockChannel('g', { id: 'c', kind: 'text', overwrites: [V] }, ['VERIFIED'], 'm', 'r'),
    ).toBe(true);
    expect(
      await svc.lockChannel('g', { id: 'c', kind: 'text', overwrites: [V] }, ['VERIFIED'], 'm', 'r'),
    ).toBe(false);
    expect(await svc.unlockChannel('g', 'c', perms.state.get('c')!, 'm')).toBe(true);
    expect(perms.state.get('c')).toEqual([V]);
  });
});

describe('anti-spam heuristics', () => {
  const cfg = testConfig().moderation.antiSpam;
  const msg = (content: string, extra: Partial<{ mentionCount: number; channelId: string }> = {}) => ({
    guildId: 'g',
    channelId: extra.channelId ?? 'c',
    userId: 'u',
    content,
    mentionCount: extra.mentionCount ?? 0,
    hasAttachments: false,
  });

  it('detects bursts', () => {
    let t = 0;
    const d = new SpamDetector(cfg, () => t);
    let found = false;
    for (let n = 0; n < 9; n++) {
      t += 100;
      found ||= d.inspect(msg(`message number ${n} with distinct text`)).some((f) => f.type === 'burst');
    }
    expect(found).toBe(true);
  });
  it('detects duplicates across channels', () => {
    let t = 0;
    const d = new SpamDetector(cfg, () => t);
    const results = ['a', 'b', 'c', 'd'].map(
      (ch) => ((t += 3000), d.inspect(msg('Join my server for free crypto now!!', { channelId: ch }))),
    );
    expect(results.at(-1)!.some((f) => f.type === 'duplicate' && f.channels === 4)).toBe(true);
  });
  it('detects mention spam and suspicious links', () => {
    const d = new SpamDetector(cfg);
    expect(d.inspect(msg('hi', { mentionCount: 8 })).some((f) => f.type === 'mentions')).toBe(true);
    expect(d.inspect(msg('claim free nitro https://dlscord-gift.ru/x')).some((f) => f.type === 'link')).toBe(
      true,
    );
  });
  it('does not flag ordinary conversation', () => {
    const d = new SpamDetector(cfg);
    expect(d.inspect(msg('Interesting paper on senolytics: https://pubmed.ncbi.nlm.nih.gov/12345/'))).toEqual(
      [],
    );
  });
});
