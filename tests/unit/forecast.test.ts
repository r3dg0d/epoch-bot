import { describe, expect, it } from 'vitest';
import { COMMAND_MAP } from '../../src/commands/index.js';
import { parseCloseDate } from '../../src/commands/observatory.js';
import { embedChars } from '../../src/community/socialRender.js';
import { readMigrations } from '../../src/database/db.js';
import { EngagementService } from '../../src/engagement/service.js';
import {
  card,
  notifyThread,
  overview,
  publishQuestion,
  syncForecastCards,
  technology,
  timeline,
} from '../../src/forecast/observatory.js';
import { leaderboardView } from '../../src/forecast/render.js';
import {
  MIN_RESOLVED_FOR_RANK,
  UNINFORMED_BRIER,
  brier,
  median,
  parseProbability,
  timeWeightedBrier,
} from '../../src/forecast/scoring.js';
import { ForecastService } from '../../src/forecast/service.js';
import { Trackers, keywordMatches } from '../../src/research/trackers.js';
import { requiredLevel } from '../../src/security/authz.js';
import { DISCUSSION_TOPICS, TOPIC_CATEGORIES } from '../../src/templates/content.js';
import { communitySettingsSchema } from '../../src/configuration/guildSettings.js';
import { ResourceStore } from '../../src/provisioning/store.js';
import { nullLogger } from '../../src/services/logger.js';
import { KeyedMutex } from '../../src/services/retry.js';
import { testEnv } from '../helpers/env.js';

// MOCKED: in-memory SQLite, deterministic clock. No Discord or network.

const G = '600000000000000006';
const MOD = '700000000000000009';
const [A, B, C] = ['700000000000000001', '700000000000000002', '700000000000000003'];
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 27, 12);

function setup() {
  const env = testEnv();
  let now = T0;
  const clock = () => now;
  const fc = new ForecastService(env.db, clock);
  const trackers = new Trackers(env.db, clock);
  trackers.ensure(G);
  const ctx = { db: env.db, cfg: env.cfg, forecasts: fc, intelligence: { pipeline: { trackers } } } as never;
  const q = (over: Partial<Parameters<ForecastService['create']>[1]> = {}) =>
    fc.create(G, {
      title: 'Will a humanoid robot be sold to consumers for under $10,000 before 2030?',
      criteria:
        'YES if a general-purpose humanoid robot is available to order by consumers for under USD 10,000, per the manufacturer.',
      closeAt: T0 + 30 * DAY,
      trackerSlug: 'humanoid-robotics',
      createdBy: MOD,
      ...over,
    });
  return { env, fc, trackers, ctx, q, tick: (ms: number) => (now += ms), now: () => now };
}

describe('Brier scoring', () => {
  it('scores single forecasts as (p − outcome)²', () => {
    expect(brier(0.5, 1)).toBe(0.25);
    expect(brier(0.9, 1)).toBeCloseTo(0.01);
    expect(brier(0.9, 0)).toBeCloseTo(0.81);
  });

  it('time-weights the standing forecast and scores the time before a first forecast as 50%', () => {
    const start = 0;
    const end = 100;
    // 90% from the start, correct → near-perfect.
    expect(timeWeightedBrier([{ p: 0.9, at: 0 }], start, end, 1)).toBeCloseTo(0.01);
    // The same correct 90%, but only in the last 10% of the window → mostly uninformed.
    const sniper = timeWeightedBrier([{ p: 0.9, at: 90 }], start, end, 1);
    expect(sniper).toBeCloseTo(0.9 * UNINFORMED_BRIER + 0.1 * 0.01);
    expect(sniper).toBeGreaterThan(0.2);
    // Updating from 30% to 90% halfway.
    expect(
      timeWeightedBrier(
        [
          { p: 0.3, at: 0 },
          { p: 0.9, at: 50 },
        ],
        start,
        end,
        1,
      ),
    ).toBeCloseTo((0.49 + 0.01) / 2);
    // Forecasts after the end never count.
    expect(timeWeightedBrier([{ p: 0.99, at: 101 }], start, end, 1)).toBe(UNINFORMED_BRIER);
  });

  it('rewards calibration: honest 70% beats both a timid 50% and an overconfident 99% over many 70%-likely events', () => {
    const outcomes: Array<0 | 1> = [1, 1, 1, 1, 1, 1, 1, 0, 0, 0];
    const mean = (p: number) => outcomes.reduce<number>((a, o) => a + brier(p, o), 0) / outcomes.length;
    expect(mean(0.7)).toBeLessThan(mean(0.5));
    expect(mean(0.7)).toBeLessThan(mean(0.99));
  });

  it('parses probabilities in common formats and bounds them to 1–99 %', () => {
    expect(parseProbability('70')).toBe(0.7);
    expect(parseProbability('70%')).toBe(0.7);
    expect(parseProbability('0.7')).toBe(0.7);
    expect(parseProbability(' 33.3 % ')).toBe(0.333);
    for (const bad of ['0', '100', '0.001', 'abc', '', '-5', '1e3']) expect(parseProbability(bad)).toBeNull();
    expect(median([0.2, 0.9, 0.5])).toBe(0.5);
    expect(median([0.2, 0.4])).toBeCloseTo(0.3);
    expect(median([])).toBeNull();
  });
});

