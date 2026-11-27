/**
 * The emoji asset pipeline: catalog (TypeScript vector definitions) → SVG sources → 128×128 PNG/GIF
 * assets → validation → manifest + contact sheets. Deterministic: the same code produces byte-identical
 * assets, so asset hashes in the manifest identify exactly what is installed on a server.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { toSvg } from './art/kit.js';
import { COLLECTION, type EmojiDef } from './catalog/index.js';
import { animationStripPng, contactSheetPng } from './contactSheet.js';
import { presetsOf, ranked } from './presets.js';
import { encodeGif, encodePng, renderSvg, type Raster } from './renderer.js';
import {
  findNearDuplicates,
  nearestPairs,
  shiftedSignatures,
  signature,
  validateAnimated,
  validateStatic,
  type Issue,
} from './validator.js';

export const MANIFEST_SCHEMA = 1;

export interface ManifestEntry {
  name: string;
  description: string;
  category: string;
  animated: boolean;
  frames?: number;
  frameDelayMs?: number;
  /** Relative to assets/emojis/. Static: a single SVG; animated: a directory of frame SVGs. */
  sourcePath: string;
  /** Relative to assets/emojis/. */
  assetPath: string;
  /** SHA-256 of the generated asset (hex). */
  hash: string;
  bytes: number;
  /** 1 (core) … 5 (optional). */
  priority: number;
  /** Position in install order (static and animated ranked separately, 1-based). */
  installRank: number;
  presets: string[];
  /** Filled in by `/emoji export` for a specific server; always null in the repository manifest. */
  discordEmojiId: string | null;
}

export interface Manifest {
  schema: number;
  collection: string;
  counts: { total: number; static: number; animated: number };
  emojis: ManifestEntry[];
}

export interface GeneratedEmoji {
  def: EmojiDef;
  entry: ManifestEntry;
  data: Buffer;
  svgs: string[];
  rasters: Raster[];
}

