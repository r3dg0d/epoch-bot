/**
 * Sticker collection generator: renders every sticker from its vector definition, validates it against
 * Discord's documented limits, and writes sources, upload-ready files, contact sheets and a manifest.
 *
 * Discord (docs.discord.com/developers/resources/sticker): PNG, APNG, GIF or Lottie (Lottie only for
 * VERIFIED/PARTNERED guilds); max 512 KiB; 320×320; animated ≤ 5 s; name 2–30; description 2–100;
 * tags ≤ 200 characters.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { encodePng, renderSvg, type Raster } from '../emojis/renderer.js';
import { animationSafety } from '../emojis/validator.js';
import { apngInfo, encodeApng } from './apng.js';
import { ANIMATED } from './art/animated.js';
import { BRANDED } from './art/branded.js';
import { FUTURISM } from './art/futurism.js';
import { MASCOT_STICKERS } from './art/mascot.js';
import { REACTIONS } from './art/reactions.js';
import { FONT_FILES, stickerSvg } from './art/scene.js';
import { SI } from './art/si.js';
import type { AnimatedStickerDef, StickerDef } from './types.js';

export const DISCORD_STICKER = {
  size: 320,
  maxBytes: 512 * 1024,
  maxAnimatedMs: 5000,
  name: [2, 30] as const,
  description: [2, 100] as const,
  tagsMax: 200,
} as const;

export const STATIC_STICKERS: StickerDef[] = [...BRANDED, ...SI, ...FUTURISM, ...REACTIONS];
export const ANIMATED_STICKERS: AnimatedStickerDef[] = [...ANIMATED, ...MASCOT_STICKERS];

export interface StickerIssue {
  slug: string;
  level: 'error' | 'warning';
  message: string;
}

export interface StickerManifestEntry {
  slug: string;
  name: string;
  description: string;
  category: string;
  tag: string;
  unicode: string;
  emoji: string | null;
  priority: number;
  animated: boolean;
  format: 'png' | 'apng';
  file: string;
  source: string;
  bytes: number;
  sha256: string;
  width: number;
  height: number;
  frames?: number;
  durationMs?: number;
  coverage: number;
}

export interface StickerManifest {
  version: 1;
  generator: string;
  counts: { total: number; static: number; animated: number };
  limits: typeof DISCORD_STICKER;
  stickers: StickerManifestEntry[];
}

export interface RenderedSticker {
  entry: StickerManifestEntry;
  data: Buffer;
  svg: string;
  preview: Raster;
  frames?: Raster[];
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function stats(r: Raster) {
  let ink = 0;
  let cornerAlpha = 0;
  let edgeInk = 0;
  const { width: w, height: h, rgba } = r;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = rgba[(y * w + x) * 4 + 3]!;
      if (a > 16) ink++;
      if ((x < 3 || y < 3 || x >= w - 3 || y >= h - 3) && a > 16) edgeInk++;
    }
  for (const [x, y] of [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ] as const)
    cornerAlpha = Math.max(cornerAlpha, rgba[(y * w + x) * 4 + 3]!);
  return { coverage: ink / (w * h), cornerAlpha, edgeInk };
}

function checkCommon(
  d: { slug: string; name: string; description: string; tag: string },
  issues: StickerIssue[],
) {
  const e = (message: string) => issues.push({ slug: d.slug, level: 'error', message });
  if (d.name.length < DISCORD_STICKER.name[0] || d.name.length > DISCORD_STICKER.name[1])
    e(`name length ${d.name.length}`);
  if (
    d.description.length < DISCORD_STICKER.description[0] ||
    d.description.length > DISCORD_STICKER.description[1]
  )
    e(`description length ${d.description.length}`);
  if (!d.tag || d.tag.length > DISCORD_STICKER.tagsMax) e('tag missing or too long');
  if (!/^[a-z0-9-]+$/.test(d.slug)) e('slug must be kebab-case');
}

function checkRaster(slug: string, r: Raster, bytes: number, issues: StickerIssue[]) {
  const s = stats(r);
  const e = (message: string) => issues.push({ slug, level: 'error', message });
  if (r.width !== DISCORD_STICKER.size || r.height !== DISCORD_STICKER.size)
    e(`dimensions ${r.width}×${r.height}`);
  if (bytes > DISCORD_STICKER.maxBytes) e(`file is ${bytes} bytes (limit ${DISCORD_STICKER.maxBytes})`);
  if (s.cornerAlpha > 0) e('background is not transparent at the corners');
  if (s.edgeInk > 0) e('artwork touches the canvas edge (inconsistent padding)');
  if (s.coverage < 0.08)
    issues.push({ slug, level: 'warning', message: `low coverage ${(s.coverage * 100).toFixed(1)}%` });
  return s;
}

export function renderStatic(d: StickerDef, issues: StickerIssue[] = []): RenderedSticker {
  checkCommon(d, issues);
  const { layers, defs } = d.art();
  const svg = stickerSvg(layers, d.name, defs);
  const raster = renderSvg(svg, DISCORD_STICKER.size, { fontFiles: FONT_FILES() });
  const data = encodePng(raster);
  const s = checkRaster(d.slug, raster, data.length, issues);
  return {
    data,
    svg,
    preview: raster,
    entry: {
      slug: d.slug,
      name: d.name,
      description: d.description,
      category: d.category,
      tag: d.tag,
      unicode: d.unicode,
      emoji: d.emoji ?? null,
      priority: d.priority,
      animated: false,
      format: 'png',
      file: `static/${d.slug}.png`,
      source: `source/${d.slug}.svg`,
      bytes: data.length,
      sha256: sha(data),
      width: raster.width,
      height: raster.height,
      coverage: Math.round(s.coverage * 1000) / 1000,
    },
  };
}

export function renderAnimated(d: AnimatedStickerDef, issues: StickerIssue[] = []): RenderedSticker {
  checkCommon(d, issues);
  const frames: Raster[] = [];
  let firstSvg = '';
  for (let i = 0; i < d.frames; i++) {
    const { layers, defs } = d.frame(i / d.frames);
    const svg = stickerSvg(layers, d.name, defs);
    if (!i) firstSvg = svg;
    frames.push(renderSvg(svg, DISCORD_STICKER.size, { fontFiles: FONT_FILES() }));
  }
  let data = encodeApng(frames, { delayMs: d.delayMs });
  if (data.length > DISCORD_STICKER.maxBytes)
    data = encodeApng(frames, { delayMs: d.delayMs, maxColors: 128 });
  const durationMs = d.frames * d.delayMs;
  if (durationMs > DISCORD_STICKER.maxAnimatedMs)
    issues.push({ slug: d.slug, level: 'error', message: `animation is ${durationMs} ms (limit 5000)` });
  const info = apngInfo(data);
  if (!info?.animated || info.frames !== d.frames)
    issues.push({ slug: d.slug, level: 'error', message: 'APNG structure invalid' });
  const safety = animationSafety(frames, d.delayMs);
  if (safety.flashesPerSecond > 0 || safety.maxStep > 0.08)
    issues.push({
      slug: d.slug,
      level: 'error',
      message: `unsafe animation (step ${safety.maxStep.toFixed(3)}, ${safety.flashesPerSecond.toFixed(2)} flashes/s)`,
    });
  let cov = 0;
  for (const f of frames) cov = Math.max(cov, checkRaster(d.slug, f, data.length, issues).coverage);
  return {
    data,
    svg: firstSvg,
    preview: frames[0]!,
    frames,
    entry: {
      slug: d.slug,
      name: d.name,
      description: d.description,
      category: d.category,
      tag: d.tag,
      unicode: d.unicode,
      emoji: d.emoji ?? null,
      priority: d.priority,
      animated: true,
      format: 'apng',
      file: `animated/${d.slug}.png`,
      source: `source/${d.slug}.frame0.svg`,
      bytes: data.length,
      sha256: sha(data),
      width: DISCORD_STICKER.size,
      height: DISCORD_STICKER.size,
      frames: d.frames,
      durationMs,
      coverage: Math.round(cov * 1000) / 1000,
    },
  };
}

export function generateStickers(only?: Set<string>): {
  stickers: RenderedSticker[];
  issues: StickerIssue[];
  manifest: StickerManifest;
} {
  const issues: StickerIssue[] = [];
  const out: RenderedSticker[] = [];
  for (const d of STATIC_STICKERS) if (!only || only.has(d.slug)) out.push(renderStatic(d, issues));
  for (const d of ANIMATED_STICKERS) if (!only || only.has(d.slug)) out.push(renderAnimated(d, issues));
  const names = new Map<string, string>();
  for (const s of out) {
    const k = s.entry.name.toLowerCase();
    if (names.has(k))
      issues.push({ slug: s.entry.slug, level: 'error', message: `duplicate name with ${names.get(k)}` });
    names.set(k, s.entry.slug);
  }
  const manifest: StickerManifest = {
    version: 1,
    generator: 'src/stickers/generator.ts (vector, resvg, Jost OFL)',
    counts: {
      total: out.length,
      static: out.filter((s) => !s.entry.animated).length,
      animated: out.filter((s) => s.entry.animated).length,
    },
    limits: DISCORD_STICKER,
    stickers: out.map((s) => s.entry),
  };
  return { stickers: out, issues, manifest };
}

/** Composite rasters into a labelled review sheet on a split dark/light background. */
export function stickerSheet(
  title: string,
  items: Array<{ name: string; raster: Raster; note?: string }>,
  cols = 6,
): Buffer {
  const cell = 180;
  const head = 48;
  const rows = Math.ceil(items.length / cols);
  const W = cols * cell;
  const svgParts = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${head + rows * (cell + 26)}">`,
    `<rect width="100%" height="100%" fill="#0A0A0A"/>`,
    `<text x="14" y="32" font-family="Jost" font-weight="700" font-size="22" fill="#F0EEE6">${title.replace(/&/g, '&amp;')}</text>`,
  ];
  items.forEach((it, i) => {
    const x = (i % cols) * cell;
    const y = head + Math.floor(i / cols) * (cell + 26);
    const uri = `data:image/png;base64,${encodePng(it.raster).toString('base64')}`;
    svgParts.push(
      `<rect x="${x + 4}" y="${y}" width="${(cell - 8) / 2}" height="${cell - 8}" fill="#313338"/>`,
      `<rect x="${x + 4 + (cell - 8) / 2}" y="${y}" width="${(cell - 8) / 2}" height="${cell - 8}" fill="#F2F3F5"/>`,
      `<image x="${x + 10}" y="${y + 6}" width="${cell - 20}" height="${cell - 20}" xlink:href="${uri}"/>`,
      `<text x="${x + cell / 2}" y="${y + cell + 10}" text-anchor="middle" font-family="Jost" font-weight="500" font-size="12" fill="#F0EEE6">${it.name.replace(/&/g, '&amp;')}${it.note ? ` · ${it.note}` : ''}</text>`,
    );
  });
  svgParts.push('</svg>');
  return encodePng(renderSvg(svgParts.join(''), W, { fontFiles: FONT_FILES() }));
}

