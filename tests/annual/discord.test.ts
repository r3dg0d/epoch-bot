import { createHash } from 'node:crypto';
import { ChannelType, PermissionsBitField, type Guild } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  announcementPayload,
  announcementTitle,
  discussionSeed,
  fetchMedia,
  preflight,
  publishAnnouncement,
} from '../../src/annual/announce.js';
import { edition } from '../../src/annual/data.js';
import { handleAnnualButton, handleAnnualModal, handleAnnualSelect } from '../../src/annual/interactions.js';
import { AnnualRunner, dueReport, matchLead } from '../../src/annual/runner.js';
import { AnnualStore } from '../../src/annual/store.js';
import {
  decodeFilter,
  encodeFilter,
  listView,
  parsePercent,
  predictionView,
  statsView,
} from '../../src/annual/views.js';
import { annualForecastCommand } from '../../src/commands/annualForecast.js';
import type { ActorInfo } from '../../src/commands/util.js';
import { parseCustomId } from '../../src/components/ids.js';
import { requiredLevel } from '../../src/security/authz.js';
import { embedSize } from '../../src/services/embeds.js';
import { guildId, fakeServer, horizonContext } from '../helpers/horizon.js';

const e = edition(2027);
const EPHEMERAL = 64;
afterEach(() => vi.useRealTimers());

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
function setup() {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-10T20:00:00Z') });
  const server = fakeServer();
  const { ctx, db, logs } = horizonContext(server);
  const out: any[] = [];
  const base = (over: object) => ({
    guildId,
    guild: server.guild,
    user: { id: 'user1' },
    deferred: false,
    replied: false,
    isMessageComponent: () => false,
    isModalSubmit: () => false,
    reply: (p: any) => (out.push({ via: 'reply', ...p }), Promise.resolve()),
    update: (p: any) => (out.push({ via: 'update', ...p }), Promise.resolve()),
    showModal: (m: any) => (out.push({ via: 'modal', ...m.toJSON() }), Promise.resolve()),
    ...over,
  });
  const press = (id: string, ephemeral = true, user = 'user1') => {
    const c = parseCustomId(id)!;
    return handleAnnualButton(
      ctx,
      base({
        user: { id: user },
        customId: id,
        isMessageComponent: () => true,
        message: { flags: { has: () => ephemeral } },
      }) as any,
      c,
    );
  };
  const run = (name: string, o: Record<string, unknown> = {}) => {
    const get = (k: string) => o[k] ?? null;
    return annualForecastCommand.execute(
      ctx,
      base({
        options: { getSubcommand: () => name, getString: get, getNumber: get, getBoolean: get },
      }) as any,
      {} as ActorInfo,
    );
  };
  return {
    server,
    logs,
    ctx,
    db,
    out,
    base,
    press,
    run,
    s: new AnnualStore(db),
    last: () => out.at(-1),
    text: () => JSON.stringify(out.at(-1)),
  };
}