describe('forecast questions', () => {
  it('requires a yes/no question, real criteria and a future close date', () => {
    const { q } = setup();
    expect(() => q({ title: 'Humanoid robots soon' })).toThrow(/yes\/no/);
    expect(() => q({ criteria: 'trust me' })).toThrow(/criteria/i);
    expect(() => q({ closeAt: T0 + 60_000 })).toThrow(/future/);
    expect(q().status).toBe('open');
  });

  it('accepts and updates predictions while open; aggregates the median of each member’s latest forecast', () => {
    const { fc, q } = setup();
    const x = q();
    expect(fc.predict(x.id, A, 0.2)).toEqual({ ok: true, previous: null });
    expect(fc.predict(x.id, A, 0.6)).toEqual({ ok: true, previous: 0.2 });
    fc.predict(x.id, B, 0.8);
    fc.predict(x.id, C, 0.4);
    expect(fc.aggregate(x.id)).toEqual({ median: 0.6, forecasters: 3, updates: 4 });
    expect(fc.predict(x.id, A, 1.2)).toMatchObject({ ok: false });
  });

  it('closes on its date, then rejects predictions', () => {
    const { fc, q, tick } = setup();
    const x = q();
    tick(31 * DAY);
    expect(fc.closeDue().map((c) => c.id)).toEqual([x.id]);
    expect(fc.get(x.id)!.status).toBe('closed');
    expect(fc.predict(x.id, A, 0.5)).toMatchObject({ ok: false, reason: expect.any(String) as string });
  });

  it('resolves once, scores every forecaster, and ignores forecasts made after the end', () => {
    const { fc, q, tick } = setup();
    const x = q();
    fc.predict(x.id, A, 0.9); // early and right
    tick(15 * DAY);
    fc.predict(x.id, B, 0.9); // right, but half the time uninformed
    tick(14 * DAY);
    fc.predict(x.id, C, 0.1); // late and wrong
    tick(2 * DAY); // past the close date
    expect(fc.resolve(x.id, 1, MOD, 'https://example.org/evidence', null)).toEqual({ ok: true, scored: 3 });
    expect(fc.resolve(x.id, 0, MOD, 'https://example.org/x', null)).toMatchObject({ ok: false });
    const s = new Map(fc.scores(x.id).map((r) => [r.user_id, r.brier]));
    expect(s.get(A)!).toBeLessThan(s.get(B)!);
    expect(s.get(B)!).toBeLessThan(s.get(C)!);
    expect(s.get(A)!).toBeCloseTo(0.01);
  });

  it('annulled questions are never scored', () => {
    const { fc, q } = setup();
    const x = q();
    fc.predict(x.id, A, 0.9);
    expect(fc.annul(x.id, MOD, 'Criteria turned out ambiguous.')).toBe(true);
    expect(fc.resolve(x.id, 1, MOD, 'https://example.org', null)).toMatchObject({ ok: false });
    expect(fc.scores(x.id)).toEqual([]);
  });

  it(`ranks only members with at least ${MIN_RESOLVED_FOR_RANK} resolved questions, best Brier first`, () => {
    const { fc, q, tick } = setup();
    for (let n = 0; n < MIN_RESOLVED_FOR_RANK; n++) {
      const x = q({ title: `Will milestone number ${n} be reached in time?` });
      fc.predict(x.id, A, 0.8);
      fc.predict(x.id, B, 0.6);
      if (n === 0) fc.predict(x.id, C, 0.99);
      tick(DAY);
      fc.resolve(x.id, 1, MOD, 'https://example.org', null);
    }
    const lb = fc.leaderboard(G);
    expect(lb.map((r) => r.user_id)).toEqual([A, B]); // C has only one resolved question
    expect(lb[0]!.skill).toBeGreaterThan(lb[1]!.skill);
    const v = leaderboardView(lb, { questions: 3, forecasters: 3 });
    expect(embedChars(v.embeds)).toBeLessThanOrEqual(6000);
  });

  it('erases a member’s forecasts and scores on request', () => {
    const { fc, q, tick } = setup();
    const x = q();
    fc.predict(x.id, A, 0.7);
    tick(DAY);
    fc.resolve(x.id, 1, MOD, 'https://example.org', null);
    expect(fc.forget(G, A)).toBe(2);
    expect(fc.member(G, A)).toMatchObject({ resolved: 0, open: [] });
  });

  it('parses close dates strictly', () => {
    expect(parseCloseDate('2030-01-01')).toBe(Date.UTC(2030, 0, 1, 23, 59));
    expect(parseCloseDate('2030-01-01 18:30')).toBe(Date.UTC(2030, 0, 1, 18, 30));
    for (const bad of ['2030-02-30', '01/01/2030', 'tomorrow', '2030-1-1'])
      expect(parseCloseDate(bad)).toBeNull();
  });
});

