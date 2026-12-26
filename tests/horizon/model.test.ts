import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Database, openDatabase, readMigrations } from '../../src/database/db.js';
import { EngagementService } from '../../src/engagement/service.js';
import { entryEmbed } from '../../src/horizon/messages.js';
import {
  ENTRY_LIMITS,
  HORIZON_SCHEDULES,
  HORIZON_TZ,
  HorizonStore,
  MILESTONE_LIMIT,
  calendarYear,
  checkDraft,
  computeResults,
  content,
  dates,
  editionYear,
  isRevealed,
  phase,
  sourceUrls,
  type Ballot,
  type Entry,
} from '../../src/horizon/model.js';
import { backupDatabase, rehearseRestore } from '../../src/services/backup.js';
import { embedSize } from '../../src/services/embeds.js';
import { nextRunAt } from '../../src/services/scheduler.js';
import { goodDraft } from '../helpers/horizon.js';

const G = 'g1';
const d27 = dates(2027);
/** Wall-clock time in Los Angeles, computed by the platform's own time-zone data. */
const pacific = (ms: number) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Los_Angeles',
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(ms);

describe('Horizon calendar', () => {
  it('matches the published 2027 schedule to the second', () => {
    expect([
      d27.teaser,
      d27.launch,
      d27.submissionsClose,
      d27.votingOpen,
      d27.votingClose,
      d27.winners,
    ]).toEqual([1798747200, 1798833600, 1799999940, 1800043200, 1800604740, 1800648000].map((s) => s * 1000));
  });
  it('falls on the same Pacific wall-clock times in every edition', () => {
    for (let y = 2027; y <= 2060; y++) {
      const d = dates(y);
      expect(pacific(d.teaser)).toBe(`${y - 1}-12-31 12:00:00`);
      expect(pacific(d.launch)).toBe(`${y}-01-01 12:00:00`);
      expect(pacific(d.submissionsClose)).toBe(`${y}-01-14 23:59:00`);
      expect(pacific(d.votingOpen)).toBe(`${y}-01-15 12:00:00`);
      expect(pacific(d.votingClose)).toBe(`${y}-01-21 23:59:00`);
      expect(pacific(d.winners)).toBe(`${y}-01-22 12:00:00`);
    }
  });
  it('changes phase exactly at each boundary', () => {
    const edges = [
      [d27.teaser, 'preparing', 'teaser'],
      [d27.launch, 'teaser', 'submissions'],
      [d27.submissionsClose, 'submissions', 'review'],
      [d27.votingOpen, 'review', 'voting'],
      [d27.votingClose, 'voting', 'tally'],
      [d27.winners, 'tally', 'finished'],
    ] as const;
    for (const [at, before, after] of edges) {
      expect(phase(2027, at - 1)).toBe(before);
      expect(phase(2027, at)).toBe(after);
    }
    expect(isRevealed(d27.teaser - 1)).toBe(false);
    expect(isRevealed(d27.teaser)).toBe(true);
  });
  it('rolls over to the next edition in December, Pacific time', () => {
    expect(editionYear(Date.UTC(2026, 11, 26))).toBe(2027);
    expect(editionYear(d27.winners)).toBe(2027);
    expect(editionYear(Date.UTC(2027, 11, 1, 7, 59))).toBe(2027);
    expect(editionYear(Date.UTC(2027, 11, 1, 8))).toBe(2028);
    expect(editionYear(dates(2028).teaser)).toBe(2028);
    expect(calendarYear(dates(2028).teaser)).toBe(2027);
  });
  it('runs on the minute at every noon announcement and within a minute of each deadline', () => {
    const soonest = (at: number) =>
      Math.min(...HORIZON_SCHEDULES.map((s) => nextRunAt(s.cron, HORIZON_TZ, at - 1000)));
    for (const y of [2027, 2028]) {
      const d = dates(y);
      for (const at of [d.teaser, d.launch, d.votingOpen, d.winners]) expect(soonest(at)).toBe(at);
      for (const at of [d.submissionsClose, d.votingClose])
        expect(soonest(at) - at).toBeLessThanOrEqual(60_000);
    }
  });
});

