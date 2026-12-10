import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Guild } from 'discord.js';
import { DiscordGuildGateway } from '../../src/discord/guildGateway.js';
import { describe, expect, it, vi } from 'vitest';
import { BUILTIN_PROVIDERS } from '../../src/community/providers.js';
import {
  BSKY_LIMIT,
  BlueskyClient,
  credentialsFromEnv,
  linkFacets,
  mergeEnv,
  postProblem,
} from '../../src/integrations/bluesky.js';
import { SiGateway } from '../../src/intelligence/gateway.js';
import { LISTING_BOTS } from '../../src/provisioning/permissions.js';
import { liveRoleOrder, rolePositionPlan } from '../../src/provisioning/roleOrder.js';
import { WorkDrain } from '../../src/services/drain.js';
import { ForecastService } from '../../src/forecast/service.js';
import { workHealth } from '../../src/services/workHealth.js';
import { heartbeatOf, writeHeartbeat } from '../../src/services/heartbeat.js';
import { DIRECTORY_BOTS } from '../../src/templates/directoryBots.js';
import { StubProvider } from '../helpers/ein.js';
import { testEnv } from '../helpers/env.js';

// MOCKED: fake fetch for Bluesky, stub model providers, in-memory SQLite. Nothing contacts a live service.

describe('role hierarchy ordering', () => {
  const EVERY = '100';
  // EPOCH (bot) at 10; foreign bot roles X, Y tie at position 1 with two of ours.
  const roles = [
    { id: '100', position: 0 },
    { id: '900', position: 10 }, // EPOCH
    { id: '210', position: 9 }, // foreign integration role directly below EPOCH
    { id: '301', position: 8 },
    { id: '302', position: 7 },
    { id: '303', position: 1 },
    { id: '220', position: 1 }, // foreign, tied
    { id: '304', position: 1 },
    { id: '230', position: 1 }, // foreign, tied
  ];

  it('orders ties the way Discord does (older role IDs rank higher)', () => {
    expect(liveRoleOrder(roles.filter((r) => r.position === 1)).map((r) => r.id)).toEqual([
      '220',
      '230',
      '303',
      '304',
    ]);
  });

  it('sends a complete, unique order and leaves foreign roles in their slots', () => {
    const plan = rolePositionPlan(roles, EVERY, 10, ['304', '303', '302', '301'])!;
    expect(plan.map((p) => p.position)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(new Set(plan.map((p) => p.position)).size).toBe(plan.length);
    expect(plan.every((p) => p.position < 10)).toBe(true);
    expect(plan.some((p) => p.id === '900' || p.id === EVERY)).toBe(false);
    // Live order: 210, 301, 302, 220, 230, 303, 304 → foreign 210/220/230 keep their indices.
    expect(plan.map((p) => p.id)).toEqual(['210', '304', '303', '220', '230', '302', '301']);
  });

  it('only renumbers when positions tie, and does nothing when already ordered and unique', () => {
    const unique = [
      { id: '100', position: 0 },
      { id: '900', position: 5 },
      { id: '301', position: 4 },
      { id: '210', position: 3 },
      { id: '302', position: 2 },
    ];
    expect(rolePositionPlan(unique, '100', 5, ['301', '302'])).toBeNull();
    expect(rolePositionPlan(roles, EVERY, 10, ['301', '302', '303', '304'])).not.toBeNull(); // ties → normalise
    expect(rolePositionPlan(roles, EVERY, 10, ['999'])).toBeNull();
  });

  it('never moves roles at or above EPOCH', () => {
    const plan = rolePositionPlan([...roles, { id: '950', position: 11 }], EVERY, 10, ['950', '301']);
    expect(plan?.some((p) => p.id === '950')).toBe(false);
  });
});

describe('directory bots: one source of truth', () => {
  it('feeds both channel provisioning and the listing registry', () => {
    const ids = Object.values(DIRECTORY_BOTS).map((b) => b.id);
    expect(Object.keys(LISTING_BOTS).sort()).toEqual([...ids].sort());
    for (const [key, b] of Object.entries(DIRECTORY_BOTS))
      expect(BUILTIN_PROVIDERS.find((p) => p.key === key)?.botId).toBe(b.id);
  });
});

describe('local models in the SI gateway', () => {
  it('tries the larger local model before the tiny fallback, each only for its purposes', () => {
    const env = testEnv();
    const big = new StubProvider(() => 'from big');
    const tiny = new StubProvider(() => 'from tiny');
    const gw = new SiGateway(env.db, env.cfg, env.log, {
      primary: null,
      locals: [{ provider: big, model: 'gemma', local: true, purposes: ['assistant', 'summarization'] }],
      local: { provider: tiny, model: 'lfm', local: true },
    });
    env.cfg.si.localPurposes = ['classification'];
    expect(gw.routeStatus('assistant').map((r) => r.model)).toEqual(['gemma']);
    expect(gw.routeStatus('classification').map((r) => r.model)).toEqual(['lfm']);
    expect(gw.routeStatus('analysis')).toEqual([]);
  });

  it('accepts localModels in configuration', () => {
    const env = testEnv(
      {},
      'si:\n  localModels:\n    - { provider: llamacpp, baseUrl: "http://127.0.0.1:8082/v1", model: gemma, purposes: [assistant] }\n',
    );
    expect(env.cfg.si.localModels).toHaveLength(1);
    expect(env.cfg.si.localModels[0]!.purposes).toEqual(['assistant']);
  });
});

describe('heartbeat', () => {
  it('writes an atomic JSON heartbeat with gateway state and no secrets', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hb-'));
    const fake = {
      ws: { status: 0, ping: 42.4 },
      isReady: () => true,
      guilds: { cache: { size: 1 } },
      token: 'SECRET-TOKEN',
    };
    const hb = heartbeatOf(fake as never, 1000);
    writeHeartbeat(join(dir, 'hb.json'), hb);
    const raw = readFileSync(join(dir, 'hb.json'), 'utf8');
    expect(JSON.parse(raw)).toMatchObject({ ts: 1000, ws: 0, ready: true, pingMs: 42, guilds: 1 });
    expect(raw).not.toContain('SECRET');
  });
});

