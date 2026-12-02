// MOCKED: Discord is an in-memory fake implementing InitGateway; no real server is touched.
import { beforeEach, describe, expect, it } from 'vitest';
import { implementedCommands } from '../../src/commands/index.js';
import { APP_SCOPE, EmojiResolver, formatEmoji } from '../../src/emojis/registry.js';
import { CONCEPTS, SemanticEmoji } from '../../src/emojis/semantic.js';
import { BY_NAME } from '../../src/emojis/catalog/index.js';
import { type RenderedMessage } from '../../src/initialization/compose.js';
import { discover, normaliseName, type LiveChannel } from '../../src/initialization/discovery.js';
import { InitializationService, type InitGateway } from '../../src/initialization/service.js';
import { TEMPLATES } from '../../src/initialization/templates.js';
import { ResourceStore } from '../../src/provisioning/store.js';
import { requiredLevel } from '../../src/security/authz.js';
import { CATEGORIES } from '../../src/templates/architecture.js';
import { testEnv } from '../helpers/env.js';

const G = '100000000000000001';
const CUSTOM = /<a?:\w+:\d+>/g;

/** A server laid out like the Standard preset, registered in the provisioning store. */
function seedServer(store: ResourceStore): LiveChannel[] {
  const live: LiveChannel[] = [];
  let id = 2000;
  let pos = 0;
  for (const cat of CATEGORIES) {
    const catId = String(id++);
    live.push({ id: catId, name: cat.name, type: 'category', parentId: null, topic: null, position: pos++ });
    store.set(G, `category:${cat.key}`, 'category', catId);
    for (const ch of cat.channels) {
      const chId = String(id++);
      live.push({
        id: chId,
        name: ch.name,
        type: ch.kind === 'voice' ? 'voice' : 'text',
        parentId: catId,
        topic: ch.topic ?? null,
        position: pos++,
      });
      store.set(G, `channel:${ch.key}`, ch.kind, chId);
    }
  }
  for (const [i, k] of ['founder', 'verified', ...TEMPLATE_ROLES].entries())
    store.set(G, `role:${k}`, 'role', String(9000 + i));
  return live;
}
const TEMPLATE_ROLES = [
  'interest-transhumanist',
  'interest-singularitarian',
  'interest-accelerationist',
  'interest-immortalist',
  'interest-cosmist',
  'interest-futurist',
  'interest-extropian',
  'interest-developer',
  'interest-researcher',
  'interest-robotics-enthusiast',
  'interest-longevity-enthusiast',
  'interest-digital-transcendence',
  'interest-space-enthusiast',
  'interest-technological-spirituality',
  'interest-skeptic',
  'notify-research-updates',
  'notify-si-announcements',
  'notify-longevity-updates',
  'notify-community-events',
  'notify-project-updates',
  'notify-weekly-briefing',
];

class FakeInitGateway implements InitGateway {
  readonly guildId = G;
  messages = new Map<string, { channelId: string; m: RenderedMessage; pinned: boolean; own: boolean }>();
  sends = 0;
  edits = 0;
  pins = 0;
  noSend = new Set<string>();
  crashAfterSend = false;
  private seq = 50000;
  constructor(public live: LiveChannel[]) {}
  channels() {
    return Promise.resolve(this.live);
  }
  check(channelId: string) {
    const blocked = this.noSend.has(channelId);
    return Promise.resolve({ ok: !blocked, missing: blocked ? ['Send Messages'] : [], canPin: true });
  }
  messageExists(_c: string, m: string) {
    return Promise.resolve(this.messages.has(m));
  }
  send(channelId: string, m: RenderedMessage) {
    const id = String(this.seq++);
    this.messages.set(id, { channelId, m, pinned: false, own: true });
    this.sends++;
    if (this.crashAfterSend) {
      this.crashAfterSend = false;
      return Promise.reject(new Error('connection reset'));
    }
    return Promise.resolve(id);
  }
  edit(_c: string, id: string, m: RenderedMessage) {
    const msg = this.messages.get(id);
    if (!msg) return Promise.reject(new Error('Unknown Message'));
    msg.m = m;
    this.edits++;
    return Promise.resolve();
  }
  pin(_c: string, id: string) {
    this.messages.get(id)!.pinned = true;
    this.pins++;
    return Promise.resolve();
  }
  delete(_c: string, id: string) {
    this.messages.delete(id);
    return Promise.resolve();
  }
  findOwn(channelId: string, title: string) {
    for (const [id, m] of this.messages)
      if (m.own && m.channelId === channelId && m.m.embeds[0]?.title === title) return Promise.resolve(id);
    return Promise.resolve(null);
  }
}