describe('views stay inside Discord’s limits', () => {
  it('renders every prediction, before and after an answer', () => {
    const { s } = setup();
    for (const p of e.predictions) {
      const v = predictionView(s, e, p, guildId, 'user1');
      expect(embedSize(v.embeds[0]!), p.id).toBeLessThanOrEqual(6000);
      const ids = v.components.flatMap((r) =>
        r
          .toJSON()
          .components.map((c: any) => c.custom_id)
          .filter(Boolean),
      );
      expect(new Set(ids).size, p.id).toBe(ids.length);
      for (const id of ids) expect(parseCustomId(id), id).not.toBeNull();
      expect(JSON.stringify(v.embeds[0]!.toJSON())).toContain(JSON.stringify(p.statement).slice(1, -1));
    }
    expect(() => statsView(s, e, guildId).embeds[0]!.toJSON()).not.toThrow();
    for (let n = 0; n < 44; n++)
      expect(
        embedSize(listView(s, e, guildId, 'u', e.predictions, n, 'All', {}).embeds[0]!),
      ).toBeLessThanOrEqual(6000);
  });
  it('round-trips filters and parses percentages', () => {
    const f = { category: 'AI', founder: 'VIN', status: 'under_review', sort: 'even' };
    expect(decodeFilter(encodeFilter(f))).toEqual(f);
    expect(parseCustomId(`ep:annual:page:2027:${encodeFilter({})}:3`)).not.toBeNull();
    expect(['35', '35%', '1', '0', '100', '12,5', '101', 'abc', '-4', ''].map(parsePercent)).toEqual([
      0.35,
      0.35,
      0.01,
      0,
      1,
      0.125,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('/forecast', () => {
  it('limits outcome recording to founders and administrators', () => {
    expect(requiredLevel('forecast', 'resolve')).toBe('admin');
    expect(requiredLevel('forecast', 'review')).toBe('curator');
    for (const x of ['browse', 'predict', 'ask', 'compare'])
      expect(requiredLevel('forecast', x)).toBe('member');
  });

  it('answers every member subcommand privately', async () => {
    const t = setup();
    const calls: [string, Record<string, unknown>][] = [
      ['browse', { category: 'AI', sort: 'high' }],
      ['category', { category: 'SPC' }],
      ['founder', { founder: 'VIN' }],
      ['search', { words: 'taiwan' }],
      ['view', { prediction: 'vin-005' }],
      ['random', {}],
      ['predict', {}],
      ['compare', {}],
      ['leaderboard', {}],
      ['results', {}],
      ['stats', {}],
      ['review', {}],
    ];
    for (const [n, o] of calls) {
      await t.run(n, o);
      expect(t.last().flags, n).toBe(EPHEMERAL);
      expect(t.last().allowedMentions, n).toEqual({ parse: [] });
      expect(t.text(), n).not.toContain('Unable to complete');
    }
  });

  it('hides community numbers until the member has answered', async () => {
    const t = setup();
    t.s.submit(guildId, e, e.byId.get('VIN-005')!, 'other', 0.123);
    await t.run('view', { prediction: 'VIN-005' });
    expect(t.text()).toContain('1 forecaster');
    expect(t.text()).not.toContain('12.3%');
    await t.run('predict', { prediction: 'VIN-005', probability: 40, anonymous: true });
    expect(t.text()).toContain('2 forecasters');
    expect(t.text()).toContain('Median **26.2%**');
    expect(t.s.isAnonymous(guildId, 'user1')).toBe(true);
  });

  it('records outcomes with an audit entry and rejects unsafe links', async () => {
    const t = setup();
    const o = { prediction: 'VIN-005', status: 'yes', reason: 'Announced' };
    await t.run('resolve', { ...o, source: 'http://x.test' });
    expect(t.text()).toContain('https');
    await t.run('resolve', { ...o, source: 'https://example.org/a', 'event-date': '2027-01-05' });
    expect(t.s.status(guildId, 2027, 'VIN-005')).toBe('yes');
    expect(
      t.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'annual.resolve'")!.n,
    ).toBe(1);
    await t.run('results');
    expect(t.text()).toContain('A frontier lab declares AGI');
    await t.run('evidence', { prediction: 'VIN-001', url: 'https://example.org/b', title: 'Paper' });
    expect(t.s.evidence(guildId, 2027, 'evidence')).toHaveLength(1);
  });

  it('autocompletes from the dataset', async () => {
    const respond = vi.fn();
    await annualForecastCommand.autocomplete!(
      {} as any,
      { options: { getFocused: () => 'agi' }, respond } as any,
    );
    expect(respond.mock.calls[0]![0].length).toBeGreaterThan(0);
    expect(respond.mock.calls[0]![0].length).toBeLessThanOrEqual(25);
  });
});

describe('buttons and forms', () => {
  it('replies privately from the public post and edits its own private card', async () => {
    const t = setup();
    for (const a of ['start', 'random', 'stats']) {
      await t.press(`ep:annual:${a}:2027`, false);
      expect(t.last()).toMatchObject({ via: 'reply', flags: EPHEMERAL });
    }
    await t.press('ep:annual:vote:2027-VIN-001:70');
    expect(t.last().via).toBe('update');
    expect(t.s.mine(guildId, 2027, 'user1', 'VIN-001')!.probability).toBe(0.7);
    await t.press('ep:annual:start:2027:VIN-001');
    expect(t.last().embeds[0].toJSON().author.name).toMatch(/^VIN-002/);
    await t.press('ep:annual:page:2027:AI_-_-_high:1');
    expect(t.text()).toContain('page 2 of');
  });

  it('takes an exact number through the form', async () => {
    const t = setup();
    await t.press('ep:annual:exact:2027-PAL-118');
    expect(t.last()).toMatchObject({ via: 'modal', custom_id: 'ep:annual:modal:2027-PAL-118' });
    const submit = (v: string) =>
      handleAnnualModal(
        t.ctx,
        t.base({
          isModalSubmit: () => true,
          isFromMessage: () => true,
          message: { flags: { has: () => true } },
          fields: { getTextInputValue: () => v },
        }) as any,
        parseCustomId('ep:annual:modal:2027-PAL-118')!,
      );
    await submit('nonsense');
    expect(t.text()).toContain('Unable to complete');
    await submit('61.5%');
    expect(t.s.mine(guildId, 2027, 'user1', 'PAL-118')!.probability).toBe(0.615);
  });

  it('opens a picked prediction and rejects forged or closed controls', async () => {
    const t = setup();
    await handleAnnualSelect(
      t.ctx,
      t.base({ values: ['PAL-002'] }) as any,
      parseCustomId('ep:annual:pick:2027')!,
    );
    expect(t.text()).toContain('PAL-002');
    for (const id of [
      'ep:annual:vote:2027-VIN-999:70',
      'ep:annual:vote:2027-VIN-001:700',
      'ep:annual:start:1999',
      'ep:annual:nope:2027',
    ]) {
      await t.press(id);
      expect(t.text(), id).toContain('Unable to complete');
    }
    t.s.resolve(guildId, e, e.byId.get('VIN-002')!, {
      status: 'yes',
      reason: 'x',
      source: 'https://example.org',
      actor: 'f',
    });
    await t.press('ep:annual:vote:2027-VIN-002:10');
    expect(t.text()).toContain('closed');
  });

  it('stops everything when the forecasts feature is paused', async () => {
    const t = setup();
    t.ctx.db.run("INSERT INTO feature_switches (guild_id, feature, enabled) VALUES (?, 'forecasts', 0)", [
      guildId,
    ]);
    await t.press('ep:annual:random:2027', false);
    expect(t.text()).toContain('paused');
    await t.run('browse');
    expect(t.text()).toContain('paused');
  });
});

function announceServer() {
  const messages: any[] = [];
  const threads: any[] = [];
  const state = { failSend: false };
  const channel: any = {
    id: 'ann',
    name: 'announcements',
    type: ChannelType.GuildAnnouncement,
    permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
    messages: {
      fetch: (x: any) => Promise.resolve(typeof x === 'string' ? messages.find((m) => m.id === x) : messages),
    },
    send: (p: any) => {
      if (state.failSend) return Promise.reject(new Error('socket hang up'));
      const m: any = {
        id: `m${messages.length + 1}`,
        payload: p,
        embeds: p.embeds.map((x: any) => x.toJSON()),
        edit: vi.fn((c: any) => ((m.payload = { ...p, ...c }), Promise.resolve(m))),
        startThread: (o: any) => {
          const th = {
            id: 't1',
            name: o.name,
            sent: [] as any[],
            isSendable: () => true,
            send: (q: any) => (th.sent.push(q), Promise.resolve({ id: `s${th.sent.length}` })),
          };
          threads.push(th);
          return Promise.resolve(th);
        },
      };
      messages.push(m);
      return Promise.resolve(m);
    },
  };
  const guild = {
    id: guildId,
    premiumTier: 1,
    channels: {
      fetch: (id: string) =>
        Promise.resolve(id === 'ann' ? channel : (threads.find((x) => x.id === id) ?? null)),
    },
    members: { fetchMe: () => Promise.resolve({ id: 'bot' }) },
  } as unknown as Guild;
  return { guild, channel, messages, threads, state };
}

describe('announcement', () => {
  const film = Buffer.from('film');
  it('is short, pings nobody and credits each founder with their own numbers', () => {
    const p = announcementPayload(e, film);
    const embed = (p.embeds![0] as any).toJSON();
    const text = `${embed.description} ${embed.fields.map((f: any) => `${f.name} ${f.value}`).join(' ')}`;
    expect(text.split(/\s+/).length).toBeLessThan(200);
    expect(text).not.toMatch(/@everyone|@here|<@/);
    expect(p.allowedMentions).toEqual({ parse: [] });
    expect(embed.fields[0]).toMatchObject({ name: 'From Vincent’s forecasts' });
    for (const n of ['89%', '72%', '67%', '34%']) expect(embed.fields[0].value).toContain(n);
    for (const n of ['78%', '48%', '43%', '26%']) expect(embed.fields[1].value).toContain(n);
    expect(String(discussionSeed(e).content).length).toBeLessThan(2000);
    expect(p.nonce!.toString().length).toBeLessThanOrEqual(25);
    expect(discussionSeed(e).nonce!.toString().length).toBeLessThanOrEqual(25);
  });

  it('posts once with film, thread, seed and five buttons; a rerun changes nothing', async () => {
    const { db } = setup();
    const f = announceServer();
    const a = await publishAnnouncement(db, f.guild, 'ann', e, film);
    const b = await publishAnnouncement(db, f.guild, 'ann', e, film);
    expect(a).toEqual(b);
    expect(f.messages).toHaveLength(1);
    expect(f.messages[0].payload.files).toHaveLength(1);
    expect(f.messages[0].payload.components[0].toJSON().components.map((c: any) => c.label)).toEqual([
      'Explore All 350 Predictions',
      'Make Your Predictions',
      'Random Forecast',
      'View Statistics',
      'Join the Discussion',
    ]);
    expect(f.threads.map((t) => [t.name, t.sent.length])).toEqual([
      ['2027 Forecast — Predictions & Discussion', 1],
    ]);
  });

  it('never resends after an unconfirmed send, and refuses a duplicate found in the channel', async () => {
    const { db } = setup();
    const f = announceServer();
    f.state.failSend = true;
    await expect(publishAnnouncement(db, f.guild, 'ann', e, film)).rejects.toThrow('socket');
    f.state.failSend = false;
    await expect(publishAnnouncement(db, f.guild, 'ann', e, film)).rejects.toThrow(/never confirmed/);
    const other = setup();
    f.messages.push({ embeds: [{ title: announcementTitle(e) }] });
    await expect(publishAnnouncement(other.db, f.guild, 'ann', e, film)).rejects.toThrow(/already appears/);
  });

  it('attaches only the reviewed film and reports anything that is not live', async () => {
    const sha256 = createHash('sha256').update(film).digest('hex');
    const get = (body: string, ok = true) =>
      (() => Promise.resolve(new Response(body, { status: ok ? 200 : 404 }))) as unknown as typeof fetch;
    const m = { file: 'a.mp4', sha256, bytes: 4 };
    expect(await fetchMedia(e, m, get('film'))).toEqual(film);
    await expect(fetchMedia(e, m, get('other'))).rejects.toThrow(/not the reviewed/);
    await expect(fetchMedia(e, m, get('', false))).rejects.toThrow(/404/);
    const guild = (options: object[]) =>
      ({
        commands: { fetch: () => Promise.resolve(new Map([['1', { name: 'forecast', options }]])) },
        client: {},
      }) as unknown as Guild;
    expect(await preflight(e, guild([{ name: 'question' }]), get('old page'))).toHaveLength(4);
    expect(await preflight(e, guild([{ name: 'predict' }]), get(`x ${e.baselineSha256} y`))).toEqual([]);
  });
});

describe('year-long schedule', () => {
  it('knows which report is due', () => {
    expect(dueReport(e, '2027-01-01')).toBeNull();
    expect(dueReport(e, '2027-02-01')).toMatchObject({ kind: 'monthly', since: '2027-01' });
    expect(dueReport(e, '2027-04-01')).toMatchObject({ kind: 'quarterly', since: '2027-03' });
    expect(dueReport(e, '2027-04-02')).toBeNull();
    expect(dueReport(e, '2027-12-31')).toMatchObject({ kind: 'year-end' });
    expect(dueReport(e, '2028-02-01')).toMatchObject({ kind: 'final' });
  });

  it('matches leads strictly', () => {
    const p = e.byId.get('PAL-001')!;
    expect(matchLead(p, 'China blockades Taiwan as war fears grow')).toBe(true);
    expect(matchLead(p, 'Taiwan opens a new museum')).toBe(false);
  });

  it('stays silent until launched, then posts each report once and survives restarts', async () => {
    const t = setup();
    const thread: any = {
      id: 'thread1',
      sent: [],
      isSendable: () => true,
      send: (p: any) => (thread.sent.push(p), Promise.resolve({ id: 'r1' })),
    };
    t.server.channels.set('thread1', thread);
    t.server.announcements.isSendable = () => true;
    const at = (d: string) => new AnnualRunner(t.ctx, () => Date.parse(`${d}T18:00:00Z`)).tick();
    await at('2027-02-01');
    expect(thread.sent).toHaveLength(0);
    t.s.claim(guildId, 2027, 'thread', 'ann');
    t.s.sent(guildId, 2027, 'thread', 'thread1');
    await at('2027-02-01');
    await at('2027-02-01');
    await at('2027-02-02');
    expect(thread.sent).toHaveLength(1);
    expect(thread.sent[0].allowedMentions).toEqual({ parse: [] });
    await at('2027-07-03'); // late catch-up
    expect(thread.sent).toHaveLength(2);
    expect(t.s.status(guildId, 2027, 'PAL-159')).toBe('under_review');
    await at('2027-12-31');
    expect(t.logs.filter((l) => l.includes('failed'))).toEqual([]);
    expect(t.server.sent('announcements')).toHaveLength(1);
    await at('2028-01-01');
    expect(t.server.sent('announcements')).toHaveLength(1);
    expect(t.s.statuses(guildId, 2027).get('VIN-005')!.status).toBe('under_review');
    await at('2028-02-01');
    expect(JSON.stringify(thread.sent.at(-1).embeds[0].toJSON())).toContain('final scorecard');
  });
});
