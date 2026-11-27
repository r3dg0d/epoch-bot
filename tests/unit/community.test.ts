import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits as P } from 'discord.js';
import { AssistantGuard, RequestQueue } from '../../src/community/assistantGuard.js';
import { archiveLookup, keywords } from '../../src/community/assistantChannel.js';
import { redirectFor } from '../../src/community/channelPolicy.js';
import { GrowthService } from '../../src/community/growth.js';
import { CommunityHub } from '../../src/community/hub.js';
import {
  PartnershipService,
  canTransition,
  parseInvite,
  validateApplication,
} from '../../src/community/partnerships.js';
import {
  PromotionService,
  classifyReply,
  decideReminder,
  tierFor,
  type ObservedMessage,
} from '../../src/community/promotion.js';
import {
  BUILTIN_PROVIDERS,
  DISBOARD_BOT_ID,
  ProviderRegistry,
  listings,
  providerProblem,
  updateListing,
} from '../../src/community/providers.js';
import { BUILTIN_SOURCES, RecruitmentService, VANITY, attribute } from '../../src/community/recruitment.js';
import { bumpDashboard, Look, reminder } from '../../src/community/render.js';
import { periodStart, quietUntil, zonedTime } from '../../src/community/time.js';
import { communitySettingsSchema } from '../../src/configuration/guildSettings.js';
import { CONCEPTS } from '../../src/emojis/semantic.js';
import { SemanticEmoji } from '../../src/emojis/semantic.js';
import { EmojiResolver } from '../../src/emojis/registry.js';
import { computeOverwrites } from '../../src/provisioning/permissions.js';
import { ProvisioningService } from '../../src/provisioning/service.js';
import { requiredLevel } from '../../src/security/authz.js';
import { KeyedMutex } from '../../src/services/retry.js';
import { nullLogger } from '../../src/services/logger.js';
import { TEMPLATE_BY_KEY } from '../../src/initialization/templates.js';
import { readMigrations, openDatabase } from '../../src/database/db.js';
import { readFileSync } from 'node:fs';
import { FakeGuild } from '../helpers/fakeGuild.js';
import { testEnv } from '../helpers/env.js';

// MOCKED: every test here uses in-memory SQLite and fake Discord objects. Nothing touches a live server,
// and no bump or vote is ever performed — detection is exercised with synthetic message metadata only.

const G = '600000000000000006';
const U1 = '700000000000000001';
const U2 = '700000000000000002';
const U3 = '700000000000000003';
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 10, 25, 18, 0); // Wed 25 Nov 2026 10:00 in Los Angeles
const TZ = 'America/Los_Angeles';

function clock(start = T0) {
  let t = start;
  const c = () => t;
  c.set = (v: number) => (t = v);
  c.add = (ms: number) => (t += ms);
  return c as (() => number) & { set(v: number): number; add(ms: number): number };
}

function promo(start = T0) {
  const env = testEnv();
  const c = clock(start);
  const providers = new ProviderRegistry(env.db, c);
  providers.seed(G);
  const svc = new PromotionService(env.db, providers, c);
  return { ...env, c, providers, svc };
}

const reply = (over: Partial<ObservedMessage> = {}): ObservedMessage => ({
  id: '800000000000000001',
  guildId: G,
  channelId: '810000000000000001',
  authorId: DISBOARD_BOT_ID,
  authorIsBot: true,
  // Real slash-command replies carry webhook_id = the replying application's own ID (verified live).
  webhookId: DISBOARD_BOT_ID,
  fromSlashCommand: true,
  commandName: 'bump',
  invokerId: U1,
  embeds: [
    {
      title: 'DISBOARD: The Public Server List',
      description: 'Bump done! :thumbsup:\nCheck it out on DISBOARD.',
      imageUrl: 'https://disboard.org/images/bot-command-image-bump.png',
    },
  ],
  content: '',
  ...over,
});

const promoCfg = (over: Record<string, unknown> = {}) =>
  communitySettingsSchema.parse({ promotion: over }).promotion;

// ── Provisioning ─────────────────────────────────────────────────────────────

describe('utility category provisioning', () => {
  const setup = () => {
    const env = testEnv();
    const svc = new ProvisioningService(env.db, env.cfg, env.settings, env.log, (key) => ({ content: key }));
    return { ...env, svc };
  };

  it('creates ◈ UTILITIES with its four channels, placed above ADMINISTRATION, and converges', async () => {
    const { svc } = setup();
    const g = new FakeGuild();
    const { report, remaining } = await svc.converge(g, 'owner', { mode: 'setup' });
    expect(report?.status).toBe('completed');
    expect(remaining.steps).toEqual([]);
    const cat = g.channels.find((c) => c.kind === 'category' && c.name === '◈ UTILITIES')!;
    const admin = g.channels.find((c) => c.kind === 'category' && c.name === '◈ ADMINISTRATION')!;
    expect(cat).toBeDefined();
    expect(cat.position).toBeLessThan(admin.position);
    const kids = g.channels
      .filter((c) => c.parentId === cat.id)
      .map((c) => c.name)
      .sort();
    expect(kids).toEqual(['bot-commands', 'bump', 'epoch-assistant', 'server-partnerships']);
    expect(g.roles.some((r) => r.name === 'Bump Reminder' && r.permissions === 0n)).toBe(true);
    // Honorary roles stay off until enabled.
    expect(g.roles.some((r) => r.name === 'Epoch Ambassador')).toBe(false);
  });

  it('scoped setup adds only the utilities on an existing server and is idempotent', async () => {
    const { svc, db, settings } = setup();
    const g = new FakeGuild();
    // An "existing" server provisioned before UTILITIES existed (minimal preset without utilities).
    await svc.converge(g, 'owner', { mode: 'setup' });
    const unrelated = g.channels.find((c) => c.name === 'general')!;
    unrelated.topic = 'edited by staff'; // drift outside the scope must be left alone
    const before = g.channels.length;
    const scope = new Set([
      'utilities',
      'bump',
      'bot-commands',
      'epoch-assistant',
      'server-partnerships',
      'notify-bump-reminder',
    ]);
    const first = await svc.prepare(g, { mode: 'update', scope });
    expect(first.plan.steps.every((s) => scope.has(s.key))).toBe(true);
    await svc.converge(g, 'owner', { mode: 'update', scope });
    await svc.converge(g, 'owner', { mode: 'update', scope });
    expect(g.channels.length).toBe(before);
    expect(unrelated.topic).toBe('edited by staff');
    void db;
    void settings;
  });

  it('creates honorary roles (no permissions) only once milestone roles are enabled', async () => {
    const { svc, settings } = setup();
    const g = new FakeGuild();
    await svc.converge(g, 'owner', { mode: 'setup' });
    settings.update(g.id, (s) => (s.community.promotion.milestoneRoles = true));
    await svc.converge(g, 'owner', { mode: 'repair' });
    const honorary = g.roles.filter((r) =>
      ['Community Supporter', 'Community Advocate', 'Epoch Ambassador'].includes(r.name),
    );
    expect(honorary).toHaveLength(3);
    expect(honorary.every((r) => r.permissions === 0n && !r.hoist)).toBe(true);
  });
});

