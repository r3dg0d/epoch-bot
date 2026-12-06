import { describe, expect, it } from 'vitest';
import { ButtonStyle } from 'discord.js';
import { CommunityHub } from '../../src/community/hub.js';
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
  expansionAnnouncement,
  listingLine,
  listingsPayload,
  socialsPayload,
  supportPayload,
  type ListingView,
  type SocialModel,
} from '../../src/community/socialRender.js';
import { COMMAND_MAP, implementedCommands } from '../../src/commands/index.js';
import { LISTING_BOTS } from '../../src/provisioning/permissions.js';
import { ProvisioningService } from '../../src/provisioning/service.js';
import { requiredLevel } from '../../src/security/authz.js';
import { nullLogger } from '../../src/services/logger.js';
import { KeyedMutex } from '../../src/services/retry.js';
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

describe('community-expansion announcement', () => {
  const look = new Look(G);

  it('fits Discord limits, never mentions anyone, and lays out the link buttons as specified', () => {
    const env = testEnv();
    const p = expansionAnnouncement(look, model(env), Date.UTC(2026, 10, 27));
    expect(p.embeds.length).toBeLessThanOrEqual(10);
    expect(embedChars(p.embeds)).toBeLessThanOrEqual(6000);
    for (const e of p.embeds) {
      expect((e.description ?? '').length).toBeLessThanOrEqual(4096);
      expect((e.title ?? '').length).toBeLessThanOrEqual(256);
      expect([0xb89a60, 0xd6b77c]).toContain(e.color);
    }
    const text = JSON.stringify(p.embeds);
    expect(text).not.toMatch(/@everyone|@here/);
    expect(text).toContain('The future is not something we wait for. It is something we build.');
    expect(text).toContain('Beyond the limits of today.');
    expect(text).toContain('— The Next Epoch Administration & EPOCH');
    expect(p.allowedMentions).toEqual({ parse: [] });
    expect(p.embeds[0]!.thumbnail?.url).toContain('cdn.discordapp.com/icons');
    expect(p.embeds.at(-1)!.timestamp).toBe(new Date(Date.UTC(2026, 10, 27)).toISOString());
    expect(p.embeds.at(-1)!.footer?.text).toMatch(/EPOCH/);

    expect(p.components.length).toBeLessThanOrEqual(5);
    const rows = p.components.map((r) => r.components.map((b) => (b as { label: string }).label));
    expect(rows).toEqual([
      ['Join Reddit', 'Follow on X', 'Follow on Bluesky', 'Find us on Grivio'],
      ['Community Wiki', 'Invite a Friend', 'Server Listings'],
    ]);
    for (const b of p.components.flatMap((r) => r.components) as Array<{
      style: number;
      url: string;
      emoji?: unknown;
      label: string;
    }>) {
      expect(b.style).toBe(ButtonStyle.Link);
      expect(b.url).toMatch(/^https:\/\//);
      if (b.label === 'Follow on X') expect(b.emoji).toBeUndefined(); // 𝕏 is not an emoji
    }
  });

  it('splits a long platform list across embeds without truncating it', () => {
    const env = testEnv();
    const reg = new SocialRegistry(env.db);
    platforms(reg);
    for (const p of reg.all(G)) reg.edit(G, p.key, { description: 'x'.repeat(690) }, ADMIN);
    const p = expansionAnnouncement(look, model(env), Date.now());
    expect(p.embeds.filter((e) => e.title?.startsWith('OUR OFFICIAL PLATFORMS')).length).toBeGreaterThan(1);
    expect(JSON.stringify(p.embeds).split('x'.repeat(690)).length - 1).toBe(6);
  });

  it('leaves out a platform that is hidden, including its button', () => {
    const env = testEnv();
    const m = model(env);
    const p = expansionAnnouncement(look, { ...m, platforms: m.platforms.filter((x) => x.key !== 'x') }, 1);
    expect(JSON.stringify(p)).not.toContain('x.com');
  });

  it('member commands reuse the registry and stay within limits', () => {
    const env = testEnv();
    const m = model(env);
    for (const p of [socialsPayload(look, m), listingsPayload(look, m), supportPayload(look, m)]) {
      expect(embedChars(p.embeds)).toBeLessThanOrEqual(6000);
      expect(p.components.every((r) => r.components.length <= 5)).toBe(true);
      expect(JSON.stringify(p)).not.toMatch(/@everyone|@here/);
    }
    expect(JSON.stringify(socialsPayload(look, m))).toContain('bsky.app/profile/example.bsky.social');
    expect(JSON.stringify(listingsPayload(look, m))).toContain('discordservers.com/server/1');
    expect(JSON.stringify(supportPayload(look, m))).toContain('https://discord.gg/example');
  });
});

describe('managed announcement (mocked discord.js client)', () => {
  function harness() {
    const env = testEnv();
    const sent: Array<{ channelId: string; payload: unknown }> = [];
    const edited: string[] = [];
    const alive = new Set<string>();
    const channel = (id: string) => ({
      id,
      isSendable: () => true,
      send: (payload: unknown) => {
        sent.push({ channelId: id, payload });
        const mid = `msg-${sent.length}`;
        alive.add(mid);
        return Promise.resolve({ id: mid, pin: () => Promise.resolve() });
      },
      messages: {
        fetch: (mid: string) =>
          alive.has(mid)
            ? Promise.resolve({
                id: mid,
                author: { id: '999999999999999999' },
                edit: () => {
                  edited.push(mid);
                  return Promise.resolve();
                },
              })
            : Promise.reject(Object.assign(new Error('Unknown Message'), { code: 10008 })),
      },
    });
    const guild = {
      id: G,
      channels: { fetch: (id: string) => Promise.resolve(channel(id)) },
      roles: { cache: new Map() },
      iconURL: () => 'https://cdn.discordapp.com/icons/1/abc.png',
      bannerURL: () => null,
    };
    const client = {
      user: { id: '999999999999999999' },
      guilds: { fetch: () => Promise.resolve(guild), cache: new Map([[G, guild]]) },
    };
    const provisioning = new ProvisioningService(env.db, env.cfg, env.settings, nullLogger, () => ({}));
    provisioning.store.set(G, 'channel:announcements', 'text', 'ANN');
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
    platforms(hub.socials);
    return { env, hub, sent, edited, alive };
  }

  it('publishes once, refuses duplicates, refreshes in place and allows an explicit new post', async () => {
    const { hub, sent, edited, alive } = harness();
    const first = await hub.publishExpansion(G, ADMIN);
    expect(first.status).toBe('published');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.channelId).toBe('ANN');
    expect(JSON.stringify(sent[0]!.payload)).toContain('"parse":[]');

    // Concurrent and repeated attempts do not duplicate it.
    const again = await Promise.all([hub.publishExpansion(G, ADMIN), hub.publishExpansion(G, ADMIN)]);
    expect(again.map((r) => r.status)).toEqual(['exists', 'exists']);
    expect(sent).toHaveLength(1);

    expect((await hub.refreshExpansion(G)).status).toBe('unchanged');
    hub.socials.edit(G, 'bluesky', { description: 'Updated.' }, ADMIN);
    const r = await hub.refreshExpansion(G);
    expect(r.status).toBe('edited');
    expect(edited).toEqual(['msg-1']);
    if (r.status === 'edited') expect(r.row.registry_version).toBe(hub.socials.version(G));

    const forced = await hub.publishExpansion(G, ADMIN, { forceNew: true });
    expect(forced.status).toBe('published');
    expect(sent).toHaveLength(2);
    expect(hub.announcementHistory(G).filter((a) => a.active)).toHaveLength(1);

    // A deleted announcement is retired and can be published again without the override.
    alive.clear();
    expect((await hub.refreshExpansion(G)).status).toBe('missing');
    expect((await hub.publishExpansion(G, ADMIN)).status).toBe('published');
  });

  it('retires the record when the message delete event arrives', async () => {
    const { hub } = harness();
    const r = await hub.publishExpansion(G, ADMIN);
    if (r.status !== 'published') throw new Error('expected publish');
    expect(hub.markDeleted(r.row.message_id)).toBe(true);
    expect(hub.activeAnnouncement(G)).toBeUndefined();
  });
});

