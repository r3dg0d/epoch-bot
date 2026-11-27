import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BlueskyDrafts, draftText, fitPost } from '../../src/community/blueskyDrafts.js';
import { BUILTIN_PROVIDERS } from '../../src/community/providers.js';
import { blueskyReview } from '../../src/community/socialRender.js';
import { Look } from '../../src/community/render.js';
import { parseCustomId } from '../../src/components/ids.js';
import { COMMAND_MAP } from '../../src/commands/index.js';
import { communitySettingsSchema } from '../../src/configuration/guildSettings.js';
import {
  BSKY_LIMIT,
  BlueskyClient,
  credentialsFromEnv,
  graphemes,
  linkFacets,
  postProblem,
} from '../../src/integrations/bluesky.js';
import { SiGateway } from '../../src/intelligence/gateway.js';
import { LISTING_BOTS } from '../../src/provisioning/permissions.js';
import { liveRoleOrder, rolePositionPlan } from '../../src/provisioning/roleOrder.js';
import { requiredLevel } from '../../src/security/authz.js';
import { heartbeatOf, writeHeartbeat } from '../../src/services/heartbeat.js';
import { DIRECTORY_BOTS } from '../../src/templates/directoryBots.js';
import { StubProvider } from '../helpers/ein.js';
import { testEnv } from '../helpers/env.js';

// MOCKED: fake fetch for Bluesky, stub model providers, in-memory SQLite. Nothing contacts a live service.

const G = '600000000000000006';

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

  it('logs in with the app password, posts, and re-logs in once on an expired token', async () => {
    const calls: Array<{ method: string; auth: boolean; body: Record<string, unknown> }> = [];
    let expired = true;
    const fetchFake = ((url: string, init: RequestInit) => {
      const method = url.split('/xrpc/')[1]!;
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      calls.push({ method, auth: !!(init.headers as Record<string, string>).Authorization, body });
      const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status }));
      if (method === 'com.atproto.server.createSession')
        return json({ accessJwt: 'jwt', did: 'did:plc:test', handle: 'epoch.bsky.social' });
      if (expired) {
        expired = false;
        return json({ error: 'ExpiredToken' }, 400);
      }
      return json({ uri: 'at://did:plc:test/app.bsky.feed.post/3kabc' });
    }) as typeof fetch;
    const c = new BlueskyClient(
      { handle: 'epoch.bsky.social', appPassword: 'app-pass', service: 'https://bsky.social' },
      fetchFake,
    );
    const r = await c.post('Hello https://example.com');
    expect(r.url).toBe('https://bsky.app/profile/epoch.bsky.social/post/3kabc');
    expect(calls.map((x) => x.method)).toEqual([
      'com.atproto.server.createSession',
      'com.atproto.repo.createRecord',
      'com.atproto.server.createSession',
      'com.atproto.repo.createRecord',
    ]);
    expect(calls[0]!.auth).toBe(false);
    expect(calls[1]!.auth).toBe(true);
    const record = (calls[3]!.body as { record: { facets: unknown[]; text: string } }).record;
    expect(record.text).toBe('Hello https://example.com');
    expect(record.facets).toHaveLength(1);
  });
});

describe('Bluesky drafts', () => {
  it('fits generated posts within the limit without cutting links', () => {
    const t = draftText.breakthrough('A'.repeat(400), 'https://example.org/paper/123');
    expect(graphemes(t)).toBeLessThanOrEqual(BSKY_LIMIT);
    expect(t.endsWith('https://example.org/paper/123')).toBe(true);
    expect(t).toContain('…');
    const a = draftText.announcement({
      invite: 'https://discord.gg/x',
      reddit: 'https://www.reddit.com/r/X/',
    });
    expect(graphemes(a)).toBeLessThanOrEqual(BSKY_LIMIT);
    expect(a).toContain('https://discord.gg/x');
    expect(draftText.milestone(1000, null)).toContain('1,000 members');
    expect(fitPost({ head: 'short', tail: '' })).toBe('short');
  });

  it('de-duplicates automatic drafts and approves each at most once', () => {
    const env = testEnv();
    const d = new BlueskyDrafts(env.db);
    const a = d.create(G, 'milestone', 'text', { sourceRef: 'milestone:100' })!;
    expect(d.create(G, 'milestone', 'text', { sourceRef: 'milestone:100' })).toBeNull();
    expect(d.create(G, 'manual', 'one')).not.toBeNull();
    expect(d.create(G, 'manual', 'one')).not.toBeNull(); // manual drafts have no source ref
    expect(d.claim(a.id, 'admin')).toBe(true);
    expect(d.claim(a.id, 'admin2')).toBe(false);
    d.failed(a.id, 'network');
    expect(d.claim(a.id, 'admin')).toBe(true); // a failed post can be retried
    d.posted(a.id, 'at://x', 'https://bsky.app/x');
    expect(d.discard(a.id, 'admin')).toBe(false);
    expect(d.get(a.id)!.status).toBe('posted');
  });

  it('renders a review card with approve/discard only while open, and never pings', () => {
    const env = testEnv();
    const d = new BlueskyDrafts(env.db);
    const row = d.create(G, 'manual', 'Hello @everyone https://x.com/a')!;
    const p = blueskyReview(new Look(G), row);
    expect(p.allowedMentions).toEqual({ parse: [] });
    const ids = p.components.flatMap((r) => r.components.map((b) => (b as { custom_id: string }).custom_id));
    expect(ids.map((x) => parseCustomId(x)?.ns)).toEqual(['bsky', 'bsky']);
    expect(JSON.stringify(p.embeds)).not.toMatch(/@everyone/);
    d.discard(row.id, 'admin');
    expect(blueskyReview(new Look(G), d.get(row.id)!).components).toEqual([]);
  });

  it('is off by default, admin-only, and registered', () => {
    expect(communitySettingsSchema.parse({}).bluesky.enabled).toBe(false);
    expect(COMMAND_MAP.has('bluesky')).toBe(true);
    for (const s of ['status', 'configure', 'draft']) expect(requiredLevel('bluesky', s)).toBe('admin');
  });
});
