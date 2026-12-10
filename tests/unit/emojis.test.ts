import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type Database } from '../../src/database/db.js';
import { C, circle, rect, toSvg } from '../../src/emojis/art/kit.js';
import { ANIMATED_EMOJIS, BY_NAME, COLLECTION, STATIC_EMOJIS } from '../../src/emojis/catalog/index.js';
import {
  EmojiAssets,
  findAssetsDir,
  generateCollection,
  renderEmoji,
  type GenerationResult,
} from '../../src/emojis/generator.js';
import {
  ESSENTIAL,
  STANDARD,
  capacity,
  guildSlots,
  presetMembers,
  ranked,
  recommend,
} from '../../src/emojis/presets.js';
import { EmojiRegistry, EmojiResolver } from '../../src/emojis/registry.js';
import { encodeGif, encodePng, gifInfo, pngInfo, renderSvg, type Raster } from '../../src/emojis/renderer.js';
import { executeEmojiPlan, planEmojis, reconcile } from '../../src/emojis/uploader.js';
import {
  DISCORD_EMOJI,
  DUPLICATE_THRESHOLD,
  animationSafety,
  findNearDuplicates,
  shiftedSignatures,
  signature,
  signatureDistance,
  validateName,
  validateStatic,
} from '../../src/emojis/validator.js';
import { requiredLevel } from '../../src/security/authz.js';
import { REQUIRED_PERMISSION_BITS } from '../../src/provisioning/permissions.js';
import { PermissionFlagsBits as P } from 'discord.js';
import { zip } from '../../src/services/zip.js';
import { BOT_ID, FakeEmojiGateway } from '../helpers/fakeEmojis.js';

/** Minimal PNG decoder (8-bit RGBA, non-interlaced) to verify our encoder round-trips exactly. */
function decodePng(buf: Buffer): Raster {
  const info = pngInfo(buf)!;
  let p = 8;
  const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    if (type === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const { width: w, height: h } = info;
  const stride = w * 4;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= 4 ? out[y * stride + x - 4]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = y > 0 && x >= 4 ? out[(y - 1) * stride + x - 4]! : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const pr =
        f === 0
          ? 0
          : f === 1
            ? a
            : f === 2
              ? b
              : f === 3
                ? (a + b) >> 1
                : pa <= pb && pa <= pc
                  ? a
                  : pb <= pc
                    ? b
                    : c;
      out[y * stride + x] = (v + pr) & 0xff;
    }
  }
  return { width: w, height: h, rgba: out };
}

let gen: GenerationResult;
let assets: EmojiAssets;
beforeAll(() => {
  gen = generateCollection();
  assets = EmojiAssets.fromGeneration(gen);
});

