import { beforeEach, describe, expect, it } from 'vitest';
import {
  answerMatches,
  generateChallenge,
  hashAnswer,
  normalizeAnswer,
} from '../../src/verification/challenges.js';
import { VerificationService, type MemberRoleOps } from '../../src/verification/service.js';
import { ResourceStore } from '../../src/provisioning/store.js';
import { testEnv } from '../helpers/env.js';

// MOCKED: role changes go to an in-memory recorder, not Discord.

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
  has(u: string, id: string) {
    return this.roles.get(u)?.has(id) ?? false;
  }
}

const G = '100000000000000001';
const U = '200000000000000002';
const DAY = 864e5;

function setup(overrides: Record<string, string> = {}) {
  const env = testEnv(overrides);
  let now = Date.UTC(2026, 10, 24);
  const store = new ResourceStore(env.db);
  store.set(G, 'role:verified', 'role', 'R_VERIFIED');
  store.set(G, 'role:member', 'role', 'R_MEMBER');
  store.set(G, 'role:unverified', 'role', 'R_UNVERIFIED');
  const roles = new FakeRoles();
  const svc = new VerificationService(env.db, env.settings, store, roles, env.log, () => now);
  return { ...env, svc, roles, store, tick: (ms: number) => (now += ms), now: () => now };
}

/** Find the correct answer by brute force against the stored hash (test-only; the hash is salted). */
function solve(env: ReturnType<typeof setup>, challengeId: string): string {
  const row = env.db.get<{ answer_hash: string; salt: string }>(
    'SELECT answer_hash, salt FROM verification_challenges WHERE id = ?',
    [challengeId],
  )!;
  const candidates = [...Array(20).keys()]
    .map(String)
    .concat([
      'build',
      'the',
      'future',
      'together',
      'evidence',
      'before',
      'excitement',
      'curiosity',
      'drives',
      'discovery',
      'next',
      'epoch',
      'begins',
      'question',
      'every',
      'assumption',
      'science',
      'advances',
      'through',
      'doubt',
    ]);
  return candidates.find((c) => answerMatches(c, row.answer_hash, row.salt))!;
}

describe('challenge generation', () => {
  it('visual challenges have 5 options and a valid index answer', () => {
    for (let n = 0; n < 50; n++) {
      const c = generateChallenge('visual');
      expect(c.options).toHaveLength(5);
      expect(Number(c.answer)).toBeGreaterThanOrEqual(0);
      expect(c.prompt).toContain(c.options![Number(c.answer)]!.label);
    }
  });
  it('text challenges are answerable without imagery', () => {
    for (let n = 0; n < 50; n++) {
      const c = generateChallenge('text');
      expect(c.options).toBeUndefined();
      expect(c.answer.length).toBeGreaterThan(0);
    }
  });
  it('answers are hashed with per-challenge salt and normalised', () => {
    expect(normalizeAnswer('  Future! ')).toBe('future');
    const h1 = hashAnswer('7', 'a');
    expect(h1).not.toBe(hashAnswer('7', 'b'));
    expect(answerMatches(' 7 ', h1, 'a')).toBe(true);
    expect(answerMatches('8', h1, 'a')).toBe(false);
  });
});

