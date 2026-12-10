/**
 * The expression catalogue: generated stickers and soundboard sounds, loaded from their manifests.
 * Presets choose what to install when slots are scarce (an unboosted server has very few):
 *   essential — branding, welcome, accelerate and the most-used reactions; core system + voice sounds
 *   standard  — a balanced selection (priority ≤ 2)
 *   complete  — everything, animated stickers included
 * Within a preset, assets are ordered by priority then by curated order, so installs that exceed
 * capacity keep the most important ones and defer the rest (they stay in the repository).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database } from '../database/db.js';

export type ExpressionKind = 'sticker' | 'sound';
export type ExpressionPreset = 'essential' | 'standard' | 'complete';
export const PRESETS: ExpressionPreset[] = ['essential', 'standard', 'complete'];

export interface ExpressionAsset {
  kind: ExpressionKind;
  slug: string;
  name: string;
  description: string;
  category: string;
  emoji: string | null;
  unicode: string;
  /** Sticker autocomplete tag (Discord emoji name). */
  tag: string | null;
  priority: number;
  animated: boolean;
  format: string;
  file: string;
  /** Absolute path of the upload-ready file. */
  path: string;
  source: string | null;
  bytes: number;
  sha256: string;
  durationMs: number | null;
  /** Curated order within the catalogue. */
  order: number;
}

/** Hand-picked essentials (in install order) — used first when capacity is tight. */
export const ESSENTIAL: Record<ExpressionKind, string[]> = {
  sticker: [
    'epoch',
    'welcome-to-epoch',
    'accelerate',
    'we-are-so-back',
    'based',
    // Kairo, the mascot, takes the slots unlocked at boost level 1.
    'kairo-welcome',
    'kairo-gm-humanity',
    'kairo-more-compute',
    'kairo-agi-achieved',
    'kairo-let-it-cook',
    'kairo-ascending',
    'human-approved',
    'citation-needed',
    'robot-laughing',
    'its-over',
    'founding-member',
    'verified',
    'let-him-cook',
    'hopium',
    'touch-grass',
    'source-please',
  ],
  sound: [
    'epoch-online',
    'verified',
    'breakthrough',
    'v-we-are-so-back',
    'v-based',
    'v-citation-needed',
    'robot-laugh',
    'v-accelerate',
    // Kairo, the mascot, takes the slots unlocked at boost level 1.
    'kairo-hello',
    'kairo-yay',
    'kairo-hmm',
    'kairo-uh-oh',
    'kairo-spark',
    'v-welcome',
    'v-its-over',
    'acceleration-boost',
    'singularity',
  ],
};

function assetsRoot(start = dirname(fileURLToPath(import.meta.url))): string {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'assets', 'emojis'))) return join(dir, 'assets');
    dir = dirname(dir);
  }
  throw new Error('assets directory not found');
}

interface StickerManifestRow {
  slug: string;
  name: string;
  description: string;
  category: string;
  tag: string;
  unicode: string;
  emoji: string | null;
  priority: number;
  animated: boolean;
  format: string;
  file: string;
  source: string;
  bytes: number;
  sha256: string;
  durationMs?: number;
}
interface SoundManifestRow {
  slug: string;
  name: string;
  category: string;
  description: string;
  emoji: string | null;
  unicode: string;
  priority: number;
  file: string;
  master: string;
  format: string;
  bytes: number;
  sha256: string;
  duration: number;
}

export class ExpressionCatalog {
  readonly assets: ExpressionAsset[];
  private readonly bySlug: Map<string, ExpressionAsset>;

  constructor(assets: ExpressionAsset[]) {
    this.assets = assets;
    this.bySlug = new Map(assets.map((a) => [`${a.kind}:${a.slug}`, a]));
  }

