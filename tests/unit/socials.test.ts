import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PROVIDERS,
  ProviderRegistry,
  listings,
  updateListing,
} from '../../src/community/providers.js';
import { Look } from '../../src/community/render.js';
import {
  SocialRegistry,
  buttonEmoji,
  validateMark,
  validateUrl,
  type SocialPlatform,
} from '../../src/community/socials.js';
import {
  embedChars,
  listingLine,
  listingsPayload,
  supportPayload,
  type ListingView,
  type SocialModel,
} from '../../src/community/socialRender.js';
import { COMMAND_MAP } from '../../src/commands/index.js';
import { LISTING_BOTS } from '../../src/provisioning/permissions.js';
import { requiredLevel } from '../../src/security/authz.js';
import { Database, readMigrations } from '../../src/database/db.js';
import { testEnv } from '../helpers/env.js';

// MOCKED: in-memory SQLite and fake Discord objects only. Example URLs are test fixtures on example
// domains or the platforms' public hosts; nothing here contacts a live service.

const G = '600000000000000006';
const ADMIN = '700000000000000001';

function platforms(reg: SocialRegistry) {
  const add = (
    key: string,
    name: string,
    url: string,
    position: number,
    extra: Partial<SocialPlatform> = {},
  ) => reg.add(G, { key, name, url, position, description: `${name} description.`, ...extra }, ADMIN);
  add('reddit', 'Reddit — r/Example', 'https://www.reddit.com/r/Example/', 10, {
    emoji: '🔴',
    buttonLabel: 'Join Reddit',
    category: 'community',
  });
  add('x', 'X', 'https://x.com/Example', 20, { emoji: '𝕏', buttonLabel: 'Follow on X' });
  add('bluesky', 'Bluesky', 'https://bsky.app/profile/example.bsky.social', 30, {
    emoji: '🦋',
    buttonLabel: 'Follow on Bluesky',
  });
  add('grivio', 'Grivio', 'https://griv.io/example', 40, {
    emoji: '🌐',
    buttonLabel: 'Find us on Grivio',
    category: 'directory',
  });
  add('wiki', 'Official Community Wiki', 'https://www.reddit.com/r/Example/wiki/index', 50, {
    emoji: '📖',
    buttonLabel: 'Community Wiki',
    category: 'resource',
  });
  add('discord', 'Discord', 'https://discord.gg/example', 60, {
    emoji: '💬',
    buttonLabel: 'Invite a Friend',
    category: 'community',
  });
}

function model(env: ReturnType<typeof testEnv>, over: Partial<SocialModel> = {}): SocialModel {
  const reg = new SocialRegistry(env.db);
  if (!reg.all(G).length) platforms(reg);
  const prov = new ProviderRegistry(env.db);
  prov.seed(G);
  for (const k of ['disboard', 'discordservers', 'tdl']) updateListing(env.db, G, k, ADMIN, { public: true });
  updateListing(env.db, G, 'discordservers', ADMIN, { url: 'https://discordservers.com/server/1' });
  const ls = new Map(listings(env.db, G).map((l) => [l.provider_key, l]));
  return {
    guildId: G,
    platforms: reg.all(G, { enabledOnly: true }),
    listings: prov
      .all(G)
      .map((provider) => ({ provider, listing: ls.get(provider.key) }))
      .filter((v) => v.listing?.public),
    logoUrl: 'https://cdn.discordapp.com/icons/1/abc.png',
    bannerUrl: null,
    bumpChannelId: '800000000000000001',
    ...over,
  };
}

describe('URL and emoji validation', () => {
  it('accepts official https links and rejects unsafe ones', () => {
    expect(validateUrl(' https://www.reddit.com/r/Example/ ')).toBe('https://www.reddit.com/r/Example/');
    expect(() => validateUrl('http://example.com')).toThrow(/https/);
    expect(() => validateUrl('https://user:pw@example.com')).toThrow(/credentials/);
    expect(() => validateUrl('https://localhost/x')).toThrow(/public domain/);
    expect(() => validateUrl('https://example.com/a b')).toThrow(/not allowed/);
    expect(() => validateUrl('javascript:alert(1)')).toThrow();
    expect(() => validateUrl('https://reddit.com.evil.example/r/x', ['reddit.com'])).toThrow('reddit.com');
    expect(validateUrl('https://old.reddit.com/r/x', ['reddit.com'])).toContain('old.reddit.com');
  });

  it('validates text marks and only uses real emoji on buttons', () => {
    expect(validateMark('🦋')).toBe('🦋');
    expect(validateMark('𝕏')).toBe('𝕏');
    expect(() => validateMark('@everyone')).toThrow();
    expect(() => validateMark('abc')).toThrow();
    expect(buttonEmoji('🦋')).toBe('🦋');
    expect(buttonEmoji('𝕏')).toBeNull();
    expect(buttonEmoji('<:epoch:123456789012345678>')).toEqual({
      animated: false,
      name: 'epoch',
      id: '123456789012345678',
    });
  });
});