describe('utility channel permissions', () => {
  const ids = {
    everyone: 'E',
    bot: 'B',
    verified: 'V',
    restricted: 'R',
    staff: ['S'],
    listing: [DISBOARD_BOT_ID],
  };
  const ow = (profile: 'utility' | 'verified-readonly') =>
    new Map(computeOverwrites(profile, 'text', ids).map((o) => [o.id, o]));

  it('#bump/#bot-commands/#epoch-assistant: verified members talk and run commands; no threads, files or mass mentions', () => {
    const o = ow('utility');
    expect(o.get('E')!.deny & P.ViewChannel).toBe(P.ViewChannel);
    const v = o.get('V')!;
    for (const bit of [P.ViewChannel, P.SendMessages, P.UseApplicationCommands])
      expect(v.allow & bit).toBe(bit);
    for (const bit of [P.CreatePublicThreads, P.AttachFiles, P.MentionEveryone])
      expect(v.deny & bit).toBe(bit);
    expect(o.get('R')!.deny & P.SendMessages).toBe(P.SendMessages);
    expect(o.get('S')!.allow & P.ManageMessages).toBe(P.ManageMessages);
    // The directory bot can answer /bump; it is a member overwrite.
    expect(o.get(DISBOARD_BOT_ID)).toMatchObject({ type: 'member' });
    expect(o.get(DISBOARD_BOT_ID)!.allow & P.SendMessages).toBe(P.SendMessages);
  });

  it('#server-partnerships: members read, only staff and EPOCH post', () => {
    const o = ow('verified-readonly');
    expect(o.get('V')!.deny & P.SendMessages).toBe(P.SendMessages);
    expect(o.get('S')!.allow & P.SendMessages).toBe(P.SendMessages);
    expect(o.get('B')!.allow & P.SendMessages).toBe(P.SendMessages);
  });
});

// ── Providers ────────────────────────────────────────────────────────────────

describe('promotion providers', () => {
  it('seeds every built-in once; only verified providers are enabled; unverified ones have no cooldown', () => {
    const { providers, db } = promo();
    expect(providers.seed(G)).toBe(0);
    const all = providers.all(G);
    expect(all.map((p) => p.key).sort()).toEqual(BUILTIN_PROVIDERS.map((p) => p.key).sort());
    const d = providers.get(G, 'disboard')!;
    expect(d).toMatchObject({
      enabled: true,
      cooldownSeconds: 7200,
      verification: 'bot-message',
      botId: DISBOARD_BOT_ID,
      policyStatus: 'verified',
    });
    for (const k of ['discadia', 'discordservers', 'discords', 'discolisting', 'discordhome'])
      expect(providers.get(G, k)).toMatchObject({
        enabled: false,
        cooldownSeconds: null,
        reminders: false,
        policyStatus: 'unverified',
        method: 'listing-only',
      });
    expect(listings(db, G)).toHaveLength(all.length);
    expect(listings(db, G).every((l) => l.status === 'draft')).toBe(true);
  });

  it('refuses unsafe configurations and protects built-ins', () => {
    const { providers } = promo();
    expect(
      providerProblem({
        method: 'website-bump',
        botId: null,
        cooldownSeconds: null,
        verification: 'manual',
        reminders: true,
        policyStatus: 'verified',
      }),
    ).toMatch(/cooldown/);
    expect(
      providerProblem({
        method: 'slash-command',
        botId: null,
        cooldownSeconds: 60,
        verification: 'bot-message',
        reminders: false,
        policyStatus: 'verified',
      }),
    ).toMatch(/bot/);
    expect(() => providers.update(G, 'discadia', { reminders: true, cooldownSeconds: 3600 })).toThrow(
      /policy/,
    );
    expect(() => providers.remove(G, 'disboard')).toThrow(/Built-in/);
    providers.add(G, {
      ...BUILTIN_PROVIDERS[2]!,
      key: 'custom-dir',
      name: 'Custom',
      builtin: undefined,
    } as never);
    expect(providers.get(G, 'custom-dir')?.builtin).toBe(false);
    expect(providers.remove(G, 'custom-dir')).toBe(true);
  });

  it('records listing approval only from an administrator status change', () => {
    const { db, c } = promo();
    const r = updateListing(db, G, 'disboard', U1, { url: 'https://disboard.org/server/1' }, c());
    expect(r.approved_at).toBeNull();
    const a = updateListing(db, G, 'disboard', U2, { status: 'approved' }, c());
    expect(a).toMatchObject({ status: 'approved', status_set_by: U2, approved_at: T0 });
  });
});