describe('observatory', () => {
  it('builds overview, technology and timeline views within Discord limits, with forecasts tied to trackers', () => {
    const { fc, ctx, q } = setup();
    const x = q();
    fc.predict(x.id, A, 0.3);
    const o = overview(ctx, G);
    expect(embedChars(o.embeds)).toBeLessThanOrEqual(6000);
    expect((o.embeds[0]!.fields ?? []).length).toBe(12);
    expect(JSON.stringify(o.embeds)).toContain('Humanoid robotics');
    expect(JSON.stringify(o.components)).toContain('ep:obs:view');
    const t = technology(ctx, G, 'humanoid-robotics')!;
    expect(JSON.stringify(t.embeds)).toContain(`#${x.id}`);
    expect(JSON.stringify(t.embeds)).toContain('30%');
    expect(technology(ctx, G, 'nope')).toBeNull();
    expect(timeline(ctx, G, 'agi')!.embeds[0]!.description).toMatch(/No documented developments/);
    const c = card(ctx, x);
    expect(JSON.stringify(c.components)).toContain(`ep:predict:open:${x.id}`);
    expect(embedChars(c.embeds)).toBeLessThanOrEqual(6000);
  });

  it('never presents completion percentages for open-ended goals', () => {
    const { ctx } = setup();
    const text = JSON.stringify(overview(ctx, G).embeds);
    expect(text).not.toMatch(/\d+% (complete|done|achieved)/i);
  });
});