describe('background operations', () => {
  it('reports pending work per guild using the original pending time', () => {
    const { db } = testEnv();
    let now = Date.UTC(2026, 10, 24, 8);
    const started = now;
    const forecasts = new ForecastService(db, () => now);
    const q = forecasts.create('g2', {
      title: 'Will the research launch next year?',
      criteria: 'YES if the published research launches by the deadline.',
      closeAt: now + 86_400_000,
      trackerSlug: null,
      createdBy: 'staff',
    });
    forecasts.setMessage(q.id, 'channel', 'message', false);
    now += 20 * 60_000;
    forecasts.deferCardUpdate(q.id, 'message');
    const health = workHealth(db, ['g1', 'g2'], now);
    expect(health.issues).toEqual(['g2: forecast cards are overdue']);
    expect(health.guilds.g1?.forecastPendingSince).toBeNull();
    expect(health.guilds.g2?.forecastPendingSince).toBe(started);
    forecasts.markCardSynced(q.id, 'message', forecasts.get(q.id)!.card_revision);
    expect(workHealth(db, ['g1', 'g2'], now).issues).toEqual([]);
  });

  it('drains active work and ignores work submitted after shutdown starts', async () => {
    const drain = new WorkDrain();
    const release = Promise.withResolvers<void>();
    const calls: string[] = [];
    drain.run(
      async () => {
        await release.promise;
        calls.push('active');
      },
      () => undefined,
    );
    const stopped = drain.stop();
    drain.run(
      () => calls.push('late'),
      () => undefined,
    );
    release.resolve();
    await stopped;
    expect(calls).toEqual(['active']);
  });
});