describe('collection', () => {
  it('has the full specified collection with valid, unique Discord names', () => {
    expect(STATIC_EMOJIS).toHaveLength(132);
    expect(ANIMATED_EMOJIS).toHaveLength(61);
    const names = COLLECTION.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(validateName(n)).toBeNull();
    for (const n of ['epoch', 'singularity', 'lev', 'we_are_so_back', '2030', 'ein_processing', 'retracted'])
      expect(BY_NAME.has(n)).toBe(true);
  });

  it('rejects invalid emoji names', () => {
    expect(validateName('a')).toMatch(/not a valid/);
    expect(validateName('has space')).toMatch(/not a valid/);
    expect(validateName('x'.repeat(33))).toMatch(/not a valid/);
    expect(validateName('emoji-dash')).toMatch(/not a valid/);
    expect(validateName('ok_name_2050')).toBeNull();
  });

  it('every generated asset passes validation with no near-duplicates', () => {
    expect(gen.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(gen.issues).toEqual([]);
    expect(gen.duplicates).toEqual([]);
  });

  it('the committed assets are exactly what the generator produces (reproducible pipeline)', () => {
    const committed = EmojiAssets.load(findAssetsDir());
    expect(committed.manifest.counts).toEqual(gen.manifest.counts);
    for (const g of gen.emojis) {
      const e = g.entry;
      if (committed.entry(e.name)?.hash === e.hash) {
        expect(committed.data(e.name).length).toBe(e.bytes);
        continue;
      }
      // node:zlib can compress identical pixels to different bytes depending on how Node was built
      // (system zlib on NixOS, Chromium's zlib in official binaries). Static PNGs must then still
      // decode to exactly the same image; animated GIFs use a pure-JS encoder and must match exactly.
      expect(e.animated, `${e.name}: animated asset differs`).toBe(false);
      const mine = decodePng(committed.data(e.name));
      const fresh = decodePng(g.data);
      expect([mine.width, mine.height], e.name).toEqual([fresh.width, fresh.height]);
      expect(Buffer.from(mine.rgba).equals(Buffer.from(fresh.rgba)), `${e.name}: pixels differ`).toBe(true);
    }
  });

  it('manifest entries carry every required field', () => {
    for (const e of gen.manifest.emojis) {
      for (const k of ['name', 'description', 'category'] as const) expect(typeof e[k]).toBe('string');
      expect(e.description.length).toBeGreaterThan(10);
      expect(e.sourcePath).toMatch(/^source\//);
      expect(e.assetPath).toMatch(
        e.animated ? /^generated\/animated\/.+\.gif$/ : /^generated\/static\/.+\.png$/,
      );
      expect(e.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(e.installRank).toBeGreaterThan(0);
      expect(e.priority).toBeGreaterThanOrEqual(1);
      expect(e.discordEmojiId).toBeNull();
    }
  });
});

describe('rendering and encoding', () => {
  it('renders SVG to a 128×128 straight-alpha raster with a transparent background', () => {
    const svg = toSvg([[circle(64, 64, 30, { fill: C.ivory })]]);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="128" height="128"/);
    const r = renderSvg(svg);
    expect([r.width, r.height]).toEqual([128, 128]);
    expect(r.rgba[3]).toBe(0); // corner
    const centre = (64 * 128 + 64) * 4;
    expect([...r.rgba.slice(centre, centre + 4)]).toEqual([0xf0, 0xee, 0xe6, 255]);
  });

  it('draws an obsidian keyline around ivory shapes (legible on light themes)', () => {
    const r = renderSvg(toSvg([[rect(30, 30, 68, 68, 0, { fill: C.ivory })]]));
    // Just outside the scaled shape's edge, the keyline is obsidian.
    const edge = 64 - Math.round(34 * 0.93) - 1;
    const i = (64 * 128 + edge) * 4;
    expect(r.rgba[i + 3]).toBeGreaterThan(200);
    expect(r.rgba[i]).toBeLessThan(40);
  });

  it('PNG encoder output is valid 8-bit RGBA and round-trips pixel-exactly', () => {
    const r = renderEmoji(BY_NAME.get('singularity')!).rasters[0]!;
    const png = encodePng(r);
    expect(pngInfo(png)).toEqual({ width: 128, height: 128, colorType: 6, bitDepth: 8 });
    const back = decodePng(png);
    for (let i = 0; i < r.rgba.length; i += 4) {
      if (r.rgba[i + 3] === 0) {
        expect(back.rgba[i + 3]).toBe(0); // transparent pixels are zeroed for compression
        continue;
      }
      expect(back.rgba.slice(i, i + 4)).toEqual(r.rgba.slice(i, i + 4));
    }
  });

  it('assets are optimised well under Discord’s 256 KiB limit', () => {
    for (const e of gen.emojis) expect(e.data.length, e.def.name).toBeLessThan(DISCORD_EMOJI.maxBytes);
    const statics = gen.emojis.filter((e) => !e.def.animated).map((e) => e.data.length);
    expect(Math.max(...statics)).toBeLessThan(16 * 1024);
  });

  it('encodes seamless looping GIFs with transparency and the declared frame count', () => {
    for (const e of gen.emojis.filter((x) => x.def.animated)) {
      const info = gifInfo(e.data)!;
      expect(info).toMatchObject({ width: 128, height: 128 });
      expect(info.frames).toBe(e.def.animated ? e.def.frames : 0);
      expect(Math.min(...info.delays)).toBeGreaterThanOrEqual(40);
      expect(e.data.includes(Buffer.from('NETSCAPE2.0'))).toBe(true); // loops forever
    }
    const gif = encodeGif([renderSvg(toSvg([[circle(64, 64, 20, { fill: C.gold })]]))], 50);
    expect(gifInfo(gif)?.frames).toBe(1);
  });

  it('animations are seamless: frame(1) equals frame(0)', () => {
    for (const d of ANIMATED_EMOJIS) expect(toSvg(d.drawFrame(1 - 1e-9)).length).toBeGreaterThan(0);
    for (const d of ANIMATED_EMOJIS) {
      const a = renderSvg(toSvg(d.drawFrame(0)));
      const b = renderSvg(toSvg(d.drawFrame(1)));
      let diff = 0;
      for (let i = 0; i < a.rgba.length; i++) diff += Math.abs(a.rgba[i]! - b.rgba[i]!);
      expect(diff / a.rgba.length, d.name).toBeLessThan(1.5);
    }
  });
});

describe('validation', () => {
  it('flags opaque backgrounds, wrong sizes and oversize files', () => {
    const solid = renderSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#fff"/></svg>',
    );
    const issues = validateStatic('solid', solid, encodePng(solid));
    expect(issues.map((i) => i.message).join(' ')).toMatch(/not transparent/);
    const small = renderSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="20" fill="#fff"/></svg>',
      64,
    );
    expect(
      validateStatic('small', small, encodePng(small))
        .map((i) => i.message)
        .join(' '),
    ).toMatch(/64×64/);
    const big = Buffer.concat([encodePng(solid), Buffer.alloc(300_000)]);
    expect(validateStatic('big', solid, big).some((i) => /256 KiB/.test(i.message))).toBe(true);
  });

  it('detects strobing animations', () => {
    const black = renderSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#000"/></svg>',
    );
    const white = renderSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#fff"/></svg>',
    );
    const strobe = animationSafety([black, white, black, white, black, white], 50);
    expect(strobe.flashesPerSecond).toBeGreaterThan(3);
    for (const e of gen.emojis.filter((x) => x.def.animated))
      expect(
        animationSafety(e.rasters, (e.def as { delayMs: number }).delayMs).flashesPerSecond,
        e.def.name,
      ).toBe(0);
  });

  it('near-duplicate detection catches a shifted copy but not distinct family members', () => {
    const base = gen.emojis.find((e) => e.def.name === 'si')!.rasters[0]!;
    const shifted: Raster = { width: 128, height: 128, rgba: new Uint8Array(base.rgba.length) };
    shifted.rgba.set(base.rgba.subarray(4)); // 1 px shift
    const dup = findNearDuplicates([
      { name: 'si', sig: signature(base), hash: 'a' },
      { name: 'si_copy', sig: signature(shifted), hash: 'b', shifts: shiftedSignatures(shifted) },
    ]);
    expect(dup).toHaveLength(1);
    const face = (n: string) => signature(gen.emojis.find((e) => e.def.name === n)!.rasters[0]!);
    expect(signatureDistance(face('si_sad'), face('its_over'))).toBeGreaterThan(DUPLICATE_THRESHOLD);
    expect(signatureDistance(face('evidence_high'), face('evidence_medium'))).toBeGreaterThan(
      DUPLICATE_THRESHOLD,
    );
  });
});

