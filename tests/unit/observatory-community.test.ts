import { ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { Database, readMigrations } from '../../src/database/db.js';
import { predictCommand } from '../../src/commands/observatory.js';
import { CID } from '../../src/components/ids.js';
import { handleSelect } from '../../src/components/router.js';
import { readingClubCommand } from '../../src/commands/readingClub.js';
import { ForecastCommunity } from '../../src/forecast/community.js';
import { deliverForecastEvidence, deliverObservatoryDigests } from '../../src/forecast/communityViews.js';
import { Following } from '../../src/forecast/following.js';
import { ForecastService } from '../../src/forecast/service.js';
import { ReadingClubs } from '../../src/research/readingClub.js';
import { ResearchRepository } from '../../src/research/repository.js';
import { Trackers } from '../../src/research/trackers.js';
import { requiredLevel } from '../../src/security/authz.js';
import { nullLogger } from '../../src/services/logger.js';
import { KeyedMutex } from '../../src/services/retry.js';
import { testEnv } from '../helpers/env.js';

const GUILD = '900000000000000001';
const OTHER = '900000000000000002';
const USER = '900000000000000003';
const CURATOR = '900000000000000004';
const START = Date.UTC(2026, 3, 6, 12);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function setup() {
  const { db, cfg } = testEnv();
  let now = START;
  const clock = () => now;
  const forecasts = new ForecastService(db, clock);
  const forecastCommunity = new ForecastCommunity(db, forecasts, clock);
  const following = new Following(db, clock);
  const readingClubs = new ReadingClubs(db, clock);
  const research = new ResearchRepository(db, clock);
  const trackers = new Trackers(db, clock);
  trackers.ensure(GUILD);
  const mkItem = (
    title: string,
    opts: { guild?: string; topics?: string[]; status?: string; event?: number } = {},
  ) => {
    const guild = opts.guild ?? GUILD;
    const id = db.run(
      `INSERT INTO ein_items (guild_id, source_name, dedup_key, title, title_norm, url, status, topics,
       source_class, evidence, verification, created_at, updated_at, event_id)
       VALUES (?, 'Fixture journal', ?, ?, ?, 'https://example.org/paper', ?, ?, 'peer-reviewed',
       'peer-reviewed', 'primary-located', ?, ?, ?)`,
      [
        guild,
        title,
        title,
        title.toLowerCase(),
        opts.status ?? 'published',
        JSON.stringify(opts.topics ?? []),
        now,
        now,
        opts.event ?? null,
      ],
    ).lastInsertRowid;
    return research.item(guild, id)!;
  };
  const question = (title = 'Will a humanoid robot take retail orders?') =>
    forecasts.create(GUILD, {
      title,
      criteria: 'YES if retail orders for consumer delivery are documented through the manufacturer.',
      closeAt: now + 20 * DAY,
      createdBy: CURATOR,
      trackerSlug: 'humanoid-robotics',
    });
  return {
    db,
    cfg,
    clock,
    tick: (by: number) => {
      now += by;
    },
    forecasts,
    forecastCommunity,
    following,
    readingClubs,
    research,
    trackers,
    mkItem,
    question,
  };
}

describe('related research', () => {
  it('finds related evidence without every title word, prioritizes events, and scopes both status and server', () => {
    const h = setup();
    // Event IDs are scoped in ranking even when other-server fixtures share the number.
    h.db.exec(`INSERT INTO ein_events (id, guild_id, title, title_norm, first_seen, last_update)
      VALUES (90, '${GUILD}', 'Event 90', 'event 90', 1, 1)`);
    const source = h.mkItem('An early demonstration of lunar navigation using radar beacons', {
      event: 90,
      topics: ['space'],
    });
    const followup = h.mkItem('Independent coverage of a landing demonstration', { event: 90 });
    const lexical = h.mkItem('Radar beacons guide lunar landers in a navigation test');
    const sameTopic = h.mkItem('A satellite transmits a first image', { topics: ['space'] });
    const review = h.mkItem('Secrets from a lunar navigation radar beacons demonstration', {
      status: 'review',
    });
    const posting = h.mkItem('The navigation radar beacons trial', { status: 'discovered' });
    expect(h.research.itemAvailable(review)).toBe(false);
    h.research.reservePublication(GUILD, posting.id, 'CH', 'canonical');
    expect(h.research.itemAvailable(posting)).toBe(false);
    h.research.setPublicationMessage(GUILD, posting.id, 'CH', 'canonical', 'MSG');
    expect(h.research.itemAvailable(posting)).toBe(true);
    h.mkItem('Lunar navigation radar beacons', { event: 90, guild: OTHER });
    h.mkItem('A battery power study unrelated to this topic');
    expect(h.research.relatedMatches(GUILD, source)).toMatchObject([
      { item: { id: followup.id }, reason: 'Same research event' },
      { item: { id: lexical.id }, reason: 'Overlapping research terms' },
      { item: { id: sameTopic.id }, reason: 'Same research topic' },
    ]);
    expect(h.research.relatedMatches(OTHER, source)).toEqual([]);
  });
});

it('queues old open and resolved Discord cards to receive the new controls', () => {
  const db = new Database(':memory:');
  try {
    const migrations = readMigrations();
    db.migrate(migrations.filter((m) => m.version < 22));
    for (const status of ['open', 'closed', 'resolved']) {
      db.run(
        `INSERT INTO forecast_questions (guild_id, title, criteria, close_at, created_by, created_at,
        status, channel_id, message_id, card_revision, card_synced_revision)
        VALUES (?, 'Old question?', 'Original criteria', ?, ?, ?, ?, 'ch', ?, 2, 2)`,
        [GUILD, START + DAY, CURATOR, START, status, status],
      );
    }
    db.migrate(migrations);
    expect(new ForecastService(db).pendingCardUpdates().map((q) => q.status)).toEqual(['open', 'resolved']);
  } finally {
    db.close();
  }
});

describe('forecast resolution inbox', () => {
  it('orders unresolved questions by close date and counts new evidence separately', () => {
    const h = setup();
    const make = (guild: string, title: string, closeAt: number) =>
      h.forecasts.create(guild, {
        title,
        criteria: 'YES when the official public flight log records a launch.',
        closeAt,
        trackerSlug: null,
        createdBy: CURATOR,
      });
    const later = make(GUILD, 'Will the second flight launch?', START + DAY * 2);
    const earlier = make(GUILD, 'Will the first flight launch?', START + DAY);
    make(GUILD, 'Will the upcoming flight launch?', START + DAY * 5);
    make(OTHER, 'Will the private flight launch?', START + DAY);
    const settled = make(GUILD, 'Will the settled flight launch?', START + DAY);
    h.forecasts.resolve(settled.id, 1, CURATOR, 'https://example.org/ruling', null);
    const oldItem = h.mkItem('Flight schedule before closing');
    const newItem = h.mkItem('Flight log issued after closing');
    expect(
      h.forecastCommunity.attachEvidence(
        GUILD,
        earlier.id,
        oldItem.id,
        'Announced schedule before forecast close.',
        CURATOR,
      ),
    ).toBe(true);
    h.forecasts.setMessage(earlier.id, 'channel', 'message', true);
    h.forecasts.finishDiscussion(earlier.id, 'message', 'thread');
    h.tick(DAY * 3);
    expect(
      h.forecastCommunity.attachEvidence(
        GUILD,
        earlier.id,
        newItem.id,
        'Primary record confirming the launch.',
        null,
      ),
    ).toBe(false);
    expect(
      h.forecastCommunity.attachEvidence(
        GUILD,
        earlier.id,
        newItem.id,
        'Primary record confirming the launch.',
        CURATOR,
      ),
    ).toBe(true);
    h.forecasts.closeDue();
    expect(h.forecastCommunity.resolutionInbox(GUILD, 10, 0)).toMatchObject([
      { id: earlier.id, newer_evidence: 1 },
      { id: later.id, newer_evidence: 0 },
    ]);
    expect(h.forecastCommunity.evidence(GUILD, earlier.id, 3, 'before-close')).toMatchObject([
      { item_id: oldItem.id },
    ]);
    expect(h.forecastCommunity.evidence(GUILD, earlier.id, 3, 'after-close')).toMatchObject([
      { item_id: newItem.id },
    ]);
    expect(h.forecastCommunity.dueEvidence()).toEqual([]);
    h.forecasts.resolve(earlier.id, 1, CURATOR, 'https://example.org/ruling', null);
    expect(h.forecastCommunity.resolutionInbox(GUILD, 10, 0)).toMatchObject([{ id: later.id }]);
    expect(
      h.forecastCommunity.attachEvidence(
        GUILD,
        earlier.id,
        newItem.id,
        'A settled forecast cannot accept more links.',
        CURATOR,
      ),
    ).toBe(false);
  });

  it('opens a private staff review with criteria, designated source, and newer evidence', async () => {
    const h = setup();
    const q = h.forecasts.create(GUILD, {
      title: 'Will the test payload reach orbit?',
      criteria: 'YES when the flight log records orbital insertion.',
      criteriaSource: 'https://example.org/flight-log',
      closeAt: START + DAY,
      trackerSlug: null,
      createdBy: CURATOR,
    });
    h.tick(DAY * 2);
    const item = h.mkItem('Flight log confirms orbital insertion');
    h.forecastCommunity.attachEvidence(
      GUILD,
      q.id,
      item.id,
      'This is the log named by the criteria.',
      CURATOR,
    );
    const sent = vi.fn((_payload: unknown) => Promise.resolve());
    const ctx = { ...h, store: { roleId: () => undefined } } as never;
    const user = { id: USER };
    const interaction = {
      guildId: GUILD,
      user,
      deferred: false,
      replied: false,
      options: { getSubcommand: () => 'inbox', getInteger: () => null },
      reply: sent,
    } as never;
    await predictCommand.execute(ctx, interaction, { level: 'member' } as never);
    expect(JSON.stringify(sent.mock.calls[0]?.[0])).toContain('Only moderators');
    await predictCommand.execute(ctx, interaction, { level: 'moderator' } as never);
    expect(sent.mock.calls[1]?.[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
    expect(JSON.stringify(sent.mock.calls[1]?.[0])).toContain('1 evidence link since closing');
    const select = (permissions: bigint) =>
      ({
        guildId: GUILD,
        user,
        customId: CID.forecastInbox,
        values: [String(q.id)],
        reply: sent,
        guild: {
          id: GUILD,
          ownerId: 'other',
          members: {
            fetch: () =>
              Promise.resolve({
                id: USER,
                permissions: { bitfield: permissions },
                roles: { cache: new Map(), highest: { position: 1 } },
              }),
          },
        },
      }) as never;
    await handleSelect(ctx, select(0n));
    expect(JSON.stringify(sent.mock.calls[2]?.[0])).toContain('Only moderators');
    await handleSelect(ctx, select(PermissionFlagsBits.ModerateMembers));
    const review = JSON.stringify(sent.mock.calls[3]?.[0]);
    expect(review).toContain('YES when the flight log records orbital insertion.');
    expect(review).toContain('https://example.org/flight-log');
    expect(review).toContain('Flight log confirms orbital insertion');
    expect(review).toContain('/predict resolve');
    expect(requiredLevel('predict', 'inbox')).toBe('moderator');
  });
});

describe('forecast evidence and proposals', () => {
  it('queues a conservative publication match and permits curated links once per question', () => {
    const h = setup();
    const q = h.question();
    const related = h.mkItem('Humanoid robots: retail orders for consumer delivery begin');
    const unrelated = h.mkItem('A humanoid robot walks across an unpaved field');
    for (const item of [related, unrelated]) {
      h.trackers.onPublished(item, false);
      h.research.reservePublication(GUILD, item.id, 'CH', 'canonical');
      h.research.setPublicationMessage(GUILD, item.id, 'CH', 'canonical', 'MSG');
      h.forecastCommunity.onResearchPublished(item);
    }
    h.forecastCommunity.onResearchPublished(related);
    expect(h.forecastCommunity.evidence(GUILD, q.id)).toMatchObject([
      { item_id: related.id, automatic: 1, rationale: expect.stringContaining('retail') as unknown },
    ]);
    expect(
      h.forecastCommunity.attachEvidence(
        OTHER,
        q.id,
        unrelated.id,
        'Check prototype field conditions against the criteria.',
        CURATOR,
      ),
    ).toBe(false);
    expect(
      h.forecastCommunity.attachEvidence(
        GUILD,
        q.id,
        unrelated.id,
        'Check prototype field conditions against the criteria.',
        CURATOR,
      ),
    ).toBe(true);
    expect(
      h.forecastCommunity.attachEvidence(
        GUILD,
        q.id,
        unrelated.id,
        'Check prototype field conditions against the criteria.',
        CURATOR,
      ),
    ).toBe(false);
    expect(h.forecastCommunity.evidence(GUILD, q.id)).toMatchObject([
      { item_id: unrelated.id, automatic: 0 },
      { item_id: related.id, automatic: 1 },
    ]);
  });

  it('approves an exact proposal revision and preserves the cited reference', () => {
    const h = setup();
    const input = {
      title: 'Will the agency launch its instrument?',
      criteria: 'YES if the spacecraft payload reaches orbit.',
      source: 'https://example.org/flight-log',
      closeAt: START + DAY,
      tracker: null,
    };
    const p = h.forecastCommunity.propose(GUILD, USER, input);
    expect(
      h.forecastCommunity.refine(GUILD, p.id, 1, {
        ...input,
        criteria: 'YES if the payload enters its target orbit.',
      })?.version,
    ).toBe(2);
    expect(h.forecastCommunity.approve(GUILD, p.id, 1, CURATOR)).toBeNull();
    expect(h.forecastCommunity.approve(OTHER, p.id, 2, CURATOR)).toBeNull();
    const q = h.forecastCommunity.approve(GUILD, p.id, 2, CURATOR);
    expect(q).toMatchObject({
      criteria: 'YES if the payload enters its target orbit.',
      criteria_source: input.source,
    });
    expect(h.forecastCommunity.approve(GUILD, p.id, 2, CURATOR)).toBeNull();
    expect(requiredLevel('predict', 'proposal')).toBe('moderator');
    expect(requiredLevel('predict', 'evidence')).toBe('curator');
  });

  it('posts queued evidence once and keeps the rationale and source', async () => {
    const h = setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    try {
      const q = h.question();
      const item = h.mkItem('Humanoid robot delivery test');
      h.forecasts.setMessage(q.id, 'channel', 'message', true);
      h.forecasts.finishDiscussion(q.id, 'message', 'thread');
      h.forecastCommunity.attachEvidence(
        GUILD,
        q.id,
        item.id,
        'This is the delivery test specified by the criteria.',
        CURATOR,
      );
      const send = vi.fn((_payload: unknown) => Promise.resolve({ id: 'evidence-message' }));
      const thread = { isThread: () => true, locked: false, archived: false, send };
      const client = {
        guilds: { fetch: () => Promise.resolve({ channels: { fetch: () => Promise.resolve(thread) } }) },
      };
      const ctx = { ...h, client, log: nullLogger } as never;
      await deliverForecastEvidence(ctx);
      await deliverForecastEvidence(ctx);
      expect(send).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(send.mock.calls[0]?.[0])).toContain('This is the delivery test');
      expect(JSON.stringify(send.mock.calls[0]?.[0])).toContain('https://example.org/paper');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconstructs forecast-time medians and keeps calibration scoped to the member', () => {
    const h = setup();
    for (let i = 0; i < 3; i++) {
      const q = h.question();
      h.tick(HOUR);
      h.forecasts.predict(q.id, USER, 0.7);
      h.forecasts.predict(q.id, 'another', 0.5);
      h.tick(HOUR);
      h.forecasts.predict(q.id, USER, 0.9);
      h.tick(HOUR);
      h.forecasts.resolve(q.id, 1, CURATOR, 'https://example.org/outcome', 'Target reached');
      const t = h.forecastCommunity.trend(h.forecasts.get(q.id)!, []);
      expect(t.some((p) => p.count === 2 && p.median === 0.6)).toBe(true);
      expect(t.at(-1)).toMatchObject({ count: 2, median: 0.7 });
    }
    expect(h.forecastCommunity.calibration(GUILD, USER)).toMatchObject({
      total: 3,
      rows: [{ total: 3, bracket: 4, actual: 1, average: 0.9 }],
    });
    expect(h.forecastCommunity.calibration(OTHER, USER).total).toBe(0);
  });
});

describe('following and research corrections', () => {
  it('shows new evidence and versions once and combines independent opt-in digest sections', async () => {
    const h = setup();
    const q = h.question();
    h.following.follow(GUILD, USER, 'technology', 'humanoid-robotics');
    h.following.follow(GUILD, USER, 'question', String(q.id));
    h.following.setDigest(GUILD, USER, 'follow', true);
    h.following.setDigest(GUILD, USER, 'correction', true);
    h.tick(HOUR);
    const item = h.mkItem('Humanoid robot delivery trial has a follow-up');
    h.trackers.onPublished(item, false);
    h.forecastCommunity.attachEvidence(
      GUILD,
      q.id,
      item.id,
      'This trial contains the delivery milestone.',
      CURATOR,
    );
    h.db.run('INSERT INTO ein_saved (guild_id, user_id, item_id, created_at) VALUES (?, ?, ?, ?)', [
      GUILD,
      USER,
      item.id,
      h.clock(),
    ]);
    h.tick(HOUR);
    h.db.run(
      "INSERT INTO ein_corrections (guild_id, item_id, kind, note, created_at) VALUES (?, ?, 'correction', 'Updated result', ?)",
      [GUILD, item.id, h.clock()],
    );
    const events = h.following.updates(GUILD, USER, START, h.clock());
    expect(events.map((e) => e.kind)).toEqual(['evidence', 'milestone']);
    h.following.markViewed(GUILD, USER, h.clock());
    expect(h.following.updates(GUILD, USER, h.clock(), h.clock())).toEqual([]);
    expect(h.following.saved(GUILD, USER)).toMatchObject([{ id: item.id, correction: 'correction' }]);
    expect(h.following.corrections(OTHER, USER, START, h.clock())).toEqual([]);

    h.tick(7 * DAY);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(h.clock());
    try {
      const send = vi.fn((_payload: unknown) => Promise.resolve());
      const member = { roles: { cache: new Map() }, send };
      const client = {
        guilds: {
          fetch: () =>
            Promise.resolve({ name: 'Fixture', members: { fetch: () => Promise.resolve(member) } }),
        },
      };
      const ctx = {
        ...h,
        client,
        mutex: new KeyedMutex(),
        store: { roleId: () => null },
        log: nullLogger,
      } as never;
      await deliverObservatoryDigests(ctx);
      await deliverObservatoryDigests(ctx);
      expect(send).toHaveBeenCalledTimes(1);
      const payload = JSON.stringify(send.mock.calls[0]?.[0]);
      expect(payload).toContain('Followed technologies and questions');
      expect(payload).toContain('Corrections to saved research');
      h.following.setDigest(GUILD, USER, 'follow', false);
      expect(h.following.preference(GUILD, USER)).toMatchObject({ correction_digest: 1, follow_digest: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('research reading clubs', () => {
  it('opens a forum thread once with a primary source, guide, and prompts', async () => {
    const h = setup();
    const item = h.mkItem('A journal paper for the reading club');
    const nomination = h.readingClubs.nominate(GUILD, USER, item.id);
    expect(h.readingClubs.nominate(GUILD, USER, item.id).id).toBe(nomination.id);
    const create = vi.fn((_payload: unknown) =>
      Promise.resolve({ id: 'thread', url: 'https://discord.com/channels/g/thread' }),
    );
    const forum = {
      type: ChannelType.GuildForum,
      id: 'research',
      flags: { has: () => false },
      threads: {
        create,
        fetchActive: () => Promise.resolve({ threads: [] }),
        fetchArchived: () => Promise.resolve({ threads: [] }),
      },
    };
    const ctx = {
      ...h,
      mutex: new KeyedMutex(),
      store: { channelId: () => 'research' },
      client: {
        guilds: { fetch: () => Promise.resolve({ channels: { fetch: () => Promise.resolve(forum) } }) },
      },
    } as never;
    const interaction = {
      guildId: GUILD,
      user: { id: CURATOR },
      deferred: false,
      replied: false,
      options: {
        getSubcommand: () => 'open',
        getInteger: () => nomination.id,
        getString: () => 'Start by reading the methods.',
      },
      deferReply: () => Promise.resolve(),
      reply: () => Promise.resolve(),
      editReply: () => Promise.resolve(),
    } as never;
    await readingClubCommand.execute(ctx, interaction, { level: 'member' } as never);
    expect(create).not.toHaveBeenCalled();
    await readingClubCommand.execute(ctx, interaction, { level: 'curator' } as never);
    await readingClubCommand.execute(ctx, interaction, { level: 'curator' } as never);
    expect(create).toHaveBeenCalledTimes(1);
    expect(h.readingClubs.get(GUILD, nomination.id)).toMatchObject({ thread_id: 'thread' });
    const payload = JSON.stringify(create.mock.calls[0]?.[0]);
    expect(payload).toContain('https://example.org/paper');
    expect(payload).toContain('Start by reading the methods.');
    expect(payload).toContain('Which result supports');
  });
});