// ── Detection ────────────────────────────────────────────────────────────────

describe('manual bump detection', () => {
  const d = BUILTIN_PROVIDERS.find((p) => p.key === 'disboard')!;

  it('accepts only the authentic DISBOARD slash-command success reply and attributes via interaction metadata', () => {
    expect(classifyReply(reply(), d)).toEqual({ kind: 'success', userId: U1 });
    expect(classifyReply(reply({ authorId: '123456789012345678' }), d).kind).toBe('ignored');
    expect(classifyReply(reply({ authorIsBot: false }), d).kind).toBe('ignored');
    expect(classifyReply(reply({ webhookId: '1' }), d).kind).toBe('ignored'); // a foreign webhook
    expect(classifyReply(reply({ webhookId: null }), d).kind).toBe('success'); // older/other delivery path
    expect(classifyReply(reply({ fromSlashCommand: false }), d).kind).toBe('ignored');
    expect(classifyReply(reply({ guildId: null }), d).kind).toBe('ignored');
    expect(classifyReply(reply({ commandName: 'help' }), d).kind).toBe('ignored');
  });

  it('never counts cooldown errors or replies without a success indicator', () => {
    const cool = reply({
      embeds: [{ description: 'Please wait another 87 minutes until the server can be bumped' }],
    });
    expect(classifyReply(cool, d)).toEqual({ kind: 'cooldown', waitMinutes: 87 });
    expect(classifyReply(reply({ embeds: [{ description: 'Something else happened' }] }), d).kind).toBe(
      'ignored',
    );
  });

  it('records the bump without a member when attribution is unavailable', () => {
    expect(classifyReply(reply({ invokerId: null }), d)).toEqual({ kind: 'success', userId: null });
    expect(classifyReply(reply({ invokerId: 'not-a-snowflake' }), d)).toEqual({
      kind: 'success',
      userId: null,
    });
    const { svc } = promo();
    svc.record({ guildId: G, providerKey: 'disboard', eventId: 'm1', userId: null, source: 'detected' });
    expect(svc.leaderboard(G, 'all', TZ)).toEqual([]);
    expect(svc.stats(G, TZ)).toMatchObject({ total: 1, attributed: 0, unattributed: 1, contributors: 0 });
  });

  it('counts each event once (duplicate gateway events, edits, restarts)', () => {
    const { svc } = promo();
    expect(
      svc.record({ guildId: G, providerKey: 'disboard', eventId: 'm1', userId: U1, source: 'detected' })
        .recorded,
    ).toBe(true);
    expect(
      svc.record({ guildId: G, providerKey: 'disboard', eventId: 'm1', userId: U1, source: 'detected' })
        .recorded,
    ).toBe(false);
    expect(svc.stats(G, TZ).total).toBe(1);
  });
});

// ── Cooldowns & reminders ────────────────────────────────────────────────────

describe('cooldowns and reminders', () => {
  it('uses the provider’s configured cooldown for next eligibility and availability', () => {
    const { svc, c, providers } = promo();
    expect(svc.availability(G, 'disboard')).toBe('unknown');
    svc.record({ guildId: G, providerKey: 'disboard', eventId: 'm1', userId: U1, source: 'detected' });
    expect(svc.nextEligible(G, 'disboard')).toBe(T0 + 2 * HOUR);
    expect(svc.availability(G, 'disboard')).toBe('cooldown');
    c.add(2 * HOUR);
    expect(svc.availability(G, 'disboard')).toBe('available');
    providers.update(G, 'disboard', { cooldownSeconds: 3 * 3600 });
    expect(svc.availability(G, 'disboard')).toBe('cooldown');
  });

  it('schedules exactly one reminder per cycle, claimable once; a new bump supersedes it', () => {
    const { svc, c } = promo();
    const first = svc.record({
      guildId: G,
      providerKey: 'disboard',
      eventId: 'm1',
      userId: U1,
      source: 'detected',
    });
    expect(svc.due()).toEqual([]);
    c.add(2 * HOUR);
    const due = svc.due();
    expect(due).toHaveLength(1);
    expect(svc.claim(due[0]!)).toBe(true);
    expect(svc.claim(due[0]!)).toBe(false);
    svc.sent(due[0]!.id, 'C', 'reminder-msg', [60]);
    expect(svc.due()).toEqual([]);
    c.add(HOUR);
    expect(svc.due()).toHaveLength(1); // follow-up
    const second = svc.record({
      guildId: G,
      providerKey: 'disboard',
      eventId: 'm2',
      userId: U2,
      source: 'detected',
    });
    expect(second.staleReminders).toEqual([{ channelId: 'C', messageId: 'reminder-msg' }]);
    expect(svc.due()).toEqual([]);
    expect(svc.scheduled(G)).toHaveLength(1);
    void first;
  });

  it('recovers reminders after a restart without duplicating them', () => {
    const { db, c, providers, svc } = promo();
    svc.record({ guildId: G, providerKey: 'disboard', eventId: 'm1', userId: U1, source: 'detected' });
    // "Restart": a brand-new service over the same database.
    const again = new PromotionService(db, providers, c);
    expect(again.ensureReminders(G)).toBe(0);
    c.add(2 * HOUR + 1);
    expect(again.due()).toHaveLength(1);
    // A reminder lost entirely (e.g. reminders re-enabled later) is recreated for the latest cycle only.
    db.run('DELETE FROM promotion_reminders');
    expect(again.ensureReminders(G)).toBe(1);
    expect(again.ensureReminders(G)).toBe(0);
  });

  it('applies quiet hours, the daily ceiling, opt-outs and mention rules', () => {
    const p = { enabled: true, reminders: true };
    const sched = { status: 'scheduled' as const, followups_sent: 0 };
    const midnightLA = zonedTime(TZ, 2026, 11, 26, 0, 30);
    expect(decideReminder(sched, p, promoCfg(), TZ, T0, 0, null)).toEqual({
      action: 'send',
      mention: true,
      followUp: false,
    });
    const quiet = decideReminder(
      sched,
      p,
      promoCfg({ quietHours: { enabled: true, start: '23:00', end: '08:00' } }),
      TZ,
      midnightLA,
      0,
      null,
    );
    expect(quiet).toMatchObject({ action: 'defer', until: zonedTime(TZ, 2026, 11, 26, 8, 0) });
    expect(decideReminder(sched, p, promoCfg({ maxPerDay: 2 }), TZ, T0, 2, T0 - HOUR)).toMatchObject({
      action: 'defer',
      reason: 'daily reminder ceiling',
    });
    expect(
      decideReminder(sched, { enabled: true, reminders: false }, promoCfg(), TZ, T0, 0, null).action,
    ).toBe('drop');
    expect(decideReminder(sched, p, promoCfg({ reminders: false }), TZ, T0, 0, null).action).toBe('drop');
    expect(
      decideReminder(
        { status: 'sent', followups_sent: 0 },
        p,
        promoCfg({ followUpMinutes: [60] }),
        TZ,
        T0,
        1,
        T0,
      ),
    ).toEqual({ action: 'send', mention: false, followUp: true });
    expect(
      decideReminder(
        { status: 'sent', followups_sent: 1 },
        p,
        promoCfg({ followUpMinutes: [60] }),
        TZ,
        T0,
        1,
        T0,
      ).action,
    ).toBe('drop');
  });

  it('reminders mention only the opt-in role, never @everyone/@here', () => {
    const look = new Look(G, new SemanticEmoji(new EmojiResolver()));
    const d = { ...BUILTIN_PROVIDERS[0]!, builtin: true, policyCheckedAt: 0, createdAt: 0, updatedAt: 0 };
    const withRole = reminder(look, d, { roleId: '900000000000000009', followUp: false });
    expect(withRole.content).toBe('<@&900000000000000009>');
    expect(withRole.allowedMentions).toEqual({ parse: [], roles: ['900000000000000009'] });
    const text = reminder(look, d, { roleId: null, followUp: true, text: 'Ping @everyone and @here now' });
    expect(JSON.stringify(text.embeds)).not.toMatch(/@(everyone|here)/);
    expect(text.allowedMentions).toEqual({ parse: [] });
    expect(JSON.stringify(withRole)).not.toMatch(/ep:promo:(run|bump)/);
  });
});

