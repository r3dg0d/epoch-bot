import { describe, expect, it } from 'vitest';
import { edition } from '../../src/annual/data.js';
import { AnnualStore, calibration, score, type Status } from '../../src/annual/store.js';
import { testEnv } from '../helpers/env.js';

const e = edition(2027);
const g = 'g1';
const src = 'https://example.org/proof';
const at = (d: string) => Date.parse(`${d}T20:00:00Z`);
function setup(start = '2027-01-10') {
  const { db } = testEnv();
  const t = { now: at(start) };
  const s = new AnnualStore(db, () => t.now);
  const p = (id: string) => e.byId.get(id)!;
  const settle = (id: string, status: Status, occurredAt?: number) =>
    s.resolve(g, e, p(id), { status, reason: 'r', source: src, occurredAt, actor: 'founder' });
  return { db, s, p, settle, day: (d: string) => (t.now = at(d)) };
}

describe('scoring', () => {
  it('computes Brier, one-sided accuracy and calibration', () => {
    const r = score([
      { p: 0.9, o: 1 },
      { p: 0.2, o: 1 },
      { p: 0.5, o: 0 },
    ]);
    expect(r.brier).toBeCloseTo((0.01 + 0.64 + 0.25) / 3);
    expect(r).toMatchObject({ n: 3, accuracy: 0.5, even: 1 });
    expect(score([])).toMatchObject({ n: 0, brier: null, accuracy: null });
    const c = calibration([
      { p: 0.7, o: 1 },
      { p: 0.7, o: 0 },
      { p: 1, o: 1 },
    ]);
    expect(c[7]).toMatchObject({ n: 2, observed: 0.5 });
    expect(c[9]!.n).toBe(1);
  });
});

describe('resolution', () => {
  it('never resolves NO before the deadline and needs a source for YES and NO', () => {
    const { s, p, settle, day } = setup();
    expect(settle('VIN-005', 'no')).toMatch(/before its deadline/);
    expect(s.resolve(g, e, p('VIN-005'), { status: 'yes', reason: 'x', actor: 'f' })).toMatch(/source/);
    expect(settle('VIN-005', 'yes', at('2027-02-01'))).toMatch(/future/);
    expect(s.status(g, 2027, 'VIN-005')).toBe('pending');
    day('2028-01-02');
    expect(settle('VIN-005', 'no')).toBeNull();
  });

  it('keeps an append-only public history that can be corrected but not rewritten', () => {
    const { db, s, settle } = setup();
    expect(settle('VIN-001', 'yes')).toBeNull();
    expect(settle('VIN-001', 'yes')).toMatch(/already/);
    expect(settle('VIN-001', 'ambiguous')).toBeNull();
    expect(s.history(g, 2027, 'VIN-001').map((h) => h.status)).toEqual(['yes', 'ambiguous']);
    expect(() => db.run("UPDATE annual_resolutions SET status = 'no'")).toThrow(/append-only/);
    expect(() => db.run('DELETE FROM annual_resolutions')).toThrow(/append-only/);
    expect(s.outcomes(g, 2027).size).toBe(0);
  });

  it('moves only passed deadlines to review, once', () => {
    const { s, day } = setup();
    expect(s.openReviews(g, e)).toEqual([]);
    day('2027-04-02');
    expect(s.openReviews(g, e).sort()).toEqual(['PAL-088', 'PAL-240', 'VIN-021']);
    expect(s.openReviews(g, e)).toEqual([]);
    day('2028-01-02');
    expect(s.openReviews(g, e)).toHaveLength(347);
  });

  it('locks the baseline hash on first use', () => {
    const { s } = setup();
    s.verifyBaseline(e);
    s.verifyBaseline(e);
    expect(() => s.verifyBaseline({ ...e, baselineSha256: 'x' })).toThrow(/changed/);
  });
});