describe('social registry', () => {
  it('stores platforms in order, validates host names and versions every change', () => {
    const env = testEnv();
    const reg = new SocialRegistry(env.db);
    expect(reg.version(G)).toBe(0);
    platforms(reg);
    expect(reg.version(G)).toBe(6);
    expect(reg.all(G).map((p) => p.key)).toEqual(['reddit', 'x', 'bluesky', 'grivio', 'wiki', 'discord']);
    expect(reg.invite(G)).toBe('https://discord.gg/example');
    expect(() => reg.add(G, { key: 'reddit', name: 'Dup', url: 'https://reddit.com/r/x' }, ADMIN)).toThrow(
      /already exists/,
    );
    // A known platform key must point at that platform.
    expect(() => reg.edit(G, 'x', { url: 'https://x.evil.example/Example' }, ADMIN)).toThrow('x.com');
    expect(() => reg.edit(G, 'discord', { url: 'https://discord.gift/abc' }, ADMIN)).toThrow();
    const e = reg.edit(G, 'x', { enabled: false, description: 'hi @everyone' }, ADMIN);
    expect(e.description).not.toMatch(/@everyone/);
    expect(reg.all(G, { enabledOnly: true }).map((p) => p.key)).not.toContain('x');
    expect(reg.remove(G, 'grivio')).toBe(true);
    expect(reg.remove(G, 'grivio')).toBe(false);
    expect(reg.version(G)).toBe(8);
  });
});