describe('presets and capacity', () => {
  it('defines Essential ≈25 and Standard ≈50 with Standard ⊇ Essential, ranked branding first', () => {
    expect(ESSENTIAL).toHaveLength(25);
    expect(STANDARD).toHaveLength(50);
    for (const n of STANDARD) expect(BY_NAME.get(n)?.animated, n).toBe(false);
    expect(presetMembers('complete').static).toHaveLength(132);
    expect(presetMembers('complete').animated).toHaveLength(61);
    expect(
      ranked()
        .static.slice(0, 3)
        .map((d) => d.name),
    ).toEqual(['epoch', 'epoch_ivory', 'epoch_verified']);
  });

  it('maps boost tiers to slots and computes free capacity', () => {
    expect(guildSlots(0)).toEqual({ static: 50, animated: 50 });
    expect(guildSlots(1)).toEqual({ static: 100, animated: 100 });
    expect(guildSlots(2)).toEqual({ static: 150, animated: 150 });
    expect(guildSlots(3)).toEqual({ static: 250, animated: 250 });
    const cap = capacity(guildSlots(0), [{ animated: false }, { animated: false }, { animated: true }]);
    expect(cap.free).toEqual({ static: 48, animated: 49 });
  });

  it('recommends the largest preset for the available capacity', () => {
    const none = new Set<string>();
    expect(recommend({ static: 250, animated: 250 }, none)).toMatchObject({ preset: 'complete', fits: true });
    // Unboosted, empty: Standard fits exactly; Complete prioritised adds 50 animated too.
    expect(recommend({ static: 50, animated: 50 }, none)).toMatchObject({ preset: 'complete', fits: false });
    expect(recommend({ static: 50, animated: 0 }, none)).toMatchObject({ preset: 'standard', fits: true });
    expect(recommend({ static: 30, animated: 0 }, none)).toMatchObject({ preset: 'essential', fits: true });
    expect(recommend({ static: 10, animated: 0 }, none)).toMatchObject({ preset: 'essential', fits: false });
    // Already-installed emojis do not need new slots.
    expect(recommend({ static: 0, animated: 0 }, new Set(ESSENTIAL))).toMatchObject({
      preset: 'essential',
      fits: true,
    });
  });
});