describe('#predictions channel', () => {
  function discord(env: ReturnType<typeof testEnv>, withChannel = true) {
    const sent: Array<{ channel: string; payload: { content?: string; allowedMentions?: unknown } }> = [];
    const threads: Array<{ name: string; messages: string[] }> = [];
    const edits: unknown[] = [];
    const fail = { thread: false, edit: false };
    const messages = new Map<string, object>();
    const channel = (id: string) => ({
      id,
      isSendable: () => true,
      messages: {
        fetch: ({ message }: { message: string }) => Promise.resolve(messages.get(message)),
      },
      threads: {},
      send: (payload: { content?: string }) => {
        sent.push({ channel: id, payload });
        const msg = {
          id: `m${sent.length}`,
          startThread: (o: { name: string }) => {
            if (fail.thread) return Promise.reject(new Error('Discord 503'));
            const t = { name: o.name, messages: [] as string[] };
            threads.push(t);
            return Promise.resolve({
              id: `t${threads.length}`,
              send: (p: { content: string }) => (t.messages.push(p.content), Promise.resolve()),
            });
          },
        };
        messages.set(msg.id, msg);
        return Promise.resolve(msg);
      },
    });
    const thread = {
      isThread: () => true,
      archived: true,
      setArchived: () => Promise.resolve(),
      send: (p: { content: string; allowedMentions: unknown }) => (
        sent.push({ channel: 'THREAD', payload: p }),
        Promise.resolve()
      ),
    };
    const guild = {
      channels: { fetch: (id: string) => Promise.resolve(id.startsWith('t') ? thread : channel(id)) },
    };
    const store = new ResourceStore(env.db);
    if (withChannel) store.set(G, 'channel:predictions', 'text', 'PRED');
    const community = {
      edit: (_guild: string, _channel: string, _message: string, payload: unknown) => {
        if (fail.edit) return Promise.reject(new Error('Discord 503'));
        edits.push(payload);
        return Promise.resolve(true);
      },
    };
    return {
      sent,
      threads,
      store,
      edits,
      fail,
      community,
      client: { guilds: { fetch: () => Promise.resolve(guild) } },
    };
  }

  it('posts the card in #predictions with a discussion thread and records it', async () => {
    const { env, fc, trackers, q } = setup();
    const d = discord(env);
    const ctx = {
      db: env.db,
      cfg: env.cfg,
      settings: env.settings,
      store: d.store,
      client: d.client,
      mutex: new KeyedMutex(),
      log: nullLogger,
      community: d.community,
      forecasts: fc,
      intelligence: { pipeline: { trackers } },
    } as never;
    const x = q();
    expect(fc.unpublished(G).map((u) => u.id)).toEqual([x.id]);
    const r = await publishQuestion(ctx, x, 'ELSEWHERE');
    expect(r).toEqual({ channelId: 'PRED', messageId: 'm1', threadId: 't1' });
    expect(d.threads[0]!.name).toMatch(new RegExp(`^#${x.id} · Will a humanoid robot`));
    expect(d.threads[0]!.name.length).toBeLessThanOrEqual(100);
    expect(d.threads[0]!.messages[0]).toMatch(/Discuss question/);
    expect(fc.get(x.id)).toMatchObject({ channel_id: 'PRED', message_id: 'm1', thread_id: 't1' });
    expect(fc.unpublished(G)).toEqual([]);
    expect(d.sent[0]!.payload.allowedMentions).toEqual({ parse: [] });
    await notifyThread(ctx, fc.get(x.id)!, '**Resolved: YES**');
    expect(d.sent.at(-1)).toMatchObject({ channel: 'THREAD', payload: { allowedMentions: { parse: [] } } });
  });

  it('falls back to the given channel when #predictions does not exist, and threads can be turned off', async () => {
    const { env, fc, trackers, q } = setup();
    const d = discord(env, false);
    env.settings.update(G, (s) => (s.community.forecasts.threads = false));
    const ctx = {
      db: env.db,
      cfg: env.cfg,
      settings: env.settings,
      store: d.store,
      client: d.client,
      mutex: new KeyedMutex(),
      log: nullLogger,
      community: d.community,
      forecasts: fc,
      intelligence: { pipeline: { trackers } },
    } as never;
    expect(await publishQuestion(ctx, q(), 'HERE')).toEqual({
      channelId: 'HERE',
      messageId: 'm1',
      threadId: null,
    });
    expect(
      await publishQuestion(ctx, q({ title: 'Will this second question have nowhere to go?' }), null),
    ).toBeNull();
  });

  it('persists a sent card, then retries its thread and a command-triggered close', async () => {
    const { env, fc, trackers, q, tick } = setup();
    const d = discord(env);
    const ctx = {
      db: env.db,
      settings: env.settings,
      store: d.store,
      client: d.client,
      mutex: new KeyedMutex(),
      log: nullLogger,
      community: d.community,
      forecasts: fc,
      intelligence: { pipeline: { trackers } },
    } as never;
    const x = q({ closeAt: T0 + 2 * 3_600_000 });
    d.fail.thread = true;
    expect(await publishQuestion(ctx, x)).toEqual({ channelId: 'PRED', messageId: 'm1', threadId: null });
    expect(fc.get(x.id)).toMatchObject({ message_id: 'm1', thread_pending: 1 });
    expect(fc.unpublished(G)).toEqual([]);

    tick(2 * 3_600_000 + 1);
    expect(fc.closeDue()).toMatchObject([{ id: x.id, status: 'closed' }]);
    d.fail.edit = true;
    await syncForecastCards(ctx);
    expect(d.edits).toEqual([]);
    expect(fc.pendingCardUpdates()).toEqual([]); // next attempt is backed off

    d.fail.thread = false;
    d.fail.edit = false;
    tick(5 * 60_000);
    await syncForecastCards(ctx);
    expect(d.sent.filter((s) => s.channel === 'PRED')).toHaveLength(1);
    expect(d.threads).toHaveLength(1);
    expect(d.edits).toMatchObject([{ components: [] }]);
    expect(fc.get(x.id)).toMatchObject({ thread_id: 't1', thread_pending: 0 });
    expect(fc.pendingCardUpdates()).toEqual([]);
  });

  it('defaults to #predictions with threads; posting is staff-only', () => {
    expect(communitySettingsSchema.parse({}).forecasts).toEqual({ channel: 'predictions', threads: true });
    expect(requiredLevel('predict', 'post')).toBe('moderator');
  });
});