export interface GenerationResult {
  emojis: GeneratedEmoji[];
  manifest: Manifest;
  issues: Issue[];
  duplicates: Array<{ a: string; b: string; distance: number; identical: boolean }>;
  nearest: Array<{ a: string; b: string; distance: number }>;
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Render a single definition (pure, in memory). */
export function renderEmoji(def: EmojiDef): { svgs: string[]; rasters: Raster[]; data: Buffer } {
  if (!def.animated) {
    const svg = toSvg(def.draw(), def.name);
    const raster = renderSvg(svg);
    return { svgs: [svg], rasters: [raster], data: encodePng(raster) };
  }
  const svgs: string[] = [];
  const rasters: Raster[] = [];
  for (let f = 0; f < def.frames; f++) {
    const svg = toSvg(def.drawFrame(f / def.frames), def.name);
    svgs.push(svg);
    rasters.push(renderSvg(svg));
  }
  return { svgs, rasters, data: encodeGif(rasters, def.delayMs) };
}

/** Render, validate and describe the whole collection (or a subset of names). */
export function generateCollection(only?: ReadonlySet<string>): GenerationResult {
  const order = ranked();
  const rankOf = new Map<string, number>();
  order.static.forEach((d, i) => rankOf.set(d.name, i + 1));
  order.animated.forEach((d, i) => rankOf.set(d.name, i + 1));

  const emojis: GeneratedEmoji[] = [];
  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (const def of COLLECTION) {
    if (seen.has(def.name)) issues.push({ name: def.name, level: 'error', message: 'duplicate emoji name' });
    seen.add(def.name);
    if (only && !only.has(def.name)) continue;
    const { svgs, rasters, data } = renderEmoji(def);
    issues.push(
      ...(def.animated
        ? validateAnimated(def.name, rasters, data, def.delayMs)
        : validateStatic(def.name, rasters[0]!, data)),
    );
    const entry: ManifestEntry = {
      name: def.name,
      description: def.description,
      category: def.category,
      animated: def.animated,
      ...(def.animated ? { frames: def.frames, frameDelayMs: def.delayMs } : {}),
      sourcePath: def.animated
        ? `source/${def.category}/${def.name}/`
        : `source/${def.category}/${def.name}.svg`,
      assetPath: def.animated ? `generated/animated/${def.name}.gif` : `generated/static/${def.name}.png`,
      hash: sha256(data),
      bytes: data.length,
      priority: def.priority,
      installRank: rankOf.get(def.name) ?? 0,
      presets: presetsOf(def.name),
      discordEmojiId: null,
    };
    emojis.push({ def, entry, data, svgs, rasters });
  }

  // Near-duplicate detection on first frames (static vs static and animated vs everything).
  const sigs = emojis.map((e) => ({
    name: e.def.name,
    sig: signature(e.rasters[0]!),
    shifts: shiftedSignatures(e.rasters[0]!),
    hash: e.entry.hash,
  }));
  // An animated variant is *meant* to resemble its static sibling; only compare like with like.
  const stat = sigs.filter((s) => !emojis.find((e) => e.def.name === s.name)!.def.animated);
  const anim = sigs.filter((s) => emojis.find((e) => e.def.name === s.name)!.def.animated);
  const duplicates = [...findNearDuplicates(stat), ...findNearDuplicates(anim)];
  for (const d of duplicates)
    issues.push({
      name: d.a,
      level: 'error',
      message: d.identical
        ? `identical to :${d.b}:`
        : `visually indistinguishable from :${d.b}: (distance ${d.distance.toFixed(4)})`,
    });

  const manifest: Manifest = {
    schema: MANIFEST_SCHEMA,
    collection: 'The Next Epoch — custom emoji collection',
    counts: {
      total: emojis.length,
      static: emojis.filter((e) => !e.def.animated).length,
      animated: emojis.filter((e) => e.def.animated).length,
    },
    emojis: emojis.map((e) => e.entry),
  };
  return { emojis, manifest, issues, duplicates, nearest: nearestPairs(stat, 8) };
}

/** Write sources, assets, manifest and contact sheets under `dir` (assets/emojis). */
export function writeCollection(
  result: GenerationResult,
  dir: string,
  opts: { fontFiles?: string[]; previews?: boolean } = {},
) {
  for (const sub of ['source', 'generated'])
    if (existsSync(join(dir, sub))) rmSync(join(dir, sub), { recursive: true });
  for (const e of result.emojis) {
    const { entry } = e;
    if (e.def.animated) {
      const d = join(dir, entry.sourcePath);
      mkdirSync(d, { recursive: true });
      e.svgs.forEach((svg, i) =>
        writeFileSync(join(d, `frame-${String(i).padStart(2, '0')}.svg`), svg + '\n'),
      );
    } else {
      mkdirSync(dirname(join(dir, entry.sourcePath)), { recursive: true });
      writeFileSync(join(dir, entry.sourcePath), e.svgs[0]! + '\n');
    }
    mkdirSync(dirname(join(dir, entry.assetPath)), { recursive: true });
    writeFileSync(join(dir, entry.assetPath), e.data);
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(result.manifest, null, 2) + '\n');
  if (opts.previews === false) return;
  const pv = join(dir, 'previews');
  if (existsSync(pv)) rmSync(pv, { recursive: true });
  mkdirSync(pv, { recursive: true });
  const fonts = opts.fontFiles ?? [];
  const stat = result.emojis.filter((e) => !e.def.animated);
  writeFileSync(
    join(pv, 'contact-sheet.png'),
    contactSheetPng(
      `The Next Epoch — ${stat.length} static emojis (128 px on dark · 48/22/16 px on light · 22/16 px on dark)`,
      stat.map((e) => ({ name: e.def.name, png: e.data })),
      { columns: 8, fontFiles: fonts },
    ),
  );
  const cats = [...new Set(stat.map((e) => e.def.category))];
  for (const c of cats) {
    const items = stat.filter((e) => e.def.category === c);
    writeFileSync(
      join(pv, `${c}.png`),
      contactSheetPng(
        `${c} — ${items.length}`,
        items.map((e) => ({ name: e.def.name, png: e.data })),
        {
          columns: 6,
          fontFiles: fonts,
        },
      ),
    );
  }
  const anim = result.emojis.filter((e) => e.def.animated);
  if (anim.length)
    writeFileSync(
      join(pv, 'animated.png'),
      animationStripPng(
        `Animated — ${anim.length} (8 evenly spaced frames each)`,
        anim.map((e) => ({ name: e.def.name, frames: e.rasters, bytes: e.data.length })),
        { fontFiles: fonts },
      ),
    );
}

// ── Runtime asset access ─────────────────────────────────────────────────────────

/** Read-only view of a generated collection on disk (packaged assets or a regenerated override). */
export class EmojiAssets {
  private constructor(
    readonly dir: string,
    readonly manifest: Manifest,
    private readonly cache = new Map<string, Buffer>(),
  ) {}

  static load(dir: string): EmojiAssets {
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
    if (manifest.schema !== MANIFEST_SCHEMA)
      throw new Error(`unsupported emoji manifest schema ${manifest.schema}`);
    return new EmojiAssets(dir, manifest);
  }

  /** Build directly from an in-memory generation (used by /emoji regenerate and tests). */
  static fromGeneration(result: GenerationResult, dir = '<memory>'): EmojiAssets {
    return new EmojiAssets(dir, result.manifest, new Map(result.emojis.map((e) => [e.entry.name, e.data])));
  }

  entry(name: string): ManifestEntry | undefined {
    return this.manifest.emojis.find((e) => e.name === name);
  }

  /** Asset bytes, verified against the manifest hash. */
  data(name: string): Buffer {
    const cached = this.cache.get(name);
    if (cached) return cached;
    const entry = this.entry(name);
    if (!entry) throw new Error(`unknown emoji ${name}`);
    const buf = readFileSync(join(this.dir, entry.assetPath));
    if (sha256(buf) !== entry.hash) throw new Error(`asset for :${name}: does not match its manifest hash`);
    this.cache.set(name, buf);
    return buf;
  }
}

/** Locate assets/emojis relative to the installed package (works from src/ and dist/). */
export function findAssetsDir(start = dirname(new URL(import.meta.url).pathname)): string {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, 'assets', 'emojis');
    if (existsSync(join(candidate, 'manifest.json'))) return candidate;
    dir = dirname(dir);
  }
  throw new Error('emoji assets not found (run `npm run emojis:generate`)');
}
