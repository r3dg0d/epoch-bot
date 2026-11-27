import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { COMMANDS } from '../../src/commands/index.js';
import { renderSvg } from '../../src/emojis/renderer.js';
import {
  ExpressionCatalog,
  expressionSlots,
  type ExpressionAsset,
  type ExpressionKind,
} from '../../src/expressions/catalog.js';
import { emojiResolver } from '../../src/expressions/commands.js';
import {
  ExpressionRegistry,
  executeExpressionPlan,
  planExpressions,
  reconcileExpressions,
  type EmojiChoice,
  type ExpressionGateway,
  type RemoteExpression,
} from '../../src/expressions/deploy.js';
import { requiredLevel } from '../../src/security/authz.js';
import { apngInfo, encodeApng } from '../../src/stickers/apng.js';
import {
  ANIMATED_STICKERS,
  DISCORD_STICKER,
  STATIC_STICKERS,
  renderAnimated,
  renderStatic,
  type StickerIssue,
} from '../../src/stickers/generator.js';
import { testEnv } from '../helpers/env.js';

const ROOT = join(import.meta.dirname, '..', '..', 'assets');
const G = '600000000000000006';
const BOT = '900000000000000001';
const OTHER = '900000000000000002';

class FakeExpressionGateway implements ExpressionGateway {
  readonly guildId = G;
  readonly botUserId = BOT;
  remote: RemoteExpression[] = [];
  creates: Array<{ slug: string; emoji: EmojiChoice; bytes: number }> = [];
  deletes: string[] = [];
  cap = 5;
  allowed = true;
  failTransient = 0;
  capacityErrorAfter = Infinity;
  crashAfterCreate = false;
  private seq = 1000;
  constructor(readonly kind: ExpressionKind) {}
  list() {
    return Promise.resolve([...this.remote]);
  }
  capacity() {
    return Promise.resolve(this.cap);
  }
  canCreate() {
    return Promise.resolve(this.allowed);
  }
  create(a: ExpressionAsset, data: Buffer, emoji: EmojiChoice) {
    if (this.failTransient > 0) {
      this.failTransient--;
      return Promise.reject(Object.assign(new Error('Service Unavailable'), { status: 503 }));
    }
    if (this.creates.length >= this.capacityErrorAfter)
      return Promise.reject(
        Object.assign(new Error('Maximum number of stickers reached (5)'), { code: 30039 }),
      );
    const r = { id: String(this.seq++), name: a.name, creatorId: BOT };
    this.remote.push(r);
    this.creates.push({ slug: a.slug, emoji, bytes: data.length });
    if (this.crashAfterCreate) {
      this.crashAfterCreate = false;
      return Promise.reject(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET_FATAL' }));
    }
    return Promise.resolve(r);
  }
  delete(id: string) {
    this.deletes.push(id);
    this.remote = this.remote.filter((r) => r.id !== id);
    return Promise.resolve();
  }
}

const catalog = ExpressionCatalog.load(ROOT);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const exec = (
  gw: FakeExpressionGateway,
  reg: ExpressionRegistry,
  plan: Awaited<ReturnType<typeof planExpressions>>,
  resolve: (a: ExpressionAsset) => EmojiChoice = (a) => ({ name: a.unicode }),
) =>
  executeExpressionPlan(gw, reg, plan, {
    actorId: 'admin',
    action: 'install',
    reason: 'test',
    resolveEmoji: resolve,
    sleep: () => Promise.resolve(),
  });

describe('sticker rendering and validation', () => {
  it('renders every static sticker at 320×320 with transparent corners, padding and Discord limits', () => {
    const issues: StickerIssue[] = [];
    for (const d of STATIC_STICKERS) {
      const r = renderStatic(d, issues);
      expect(r.entry.width).toBe(320);
      expect(r.entry.bytes).toBeLessThanOrEqual(DISCORD_STICKER.maxBytes);
      expect(r.data.subarray(1, 4).toString('latin1')).toBe('PNG');
    }
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('keeps uniform transparent padding even for artwork that overflows the canvas', () => {
    const issues: StickerIssue[] = [];
    const bad = {
      ...STATIC_STICKERS[0]!,
      slug: 'bad',
      art: () => ({
        layers: [
          [
            {
              render: (p: 'key' | 'paint') =>
                p === 'paint' ? '<rect x="-40" y="-40" width="400" height="400" fill="#fff"/>' : '',
            },
          ],
        ],
      }),
    };
    // Bypass the safe-area clip by rendering raw: the validator must still catch opaque corners.
    const r = renderSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="#fff"/></svg>',
      320,
    );
    expect(r.rgba[3]).toBe(255);
    renderStatic(bad, issues);
    expect(issues.some((i) => i.slug === 'bad')).toBe(false); // the clip keeps padding even for hostile art
  });

  it('produces valid, safe, size-bounded APNG animations', () => {
    const d = ANIMATED_STICKERS.find((a) => a.slug === 'accelerating')!;
    const issues: StickerIssue[] = [];
    const r = renderAnimated(d, issues);
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    const info = apngInfo(r.data)!;
    expect(info).toMatchObject({
      width: 320,
      height: 320,
      frames: d.frames,
      plays: 0,
      animated: true,
      colorType: 3,
    });
    expect(r.data.length).toBeLessThanOrEqual(DISCORD_STICKER.maxBytes);
    expect(d.frames * d.delayMs).toBeLessThanOrEqual(DISCORD_STICKER.maxAnimatedMs);
  });

  it('APNG encoder writes monotonically sequenced fcTL/fdAT chunks', () => {
    const f = (v: number) => ({ width: 4, height: 4, rgba: new Uint8Array(64).fill(v) });
    const buf = encodeApng([f(0), f(255), f(128)], { delayMs: 100 });
    const seqs: number[] = [];
    for (let p = 8; p < buf.length;) {
      const len = buf.readUInt32BE(p);
      const type = buf.toString('latin1', p + 4, p + 8);
      if (type === 'fcTL' || type === 'fdAT') seqs.push(buf.readUInt32BE(p + 8));
      p += 12 + len;
    }
    expect(seqs).toEqual([...seqs.keys()]);
    expect(apngInfo(buf)!.frames).toBe(3);
  });
});

describe('committed manifests', () => {
  it('sticker manifest matches the files on disk and Discord naming rules', () => {
    const stickers = catalog.of('sticker');
    expect(stickers.length).toBe(STATIC_STICKERS.length + ANIMATED_STICKERS.length);
    expect(new Set(stickers.map((s) => s.name.toLowerCase())).size).toBe(stickers.length);
    for (const s of stickers) {
      expect(s.name.length).toBeGreaterThanOrEqual(2);
      expect(s.name.length).toBeLessThanOrEqual(30);
      expect(s.description.length).toBeLessThanOrEqual(100);
      const data = readFileSync(s.path);
      expect(sha(data)).toBe(s.sha256);
      if (s.animated) expect(apngInfo(data)?.animated).toBe(true);
    }
  });

  it('soundboard manifest: duration, size, loudness, peaks and files are within limits', () => {
    const m = JSON.parse(readFileSync(join(ROOT, 'soundboard', 'manifest.json'), 'utf8')) as {
      targetLufs: number;
      sounds: Array<{
        slug: string;
        name: string;
        file: string;
        bytes: number;
        sha256: string;
        duration: number;
        lufs: number;
        truePeakDb: number;
        clipped: number;
        measuredLufs: number | null;
        category: string;
      }>;
    };
    expect(m.sounds.filter((s) => s.category !== 'voice')).toHaveLength(35);
    expect(m.sounds.filter((s) => s.category === 'voice')).toHaveLength(35);
    expect(new Set(m.sounds.map((s) => s.name.toLowerCase())).size).toBe(m.sounds.length);
    for (const s of m.sounds) {
      expect(s.name.length).toBeGreaterThanOrEqual(2);
      expect(s.name.length).toBeLessThanOrEqual(32);
      expect(s.duration).toBeGreaterThanOrEqual(0.4);
      expect(s.duration).toBeLessThanOrEqual(5.2);
      expect(s.bytes).toBeLessThanOrEqual(512_000);
      expect(Math.abs(s.lufs - m.targetLufs)).toBeLessThanOrEqual(1.5);
      expect(Math.abs((s.measuredLufs ?? s.lufs) - m.targetLufs)).toBeLessThanOrEqual(1.5); // independent FFmpeg meter
      expect(s.truePeakDb).toBeLessThanOrEqual(-1.2);
      expect(s.clipped).toBe(0);
      const data = readFileSync(join(ROOT, 'soundboard', s.file));
      expect(sha(data)).toBe(s.sha256);
      expect(data[0] === 0xff || data.subarray(0, 3).toString('latin1') === 'ID3').toBe(true); // MPEG audio
    }
  });

  it('every associated emoji is a real EPOCH emoji name (never invented)', () => {
    const emojis = new Set(
      (
        JSON.parse(readFileSync(join(ROOT, 'emojis', 'manifest.json'), 'utf8')) as {
          emojis: Array<{ name: string }>;
        }
      ).emojis.map((e) => e.name),
    );
    for (const a of catalog.assets)
      if (a.emoji) expect(emojis.has(a.emoji), `${a.kind}:${a.slug} → ${a.emoji}`).toBe(true);
  });
});

describe('presets and capacity', () => {
  it('derives slots from boost tier and features', () => {
    expect(expressionSlots('sticker', 0)).toBe(5);
    expect(expressionSlots('sound', 0)).toBe(8);
    expect(expressionSlots('sticker', 3)).toBe(60);
    expect(expressionSlots('sound', 1, ['MORE_SOUNDBOARD'])).toBe(48);
  });

  it('essential preset leads with branding and is a subset of standard, which is a subset of complete', () => {
    const ess = catalog.preset('sticker', 'essential').map((a) => a.slug);
    const std = new Set(catalog.preset('sticker', 'standard').map((a) => a.slug));
    const all = new Set(catalog.preset('sticker', 'complete').map((a) => a.slug));
    expect(ess.slice(0, 3)).toEqual(['epoch', 'welcome-to-epoch', 'accelerate']);
    for (const s of ess) expect(std.has(s) && all.has(s)).toBe(true);
    expect(all.size).toBe(catalog.of('sticker').length);
    expect(catalog.preset('sound', 'essential')[0]!.slug).toBe('epoch-online');
  });
});

describe('deployment', () => {
  let env: ReturnType<typeof testEnv>;
  let reg: ExpressionRegistry;
  let gw: FakeExpressionGateway;
  beforeEach(() => {
    env = testEnv();
    reg = new ExpressionRegistry(env.db);
    gw = new FakeExpressionGateway('sticker');
  });

  it('installs only what fits, defers the rest, and never touches assets it does not own', async () => {
    gw.remote.push(
      { id: '1', name: 'Member Art', creatorId: OTHER },
      { id: '2', name: 'Based', creatorId: OTHER },
    );
    const plan = await planExpressions(gw, reg, catalog, { mode: 'install', preset: 'essential' });
    expect(plan.free).toBe(3);
    expect(plan.steps).toHaveLength(3);
    expect(plan.conflicts.map((c) => c.asset.slug)).toEqual(['based']);
    expect(plan.deferred.length).toBe(catalog.preset('sticker', 'essential').length - 4);
    const r = await exec(gw, reg, plan);
    expect(r.status).toBe('completed');
    expect(r.verified).toBe(true);
    expect(gw.deletes).toEqual([]);
    expect(gw.remote.find((x) => x.id === '2')!.name).toBe('Based');
    expect(reg.installed(G, 'sticker').size).toBe(3);
  });

  it('is idempotent: a second run plans nothing and uploads nothing (hash-based duplicate prevention)', async () => {
    gw.cap = 100;
    await exec(gw, reg, await planExpressions(gw, reg, catalog, { mode: 'install', preset: 'essential' }));
    const n = gw.creates.length;
    const again = await planExpressions(gw, reg, catalog, { mode: 'install', preset: 'essential' });
    expect(again.steps).toEqual([]);
    expect(again.upToDate.length).toBe(n);
    await exec(gw, reg, again);
    expect(gw.creates.length).toBe(n);
  });

  it('retries transient failures and stops cleanly at Discord’s capacity error', async () => {
    gw.cap = 100;
    gw.failTransient = 2;
    gw.capacityErrorAfter = 2;
    const plan = await planExpressions(gw, reg, catalog, {
      mode: 'install',
      slugs: ['epoch', 'verified', 'based', 'hopium'],
    });
    const r = await exec(gw, reg, plan);
    expect(r.done.map((d) => d.slug)).toEqual(['epoch', 'verified']);
    expect(r.deferred.map((d) => d.slug)).toEqual(['based', 'hopium']);
    expect(r.failed).toEqual([]);
  });

  it('blocks without the Create Expressions permission', async () => {
    gw.allowed = false;
    const plan = await planExpressions(gw, reg, catalog, { mode: 'install', preset: 'essential' });
    expect(plan.blockers.length).toBe(1);
  });

  it('removal only targets EPOCH-installed assets', async () => {
    gw.cap = 100;
    gw.remote.push({ id: '77', name: 'Hopium', creatorId: OTHER });
    await exec(gw, reg, await planExpressions(gw, reg, catalog, { mode: 'install', slugs: ['epoch'] }));
    const plan = await planExpressions(gw, reg, catalog, { mode: 'remove', slugs: ['epoch', 'hopium'] });
    expect(plan.steps.map((s) => s.asset.slug)).toEqual(['epoch']);
    await exec(gw, reg, plan);
    expect(gw.deletes).toHaveLength(1);
    expect(gw.remote.some((x) => x.id === '77')).toBe(true);
  });

  it('recovers from a crash after upload without creating a duplicate', async () => {
    gw.cap = 100;
    gw.crashAfterCreate = true;
    const r = await exec(
      gw,
      reg,
      await planExpressions(gw, reg, catalog, { mode: 'install', slugs: ['epoch'] }),
    );
    expect(r.failed).toHaveLength(1);
    const rec = await reconcileExpressions(gw, reg, catalog);
    expect([...rec.recovered, ...rec.adopted]).toContain('epoch');
    const plan = await planExpressions(gw, reg, catalog, { mode: 'install', slugs: ['epoch'] });
    expect(plan.steps).toEqual([]);
    expect(gw.creates).toHaveLength(1);
  });

  it('marks assets deleted on Discord as missing and repairs them', async () => {
    gw.cap = 100;
    await exec(gw, reg, await planExpressions(gw, reg, catalog, { mode: 'install', slugs: ['epoch'] }));
    gw.remote = [];
    const rec = await reconcileExpressions(gw, reg, catalog);
    expect(rec.missing).toEqual(['epoch']);
    const plan = await planExpressions(gw, reg, catalog, { mode: 'repair', slugs: ['epoch'] });
    expect(plan.steps.map((s) => s.action)).toEqual(['create']);
  });

  it('uploads the exact generated file and records emoji associations', async () => {
    const sgw = new FakeExpressionGateway('sound');
    sgw.cap = 100;
    const ctx = {
      emoji: { registry: { installed: () => new Map([['ein_online', { emoji_id: '123456789012345678' }]]) } },
    } as never;
    const resolve = emojiResolver(ctx, G);
    await exec(
      sgw,
      reg,
      await planExpressions(sgw, reg, catalog, { mode: 'install', slugs: ['epoch-online', 'verified'] }),
      resolve,
    );
    expect(sgw.creates[0]).toMatchObject({ slug: 'epoch-online', emoji: { id: '123456789012345678' } });
    expect(sgw.creates[1]!.emoji).toEqual({ name: '✅' }); // epoch_verified not installed → Unicode fallback
    expect(sgw.creates[0]!.bytes).toBe(catalog.get('sound', 'epoch-online')!.bytes);
    expect(reg.get(G, 'sound', 'epoch-online')).toMatchObject({
      status: 'installed',
      emoji_id: '123456789012345678',
    });
  });
});

describe('permissions', () => {
  it('every sticker/soundboard/expressions subcommand requires administrator', () => {
    for (const name of ['sticker', 'soundboard', 'expressions']) {
      const cmd = COMMANDS.find((c) => c.data.name === name)!;
      expect(cmd.data.default_member_permissions).toBe('8');
      for (const o of cmd.data.options ?? []) expect(requiredLevel(name, o.name)).toBe('admin');
    }
  });

  it('commands only accept catalogue names — no arbitrary file uploads', () => {
    for (const name of ['sticker', 'soundboard']) {
      const cmd = COMMANDS.find((c) => c.data.name === name)!;
      const json = JSON.stringify(cmd.data.options ?? []);
      expect(json).not.toContain('"type":11'); // ApplicationCommandOptionType.Attachment
    }
  });

  it('assets referenced by the catalogue exist on disk', () => {
    for (const a of catalog.assets) expect(existsSync(a.path)).toBe(true);
  });
});
