/**
 * Generate the EPOCH sticker collection.
 *   npm run stickers:generate                 → write assets/stickers (sources, PNG/APNG, previews, manifest)
 *   npm run stickers:generate -- --check      → regenerate in memory and verify committed assets match
 *   --only slug,slug                          → render a subset (does not write the manifest)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findStickerAssets, generateStickers, writeStickers } from '../src/stickers/generator.js';

const argv = process.argv.slice(2);
const check = argv.includes('--check');
const onlyArg = argv[argv.indexOf('--only') + 1];
const only = argv.includes('--only') && onlyArg ? new Set(onlyArg.split(',')) : undefined;

const t0 = Date.now();
const res = generateStickers(only);
const { counts } = res.manifest;
console.log(
  `Rendered ${counts.total} stickers (${counts.static} static, ${counts.animated} animated) in ${Date.now() - t0} ms`,
);
const sizes = res.stickers.map((s) => s.entry.bytes);
console.log(`Sizes: ${Math.min(...sizes)}–${Math.max(...sizes)} bytes (limit 524288)`);
for (const s of res.stickers.filter((x) => x.entry.animated))
  console.log(
    `  ${s.entry.slug.padEnd(34)} ${s.entry.frames} frames · ${s.entry.durationMs} ms · ${(s.entry.bytes / 1024).toFixed(1)} KiB`,
  );
for (const i of res.issues) console.log(`  ${i.level.toUpperCase().padEnd(7)} ${i.slug}: ${i.message}`);
const errors = res.issues.filter((i) => i.level === 'error');
const dir = findStickerAssets();
if (check) {
  let drift = 0;
  for (const s of res.stickers) {
    let cur: Buffer | null = null;
    try {
      cur = readFileSync(join(dir, s.entry.file));
    } catch {
      /* missing */
    }
    if (!cur || !cur.equals(s.data)) {
      drift++;
      console.log(`  DRIFT   ${s.entry.slug}`);
    }
  }
  process.exit(errors.length || drift ? 1 : 0);
}
if (errors.length) {
  console.error(`${errors.length} error(s); nothing written.`);
  process.exit(1);
}
if (!only) {
  writeStickers(dir, res);
  console.log(`Wrote ${dir}`);
} else console.log('(--only: nothing written)');