describe('tracker keyword matching (bug fix)', () => {
  it('matches whole words, not fragments', () => {
    expect(keywordMatches(' Task-aware conditional diffusion model ', 'fusion')).toBe(false);
    expect(keywordMatches(' imaging study ', 'aging')).toBe(false);
    expect(keywordMatches(' Aging Study ', 'aging')).toBe(true);
    expect(keywordMatches(' kiosk ', 'osk')).toBe(false);
    expect(keywordMatches(' iteration ', 'iter')).toBe(false);
    expect(keywordMatches(' ITER plasma ', 'iter')).toBe(true);
    expect(keywordMatches(' self-improving agents ', 'self-improv')).toBe(true);
    expect(keywordMatches(' toward AGI. ', ' agi ')).toBe(true);
    expect(keywordMatches(' magic ', ' agi ')).toBe(false);
  });

  it('reconcile removes mismatched milestones, versions the correction and recomputes status', () => {
    const { env, trackers } = setup();
    const t = trackers.get(G, 'fusion-power')!;
    env.db.run(
      `INSERT INTO ein_items (id, guild_id, source_name, dedup_key, title, title_norm, url, created_at, updated_at)
       VALUES (9001, ?, 'Test', 'k1', 'Task-aware conditional diffusion model', 'task-aware conditional diffusion model', 'https://example.org/a', ?, ?)`,
      [G, T0, T0],
    );
    env.db.run(
      `INSERT INTO ein_tracker_milestones (tracker_id, item_id, headline, occurred_at, kind) VALUES (?, 9001, 'Task-aware conditional diffusion model', ?, 'supporting')`,
      [t.id, T0],
    );
    env.db.run("UPDATE ein_trackers SET status = 'stale', version = 2 WHERE id = ?", [t.id]);
    expect(trackers.reconcile(G)).toEqual([{ slug: 'fusion-power', removed: 1 }]);
    expect(trackers.reconcile(G)).toEqual([]); // idempotent
    const after = trackers.get(G, 'fusion-power')!;
    expect(after.status).toBe('No milestones recorded by EPOCH yet.');
    expect(after.version).toBe(3);
    expect(trackers.versions(t.id, 1)[0]!.change).toMatch(/^correction/);
  });
});

describe('discussion topics', () => {
  it('has a large, unique, categorised pool', () => {
    expect(DISCUSSION_TOPICS.length).toBeGreaterThanOrEqual(120);
    expect(new Set(DISCUSSION_TOPICS.map((t) => t.q)).size).toBe(DISCUSSION_TOPICS.length);
    for (const c of Object.keys(TOPIC_CATEGORIES))
      expect(DISCUSSION_TOPICS.filter((t) => t.c === c).length).toBeGreaterThanOrEqual(8);
    for (const t of DISCUSSION_TOPICS) {
      expect(t.q.length).toBeLessThanOrEqual(200);
      expect(t.q).toMatch(/[?.]$/);
      expect(t.q).not.toMatch(/@everyone|@here|<@/);
    }
    // Append-only: the original first prompt keeps index 0 (topic history stores indexes).
    expect(DISCUSSION_TOPICS[0]!.q).toBe(
      'What capability would convince you that a synthetic intelligence is generally intelligent?',
    );
  });

  it('picks from a category and avoids recent repeats', () => {
    const env = testEnv();
    const eng = new EngagementService(env.db);
    const space = DISCUSSION_TOPICS.filter((t) => t.c === 'space').length;
    const seen = new Set<string>();
    for (let n = 0; n < space; n++) {
      const t = eng.pickTopic(G, 'space');
      expect(t.c).toBe('space');
      seen.add(t.q);
    }
    expect(seen.size).toBe(space); // no repeat until the category is exhausted
  });
});

describe('commands and migration', () => {
  it('registers /observatory and /predict with staff-only management', () => {
    for (const c of ['observatory', 'predict']) expect(COMMAND_MAP.has(c)).toBe(true);
    for (const s of ['create', 'resolve', 'annul']) expect(requiredLevel('predict', s)).toBe('moderator');
    for (const s of ['list', 'view', 'make', 'leaderboard', 'mine'])
      expect(requiredLevel('predict', s)).toBe('member');
    expect(requiredLevel('observatory', 'overview')).toBe('member');
  });

  it('applies migration 013', () => {
    expect(readMigrations().map((m) => m.version)).toContain(13);
    const env = testEnv();
    for (const t of ['forecast_questions', 'forecast_predictions', 'forecast_scores'])
      expect(env.db.all('SELECT name FROM sqlite_master WHERE name = ?', [t])).toHaveLength(1);
  });
});