describe('Bluesky client', () => {
  it('reads credentials only from the environment and validates the service URL', () => {
    expect(credentialsFromEnv({})).toBeNull();
    expect(credentialsFromEnv({ BLUESKY_HANDLE: 'a.bsky.social', BLUESKY_APP_PASSWORD: 'x' })).toMatchObject({
      service: 'https://bsky.social',
    });
    expect(
      credentialsFromEnv({ BLUESKY_HANDLE: 'a', BLUESKY_APP_PASSWORD: 'x', BLUESKY_SERVICE: 'http://evil' }),
    ).toBeNull();
  });

  it('builds link facets with UTF-8 byte offsets', () => {
    const text = 'Join 🦋 us: https://discord.gg/abc.';
    const [f] = linkFacets(text);
    const bytes = new TextEncoder().encode(text);
    expect(new TextDecoder().decode(bytes.slice(f!.index.byteStart, f!.index.byteEnd))).toBe(
      'https://discord.gg/abc',
    );
  });

  it('enforces the 300-character limit by graphemes', () => {
    expect(postProblem('')).toMatch(/empty/);
    expect(postProblem('🦋'.repeat(BSKY_LIMIT))).toBeNull();
    expect(postProblem('x'.repeat(BSKY_LIMIT + 1))).toMatch(/300/);
  });

  type Call = { method: string; auth: string | null; body: Record<string, unknown> | null };
  /** Fake XRPC server: `script` decides each response; records every call. */
  function fakeXrpc(
    script: (
      method: string,
      n: number,
    ) => { status?: number; body: unknown; headers?: Record<string, string> } | 'network',
  ) {
    const calls: Call[] = [];
    const counts = new Map<string, number>();
    const fetchFake = ((url: string, init: RequestInit) => {
      const method = url.split('/xrpc/')[1]!;
      const n = (counts.get(method) ?? 0) + 1;
      counts.set(method, n);
      const auth = (init.headers as Record<string, string>).Authorization ?? null;
      calls.push({
        method,
        auth,
        body: init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null,
      });
      const r = script(method, n);
      if (r === 'network') return Promise.reject(new TypeError('fetch failed'));
      return Promise.resolve(
        new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers }),
      );
    }) as typeof fetch;
    return { calls, fetchFake };
  }
  const session = (n = 1) => ({
    body: { accessJwt: `jwt${n}`, refreshJwt: `rjwt${n}`, did: 'did:plc:test', handle: 'epoch.bsky.social' },
  });
  const creds = { handle: 'epoch.bsky.social', appPassword: 'app-pass', service: 'https://bsky.social' };
  const noWait = () => Promise.resolve();

  it('logs in with the app password, posts with link facets, and refreshes an expired session', async () => {
    const { calls, fetchFake } = fakeXrpc((m, n) =>
      m === 'com.atproto.server.createSession'
        ? session()
        : m === 'com.atproto.server.refreshSession'
          ? session(2)
          : n === 1
            ? { status: 400, body: { error: 'ExpiredToken' } }
            : { body: { uri: 'at://did:plc:test/app.bsky.feed.post/3kabc' } },
    );
    const c = new BlueskyClient(creds, fetchFake, 1000, 3, noWait);
    const r = await c.post('Hello https://example.com');
    expect(r.url).toBe('https://bsky.app/profile/epoch.bsky.social/post/3kabc');
    expect(calls.map((x) => x.method)).toEqual([
      'com.atproto.server.createSession',
      'com.atproto.repo.createRecord',
      'com.atproto.server.refreshSession',
      'com.atproto.repo.createRecord',
    ]);
    expect(calls[0]!.auth).toBeNull();
    expect(calls[2]!.auth).toBe('Bearer rjwt1'); // refresh uses the refresh token
    expect(calls[3]!.auth).toBe('Bearer jwt2');
    const record = (calls[3]!.body as { record: { facets: unknown[]; text: string } }).record;
    expect(record.text).toBe('Hello https://example.com');
    expect(record.facets).toHaveLength(1);
  });

  it('retries rate limits and network failures with back-off, but not authentication errors', async () => {
    const waits: number[] = [];
    const wait = (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    };
    const flaky = fakeXrpc((m, n) =>
      m === 'com.atproto.server.createSession'
        ? n === 1
          ? 'network'
          : n === 2
            ? { status: 429, body: { error: 'RateLimitExceeded' } }
            : n === 3
              ? { status: 502, body: {} }
              : session()
        : { body: { uri: 'at://x/app.bsky.feed.post/1' } },
    );
    await new BlueskyClient(creds, flaky.fetchFake, 1000, 3, wait).post('ok');
    expect(waits).toEqual([1000, 2000, 4000]);

    const denied = fakeXrpc(() => ({ status: 401, body: { error: 'AuthenticationRequired' } }));
    await expect(
      new BlueskyClient(creds, denied.fetchFake, 1000, 3, noWait).healthCheck(),
    ).rejects.toMatchObject({
      transient: false,
    });
    expect(denied.calls).toHaveLength(1);

    const down = fakeXrpc(() => 'network');
    await expect(
      new BlueskyClient(creds, down.fetchFake, 1000, 2, noWait).healthCheck(),
    ).rejects.toMatchObject({
      transient: true,
    });
    expect(down.calls).toHaveLength(3);
  });

  it('health check confirms the account identity without posting', async () => {
    const { calls, fetchFake } = fakeXrpc(() => session());
    await expect(
      new BlueskyClient(creds, fetchFake, 1000, 0, noWait).healthCheck('epoch.bsky.social'),
    ).resolves.toEqual({
      handle: 'epoch.bsky.social',
      did: 'did:plc:test',
    });
    await expect(
      new BlueskyClient(creds, fetchFake, 1000, 0, noWait).healthCheck('someone.else'),
    ).rejects.toMatchObject({
      code: 'WrongAccount',
    });
    expect(calls.every((c) => c.method === 'com.atproto.server.createSession')).toBe(true);
  });
});