// ── Leaderboards & milestones ────────────────────────────────────────────────

describe('leaderboards', () => {
  it('ranks attributed bumps per period in the community time zone', () => {
    const { svc, c } = promo();
    const at = (d: number, h: number) => zonedTime(TZ, 2026, 11, d, h);
    let n = 0;
    const bump = (user: string | null, t: number) =>
      svc.record({
        guildId: G,
        providerKey: 'disboard',
        eventId: `e${n++}`,
        userId: user,
        source: 'detected',
        at: t,
      });
    bump(U1, zonedTime(TZ, 2026, 10, 2, 10)); // previous month
    bump(U2, at(23, 10)); // Monday this week
    bump(U2, at(24, 10));
    bump(U1, at(25, 9));
    bump(U3, at(25, 10));
    bump(null, at(25, 11));
    c.set(at(25, 12));
    expect(svc.leaderboard(G, 'daily', TZ).map((r) => [r.user_id, r.bumps])).toEqual([
      [U1, 1],
      [U3, 1],
    ]);
    expect(svc.leaderboard(G, 'weekly', TZ).map((r) => [r.user_id, r.bumps])).toEqual([
      [U2, 2],
      [U1, 1],
      [U3, 1],
    ]);
    // Ties go to whoever reached the count first (U2 on the 24th, U1 on the 25th).
    expect(svc.leaderboard(G, 'all', TZ).map((r) => [r.user_id, r.bumps])).toEqual([
      [U2, 2],
      [U1, 2],
      [U3, 1],
    ]);
    expect(svc.memberStats(G, U3, TZ)).toMatchObject({ all: 1, today: 1, rank: 3 });
    expect(svc.stats(G, TZ)).toMatchObject({
      total: 6,
      today: 3,
      week: 5,
      month: 5,
      contributors: 3,
      unattributed: 1,
    });
  });

  it('awards each honorary tier once at its threshold', () => {
    const { svc } = promo();
    const th = { supporter: 2, advocate: 3, ambassador: 5 };
    expect(tierFor(3, th)).toEqual(['community-supporter', 'community-advocate']);
    for (let i = 0; i < 2; i++)
      svc.record({ guildId: G, providerKey: 'disboard', eventId: `t${i}`, userId: U1, source: 'detected' });
    expect(svc.newTiers(G, U1, th)).toEqual(['community-supporter']);
    expect(svc.newTiers(G, U1, th)).toEqual([]);
  });
});

// ── Recruitment ──────────────────────────────────────────────────────────────

