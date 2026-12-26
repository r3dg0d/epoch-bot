/* The fake server is deliberately untyped. */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_MAP, commandPayload } from '../../src/commands/index.js';
import { ensureLaunchEvent, revealHorizon, stageHorizon } from '../../src/horizon/infrastructure.js';
import { previewText } from '../../src/horizon/messages.js';
import { HorizonStore, dates } from '../../src/horizon/model.js';
import { HorizonRunner } from '../../src/horizon/service.js';
import { requiredLevel } from '../../src/security/authz.js';
import { LIMITS } from '../../src/services/embeds.js';
import { fakeServer, goodDraft, guildId, horizonContext, type FakeServer } from '../helpers/horizon.js';

const d = dates(2027);
const MIN = 60_000;

function setup() {
  const server = fakeServer();
  const { ctx, db, logs } = horizonContext(server);
  const t = { now: Date.UTC(2026, 11, 26, 20) };
  const clock = () => t.now;
  const syncCommands = vi.fn(() => Promise.resolve());
  const runner = () =>
    new HorizonRunner(
      ctx,
      {
        reveal: (g, y, n) => revealHorizon(g, y, n),
        launchEvent: async (g, y, n) => (await ensureLaunchEvent(g, y, n)).id,
        syncCommands,
      },
      clock,
    );
  let current = runner();
  const store = new HorizonStore(db, clock);
  return {
    server,
    ctx,
    db,
    logs,
    store,
    syncCommands,
    /** Move to a moment and run one scheduled pass. */
    at: (ms: number) => ((t.now = ms), current.tick()),
    setNow: (ms: number) => void (t.now = ms),
    restart: () => void (current = runner()),
    stage: () => stageHorizon(server.guild, 2027, t.now),
  };
}
type Setup = ReturnType<typeof setup>;
const pings = (s: FakeServer) => s.allSent().filter((m) => m.mentions.everyone);
const keys = (s: Setup) =>
  s.db.all<{ key: string }>('SELECT key FROM horizon_deliveries ORDER BY rowid').map((r) => r.key);