describe('Bluesky credential storage', () => {
  it('replaces only the Bluesky keys and keeps every other variable and comment', () => {
    const before = '# EPOCH secrets\nDISCORD_TOKEN=abc\nBLUESKY_APP_PASSWORD=old-old-old-old\nSI_API_KEY=k\n';
    const after = mergeEnv(before, {
      BLUESKY_HANDLE: 'epoch.bsky.social',
      BLUESKY_APP_PASSWORD: 'aaaa-bbbb-cccc-dddd',
    });
    expect(after).toContain('# EPOCH secrets\nDISCORD_TOKEN=abc\n');
    expect(after).toContain('SI_API_KEY=k');
    expect(after).not.toContain('old-old');
    expect(after.match(/aaaa-bbbb-cccc-dddd/g)).toHaveLength(1);
    expect(after.endsWith('BLUESKY_APP_PASSWORD=aaaa-bbbb-cccc-dddd\n')).toBe(true);
    expect(() => mergeEnv('', { BLUESKY_HANDLE: 'a\nINJECTED=1' })).toThrow();
  });
});

it('sends only editable roles to Discord when applying a hierarchy plan', async () => {
  const setPositions = vi.fn().mockResolvedValue(undefined);
  const cache = new Map([
    ['integration', { editable: false }],
    ['trial', { editable: true }],
  ]);
  const gateway = new DiscordGuildGateway({ roles: { cache, setPositions } } as unknown as Guild);
  await gateway.setRolePositions([
    { id: 'integration', position: 5 },
    { id: 'trial', position: 4 },
  ]);
  expect(setPositions).toHaveBeenCalledWith([{ role: 'trial', position: 4 }]);
});