describe('listing registry', () => {
  it('knows every listing bot in the server, and backfills bot IDs on existing installs', () => {
    const providerBots = new Set(BUILTIN_PROVIDERS.map((p) => p.botId).filter(Boolean));
    for (const id of Object.keys(LISTING_BOTS)) expect(providerBots.has(id)).toBe(true);
    const env = testEnv();
    const reg = new ProviderRegistry(env.db);
    reg.seed(G);
    env.db.run("UPDATE promotion_providers SET bot_id = NULL WHERE key = 'discadia'");
    reg.seed(G);
    expect(reg.get(G, 'discadia')!.botId).toBe('1222548162741538938');
    expect(reg.get(G, 'tdl')).toMatchObject({ policyStatus: 'unverified', reminders: false, command: null });
  });

  it('shows only documented commands and cooldowns', () => {
    const env = testEnv();
    const reg = new ProviderRegistry(env.db);
    reg.seed(G);
    const v = (key: string, l: Partial<ListingView['listing']> = {}): ListingView => ({
      provider: reg.get(G, key)!,
      listing: { ...listings(env.db, G).find((x) => x.provider_key === key)!, ...l },
    });
    expect(listingLine(v('disboard'), '#bump')).toMatch(/\*\*\/bump\*\* in #bump · every 2 hours/);
    const tdl = listingLine(v('tdl'), '#bump');
    expect(tdl).toContain('<@1522501063456985179>');
    expect(tdl).not.toMatch(/\/\w+|every|cooldown/);
    expect(
      listingLine(
        v('discords', {
          listing_url: 'https://discords.com/servers/1',
          vote_url: 'https://discords.com/servers/1/upvote',
        }),
        '#bump',
      ),
    ).toMatch(/\[Discords\.com\]\(https:\/\/discords\.com\/servers\/1\).*\[vote\]/);
  });
});

describe('member commands', () => {
  const look = new Look(G);

  it('member commands reuse the registry and stay within limits', () => {
    const env = testEnv();
    const m = model(env);
    for (const p of [listingsPayload(look, m), supportPayload(look, m)]) {
      expect(embedChars(p.embeds)).toBeLessThanOrEqual(6000);
      expect(p.components.every((r) => r.components.length <= 5)).toBe(true);
      expect(JSON.stringify(p)).not.toMatch(/@everyone|@here/);
    }
    expect(JSON.stringify(listingsPayload(look, m))).toContain('discordservers.com/server/1');
    const support = JSON.stringify(supportPayload(look, m));
    expect(support).toContain('https://discord.gg/example');
    expect(support).not.toMatch(/reddit|bsky|x\.com|griv\.io/i);
  });
});

describe('commands and permissions', () => {
  it('registers the public and admin commands with server-side admin checks', () => {
    for (const c of ['listings', 'support', 'listings-admin']) expect(COMMAND_MAP.has(c)).toBe(true);
    for (const c of ['listings', 'support']) expect(requiredLevel(c)).toBe('member');
    for (const s of ['add', 'remove', 'edit', 'list'])
      expect(requiredLevel('listings-admin', s)).toBe('admin');
    for (const c of ['socials', 'socials-admin', 'reddit', 'reddit-admin', 'bluesky'])
      expect(COMMAND_MAP.has(c)).toBe(false);
    expect(COMMAND_MAP.get('listings-admin')!.data.default_member_permissions).toBeTruthy();
  });

  it('migration 009 is present and applied by the test database', () => {
    expect(readMigrations().map((m) => m.version)).toContain(9);
    const env = testEnv();
    expect(env.db.pending()).toEqual([]);
    const cols = env.db.all<{ name: string }>("SELECT name FROM pragma_table_info('promotion_listings')");
    expect(cols.map((c) => c.name)).toEqual(expect.arrayContaining(['vote_url', 'description', 'public']));
  });
});

describe('The Next Epoch YouTube rollout', () => {
  const guildId = '1575022906973356113';
  const channel = 'https://www.youtube.com/@TheNextEpochHQ';

  it('updates only the official guild and preserves other links and listings', () => {
    const db = new Database(':memory:');
    try {
      const migrations = readMigrations().filter((m) => m.version <= 31);
      db.migrate(migrations.filter((m) => m.version < 31));
      const registry = new SocialRegistry(db);
      platforms(registry);
      for (const platform of registry.all(G)) registry.add(guildId, platform, ADMIN);
      const previousVersion = registry.version(guildId);
      const untouched = registry.all(G);
      const previous = registry.all(guildId).filter((p) => p.key !== 'grivio');
      expect(db.migrate(migrations)).toEqual([31]);
      expect(db.migrate(migrations)).toEqual([]);
      expect(registry.version(guildId)).toBe(previousVersion + 1);
      expect(registry.all(G)).toEqual(untouched);
      expect(registry.all(guildId).filter((p) => !['grivio', 'youtube'].includes(p.key))).toEqual(previous);
      expect(registry.get(guildId, 'grivio')?.enabled).toBe(false);
      expect(registry.get(guildId, 'youtube')).toMatchObject({
        url: channel,
        category: 'social',
        enabled: true,
      });
    } finally {
      db.close();
    }
  });

  it('restricts manually configured YouTube links to the official host', () => {
    const { db } = testEnv();
    const registry = new SocialRegistry(db);
    const input = { key: 'youtube', name: 'YouTube' };
    expect(() => registry.add(G, { ...input, url: 'https://youtube.com.example.org/watch' }, ADMIN)).toThrow(
      "This platform's link must be on youtube.com.",
    );
    expect(registry.add(G, { ...input, url: channel }, ADMIN).url).toBe(channel);
  });
});

describe('retiring the social platforms (migration 039)', () => {
  it('switches Reddit and Bluesky off, keeps other settings and shows only the Discord invite', () => {
    const db = new Database(':memory:');
    try {
      const migrations = readMigrations();
      db.migrate(migrations.filter((m) => m.version < 39));
      platforms(new SocialRegistry(db));
      const save = (id: string, data: unknown) =>
        db.run('INSERT INTO guild_settings (guild_id, data, updated_at) VALUES (?, ?, 1)', [
          id,
          JSON.stringify(data),
        ]);
      save(G, {
        extras: ['reddit-feed'],
        community: {
          reddit: { enabled: true, publishing: true, subreddit: 'TheNextEpoch' },
          bluesky: { enabled: true, reviewChannel: 'bot-status' },
        },
      });
      save('plain', { extras: [] });
      db.migrate(migrations);
      const data = (id: string) =>
        JSON.parse(
          db.get<{ data: string }>('SELECT data FROM guild_settings WHERE guild_id = ?', [id])!.data,
        ) as unknown;
      expect(data(G)).toEqual({
        extras: ['reddit-feed'],
        community: {
          reddit: { enabled: false, publishing: false, subreddit: 'TheNextEpoch' },
          bluesky: { enabled: false, reviewChannel: 'bot-status' },
        },
      });
      expect(data('plain')).toEqual({ extras: [] });
      const reg = new SocialRegistry(db);
      expect(reg.all(G)).toHaveLength(6);
      expect(reg.all(G, { enabledOnly: true }).map((p) => p.key)).toEqual(['discord']);
    } finally {
      db.close();
    }
  });
});