describe('Horizon schedule', () => {
  let s: Setup;
  beforeEach(async () => {
    s = setup();
    await s.stage();
  });

  it('publishes nothing at all before the teaser', async () => {
    for (const ms of [d.teaser - 5 * 864e5, d.teaser - MIN, d.teaser - 1]) await s.at(ms);
    expect(s.server.allSent()).toEqual([]);
    expect(s.server.events.size).toBe(0);
    expect(keys(s)).toEqual([]);
    expect(s.syncCommands).not.toHaveBeenCalled();
    expect(commandPayload(d.teaser - 1).some((c) => c.name === 'horizon')).toBe(false);
    expect(commandPayload(d.teaser).some((c) => c.name === 'horizon')).toBe(true);
  });

  it('runs a whole edition with one message per milestone and exactly one ping', async () => {
    const minutes = async (from: number) => {
      for (let i = 0; i < 4; i++) {
        await s.at(from + i * MIN);
        s.restart();
      }
    };
    await minutes(d.teaser);
    expect(s.server.sent('challenge-rules')).toHaveLength(2);
    expect(s.server.sent('horizon-challenge')).toHaveLength(1);
    expect(s.server.sent('announcements')).toEqual([]);
    expect(s.server.events.size).toBe(1);
    expect(s.syncCommands).toHaveBeenCalledTimes(1);

    await minutes(d.launch);
    expect(pings(s.server)).toHaveLength(1);
    expect(s.server.sent('announcements')[0]!.content).toBe('@everyone');

    const ids = ['a', 'b', 'c'].map(
      (u) => s.store.submit(guildId, u, goodDraft({ title: `Idea from ${u}` })).id,
    );
    await minutes(d.launch + 60 * MIN);
    expect(s.server.threads()).toHaveLength(3);
    await minutes(d.reminder);
    await minutes(d.submissionsClose);
    await minutes(d.votingOpen);
    ids.forEach((id, i) => {
      for (const v of ['v1', 'v2']) s.store.vote(guildId, id, v, Array<number>(5).fill(5 - i), 0, 0);
    });
    await minutes(d.voteReminder);
    await minutes(d.votingClose);
    expect(s.server.sent('hall-of-fame')).toEqual([]);

    s.server.member('a');
    s.server.member('c'); // b has left the server
    await minutes(d.winners);
    expect(s.server.sent('hall-of-fame')).toHaveLength(1);
    expect(s.server.sent('prediction-archive')).toHaveLength(3);
    expect(s.server.sent('horizon-challenge').map((m) => m.embeds[0]!.title)).toEqual([
      '🌌 The Horizon Challenge · 2027 Edition: The World of 2057',
      '🌌 The Horizon Challenge 2027 is open',
      '🔬 Submissions close soon',
      '⌛ Submissions are closed',
      '🏆 The Horizon Challenge 2027 has concluded',
    ]);
    expect(s.server.sent('community-voting')).toHaveLength(3);
    expect(pings(s.server)).toHaveLength(1);
    const role = (name: string) => s.server.roles.find((r) => r.name === name)!.id as string;
    expect([...s.server.members.get('a')!.roles.cache]).toEqual([role('Horizon Laureate 2027')]);
    // Third place keeps third place; the departed winner's role is not passed on.
    expect([...s.server.members.get('c')!.roles.cache]).toEqual([role('Emerging Visionary 2027')]);
    expect(s.store.delivery(guildId, 2027, 'award-2')).toBe('member-departed');
  });

  it('attaches the artwork each message is meant to have', async () => {
    await s.at(d.teaser);
    await s.at(d.launch);
    const [teaser, launch] = s.server.sent('horizon-challenge');
    expect(teaser!.files).toEqual(['announcement-teaser.png', 'main-event-banner.png']);
    expect(launch!.files).toEqual(['submissions-open.png']);
    expect(teaser!.embeds[0]!.image!.url).toMatch(/^https:/);
  });

  it('publishes without artwork when Discord refuses the upload', async () => {
    s.server.state.fault = () => 'refuse-files';
    await s.at(d.teaser);
    const [teaser] = s.server.sent('horizon-challenge');
    expect(teaser!.files).toEqual([]);
    expect(teaser!.embeds[0]!.image).toBeUndefined();
    expect(s.logs.join()).toContain('publishing without it');
  });

  it('never repeats a message whose response was lost', async () => {
    s.server.state.fault = () => 'lose-response';
    await s.at(d.teaser);
    await s.at(d.launch);
    s.server.state.fault = undefined;
    s.restart();
    await s.at(d.launch + 5 * MIN);
    await s.at(d.launch + 6 * MIN);
    expect(s.server.sent('horizon-challenge')).toHaveLength(2);
    expect(s.server.sent('challenge-rules')).toHaveLength(2);
    expect(s.server.sent('announcements')).toHaveLength(1);
    expect(pings(s.server)).toHaveLength(1);
  });

  it('does not risk a second ping after an unclear failure', async () => {
    await s.at(d.teaser);
    // The process dies between deciding to ping and learning the outcome.
    s.store.record(guildId, 2027, 'launch-summary:ping-attempt', 'attempted');
    await s.at(d.launch);
    expect(s.server.sent('announcements')).toHaveLength(1);
    expect(pings(s.server)).toHaveLength(0);
  });

  it('still pings once after Discord clearly refused the first try', async () => {
    let refuse = true;
    s.server.state.fault = (ch) => (ch === 'announcements' && refuse ? 'refuse' : undefined);
    await s.at(d.launch);
    expect(pings(s.server)).toHaveLength(0);
    refuse = false;
    await s.at(d.launch + 30_000);
    expect(pings(s.server)).toHaveLength(0); // backing off
    await s.at(d.launch + MIN);
    await s.at(d.launch + 2 * MIN);
    expect(pings(s.server)).toHaveLength(1);
  });

  it('recovers a missed launch without a late mass ping or a stale teaser', async () => {
    await s.at(d.launch + 3 * 864e5);
    expect(s.server.sent('horizon-challenge')).toHaveLength(1);
    expect(s.server.sent('announcements')).toHaveLength(1);
    expect(pings(s.server)).toHaveLength(0);
    expect(s.server.events.size).toBe(0);
  });

  it('isolates failures: a broken event and rules post do not hold up the launch', async () => {
    s.server.state.eventFault = true;
    s.server.state.fault = (ch) => (ch === 'challenge-rules' ? 'refuse' : undefined);
    await s.at(d.teaser);
    expect(s.server.sent('horizon-challenge')).toHaveLength(1);
    s.server.state.eventFault = false;
    s.server.state.fault = undefined;
    await s.at(d.teaser + MIN);
    expect(s.server.events.size).toBe(1);
    expect(s.server.sent('challenge-rules')).toHaveLength(2);
  });

  it('publishes nothing if the channels cannot be opened, then recovers', async () => {
    s.server.state.guildPerms &= ~(1n << 28n); // Manage Roles
    await s.at(d.teaser);
    expect(s.server.allSent()).toEqual([]);
    s.server.state.guildPerms |= 1n << 28n;
    await s.at(d.teaser + MIN);
    expect(s.server.sent('horizon-challenge')).toHaveLength(1);
  });

  it('stays silent while paused and catches up on resume', async () => {
    s.setNow(d.teaser - 1);
    s.store.setPaused(guildId, 2027, true);
    await s.at(d.teaser);
    await s.at(d.launch);
    expect(s.server.allSent()).toEqual([]);
    s.store.setPaused(guildId, 2027, false);
    await s.at(d.launch + 24 * 60 * MIN);
    expect(s.server.sent('horizon-challenge')).toHaveLength(1);
    expect(pings(s.server)).toHaveLength(0);
  });

  it('does not create a second thread when the first creation was cut off', async () => {
    await s.at(d.launch);
    s.store.submit(guildId, 'a', goodDraft());
    s.server.state.threadFault = true;
    await s.at(d.launch + MIN);
    await s.at(d.launch + 3 * MIN);
    expect(s.server.threads()).toHaveLength(1);
    expect(s.store.own(guildId, 2027, 'a')).toMatchObject({ synced_revision: 1 });
    // A revision edits the same post.
    s.store.submit(guildId, 'a', goodDraft({ title: 'Renamed idea' }));
    await s.at(d.launch + 5 * MIN);
    const [thread] = s.server.threads();
    expect(s.server.threads()).toHaveLength(1);
    expect(thread.name).toContain('Renamed idea');
    expect(thread.sent).toHaveLength(1);
    expect(JSON.stringify(thread.sent[0].embeds)).toContain('Renamed idea');
  });

  it('keeps retrying one unassignable role without blocking results', async () => {
    await s.at(d.launch);
    const id = s.store.submit(guildId, 'a', goodDraft()).id;
    s.setNow(d.votingOpen);
    for (const v of ['v1', 'v2']) s.store.vote(guildId, id, v, [4, 4, 4, 4, 4], 0, 0);
    const role = s.server.roles.find((r) => r.name === 'Horizon Laureate 2027')!;
    role.permissions.bitfield = 8n;
    s.server.member('a');
    await s.at(d.winners);
    expect(s.server.sent('hall-of-fame')).toHaveLength(1);
    expect(s.server.sent('prediction-archive')).toHaveLength(1);
    expect(s.server.members.get('a')!.roles.cache.size).toBe(0);
    role.permissions.bitfield = 0n;
    await s.at(d.winners + 5 * MIN);
    expect(s.server.members.get('a')!.roles.cache.size).toBe(1);
  });

  it('announces honestly when nobody qualifies', async () => {
    await s.at(d.launch);
    s.store.submit(guildId, 'a', goodDraft());
    await s.at(d.winners);
    expect(s.server.sent('hall-of-fame')[0]!.embeds[0]!.description).toContain('no awards were given');
  });

  it('rolls into 2028 with new roles, no new channels and no 2027 artwork', async () => {
    await s.at(d.launch);
    s.store.submit(guildId, 'a', goodDraft());
    await s.at(d.winners);
    const channels = s.server.state.counts.channels;
    await s.at(Date.UTC(2027, 11, 15));
    const before = s.server.allSent().length;
    const next = dates(2028);
    await s.at(next.teaser);
    expect(s.server.allSent().length).toBe(before + 3); // rules, method, teaser
    const teaser = s.server.sent('horizon-challenge').at(-1)!;
    expect(teaser.embeds[0]!.title).toContain('2028 Edition: The World of 2058');
    expect(teaser.files).toEqual([]);
    expect(s.server.state.counts.channels).toBe(channels);
    expect(s.server.roles.map((r) => r.name)).toContain('Horizon Laureate 2028');
    await s.at(next.launch);
    expect(pings(s.server)).toHaveLength(2); // one per edition
    expect(s.server.sent('prediction-archive').at(-1)!.embeds[0]!.title).toContain('earlier forecasts');
    expect(s.store.results(guildId, 2027)).not.toBeNull();
  });
});

it('ignores servers that were never staged, and channels staged after an edition ended', async () => {
  const s = setup();
  await s.at(d.launch);
  expect(s.server.allSent()).toEqual([]);
  s.setNow(d.winners + 40 * 864e5);
  await s.stage();
  await s.at(d.winners + 41 * 864e5);
  expect(s.server.allSent()).toEqual([]);
});

it('previews every announcement within Discord limits and without fake winners', () => {
  const text = previewText(2027);
  expect(text.match(/^===/gm)).toHaveLength(12);
  expect(text).toContain('Palantír');
  expect(text).toContain('Friday, January 1, 2027 at 12:00 PM Pacific');
  expect(text).not.toMatch(/<t:|undefined|NaN|…/); // an ellipsis would mean a field was cut
  expect(text.length).toBeLessThan(12 * LIMITS.total);
});

it('requires administrators for every staff action', () => {
  for (const c of ['pause', 'resume', 'exclude-entry', 'exclude-voter', 'assess'])
    expect(requiredLevel('horizon', c)).toBe('admin');
  for (const c of ['status', 'submit', 'entries', 'vote', 'results', 'archive'])
    expect(requiredLevel('horizon', c)).toBe('member');
  expect(COMMAND_MAP.has('horizon')).toBe(true);
});