export function findStickerAssets(start = dirname(new URL(import.meta.url).pathname)): string {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const c = join(dir, 'assets', 'stickers');
    if (existsSync(join(c, 'manifest.json'))) return c;
    if (existsSync(join(dir, 'assets', 'emojis'))) return c; // repo root found; directory may be new
    dir = dirname(dir);
  }
  throw new Error('sticker assets directory not found');
}

export function writeStickers(dir: string, res: ReturnType<typeof generateStickers>, previews = true): void {
  for (const sub of ['source', 'static', 'animated', 'previews'])
    mkdirSync(join(dir, sub), { recursive: true });
  for (const s of res.stickers) {
    writeFileSync(join(dir, s.entry.file), s.data);
    writeFileSync(join(dir, s.entry.source), s.svg + '\n');
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(res.manifest, null, 2) + '\n');
  if (!previews) return;
  const byCat = new Map<string, RenderedSticker[]>();
  for (const s of res.stickers.filter((x) => !x.entry.animated))
    byCat.set(s.entry.category, [...(byCat.get(s.entry.category) ?? []), s]);
  const titles: Record<string, string> = {
    branding: 'Official branding',
    si: 'Synthetic intelligence',
    futurism: 'Transhumanism & futurism',
    reaction: 'Community reactions',
  };
  for (const [cat, list] of byCat)
    writeFileSync(
      join(dir, 'previews', `sheet-${cat}.png`),
      stickerSheet(
        `THE NEXT EPOCH — ${titles[cat] ?? cat} (${list.length})`,
        list.map((s) => ({ name: s.entry.name, raster: s.preview, note: `P${s.entry.priority}` })),
      ),
    );
  const anim = res.stickers.filter((x) => x.entry.animated);
  if (anim.length) {
    const strip: Array<{ name: string; raster: Raster; note?: string }> = [];
    for (const a of anim)
      for (const k of [0, 0.25, 0.5, 0.75])
        strip.push({
          name: a.entry.name,
          raster: a.frames![Math.floor(k * a.frames!.length)]!,
          note: `${Math.round(k * 100)}%`,
        });
    writeFileSync(
      join(dir, 'previews', 'sheet-animated.png'),
      stickerSheet(`THE NEXT EPOCH — Animated stickers (${anim.length}, 4 frames each)`, strip, 8),
    );
  }
}

export function readStickerManifest(dir = findStickerAssets()): StickerManifest {
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as StickerManifest;
}