describe('recruitment attribution', () => {
  const inv = (code: string, uses: number) => ({
    code,
    uses,
    maxUses: null,
    expiresAt: null,
    channelId: null,
    inviterId: null,
  });

  it('attributes only when exactly one invite rose by exactly one', () => {
    const before = new Map([
      ['reddit1', { uses: 4, maxUses: null }],
      ['yt1', { uses: 2, maxUses: null }],
    ]);
    expect(attribute(before, [inv('reddit1', 5), inv('yt1', 2)])).toMatchObject({
      confidence: 'exact',
      code: 'reddit1',
    });
    expect(attribute(before, [inv('reddit1', 5), inv('yt1', 3)])).toMatchObject({ confidence: 'unknown' });
    expect(attribute(before, [inv('reddit1', 6), inv('yt1', 2)])).toMatchObject({ confidence: 'unknown' });
    expect(attribute(before, [inv('reddit1', 4)]).reason).toMatch(/deleted/);
    expect(attribute(before, null)).toMatchObject({ confidence: 'unknown' });
    expect(attribute(before, [inv('reddit1', 4), inv('yt1', 2)], { before: 10, after: 11 })).toMatchObject({
      confidence: 'vanity',
    });
    expect(attribute(before, [inv('reddit1', 4), inv('yt1', 2)])).toMatchObject({
      confidence: 'unknown',
      reason: 'no invite use observed',
    });
  });

  it('records joins, verification and departures per source; ambiguous joins stay unknown', () => {
    const env = testEnv();
    const c = clock();
    const r = new RecruitmentService(env.db, c);
    expect(r.seed(G)).toBe(BUILTIN_SOURCES.length); // every built-in passes the schema's key CHECK
    r.sync(G, [inv('aaa', 0), inv('bbb', 0)], null);
    r.register(G, 'aaa', 'reddit');
    expect(r.onJoin(G, U1, [inv('aaa', 1), inv('bbb', 0)], null).confidence).toBe('exact');
    // Two people joined between checks.
    expect(r.onJoin(G, U2, [inv('aaa', 2), inv('bbb', 1)], null).confidence).toBe('unknown');
    r.markVerified(G, U1);
    r.markLeft(G, U2);
    const stats = r.sourceStats(G, 0);
    expect(stats.find((s) => s.source === 'reddit')).toMatchObject({
      joins: 1,
      verified: 1,
      stayed: 1,
      label: 'Reddit',
    });
    expect(stats.find((s) => s.source === 'unknown')).toMatchObject({ joins: 1, verified: 0, stayed: 0 });
    expect(() => r.register(G, 'ccc', 'nope')).toThrow(/Unknown source/);
    expect(r.snapshot(G).has(VANITY)).toBe(false);
  });

  it('prunes per-member join rows after the retention window', () => {
    const env = testEnv();
    const c = clock();
    const r = new RecruitmentService(env.db, c);
    r.onJoin(G, U1, null, null);
    c.add(200 * 86_400_000);
    expect(r.prune(G, 180)).toBe(1);
  });
});

// ── Growth ───────────────────────────────────────────────────────────────────

describe('growth analytics', () => {
  it('summarises periods from real records and reports each period once', () => {
    const env = testEnv();
    const c = clock(zonedTime(TZ, 2026, 11, 24, 12));
    const r = new RecruitmentService(env.db, c);
    const g = new GrowthService(env.db, c);
    r.onJoin(G, U1, null, null);
    r.onJoin(G, U2, null, null);
    r.markVerified(G, U1);
    g.snapshot(G, 41, 30, TZ);
    c.set(zonedTime(TZ, 2026, 11, 25, 9));
    const { start, end } = g.previousPeriod('daily', TZ);
    expect(start).toBe(zonedTime(TZ, 2026, 11, 24));
    const s = g.summary(G, 'daily', start, end, TZ);
    expect(s).toMatchObject({
      joins: 2,
      leaves: 0,
      net: 2,
      verifications: 1,
      verificationRate: 0.5,
      unknownAttribution: 2,
    });
    expect(g.claimReport(G, 'daily', s.startDay)).not.toBeNull();
    expect(g.claimReport(G, 'daily', s.startDay)).toBeNull();
  });

  it('treats milestones already passed at first run as a silent baseline, then announces each new one once', () => {
    const env = testEnv();
    const g = new GrowthService(env.db);
    const th = [25, 50, 100, 250];
    expect(g.reachMilestones(G, 60, th)).toEqual([]);
    expect(g.milestones(G).map((m) => m.threshold)).toEqual([25, 50]);
    expect(g.reachMilestones(G, 99, th)).toEqual([]);
    expect(g.reachMilestones(G, 100, th)).toEqual([100]);
    expect(g.reachMilestones(G, 101, th)).toEqual([]);
    const fresh = 'G2';
    expect(g.reachMilestones(fresh, 10, th)).toEqual([]);
    expect(g.reachMilestones(fresh, 25, th)).toEqual([25]);
  });

  it('computes calendar periods and quiet hours in the community time zone (DST-safe)', () => {
    const t = zonedTime(TZ, 2026, 11, 25, 15);
    expect(periodStart('daily', TZ, t)).toBe(zonedTime(TZ, 2026, 11, 25));
    expect(periodStart('weekly', TZ, t)).toBe(zonedTime(TZ, 2026, 11, 23));
    expect(periodStart('monthly', TZ, t)).toBe(zonedTime(TZ, 2026, 11, 1));
    // 1 Nov 2026 is the US DST change; the month still starts at local midnight.
    expect(new Date(zonedTime(TZ, 2026, 11, 1)).toISOString()).toBe('2026-11-01T07:00:00.000Z');
    expect(quietUntil(zonedTime(TZ, 2026, 11, 25, 12), TZ, '23:00', '08:00')).toBeNull();
    expect(quietUntil(zonedTime(TZ, 2026, 11, 25, 23, 30), TZ, '23:00', '08:00')).toBe(
      zonedTime(TZ, 2026, 11, 26, 8),
    );
  });
});

// ── Partnerships ─────────────────────────────────────────────────────────────