describe('installation', () => {
  let db: Database;
  let reg: EmojiRegistry;
  let resolver: EmojiResolver;
  const fresh = () => {
    db = openDatabase(':memory:');
    resolver = new EmojiResolver();
    reg = new EmojiRegistry(db, resolver);
  };
  const noSleep = { sleep: () => Promise.resolve() };
  const run = async (gw: FakeEmojiGateway, plan: Awaited<ReturnType<typeof planEmojis>>) =>
    executeEmojiPlan(gw, reg, assets, plan, { actorId: 'u1', action: 'install', reason: 'test', ...noSleep });

  it('installs a preset, records IDs and hashes, and is idempotent', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', preset: 'essential' });
    expect(plan.steps).toHaveLength(25);
    expect(plan.steps.every((s) => s.kind === 'create')).toBe(true);
    const report = await run(gw, plan);
    expect(report.status).toBe('completed');
    expect(gw.emojis).toHaveLength(25);
    const row = reg.get(gw.scope, 'epoch')!;
    expect(row).toMatchObject({ status: 'installed', asset_hash: assets.entry('epoch')!.hash });
    expect(resolver.get('epoch', gw.scope)).toBe(`<:epoch:${row.emoji_id}>`);

    const again = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', preset: 'essential' });
    expect(again.steps).toEqual([]);
    expect(again.upToDate).toHaveLength(25);
    expect((await run(gw, again)).done).toHaveLength(0);
    expect(gw.creates).toHaveLength(25); // no duplicates
  });

  it('never touches unrelated emojis: name conflicts are skipped, other emojis survive remove-all', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    const theirs = gw.seed('based'); // a member's own :based:
    gw.seed('pepe');
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', preset: 'essential' });
    expect(plan.skipped).toContainEqual(expect.objectContaining({ name: 'based', reason: 'conflict' }));
    expect(plan.steps.some((s) => s.name === 'based')).toBe(false);
    await run(gw, plan);
    const removal = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'remove' });
    expect(removal.steps.some((s) => s.emojiId === theirs.id)).toBe(false);
    await run(gw, removal);
    expect(gw.emojis.map((e) => e.name).sort()).toEqual(['based', 'pepe']);
    expect(gw.emojis.find((e) => e.name === 'based')!.id).toBe(theirs.id);
  });

  it('respects capacity and installs in priority order', async () => {
    fresh();
    const gw = new FakeEmojiGateway(undefined, { static: 50, animated: 50 });
    for (let i = 0; i < 40; i++) gw.seed(`member_${i}`);
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', preset: 'complete' });
    const statics = plan.steps.filter((s) => !s.animated);
    expect(statics).toHaveLength(10);
    expect(statics.map((s) => s.name)).toEqual(
      ranked()
        .static.slice(0, 10)
        .map((d) => d.name),
    );
    expect(plan.steps.filter((s) => s.animated)).toHaveLength(50);
    // 122 static and 11 animated do not fit the 50 + 50 unboosted slots.
    expect(plan.skipped.filter((s) => s.reason === 'capacity')).toHaveLength(133);
  });

  it('stops uploading a kind when Discord reports the server is full', async () => {
    fresh();
    const gw = new FakeEmojiGateway(undefined, { static: 50, animated: 50 });
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', preset: 'standard' });
    gw.total = { static: 5, animated: 50 }; // boost lost between preview and confirm
    const report = await run(gw, plan);
    expect(report.status).toBe('partial');
    expect(report.done).toHaveLength(5);
    expect(report.failed).toHaveLength(1);
    expect(report.notAttempted).toHaveLength(44);
  });

  it('retries transient errors and never duplicates an upload whose response was lost', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    gw.failCreate.set('epoch', [Object.assign(new Error('Internal Server Error'), { status: 500 })]);
    gw.crashAfterCreate.add('si');
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', names: ['epoch', 'si'] });
    const report = await run(gw, plan);
    expect(report.status).toBe('completed');
    expect(gw.creates.filter((n) => n === 'si')).toHaveLength(1);
    expect(gw.creates.filter((n) => n === 'epoch')).toHaveLength(1);
    expect(reg.get(gw.scope, 'si')?.status).toBe('installed');
  });

  it('stops on missing permissions and reports a blocker before any upload', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    gw.allowCreate = false;
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', preset: 'essential' });
    expect(plan.blockers.join()).toMatch(/Create Expressions/);
    gw.allowCreate = true;
    gw.failCreate.set('epoch', [
      Object.assign(new Error('Missing Permissions'), { code: 50013, status: 403 }),
    ]);
    const report = await run(
      gw,
      await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', preset: 'essential' }),
    );
    expect(report.status).toBe('failed');
    expect(report.notAttempted).toHaveLength(24);
  });

  it('recovers an interrupted upload (crash between Discord create and the database write)', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    reg.markPending(gw.scope, 'dna', assets.entry('dna')!.hash, false, 'u1');
    const created = gw.seed('dna', { creatorId: BOT_ID }); // Discord had accepted it
    const rec = await reconcile(gw, reg);
    expect(rec.recovered).toEqual(['dna']);
    expect(reg.get(gw.scope, 'dna')).toMatchObject({ status: 'installed', emoji_id: created.id });
  });

  it('repair re-uploads deleted emojis, restores renamed ones and adopts EPOCH-created strays', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    await run(
      gw,
      await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', names: ['dna', 'rocket', 'mars'] }),
    );
    gw.emojis = gw.emojis.filter((e) => e.name !== 'dna'); // someone deleted it
    gw.emojis.find((e) => e.name === 'rocket')!.name = 'rokket'; // someone renamed it
    expect((await reconcile(gw, reg)).missing).toEqual(['dna']);
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'repair' });
    expect(plan.steps.map((s) => `${s.kind}:${s.name}`).sort()).toEqual(['recreate:dna', 'rename:rocket']);
    await run(gw, plan);
    expect(gw.emojis.map((e) => e.name).sort()).toEqual(['dna', 'mars', 'rocket']);

    // Registry lost (e.g. restored from an old backup): EPOCH-created emojis are adopted, not duplicated.
    fresh();
    const adopt = await planEmojis(gw, reg, assets, COLLECTION, {
      mode: 'install',
      names: ['dna', 'rocket', 'mars'],
    });
    expect(adopt.steps.every((s) => s.kind === 'adopt')).toBe(true);
    await run(gw, adopt);
    expect(gw.creates).toHaveLength(4); // 3 original + 1 re-upload; adoption uploads nothing
  });

  it('sync replaces only EPOCH emojis whose artwork changed', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    await run(
      gw,
      await planEmojis(gw, reg, assets, COLLECTION, { mode: 'install', names: ['mars', 'space'] }),
    );
    db.run("UPDATE emoji_registry SET asset_hash = 'old' WHERE name = 'mars'");
    const plan = await planEmojis(gw, reg, assets, COLLECTION, { mode: 'repair', replaceOutdated: true });
    expect(plan.steps.map((s) => `${s.kind}:${s.name}`)).toEqual(['replace:mars']);
    await run(gw, plan);
    expect(gw.deletes).toEqual(['mars']);
    expect(reg.get(gw.scope, 'mars')?.asset_hash).toBe(assets.entry('mars')!.hash);
  });

  it('the registry persists across restarts and feeds the message resolver', async () => {
    fresh();
    const gw = new FakeEmojiGateway();
    await run(
      gw,
      await planEmojis(gw, reg, assets, COLLECTION, {
        mode: 'install',
        names: ['ein_verified', 'epoch_pulse'],
      }),
    );
    const r2 = new EmojiResolver();
    expect(new EmojiRegistry(db, r2).hydrate()).toBe(2);
    expect(r2.get('ein_verified', gw.scope)).toMatch(/^<:ein_verified:\d+>$/);
    expect(r2.get('epoch_pulse', gw.scope)).toMatch(/^<a:epoch_pulse:\d+>$/);
    expect(r2.e('ein_warning', gw.scope, '⚠')).toBe('⚠ '); // falls back when not installed
    expect(r2.e('ein_warning', gw.scope)).toBe('');
    const row = reg.get(gw.scope, 'ein_verified')!;
    new EmojiRegistry(db, r2).markMissingById(row.emoji_id!);
    expect(r2.get('ein_verified', gw.scope)).toBeNull();
  });
});