/** Resolver with every collection emoji "installed" (IDs fabricated only inside the test). */
function fullResolver(): EmojiResolver {
  const r = new EmojiResolver();
  let n = 7000;
  for (const d of BY_NAME.values()) r.set(G, d.name, String(n++), d.animated);
  return r;
}

describe('semantic emoji resolver', () => {
  it('resolves concepts to the first installed alias, guild before application', () => {
    const r = new EmojiResolver();
    const sem = new SemanticEmoji(r);
    expect(sem.resolve('longevity', G)).toBe('');
    r.set(APP_SCOPE, 'dna', '11', false);
    expect(sem.resolve('longevity', G)).toBe('<:dna:11>');
    r.set(G, 'lev', '12', false);
    expect(sem.resolve('longevity', G)).toBe('<:lev:12>');
    r.set(G, 'longevity', '13', false);
    expect(sem.resolve('longevity', G)).toBe('<:longevity:13>');
  });

  it('formats static and animated emojis and structured component emojis', () => {
    expect(formatEmoji({ id: '1', name: 'si', animated: false })).toBe('<:si:1>');
    expect(formatEmoji({ id: '2', name: 'epoch_pulse', animated: true })).toBe('<a:epoch_pulse:2>');
    const r = new EmojiResolver();
    r.set(G, 'singularity_spin', '5', true);
    expect(new SemanticEmoji(r).component('singularity', G)).toEqual({
      id: '5',
      name: 'singularity_spin',
      animated: true,
    });
    expect(new SemanticEmoji(r).image('singularity', G)).toBe(
      'https://cdn.discordapp.com/emojis/5.gif?size=128',
    );
  });

  it('falls back to a restrained symbol or nothing — never broken markup', () => {
    const sem = new SemanticEmoji(new EmojiResolver());
    expect(sem.resolve('epoch', G)).toBe('◈');
    expect(sem.resolve('warning', G)).toBe('⚠');
    expect(sem.resolve('dna', G)).toBe('');
    expect(sem.component('dna', G)).toBeUndefined();
  });

  it('live discovery excludes unavailable and role-restricted emojis and recovers from deletions', () => {
    const r = new EmojiResolver();
    const changes: string[] = [];
    r.onChange((g) => changes.push(g));
    const live = [
      { id: '1', name: 'rocket', animated: false, available: true, restricted: false },
      { id: '2', name: 'space', animated: false, available: false, restricted: false },
      { id: '3', name: 'mars', animated: false, available: true, restricted: true },
    ];
    expect(r.syncGuild(G, live)).toBe(true);
    const sem = new SemanticEmoji(r);
    expect(sem.resolve('space_exploration', G)).toBe('<:rocket:1>');
    expect(sem.resolve('space', G)).toBe('<:rocket:1>'); // 'space' unavailable → next alias
    expect(r.syncGuild(G, live)).toBe(false); // no change, no notification
    r.syncGuild(G, [{ id: '9', name: 'mars', animated: false, available: true, restricted: false }]); // rocket deleted
    expect(sem.resolve('space_exploration', G)).toBe('<:mars:9>');
    expect(changes).toEqual([G, G]);
  });

  it('every concept alias names a real emoji in the collection', () => {
    for (const [c, names] of Object.entries(CONCEPTS))
      for (const n of names) expect(BY_NAME.has(n), `${c} → ${n}`).toBe(true);
  });
});