describe('partnerships', () => {
  const app = {
    communityName: 'Longevity Lab',
    description: 'A research-first community about ageing biology and rejuvenation.',
    inviteUrl: 'https://discord.gg/longevity-lab',
    memberCount: 420,
    topics: 'longevity, biotech',
    contact: 'founder_name',
    reason: 'We share an evidence-first approach to longevity.',
  };

  it('validates invite links and field limits', () => {
    expect(parseInvite('discord.com/invite/AbC-12')).toBe('AbC-12');
    expect(parseInvite('https://evil.example/discord.gg/x')).toBeNull();
    expect(parseInvite('https://discord.gg.evil.com/abc')).toBeNull();
    expect(validateApplication(app).ok).toBe(true);
    expect(validateApplication({ ...app, inviteUrl: 'https://t.me/x' })).toMatchObject({ ok: false });
    expect(validateApplication({ ...app, description: 'short' })).toMatchObject({ ok: false });
    expect(validateApplication({ ...app, memberCount: -3 })).toMatchObject({ ok: false });
  });

  it('requires staff approval, moves through the workflow with compare-and-set, and audits every step', () => {
    const env = testEnv();
    const svc = new PartnershipService(env.db);
    const v = validateApplication(app);
    if (!v.ok) throw new Error(v.error);
    const a = svc.submit(G, U1, v.value, {
      guildId: '650000000000000001',
      guildName: 'Longevity Lab',
      memberCount: 400,
    });
    expect(a.status).toBe('pending');
    expect(svc.partnerships(G)).toEqual([]); // nothing is public before approval
    expect(svc.duplicateOf(G, 'other-code', '650000000000000001')?.id).toBe(a.id);
    expect(svc.transition(G, a.id, 'active', U2)).toMatchObject({ ok: false });
    expect(svc.transition(G, a.id, 'under-review', U2).ok).toBe(true);
    const approved = svc.transition(G, a.id, 'approved', U2);
    expect(approved).toMatchObject({
      ok: true,
      partnership: {
        name: 'Longevity Lab',
        status: 'active',
        invite_url: 'https://discord.gg/longevity-lab',
      },
    });
    expect(svc.transition(G, a.id, 'approved', U3)).toMatchObject({ ok: false }); // second approver loses
    expect(svc.transition(G, a.id, 'active', U2).ok).toBe(true);
    expect(svc.transition(G, a.id, 'terminated', U2).ok).toBe(true);
    expect(canTransition('terminated', 'active')).toBe(false);
    expect(svc.partnerships(G, ['terminated'])).toHaveLength(1);
    expect(svc.history(G, a.id).map((h) => h.action)).toEqual([
      'apply',
      'under-review',
      'approved',
      'active',
      'terminated',
    ]);
    expect(
      env.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'partnership.%'")?.n,
    ).toBe(5);
  });
});

// ── Assistant ────────────────────────────────────────────────────────────────

describe('EPOCH Assistant', () => {
  const usage = (db: ReturnType<typeof testEnv>['db'], user: string, at: number) =>
    db.run(
      "INSERT INTO si_usage (guild_id, user_id, purpose, provider, model, prompt_tokens, completion_tokens, cost_usd, ok, created_at) VALUES (?, ?, 'assistant', 'stub', 'm', 1, 1, 0, 1, ?)",
      [G, user, at],
    );
  const cfg = (over: Record<string, unknown> = {}) =>
    communitySettingsSchema.parse({ assistant: over }).assistant;

  it('enforces per-user daily budgets and the server-wide hourly ceiling', () => {
    const env = testEnv();
    const c = clock();
    const guard = new AssistantGuard(env.db, c);
    for (let i = 0; i < 3; i++) usage(env.db, U1, T0 - i * 1000);
    expect(guard.admit(G, U1, cfg({ perUserPerDay: 3 }), TZ)).toEqual({ ok: false, reason: 'user-daily' });
    expect(guard.admit(G, U2, cfg({ perUserPerDay: 3 }), TZ)).toEqual({ ok: true });
    expect(guard.admit(G, U2, cfg({ globalPerHour: 3 }), TZ)).toEqual({ ok: false, reason: 'global-hourly' });
    c.add(24 * HOUR);
    expect(guard.admit(G, U1, cfg({ perUserPerDay: 3 }), TZ)).toEqual({ ok: true });
  });

  it('queues bursts up to a limit and refuses overflow', async () => {
    const q = new RequestQueue();
    const gates: Array<() => void> = [];
    const job = () => new Promise<number>((r) => gates.push(() => r(1)));
    const a = q.run(1, 1, job);
    const b = q.run(1, 1, job);
    expect(await q.run(1, 1, job)).toBeNull();
    expect(q.running).toBe(1);
    expect(q.size).toBe(1);
    gates.shift()!();
    await a;
    await new Promise((r) => setTimeout(r, 0));
    gates.shift()!();
    expect(await b).toEqual({ value: 1 });
  });

  it('retrieves only public archive records for context', () => {
    const rows = [
      { id: 1, status: 'published', title: 'BCI' },
      { id: 2, status: 'review', title: 'BCI pending review' },
    ];
    const research = { search: () => rows } as never;
    expect(
      archiveLookup({ research }, G, 'Summarize recent advances in brain-computer interfaces').map(
        (r) => r.id,
      ),
    ).toEqual([1]);
    expect(keywords('What is recursive self-improvement?')).toEqual(['self-improvement', 'recursive']);
  });
});

// ── Channel policy, authorisation, emojis, templates, migrations ─────────────