describe('Horizon entry checks', () => {
  it('accepts a complete draft and lists everything missing from an incomplete one', () => {
    const { entry, problems } = checkDraft(goodDraft(), 2027);
    expect(problems).toEqual([]);
    expect(entry).toMatchObject({ confidence: 35, field: 'Advanced materials' });
    expect(entry!.milestones).toHaveLength(4);
    expect(checkDraft({}, 2027).problems.length).toBeGreaterThan(10);
    expect(checkDraft(goodDraft({ m2: '' }), 2027).problems).toEqual(['Add a 2047 milestone.']);
  });
  it.each(['', 'NaN', '-1', '101', '1e2', 'Infinity', '50.5', '999'])(
    'rejects confidence %j',
    (confidence) => {
      expect(checkDraft(goodDraft({ confidence }), 2027).entry).toBeNull();
    },
  );
  it('enforces lengths and the field list', () => {
    expect(checkDraft(goodDraft({ field: 'Astrology' }), 2027).entry).toBeNull();
    expect(checkDraft(goodDraft({ impact: 'x'.repeat(ENTRY_LIMITS.impact + 1) }), 2027).entry).toBeNull();
    expect(checkDraft(goodDraft({ m0: 'x'.repeat(MILESTONE_LIMIT + 1) }), 2027).entry).toBeNull();
  });
  it('counts only distinct public web links as sources', () => {
    expect(
      sourceUrls('https://a.org/x, http://www.a.org/x/ https://a.org/x#part https://a.org/x?utm_source=q'),
    ).toHaveLength(1);
    expect(sourceUrls('(https://en.wikipedia.org/wiki/Fusion_(physics)) and https://b.edu/y.')).toEqual([
      'https://en.wikipedia.org/wiki/Fusion_(physics)',
      'https://b.edu/y',
    ]);
    for (const bad of [
      'javascript:alert(1)',
      'ftp://a.org/x',
      'file:///etc/passwd',
      'http://localhost/x',
      'http://127.0.0.1/x',
      'http://[::1]/x',
      'http://2130706433/',
      'https://user:pw@a.org/x',
      'https://intranet/x',
    ])
      expect(sourceUrls(bad), bad).toEqual([]);
  });
  it('neutralises mentions, disguised links and direction overrides', () => {
    const { entry } = checkDraft(
      goodDraft({
        title: 'Safe @everyone <@&123456789012345678> title\u202e',
        current: '[official paper](https://evil.example) with enough text',
      }),
      2027,
    );
    const text = JSON.stringify(entryEmbed(fakeEntry(1, 'a', 0, entry!)).toJSON());
    expect(text).not.toContain('@everyone');
    expect(text).not.toContain('<@&');
    expect(text).not.toContain('](');
    expect(text).not.toContain('\u202e');
  });
  it('shows a maximum-length entry in one embed without cutting anything', () => {
    const fill = Object.fromEntries(Object.entries(ENTRY_LIMITS).map(([k, n]) => [k, 'x'.repeat(n)]));
    const sources = `https://a.org/${'x'.repeat(330)} https://b.org/${'y'.repeat(330)}`;
    const m = 'm'.repeat(MILESTONE_LIMIT);
    const { entry, problems } = checkDraft(
      { ...fill, sources, field: 'Brain-computer interfaces', confidence: '100', m0: m, m1: m, m2: m, m3: m },
      2027,
    );
    expect(problems).toEqual([]);
    const e = entryEmbed({
      ...fakeEntry(999999, '123456789012345678901', 1.8e12, entry!),
      revision: 999,
    }).setFooter({ text: 'EPOCH Horizon 2027 • entry-999999-r999' });
    expect(embedSize(e)).toBeLessThanOrEqual(6000);
    expect(e.data.fields).toHaveLength(10);
    expect(JSON.stringify(e.data)).not.toContain('…');
  });
});