describe('channel discovery', () => {
  it('maps templates via the provisioning registry, including renamed and emoji-prefixed channels', () => {
    const env = testEnv();
    const store = new ResourceStore(env.db);
    const live = seedServer(store);
    const si = live.find((c) => c.name === 'si-discussion')!;
    si.name = '🤖・si-chat'; // renamed; the registry still identifies it
    const maps = {
      channelKeyToId: new Map(
        [...store.all(G)]
          .filter(([k]) => k.startsWith('channel:'))
          .map(([k, r]) => [k.slice(8), r.discordId]),
      ),
      categoryKeyToId: new Map(
        [...store.all(G)]
          .filter(([k]) => k.startsWith('category:'))
          .map(([k, r]) => [k.slice(9), r.discordId]),
      ),
    };
    const d = discover(live, TEMPLATES, maps);
    expect(d.targets.find((t) => t.template.key === 'si-discussion')?.channel.id).toBe(si.id);
    expect(d.unplaced.map((t) => t.key)).toEqual([]);
    expect(d.skipped.every((s) => s.reason === 'voice channel')).toBe(true);
    expect(normaliseName('◈│Longevity Research')).toBe('longevity-research');
  });

  it('matches by name without a registry, guards staff templates, generates for topical unknown channels', () => {
    const live: LiveChannel[] = [
      { id: '1', name: '🌍・general', type: 'text', parentId: null, topic: null, position: 0 },
      { id: '2', name: 'longevity', type: 'text', parentId: null, topic: null, position: 1 },
      { id: '3', name: 'staff-chat', type: 'text', parentId: null, topic: null, position: 2 }, // not in a staff category
      {
        id: '4',
        name: 'quantum-biology',
        type: 'text',
        parentId: null,
        topic: 'Quantum effects in living systems',
        position: 3,
      },
      { id: '5', name: 'random-stuff', type: 'text', parentId: null, topic: null, position: 4 },
      { id: '6', name: 'ideas-forum', type: 'forum', parentId: null, topic: 'ideas', position: 5 },
    ];
    const d = discover(live, TEMPLATES, { channelKeyToId: new Map(), categoryKeyToId: new Map() });
    const placed = Object.fromEntries(d.targets.map((t) => [t.template.key, t.channel.id]));
    expect(placed).toMatchObject({ general: '1', longevity: '2' });
    expect(placed['staff-chat']).toBeUndefined();
    expect(d.generated.map((c) => c.id)).toEqual(['4']);
    expect(d.skipped.map((s) => [s.channel.id, s.reason.split(' ')[0]])).toEqual(
      expect.arrayContaining([
        ['5', 'purpose'],
        ['6', 'forum'],
      ]),
    );
  });
});