  static load(root = assetsRoot()): ExpressionCatalog {
    const out: ExpressionAsset[] = [];
    const sp = join(root, 'stickers', 'manifest.json');
    if (existsSync(sp)) {
      const m = JSON.parse(readFileSync(sp, 'utf8')) as { stickers: StickerManifestRow[] };
      m.stickers.forEach((s, order) =>
        out.push({
          kind: 'sticker',
          slug: s.slug,
          name: s.name,
          description: s.description,
          category: s.category,
          emoji: s.emoji,
          unicode: s.unicode,
          tag: s.tag,
          priority: s.priority,
          animated: s.animated,
          format: s.format,
          file: s.file,
          path: join(root, 'stickers', s.file),
          source: s.source,
          bytes: s.bytes,
          sha256: s.sha256,
          durationMs: s.durationMs ?? null,
          order,
        }),
      );
    }
    const ap = join(root, 'soundboard', 'manifest.json');
    if (existsSync(ap)) {
      const m = JSON.parse(readFileSync(ap, 'utf8')) as { sounds: SoundManifestRow[] };
      m.sounds.forEach((s, order) =>
        out.push({
          kind: 'sound',
          slug: s.slug,
          name: s.name,
          description: s.description,
          category: s.category,
          emoji: s.emoji,
          unicode: s.unicode,
          tag: null,
          priority: s.priority,
          animated: false,
          format: s.format,
          file: s.file,
          path: join(root, 'soundboard', s.file),
          source: s.master,
          bytes: s.bytes,
          sha256: s.sha256,
          durationMs: Math.round(s.duration * 1000),
          order,
        }),
      );
    }
    return new ExpressionCatalog(out);
  }

  of(kind: ExpressionKind): ExpressionAsset[] {
    return this.assets.filter((a) => a.kind === kind);
  }

  get(kind: ExpressionKind, slug: string): ExpressionAsset | undefined {
    return this.bySlug.get(`${kind}:${slug}`);
  }

  /** Find by slug or display name (case-insensitive). */
  find(kind: ExpressionKind, key: string): ExpressionAsset | undefined {
    const k = key.trim().toLowerCase();
    return this.get(kind, k) ?? this.of(kind).find((a) => a.name.toLowerCase() === k);
  }

  /** Ordered members of a preset (most important first). */
  preset(kind: ExpressionKind, preset: ExpressionPreset): ExpressionAsset[] {
    const all = this.of(kind);
    const essential = ESSENTIAL[kind].map((s) => this.get(kind, s)).filter((a): a is ExpressionAsset => !!a);
    const rank = (a: ExpressionAsset) => {
      const e = ESSENTIAL[kind].indexOf(a.slug);
      return e >= 0 ? e : 1000 + a.priority * 1000 + a.order;
    };
    const pool =
      preset === 'essential'
        ? essential
        : preset === 'standard'
          ? all.filter((a) => (a.priority <= 2 && !a.animated) || essential.includes(a))
          : all;
    return [...new Set([...essential.filter((a) => pool.includes(a)), ...pool])].sort(
      (a, b) => rank(a) - rank(b),
    );
  }

  /** Persist the catalogue snapshot into the database (expression_assets). */
  sync(db: Database, now = Date.now()): number {
    let n = 0;
    for (const a of this.assets)
      n += db.run(
        `INSERT INTO expression_assets (kind, slug, name, description, category, emoji_name, unicode, tag, source_path, file_path, format, bytes, duration_ms, animated, sha256, priority, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (kind, slug) DO UPDATE SET name = excluded.name, description = excluded.description, category = excluded.category,
           emoji_name = excluded.emoji_name, unicode = excluded.unicode, tag = excluded.tag, source_path = excluded.source_path,
           file_path = excluded.file_path, format = excluded.format, bytes = excluded.bytes, duration_ms = excluded.duration_ms,
           animated = excluded.animated, sha256 = excluded.sha256, priority = excluded.priority, updated_at = excluded.updated_at
         WHERE expression_assets.sha256 != excluded.sha256 OR expression_assets.name != excluded.name OR expression_assets.priority != excluded.priority`,
        [
          a.kind,
          a.slug,
          a.name,
          a.description,
          a.category,
          a.emoji,
          a.unicode,
          a.tag,
          a.source,
          a.file,
          a.format,
          a.bytes,
          a.durationMs,
          a.animated ? 1 : 0,
          a.sha256,
          a.priority,
          now,
        ],
      ).changes;
    return n;
  }
}

/**
 * Server slots by boost tier. Discord documents five free sticker slots and says boosts add more, but
 * publishes the per-tier numbers (and soundboard numbers) only in its support centre, so these are
 * starting estimates: the deployer also treats Discord's "maximum reached" error as authoritative.
 */
export function expressionSlots(kind: ExpressionKind, premiumTier: number, features: string[] = []): number {
  const tier = Math.max(0, Math.min(3, premiumTier));
  if (kind === 'sticker') return features.includes('MORE_STICKERS') ? 60 : [5, 15, 30, 60][tier]!;
  return features.includes('MORE_SOUNDBOARD') ? 48 : [8, 24, 36, 48][tier]!;
}