function fakeEntry(
  id: number,
  author: string,
  created = id,
  payload = checkDraft(goodDraft(), 2027).entry!,
): Entry {
  return {
    id,
    guild_id: G,
    year: 2027,
    author_id: author,
    created_at: created,
    revised_at: created,
    revision: 1,
    payload: JSON.stringify(payload),
    thread_id: null,
    synced_revision: 0,
    excluded_at: null,
    exclusion_reason: null,
  };
}
const ballot = (entry: number, voter: string, r: number[]): Ballot => ({
  entry_id: entry,
  voter_id: voter,
  impact: r[0]!,
  plausibility: r[1]!,
  originality: r[2]!,
  research: r[3]!,
  explanation: r[4]!,
});
const flat = (entry: number, voter: string, n: number) => ballot(entry, voter, [n, n, n, n, n]);

describe('Horizon scoring', () => {
  it('uses the neutral prior and awards nothing without ballots', () => {
    const r = computeResults(2027, [fakeEntry(1, 'a')], []);
    expect(r.priorMean).toBe(3);
    expect(r.podium).toEqual([]);
    expect(Object.values(r.secondary).every((x) => x === null)).toBe(true);
    expect(r.ranked[0]).toMatchObject({ ratings: 0, rank: null });
  });
  it('matches a hand-calculated example', () => {
    // Entry 1: (.3×5+.25×4+.2×3+.15×2+.1×1)=3.5 and 4.0 → m=3.75. Entry 2: 2.0 and 2.0. μ=(3.5+4+2+2)/4=2.875.
    const r = computeResults(
      2027,
      [fakeEntry(1, 'a'), fakeEntry(2, 'b')],
      [ballot(1, 'x', [5, 4, 3, 2, 1]), flat(1, 'y', 4), flat(2, 'x', 2), flat(2, 'y', 2)],
    );
    expect(r.priorMean).toBeCloseTo(2.875, 6);
    expect(r.ranked[0]!.raw).toBeCloseTo(3.75, 6);
    expect(r.ranked[0]!.score).toBeCloseTo((2 * 3.75 + 3 * 2.875) / 5, 5);
    expect(r.ranked[1]!.score).toBeCloseTo((2 * 2 + 3 * 2.875) / 5, 5);
  });
  it('equals the published formula for arbitrary uneven ballots', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) % 5) + 1;
    const entries = [1, 2, 3, 4, 5].map((i) => fakeEntry(i, `author${i}`));
    const ballots = entries.flatMap((e, i) =>
      Array.from({ length: [1, 2, 7, 20, 40][i]! }, (_, v) =>
        ballot(e.id, `v${v}`, [rnd(), rnd(), rnd(), rnd(), rnd()]),
      ),
    );
    const w = (b: Ballot) =>
      0.3 * b.impact + 0.25 * b.plausibility + 0.2 * b.originality + 0.15 * b.research + 0.1 * b.explanation;
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const mu = avg(ballots.map(w));
    const r = computeResults(2027, entries, ballots);
    for (const row of r.ranked) {
      const mine = ballots.filter((b) => b.entry_id === row.entryId).map(w);
      expect(row.score).toBeCloseTo((mine.length * avg(mine) + 3 * mu) / (mine.length + 3), 4);
    }
    // One rater is not enough to rank, however high the score.
    expect(r.ranked.find((x) => x.entryId === 1)!.rank).toBeNull();
    expect(r.ranked.at(-1)!.entryId).toBe(1);
  });
  it('does not let two perfect ballots beat broad strong support', () => {
    const r = computeResults(
      2027,
      [fakeEntry(1, 'a'), fakeEntry(2, 'b'), fakeEntry(3, 'c')],
      [
        flat(1, 'v1', 5),
        flat(1, 'v2', 5),
        ...Array.from({ length: 25 }, (_, i) =>
          ballot(2, `v${i}`, i % 5 ? [5, 5, 5, 5, 5] : [4, 4, 4, 4, 4]),
        ),
        ...Array.from({ length: 25 }, (_, i) => flat(3, `v${i}`, 2)),
      ],
    );
    expect(r.podium[0]!.entryId).toBe(2);
    expect(r.secondary['Community Favorite']!.entryId).toBe(1);
  });
  it('breaks ties by impact, plausibility, time and then number', () => {
    // Same total: +1 impact and −1.2… is impossible with integers, so compare 30% against 20%+10%.
    const impact = [4, 3, 3, 3, 3];
    const other = [3, 3, 4, 3, 4];
    const run = (a: Entry, b: Entry, ra: number[], rb: number[]) =>
      computeResults(
        2027,
        [a, b],
        ['v1', 'v2'].flatMap((v) => [ballot(a.id, v, ra), ballot(b.id, v, rb)]),
      ).ranked.map((x) => x.entryId);
    expect(run(fakeEntry(1, 'a', 1), fakeEntry(2, 'b', 2), other, impact)).toEqual([2, 1]);
    expect(run(fakeEntry(1, 'a', 9), fakeEntry(2, 'b', 2), impact, impact)).toEqual([2, 1]);
    expect(run(fakeEntry(2, 'a', 5), fakeEntry(1, 'b', 5), impact, impact)).toEqual([1, 2]);
  });
  it('ignores self-votes and ballots for excluded entries, including in the pooled mean', () => {
    const out = { ...fakeEntry(2, 'b'), excluded_at: 5 };
    const r = computeResults(
      2027,
      [fakeEntry(1, 'a'), out],
      [flat(1, 'a', 5), flat(1, 'x', 3), flat(1, 'y', 3), flat(2, 'x', 1), flat(2, 'y', 1)],
    );
    expect(r.ranked).toHaveLength(1);
    expect(r.ranked[0]!.ratings).toBe(2);
    expect(r.priorMean).toBe(3);
  });
});