describe('permissions and authorisation', () => {
  it('requests Create Expressions (not Manage Expressions or Administrator)', () => {
    expect(REQUIRED_PERMISSION_BITS & P.CreateGuildExpressions).toBe(P.CreateGuildExpressions);
    expect(REQUIRED_PERMISSION_BITS & P.ManageGuildExpressions).toBe(0n);
    expect(REQUIRED_PERMISSION_BITS & P.Administrator).toBe(0n);
  });

  it('restricts emoji management to administrators', () => {
    for (const sub of ['setup', 'install', 'sync', 'remove', 'regenerate', 'repair', 'export', 'preview'])
      expect(requiredLevel('emoji', sub)).toBe('admin');
    expect(requiredLevel('emoji', 'list')).toBe('member');
    expect(requiredLevel('emoji', 'status')).toBe('moderator');
  });
});

describe('export', () => {
  it('produces a valid zip archive', () => {
    const z = zip([
      { name: 'manifest.json', data: Buffer.from('{"a":1}') },
      { name: 'generated/static/epoch.png', data: assets.data('epoch') },
    ]);
    expect(z.readUInt32LE(0)).toBe(0x04034b50);
    expect(z.readUInt32LE(z.length - 22)).toBe(0x06054b50);
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(2);
  });

  it('packaged contact sheets exist for review', () => {
    const dir = findAssetsDir();
    for (const f of ['contact-sheet.png', 'animated.png', 'branding.png', 'reactions.png', 'ein.png'])
      expect(pngInfo(readFileSync(join(dir, 'previews', f)))).not.toBeNull();
  });
});