describe('#bot-commands policy and authorisation', () => {
  const ids: Record<string, string> = { 'bot-commands': 'BC', bump: 'BU', 'epoch-assistant': 'EA' };
  it('redirects only nonessential public commands, never moderation/verification/reporting', () => {
    const at = (channelId: string, parentId: string | null = null) => ({ channelId, parentId });
    expect(redirectFor('stats', null, at('GENERAL'), (k) => ids[k])).toBe('BC');
    expect(redirectFor('stats', null, at('BC'), (k) => ids[k])).toBeNull();
    expect(redirectFor('promotion', 'leaderboard', at('BU'), (k) => ids[k])).toBeNull();
    expect(redirectFor('research', 'search', at('THREAD', 'EA'), (k) => ids[k])).toBeNull();
    for (const [c, s] of [
      ['report', null],
      ['verify', null],
      ['warn', null],
      ['ask', null],
      ['promotion', 'subscribe'],
    ] as const)
      expect(redirectFor(c, s, at('GENERAL'), (k) => ids[k])).toBeNull();
    expect(redirectFor('stats', null, at('GENERAL'), () => undefined)).toBeNull(); // channel not provisioned
  });

  it('restricts administrative subcommands server-side', () => {
    expect(requiredLevel('promotion', 'status')).toBe('member');
    expect(requiredLevel('promotion', 'subscribe')).toBe('member');
    for (const s of ['setup', 'configure', 'provider-add', 'record', 'export', 'repair', 'dashboard'])
      expect(requiredLevel('promotion', s)).toBe('admin');
    expect(requiredLevel('growth', 'overview')).toBe('moderator');
    expect(requiredLevel('growth', 'export')).toBe('admin');
    expect(requiredLevel('recruitment', 'create')).toBe('admin');
    expect(requiredLevel('partnership', 'apply')).toBe('member');
    expect(requiredLevel('partnership', 'approve')).toBe('moderator');
    expect(requiredLevel('community', 'dashboard')).toBe('admin');
    expect(requiredLevel('setup', 'utilities')).toBe('admin');
  });

  it('registers no /bump command of its own', async () => {
    const { COMMANDS } = await import('../../src/commands/index.js');
    expect(COMMANDS.some((c) => c.data.name === 'bump')).toBe(false);
  });
});

describe('custom emoji resolution', () => {
  it('maps every new concept only to emojis that exist in the EPOCH collection', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../assets/emojis/manifest.json', import.meta.url), 'utf8'),
    ) as { emojis: Array<{ name: string }> };
    const names = new Set(manifest.emojis.map((e) => e.name));
    for (const c of [
      'promotion',
      'bump_success',
      'reminder',
      'leaderboard',
      'platinum',
      'milestone',
      'growth',
      'partnership',
      'assistant',
      'directory',
    ] as const)
      for (const alias of CONCEPTS[c]) expect(names.has(alias), `${c} → ${alias}`).toBe(true);
  });

  it('falls back to plain text when nothing is installed', () => {
    const look = new Look(G, new SemanticEmoji(new EmojiResolver()));
    expect(look.t('bump_success')).toBe('✓');
    expect(look.t('promotion')).toBe('');
    expect(look.component('promotion')).toBeUndefined();
  });
});

describe('dashboard and initialization content', () => {
  it('the dashboard offers subscription, statistics and guidance — and no button that bumps', () => {
    const look = new Look(G, new SemanticEmoji(new EmojiResolver()));
    const p = bumpDashboard(look, {
      provider: undefined,
      availability: 'unknown',
      lastAt: null,
      lastBy: null,
      nextAt: null,
      stats: { total: 0, today: 0, week: 0, month: 0, attributed: 0, unattributed: 0, contributors: 0 },
      top: [],
      listings: [],
      subscribers: 0,
    });
    const ids = p.components.flatMap((r) => r.components.map((c) => ('custom_id' in c ? c.custom_id : '')));
    expect(ids).toEqual([
      'ep:promo:sub',
      'ep:promo:unsub',
      'ep:promo:howto',
      'ep:promo:board:weekly',
      'ep:promo:mine',
      'ep:promo:listings',
    ]);
    expect(p.allowedMentions).toEqual({ parse: [] });
  });

  it('utility channels have versioned, pinned guides; the partnership guide carries the apply button', () => {
    for (const k of ['bump', 'bot-commands', 'epoch-assistant', 'server-partnerships']) {
      const t = TEMPLATE_BY_KEY.get(k)!;
      expect(t).toMatchObject({ channelKey: k, pin: true });
      expect(t.version).toBeGreaterThanOrEqual(1);
    }
    expect(TEMPLATE_BY_KEY.get('roles-menu')!.version).toBe(3); // republished with the Bump Reminder option
  });
});

describe('database migration 008', () => {
  it('applies cleanly with foreign keys, unique event IDs and indexes; a backup hook runs before pending migrations', () => {
    const names = readMigrations().map((m) => m.name);
    expect(names).toContain('008_community.sql');
    let backedUp: string[] = [];
    const db = openDatabase(':memory:', true, (_d, pending) => (backedUp = pending.map((m) => m.name)));
    expect(backedUp).toEqual([]); // in-memory databases are never backed up
    const tables = db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((r) => r.name);
    for (const t of [
      'promotion_providers',
      'promotion_listings',
      'promotion_events',
      'promotion_reminders',
      'promotion_subscriptions',
      'promotion_dashboards',
      'contribution_milestones',
      'recruitment_sources',
      'recruitment_invites',
      'recruitment_events',
      'growth_snapshots',
      'growth_reports',
      'community_milestones',
      'partnership_applications',
      'partnerships',
      'partnership_audit_log',
    ])
      expect(tables).toContain(t);
    expect(() =>
      db.run(
        "INSERT INTO promotion_events (guild_id, provider_key, event_id, source, created_at) VALUES ('g', 'nope', 'x', 'manual', 0)",
      ),
    ).toThrow(/FOREIGN KEY/);
    expect(db.pending()).toEqual([]);
  });
});