describe('member forecasts', () => {
  it('stores revisions, one standing forecast each, and closes with the question', () => {
    const { db, s, p, settle } = setup();
    const v = p('VIN-005');
    expect(s.submit(g, e, v, 'a', 0.3)).toBeNull();
    expect(s.submit(g, e, v, 'a', 0.3)).toBeNull();
    expect(s.submit(g, e, v, 'a', 0.6)).toBeNull();
    expect(s.submit(g, e, v, 'b', 0.2)).toBeNull();
    expect(s.submit(g, e, v, 'b', 1.2)).toMatch(/0 to 100/);
    expect(s.revisions(g, 2027, 'a', 'VIN-005').map((r) => r.probability)).toEqual([0.3, 0.6]);
    expect(s.community(g, 2027, 'VIN-005')).toEqual({ n: 2, median: 0.4, mean: 0.4 });
    expect(s.community('other', 2027, 'VIN-005').n).toBe(0);
    expect(() => db.run('UPDATE annual_forecasts SET probability = 1')).toThrow(/append-only/);
    settle('VIN-005', 'yes');
    expect(s.submit(g, e, v, 'c', 0.9)).toMatch(/closed/);
  });

  it('does not score forecasts made after the event happened', () => {
    const { s, p, settle, day } = setup();
    s.submit(g, e, p('VIN-005'), 'early', 0.4);
    day('2027-03-10');
    s.submit(g, e, p('VIN-005'), 'early', 0.99);
    s.submit(g, e, p('VIN-005'), 'late', 0.99);
    day('2027-03-12');
    settle('VIN-005', 'yes', at('2027-03-05'));
    const rows = s.memberRows(g, 2027);
    expect(rows.get('early')).toEqual([{ id: 'VIN-005', p: 0.4, o: 1 }]);
    expect(rows.has('late')).toBe(false);
  });

  it('ranks only after ten scored forecasts and compares founders on matched questions', () => {
    const { s, p, settle, day } = setup();
    const ids = Array.from({ length: 10 }, (_, i) => `VIN-${String(i + 1).padStart(3, '0')}`);
    for (const id of ids) s.submit(g, e, p(id), 'a', 1);
    s.submit(g, e, p('VIN-001'), 'b', 0.5);
    day('2027-02-01');
    for (const id of ids) settle(id, 'yes');
    const board = s.leaderboard(g, e);
    expect(board.map((r) => r.user ?? r.name)).toEqual(['a', 'Vincent']);
    expect(board[0]!.brier).toBe(0);
    expect(s.matched(g, e, 'b', 'VIN')).toMatchObject({ member: { n: 1 }, founder: { n: 1 } });
    expect(s.matched(g, e, 'b', 'PAL').member.n).toBe(0);
  });

  it('forgets a member and exports no member data', () => {
    const { s, p, settle } = setup();
    for (const u of ['u1', 'u2', 'u3', 'u4', 'u5']) s.submit(g, e, p('VIN-005'), u, 0.5);
    s.setAnonymous(g, 'u1', true);
    expect(s.isAnonymous(g, 'u1')).toBe(true);
    s.addEvidence(g, 2027, 'VIN-007', { kind: 'lead', url: src, title: 'rumour', by: null });
    expect(s.tracker(g, 2027).predictions).toEqual({});
    settle('VIN-005', 'yes');
    const out = JSON.stringify(s.tracker(g, 2027));
    expect(out).toContain('"n":5');
    expect(out).not.toMatch(/u1|founder|rumour/);
    expect(s.forget(g, 'u1')).toBe(2);
    expect(s.community(g, 2027, 'VIN-005').n).toBe(4);
  });

  it('promotes a lead to evidence and ignores duplicates', () => {
    const { s } = setup();
    const add = (kind: 'lead' | 'evidence') =>
      s.addEvidence(g, 2027, 'VIN-005', { kind, url: src, title: kind, by: null });
    expect([add('lead'), add('lead'), add('evidence'), add('evidence'), add('lead')]).toEqual([
      true,
      false,
      true,
      false,
      false,
    ]);
    expect(s.evidence(g, 2027, 'evidence', 'VIN-005')).toHaveLength(1);
    expect(s.evidence(g, 2027, 'lead')).toHaveLength(0);
  });
});