describe('templates', () => {
  let svc: InitializationService;
  let store: ResourceStore;
  let live: LiveChannel[];
  const make = (r: EmojiResolver) => {
    const env = testEnv({ INTELLIGENCE_ENABLED: 'true' });
    store = new ResourceStore(env.db);
    live = seedServer(store);
    return new InitializationService(
      env.db,
      env.cfg,
      env.settings,
      store,
      new SemanticEmoji(r),
      null,
      implementedCommands,
    );
  };

  it('every template renders valid Discord messages with and without custom emojis', async () => {
    for (const r of [fullResolver(), new EmojiResolver()]) {
      svc = make(r);
      const plan = await svc.plan(new FakeInitGateway(live), 'all');
      expect(plan.items.length).toBe(TEMPLATES.length);
      for (const i of plan.items) {
        expect(i.errors, i.template.key).toEqual([]);
        for (const e of i.rendered.embeds) {
          expect(e.title ?? '', i.template.key).not.toMatch(CUSTOM);
          expect(e.footer?.text ?? '').not.toMatch(CUSTOM);
        }
      }
    }
  });

  it('uses custom emojis meaningfully but sparingly', async () => {
    svc = make(fullResolver());
    const plan = await svc.plan(new FakeInitGateway(live), 'all');
    for (const i of plan.items) {
      const text = i.rendered.embeds.map((e) => e.description ?? '').join('\n');
      const n = (text.match(CUSTOM) ?? []).length;
      const long = [
        'welcome',
        'server-guide',
        'roles-menu',
        'research-papers',
        'major-breakthroughs',
        'memes',
      ].includes(i.template.key);
      expect(n, i.template.key).toBeGreaterThanOrEqual(1);
      if (!long) expect(n, i.template.key).toBeLessThanOrEqual(4);
    }
  });

  it('role panel lists only existing self-assignable roles with per-option emojis', async () => {
    svc = make(fullResolver());
    const m = (await svc.plan(new FakeInitGateway(live), 'all')).items.find(
      (i) => i.template.key === 'roles-menu',
    )!.rendered;
    const values = m.components.flatMap((r) =>
      r.components.flatMap((c) => ('options' in c ? c.options.map((o) => o.value) : [])),
    );
    expect(values.every((v) => v.startsWith('interest-') || v.startsWith('notify-'))).toBe(true);
    expect(values).not.toContain('founder');
    const opts = m.components.flatMap((r) => r.components.flatMap((c) => ('options' in c ? c.options : [])));
    expect(opts.every((o) => o.emoji?.id)).toBe(true);
    expect(m.components).toHaveLength(4);
  });

  it('only advertises commands that exist and EIN features that are enabled', async () => {
    svc = make(fullResolver());
    const plan = await svc.plan(new FakeInitGateway(live), 'all');
    const cmds = implementedCommands();
    for (const i of plan.items)
      for (const e of i.rendered.embeds)
        for (const m of (e.description ?? '').matchAll(/`\/([a-z][a-z -]*?)`/g))
          expect(cmds.has(m[1]!.trim()), `${i.template.key}: /${m[1]}`).toBe(true);
    const welcome = plan.items.find((i) => i.template.key === 'welcome')!;
    const labels = welcome.rendered.components[0]!.components.map((c) => ('label' in c ? c.label : ''));
    expect(labels).toEqual([
      'Begin Verification',
      'Community Rules',
      'Server Guide',
      'Try one thing',
      'Choose Your Interests',
    ]);
  });
});