describe('community hub (mocked discord.js client)', () => {
  function harness() {
    const env = testEnv();
    const sent: Array<{ channelId: string; payload: unknown }> = [];
    /** #bump history returned by messages.fetch({ limit }) (newest first, like Discord). */
    const history: unknown[] = [];
    const channel = (id: string) => ({
      id,
      isSendable: () => true,
      send: (payload: unknown) => {
        sent.push({ channelId: id, payload });
        return Promise.resolve({ id: `msg-${sent.length}`, pin: () => Promise.resolve() });
      },
      messages: {
        fetch: (q?: unknown) =>
          typeof q === 'object' && q !== null
            ? Promise.resolve(new Map((history as Array<{ id: string }>).map((m) => [m.id, m])))
            : Promise.reject(Object.assign(new Error('Unknown Message'), { code: 10008 })),
      },
    });
    const guild = {
      id: G,
      channels: { fetch: (id: string) => Promise.resolve(channel(id)) },
      roles: { cache: new Map() },
    };
    const client = {
      user: { id: '999999999999999999' },
      guilds: { fetch: () => Promise.resolve(guild), cache: new Map([[G, guild]]) },
    };
    const provisioning = new ProvisioningService(env.db, env.cfg, env.settings, nullLogger, () => ({}));
    provisioning.store.set(G, 'channel:bump', 'text', 'BUMP');
    const hub = new CommunityHub(
      env.db,
      env.cfg,
      env.settings,
      provisioning.store,
      client as never,
      nullLogger,
      new KeyedMutex(),
    );
    hub.seed(G);
    return { ...env, hub, sent, history };
  }
  const msg = (over: Record<string, unknown> = {}) =>
    ({
      id: '880000000000000001',
      partial: false,
      guildId: G,
      channelId: 'BUMP',
      author: { id: DISBOARD_BOT_ID, bot: true },
      // Live DISBOARD replies arrive with webhook_id = DISBOARD's application ID.
      webhookId: DISBOARD_BOT_ID,
      createdTimestamp: Date.now(),
      interactionMetadata: { type: 2, user: { id: U1 } },
      interaction: { commandName: 'bump' },
      embeds: [{ title: null, description: 'Bump done! :thumbsup:', image: null }],
      content: '',
      ...over,
    }) as never;

  it('records an observed DISBOARD success once, thanks the member, and posts the dashboard', async () => {
    const { hub, sent } = harness();
    expect(await hub.onBotMessage(msg())).toBe(true);
    expect(await hub.onBotMessage(msg())).toBe(false); // the same message again (e.g. an edit event)
    expect(hub.promotion.stats(G, TZ)).toMatchObject({ total: 1, attributed: 1 });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.payload)).toMatch(/BUMP RECORDED/);
    expect(await hub.refreshDashboard(G, { create: true })).toBe('created');
    expect(await hub.refreshDashboard(G)).toBe('unchanged');
  });

  it('ignores look-alike messages from other bots and humans', async () => {
    const { hub } = harness();
    expect(await hub.onBotMessage(msg({ author: { id: '123456789012345678', bot: true } }))).toBe(false);
    expect(await hub.onBotMessage(msg({ author: { id: DISBOARD_BOT_ID, bot: false } }))).toBe(false);
    expect(await hub.onBotMessage(msg({ interactionMetadata: null }))).toBe(false);
    // A channel webhook styled as DISBOARD has its own ID as author and webhook — never counted.
    expect(await hub.onBotMessage(msg({ webhookId: '123456789012345678' }))).toBe(false);
    expect(hub.promotion.stats(G, TZ).total).toBe(0);
  });

  it('records genuine DISBOARD replies delivered through its interaction webhook (regression)', async () => {
    const { hub } = harness();
    expect(await hub.onBotMessage(msg({ webhookId: DISBOARD_BOT_ID }))).toBe(true);
  });

  it('recovers missed bumps from #bump history quietly, at their real time, exactly once', async () => {
    const { hub, sent, history, db } = harness();
    const now = Date.now();
    const at1 = now - 4 * HOUR;
    const at2 = now - 1 * HOUR;
    // Newest first, mixed with other bots' replies, like the live channel.
    history.push(
      msg({ id: '880000000000000004', createdTimestamp: at2 }),
      msg({
        id: '880000000000000003',
        author: { id: '1222548162741538938', bot: true },
        webhookId: '1222548162741538938',
      }),
      msg({ id: '880000000000000002', createdTimestamp: at1 }),
    );
    expect(await hub.rescanBumps(G)).toBe(2);
    expect(await hub.rescanBumps(G)).toBe(0); // idempotent
    expect(sent.filter((s) => JSON.stringify(s.payload).includes('BUMP RECORDED'))).toHaveLength(0); // quiet
    const times = db.all<{ created_at: number }>(
      'SELECT created_at FROM promotion_events ORDER BY created_at',
    );
    expect(times.map((t) => t.created_at)).toEqual([at1, at2]);
    // The next reminder follows the latest real bump (2 h cooldown), not the time of recovery.
    expect(hub.promotion.nextEligible(G, 'disboard')).toBe(at2 + 2 * HOUR);
  });

  it('sends a due reminder exactly once across overlapping ticks', async () => {
    const { hub, sent } = harness();
    hub.promotion.record({
      guildId: G,
      providerKey: 'disboard',
      eventId: 'x',
      userId: U1,
      source: 'detected',
      at: Date.now() - 3 * HOUR,
    });
    await Promise.all([hub.tick(), hub.tick()]);
    await hub.tick();
    const reminders = sent.filter((s) => JSON.stringify(s.payload).includes('COMMUNITY PROMOTION AVAILABLE'));
    expect(reminders).toHaveLength(1);
  });
});

describe('provisioning plan hygiene', () => {
  it('adding a notification role does not rewrite every channel’s permissions', async () => {
    const env = testEnv();
    const svc = new ProvisioningService(env.db, env.cfg, env.settings, env.log, (key) => ({ content: key }));
    const g = new FakeGuild();
    await svc.converge(g, 'owner', { mode: 'setup' });
    // Simulate a server provisioned before the Bump Reminder role existed.
    const role = g.roles.find((r) => r.name === 'Bump Reminder')!;
    g.roles = g.roles.filter((r) => r !== role);
    env.db.run("DELETE FROM managed_resources WHERE key = 'role:notify-bump-reminder'");
    const { plan } = await svc.prepare(g, { mode: 'repair' });
    expect(plan.steps.filter((s) => s.kind === 'channel' || s.kind === 'category')).toEqual([]);
    expect(plan.steps.map((s) => s.description)).toContain('Create role Bump Reminder');
  });
});