describe('Horizon storage', () => {
  let tmp: string;
  let now: number;
  let db: Database;
  let store: HorizonStore;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'horizon-'));
    now = d27.launch;
    db = openDatabase(join(tmp, 'h.db'));
    store = new HorizonStore(db, () => now);
  });
  afterEach(() => {
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  const ratings = [5, 4, 3, 2, 1];
  const vote = (entry: number, voter: string, r = ratings, guild = G) =>
    store.vote(guild, entry, voter, r, d27.launch - 1, 0);

  it('keeps one entry per author, every revision and the original', () => {
    const first = store.submit(G, 'a', goodDraft());
    now += 1000;
    const second = store.submit(G, 'a', goodDraft({ title: 'A sharper title' }));
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({ revision: 2, created_at: first.created_at });
    expect(store.submit(G, 'a', goodDraft({ title: 'A sharper title' })).revision).toBe(2);
    expect(store.revision(first.id, 1)!.payload).toBe(first.payload);
    expect(content(store.get(G, first.id)!).title).toBe('A sharper title');
    expect(store.list(G, 2027)).toHaveLength(1);
  });
  it('saves drafts step by step and turns them into an entry only on submission', () => {
    const { sources, ...rest } = goodDraft();
    store.saveDraft(G, 'a', rest);
    expect(() => store.submit(G, 'a')).toThrow('Sources is empty');
    expect(store.list(G, 2027)).toHaveLength(0);
    store.saveDraft(G, 'a', { sources: sources! });
    expect(store.draft(G, 'a')).toMatchObject({ title: rest.title, sources });
    store.submit(G, 'a');
    expect(db.all('SELECT * FROM horizon_drafts')).toEqual([]);
    // Revising starts from the accepted entry, and leaves it alone until submitted again.
    store.saveDraft(G, 'a', { title: 'Unfinished thought' });
    expect(content(store.own(G, 2027, 'a')!).title).toBe(goodDraft().title);
    expect(store.draft(G, 'a')).toMatchObject({ title: 'Unfinished thought', confidence: '35' });
  });
  it('enforces the submission window at the exact timestamps', () => {
    now = d27.launch - 1;
    expect(() => store.submit(G, 'a', goodDraft())).toThrow('Submissions are not open');
    now = d27.submissionsClose - 1;
    store.submit(G, 'a', goodDraft());
    now = d27.submissionsClose;
    expect(() => store.submit(G, 'a', goodDraft({ title: 'Too late now' }))).toThrow('not open');
    expect(() => store.saveDraft(G, 'a', { title: 'x' })).toThrow('not open');
    expect(store.own(G, 2027, 'a')!.revision).toBe(1);
  });
  it('enforces the voting window, eligibility and one ballot per entry', () => {
    const e = store.submit(G, 'a', goodDraft());
    expect(() => vote(e.id, 'v')).toThrow('Voting is not open');
    now = d27.votingOpen;
    vote(e.id, 'v');
    vote(e.id, 'v', [1, 1, 1, 1, 1]);
    expect(db.all('SELECT * FROM horizon_ballots')).toHaveLength(1);
    expect(db.get('SELECT impact FROM horizon_ballots')).toEqual({ impact: 1 });
    expect(() => vote(e.id, 'a')).toThrow('your own entry');
    expect(() => store.vote(G, e.id, 'late', ratings, d27.launch + 1, 0)).toThrow('before the launch');
    expect(() => store.vote(G, e.id, 'new', ratings, 0, d27.launch - 6 * 864e5)).toThrow('seven days');
    store.vote(G, e.id, 'edge', ratings, d27.launch, d27.launch - 7 * 864e5);
    for (const bad of [
      [0, 1, 1, 1, 1],
      [6, 1, 1, 1, 1],
      [1.5, 1, 1, 1, 1],
      [1, 1, 1, 1],
      [NaN, 1, 1, 1, 1],
    ])
      expect(() => vote(e.id, 'v2', bad)).toThrow('integer from 1 to 5');
    expect(() => vote(e.id, 'v', ratings, 'another-guild')).toThrow('not open for ratings');
    now = d27.votingClose - 1;
    vote(e.id, 'v3');
    now = d27.votingClose;
    expect(() => vote(e.id, 'v', ratings)).toThrow('Voting is not open');
  });
  it('blocks everything while paused and keeps the deadlines', () => {
    const e = store.submit(G, 'a', goodDraft());
    store.setPaused(G, 2027, true);
    expect(() => store.submit(G, 'b', goodDraft())).toThrow('paused');
    now = d27.votingOpen;
    expect(() => vote(e.id, 'v')).toThrow('paused');
    now = d27.winners;
    expect(() => store.finalize(G, 2027)).toThrow('not available');
    store.setPaused(G, 2027, false);
    expect(store.finalize(G, 2027).year).toBe(2027);
  });
  it('finalizes once, applies exclusions and freezes the edition in the database itself', () => {
    const [a, b] = ['a', 'b'].map((u) => store.submit(G, u, goodDraft({ title: `Entry by ${u}` })));
    store.submit('other-guild', 'z', goodDraft());
    now = d27.votingOpen;
    for (const v of ['v1', 'v2', 'cheat']) {
      vote(a!.id, v, [2, 2, 2, 2, 2]);
      vote(b!.id, v, [4, 4, 4, 4, 4]);
    }
    store.excludeVoter(G, 2027, 'cheat', 'Alternate account');
    expect(() => vote(a!.id, 'cheat')).toThrow('excluded you');
    expect(() => store.finalize(G, 2027)).toThrow('not available');
    now = d27.winners;
    const result = store.finalize(G, 2027);
    expect(result.ranked.map((r) => [r.entryId, r.ratings, r.rank])).toEqual([
      [b!.id, 2, 1],
      [a!.id, 2, 2],
    ]);
    now += 1e9;
    expect(store.finalize(G, 2027)).toEqual(result);
    expect(() => store.excludeEntry(G, a!.id, 'too late')).toThrow('final');
    for (const sql of [
      `UPDATE horizon_editions SET results_json='{}' WHERE guild_id='g1'`,
      `UPDATE horizon_entries SET payload='{}' WHERE id=${a!.id}`,
      `UPDATE horizon_ballots SET impact=5`,
      `INSERT INTO horizon_ballots VALUES(${a!.id},'v9',5,5,5,5,5,1)`,
      `UPDATE horizon_revisions SET payload='{}'`,
      `DELETE FROM horizon_revisions`,
    ])
      expect(() => db.exec(sql), sql).toThrow(/final|append-only/);
  });
  it('forgets a member’s drafts and ballots, but not published entries or final results', () => {
    const e = store.submit(G, 'a', goodDraft());
    store.saveDraft(G, 'v', { title: 'Private' });
    now = d27.votingOpen;
    vote(e.id, 'v');
    vote(e.id, 'w');
    now = d27.winners;
    const result = store.finalize(G, 2027);
    const engagement = new EngagementService(db);
    expect(engagement.forgetMember(G, 'v')).toBe(1);
    expect(engagement.forgetMember(G, 'a')).toBe(0);
    expect(db.all('SELECT voter_id FROM horizon_ballots')).toEqual([{ voter_id: 'w' }]);
    expect(store.results(G, 2027)).toEqual(result);
  });
  it('lets staff reverse an exclusion before results are final', () => {
    const e = store.submit(G, 'a', goodDraft());
    store.excludeEntry(G, e.id, 'Fabricated source');
    expect(() => store.submit(G, 'a', goodDraft({ title: 'Trying again' }))).toThrow('excluded by staff');
    expect(() => store.excludeEntry(G, e.id, 'again')).toThrow('already excluded');
    store.excludeEntry(G, e.id, 'Source verified', true);
    expect(store.submit(G, 'a', goodDraft({ title: 'Trying again' })).revision).toBe(2);
    store.excludeVoter(G, 2027, 'v', 'Brigading');
    store.excludeVoter(G, 2027, 'v', 'Mistaken identity', true);
    expect(() => store.excludeVoter(G, 2027, 'v', 'x', true)).toThrow('not excluded');
  });
  it('rejects invalid rows at the database level', () => {
    const e = store.submit(G, 'a', goodDraft());
    for (const sql of [
      `INSERT INTO horizon_ballots VALUES(${e.id},'v',6,1,1,1,1,1)`,
      `INSERT INTO horizon_ballots VALUES(${e.id},'a',5,5,5,5,5,1)`,
      `INSERT INTO horizon_ballots VALUES(999,'v',5,5,5,5,5,1)`,
      `INSERT INTO horizon_entries(guild_id,year,author_id,created_at,revised_at,payload) VALUES('g1',2027,'a',1,1,'{}')`,
      `INSERT INTO horizon_editions(guild_id,year,created_at) VALUES('g1',2026,1)`,
      `INSERT INTO horizon_assessments VALUES(1,${e.id},2028,'s','Maybe','x',1)`,
    ])
      expect(() => db.exec(sql), sql).toThrow(/constraint|self-votes/i);
  });
  it('appends assessments only for finished earlier editions', () => {
    const e = store.submit(G, 'a', goodDraft());
    const assess = (evidence = 'Pilot plant opened: https://example.org/news') =>
      store.assessment(G, e.id, 'staff', 'On Track', evidence);
    expect(() => assess()).toThrow('earlier edition');
    now = d27.winners;
    store.finalize(G, 2027);
    expect(() => assess()).toThrow('earlier edition');
    now = dates(2028).launch;
    expect(() => assess('no link')).toThrow('evidence link');
    assess();
    assess('Second look: https://example.org/2');
    expect(store.assessments(e.id).map((x) => x.assessed_year)).toEqual([2028, 2028]);
    expect(() => db.exec('DELETE FROM horizon_assessments')).toThrow('append-only');
    expect(store.get(G, e.id)!.payload).toBe(e.payload);
  });
  it('migrates an existing database without touching its data, and survives backup and restore', () => {
    const file = join(tmp, 'old.db');
    const old = new Database(file);
    old.migrate(readMigrations().filter((m) => m.version < 38));
    old.exec(`INSERT INTO ein_items (guild_id, source_name, dedup_key, title, title_norm, url, created_at, updated_at)
      VALUES ('g1', 'Fixture', 'key', 'Finding', 'finding', 'https://example.com', 10, 10)`);
    const before = old.all('SELECT * FROM ein_items');
    expect(old.migrate(readMigrations().filter((m) => m.version <= 38))).toEqual([38]);
    expect(old.all('SELECT * FROM ein_items')).toEqual(before);
    expect(old.all('PRAGMA foreign_key_check')).toEqual([]);
    old.close();

    const e = store.submit(G, 'a', goodDraft());
    now = d27.votingOpen;
    vote(e.id, 'v');
    const snapshot = backupDatabase(db, join(tmp, 'backups'));
    expect(existsSync(snapshot)).toBe(true);
    const bytes = readFileSync(snapshot);
    expect(rehearseRestore(snapshot).counts).toMatchObject({
      horizon_entries: 1,
      horizon_revisions: 1,
      horizon_ballots: 1,
      horizon_assessments: 0,
    });
    expect(readFileSync(snapshot)).toEqual(bytes);
  });
});