describe('initialization runs', () => {
  let svc: InitializationService;
  let gw: FakeInitGateway;
  let store: ResourceStore;
  let resolver: EmojiResolver;
  let env: ReturnType<typeof testEnv>;
  beforeEach(() => {
    env = testEnv();
    store = new ResourceStore(env.db);
    resolver = fullResolver();
    gw = new FakeInitGateway(seedServer(store));
    svc = new InitializationService(
      env.db,
      env.cfg,
      env.settings,
      store,
      new SemanticEmoji(resolver),
      null,
      implementedCommands,
    );
  });

  it('is idempotent: a second run changes nothing and pins only once', async () => {
    const r1 = await svc.execute(gw, await svc.plan(gw, 'all'), 'admin');
    expect(r1.failed).toEqual([]);
    expect(r1.created).toBe(TEMPLATES.length);
    expect(r1.pinned).toBe(TEMPLATES.filter((t) => t.pin).length);
    const r2 = await svc.execute(gw, await svc.plan(gw, 'all'), 'admin');
    expect([r2.created, r2.updated, r2.pinned, r2.unchanged]).toEqual([0, 0, 0, TEMPLATES.length]);
    expect(gw.sends).toBe(TEMPLATES.length);
  });

  it('attaches installed community stickers on first send only, without affecting content hashes', async () => {
    svc.stickerId = (_g, slug) => (slug === 'welcome-to-epoch' ? 'sticker-1' : null);
    await svc.execute(gw, await svc.plan(gw, 'all'), 'admin');
    const sent = [...gw.messages.values()];
    const withSticker = sent.filter((m) => m.m.stickers?.length);
    expect(withSticker).toHaveLength(1);
    expect(withSticker[0]!.channelId).toBe(store.channelId(G, 'welcome'));
    // Founding-member recruitment has a sticker mapping, but it is not installed: nothing attached.
    expect(sent.filter((m) => m.m.stickers?.includes('founding'))).toEqual([]);
    const again = await svc.plan(gw, 'refresh');
    expect(again.items.filter((i) => i.action === 'update')).toEqual([]);
  });

  it('edits existing messages in place when emojis change (no duplicates)', async () => {
    await svc.execute(gw, await svc.plan(gw, 'all'), 'admin');
    resolver.remove(G, 'si'); // e.g. the emoji was deleted on the server
    const plan = await svc.plan(gw, 'refresh');
    const changed = plan.items.filter((i) => i.action === 'update').map((i) => i.template.key);
    expect(changed).toContain('si-discussion');
    const r = await svc.execute(gw, plan, 'admin');
    expect(r.created).toBe(0);
    expect(r.updated).toBe(changed.length);
    expect(gw.sends).toBe(TEMPLATES.length);
  });

  it("takes over /setup's provisioned panels instead of duplicating them", async () => {
    const welcomeCh = store.channelId(G, 'welcome')!;
    const old = await gw.send(welcomeCh, { embeds: [{ title: 'old welcome' }], components: [] });
    store.set(G, 'message:welcome', 'message', `${welcomeCh}/${old}`, 'h');
    const plan = await svc.plan(gw, 'all');
    expect(plan.items.find((i) => i.template.key === 'welcome')?.action).toBe('adopt');
    await svc.execute(gw, plan, 'admin');
    expect(gw.messages.get(old)!.m.embeds[0]!.title).toBe('WELCOME TO THE NEXT EPOCH');
    expect([...gw.messages.values()].filter((m) => m.channelId === welcomeCh)).toHaveLength(1);
  });

  it('recovers after a crash between sending and recording (no duplicate on resume)', async () => {
    const plan = await svc.plan(gw, 'all');
    plan.items = plan.items.filter((i) => i.template.key === 'general');
    gw.crashAfterSend = true;
    const r1 = await svc.execute(gw, plan, 'admin');
    expect(r1.failed).toHaveLength(1);
    expect(svc.row(G, 'general')?.status).toBe('pending');
    const resume = await svc.plan(gw, 'repair');
    const r2 = await svc.execute(gw, resume, 'admin');
    expect(r2.adopted).toBe(1);
    const generalCh = store.channelId(G, 'general')!;
    expect([...gw.messages.values()].filter((m) => m.channelId === generalCh)).toHaveLength(1);
    expect(svc.row(G, 'general')?.status).toBe('active');
  });

  it('repair restores deleted messages; reset removes only initialization messages', async () => {
    await svc.execute(gw, await svc.plan(gw, 'all'), 'admin');
    const general = svc.row(G, 'general')!;
    await gw.delete(general.channel_id, general.message_id!);
    expect(svc.markDeleted(general.message_id!)).toBe(true);
    const repair = await svc.plan(gw, 'repair');
    expect(repair.items.filter((i) => i.action === 'create').map((i) => i.template.key)).toEqual(['general']);
    await svc.execute(gw, repair, 'admin');
    const memberMsg = await gw.send(general.channel_id, {
      embeds: [{ title: 'a member post' }],
      components: [],
    });
    gw.messages.get(memberMsg)!.own = false;
    const res = await svc.reset(gw);
    expect(res.kept.sort()).toEqual(['roles-menu', 'rules', 'server-guide', 'verification', 'welcome']);
    expect(res.removed).toBe(TEMPLATES.length - 5);
    expect(gw.messages.has(memberMsg)).toBe(true);
  });

  it('skips channels it cannot post in and reports them', async () => {
    gw.noSend.add(store.channelId(G, 'memes')!);
    const plan = await svc.plan(gw, 'all');
    expect(plan.blocked.map((b) => b.template)).toEqual(['memes']);
    expect(plan.items.some((i) => i.template.key === 'memes')).toBe(false);
  });

  it('restricts /initialize to administrators', () => {
    for (const s of ['all', 'preview', 'channel', 'refresh', 'repair', 'emojis', 'reset'])
      expect(requiredLevel('initialize', s)).toBe('admin');
    expect(requiredLevel('initialize', 'status')).toBe('moderator');
  });
});