describe('commands and permissions', () => {
  it('registers the public and admin commands with server-side admin checks', () => {
    for (const c of ['socials', 'listings', 'support', 'socials-admin', 'listings-admin'])
      expect(COMMAND_MAP.has(c)).toBe(true);
    for (const c of ['socials', 'listings', 'support']) expect(requiredLevel(c)).toBe('member');
    for (const s of ['announce', 'preview', 'refresh', 'add', 'remove', 'edit', 'list'])
      expect(requiredLevel('socials-admin', s)).toBe('admin');
    for (const s of ['add', 'remove', 'edit', 'list'])
      expect(requiredLevel('listings-admin', s)).toBe('admin');
    const cmds = implementedCommands();
    expect(cmds.has('socials-admin announce')).toBe(true);
    expect(COMMAND_MAP.get('socials-admin')!.data.default_member_permissions).toBeTruthy();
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

      const env = testEnv();
      const view = model(env, { guildId, platforms: registry.all(guildId, { enabledOnly: true }) });
      const look = new Look(G);
      for (const payload of [
        socialsPayload(look, view),
        expansionAnnouncement(look, view, 1_700_000_000_000),
      ]) {
        const json = JSON.stringify(payload);
        expect(json).toContain(channel);
        expect(json).not.toMatch(/grivio|griv\.io/i);
        for (const p of previous) expect(json).toContain(p.url);
        expect(payload.allowedMentions).toEqual({ parse: [] });
        expect(embedChars(payload.embeds)).toBeLessThanOrEqual(6000);
        expect(payload.components[0]?.components[3]).toMatchObject({
          style: ButtonStyle.Link,
          url: channel,
          emoji: { name: '🎬' },
        });
      }
      expect(JSON.stringify(expansionAnnouncement(look, view, 1_700_000_000_000))).toContain(
        'https://discordservers.com/server/1',
      );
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