describe('verification flow', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => (env = setup()));

  it('gates new members with the Unverified role', async () => {
    const res = await env.svc.onJoin(G, U, env.now() - 30 * DAY, false);
    expect(res.gated).toBe(true);
    expect(env.roles.has(U, 'R_UNVERIFIED')).toBe(true);
  });

  it('requires rules acknowledgement before a challenge', async () => {
    await env.svc.onJoin(G, U, env.now() - 30 * DAY, false);
    expect(env.svc.begin(G, U, []).kind).toBe('needs-ack');
    env.svc.acknowledgeRules(G, U);
    expect(env.svc.begin(G, U, []).kind).toBe('challenge');
  });

  it('grants Verified + Member and removes Unverified on success', async () => {
    await env.svc.onJoin(G, U, env.now() - 30 * DAY, false);
    env.svc.acknowledgeRules(G, U);
    const ch = env.svc.issue(G, U, 'text');
    if (ch.kind !== 'challenge') throw new Error('expected challenge');
    const res = await env.svc.submit(G, U, ch.id, solve(env, ch.id), env.now() - 30 * DAY);
    expect(res.kind).toBe('verified');
    expect(env.roles.has(U, 'R_VERIFIED')).toBe(true);
    expect(env.roles.has(U, 'R_MEMBER')).toBe(true);
    expect(env.roles.has(U, 'R_UNVERIFIED')).toBe(false);
    expect(env.svc.status(G, U).events.map((e) => e.event)).toContain('challenge-passed');
  });

  it('counts failures and locks out after max attempts with a cooldown', async () => {
    env.svc.acknowledgeRules(G, U);
    for (let n = 1; n <= 2; n++) {
      const ch = env.svc.issue(G, U, 'visual');
      if (ch.kind !== 'challenge') throw new Error();
      const wrong = String((Number(solve(env, ch.id)) + 1) % 5);
      const r = await env.svc.submit(G, U, ch.id, wrong, 0);
      expect(r).toEqual({ kind: 'wrong', attemptsLeft: 3 - n });
    }
    const ch = env.svc.issue(G, U, 'visual');
    if (ch.kind !== 'challenge') throw new Error();
    const r = await env.svc.submit(G, U, ch.id, String((Number(solve(env, ch.id)) + 1) % 5), 0);
    expect(r.kind).toBe('locked');
    expect(env.svc.begin(G, U, []).kind).toBe('cooldown');
    env.tick(601_000);
    expect(env.svc.begin(G, U, []).kind).toBe('challenge');
  });

  it('expires challenges automatically', async () => {
    env.svc.acknowledgeRules(G, U);
    const ch = env.svc.issue(G, U, 'text');
    if (ch.kind !== 'challenge') throw new Error();
    env.tick(301_000);
    expect((await env.svc.submit(G, U, ch.id, solve(env, ch.id), 0)).kind).toBe('expired');
  });

  it('rejects replayed, superseded, and foreign challenge submissions', async () => {
    env.svc.acknowledgeRules(G, U);
    const first = env.svc.issue(G, U, 'text');
    const second = env.svc.issue(G, U, 'text');
    if (first.kind !== 'challenge' || second.kind !== 'challenge') throw new Error();
    expect((await env.svc.submit(G, U, first.id, solve(env, first.id), 0)).kind).toBe('invalid'); // superseded
    expect((await env.svc.submit(G, '999999999999999999', second.id, solve(env, second.id), 0)).kind).toBe(
      'invalid',
    ); // other user
    const answer = solve(env, second.id);
    expect((await env.svc.submit(G, U, second.id, answer, 0)).kind).toBe('verified');
    expect((await env.svc.submit(G, U, second.id, answer, 0)).kind).toBe('invalid'); // replay
  });

  it('sends young accounts to staff review instead of granting access', async () => {
    env.svc.acknowledgeRules(G, U);
    const ch = env.svc.issue(G, U, 'text');
    if (ch.kind !== 'challenge') throw new Error();
    const res = await env.svc.submit(G, U, ch.id, solve(env, ch.id), env.now() - 2 * DAY);
    expect(res.kind).toBe('review');
    expect(env.roles.has(U, 'R_VERIFIED')).toBe(false);
    expect(
      env.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM review_queue WHERE kind = 'verification'")!.n,
    ).toBe(1);
    await env.svc.approve(G, U, 'mod');
    expect(env.roles.has(U, 'R_VERIFIED')).toBe(true);
  });

  it('manual-review mode queues every successful challenge', async () => {
    const e = setup({ VERIFICATION_MANUAL_REVIEW: 'true' });
    e.svc.acknowledgeRules(G, U);
    const ch = e.svc.issue(G, U, 'text');
    if (ch.kind !== 'challenge') throw new Error();
    expect((await e.svc.submit(G, U, ch.id, solve(e, ch.id), 0)).kind).toBe('review');
  });

  it('denied members cannot restart until reset', async () => {
    env.svc.acknowledgeRules(G, U);
    await env.svc.deny(G, U, 'mod', 'spam account');
    expect(env.svc.begin(G, U, []).kind).toBe('denied');
    await env.svc.reset(G, U, 'mod', false);
    expect(env.svc.begin(G, U, []).kind).toBe('needs-ack');
  });

  it('detects join raids within the configured window', async () => {
    let last;
    for (let n = 0; n < 10; n++)
      last = await env.svc.onJoin(G, `30000000000000000${n}`, env.now() - 30 * DAY, false);
    expect(last?.raid).toBe(true);
    env.tick(120_000);
    expect((await env.svc.onJoin(G, '400000000000000000', env.now() - 30 * DAY, false)).raid).toBe(false);
  });

  it('restores access for returning verified members without re-verification', async () => {
    env.svc.acknowledgeRules(G, U);
    const ch = env.svc.issue(G, U, 'text');
    if (ch.kind !== 'challenge') throw new Error();
    await env.svc.submit(G, U, ch.id, solve(env, ch.id), 0);
    env.roles.roles.clear();
    const res = await env.svc.onJoin(G, U, 0, false);
    expect(res.gated).toBe(false);
    expect(env.roles.has(U, 'R_VERIFIED')).toBe(true);
  });
});
