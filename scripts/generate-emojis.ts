/**
 * Generate the EPOCH custom emoji collection.
 *   npm run emojis:generate              → write assets/emojis (sources, PNG/GIF, manifest, contact sheets)
 *   npm run emojis:generate -- --check   → regenerate in memory and verify the committed assets match
 *   --no-previews                        → skip contact sheets
 * Contact-sheet labels use DejaVu fonts when fontconfig can find them (EPOCH_SHEET_FONTS overrides).
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { EmojiAssets, findAssetsDir, generateCollection, writeCollection } from '../src/emojis/generator.js';
import { DUPLICATE_THRESHOLD } from '../src/emojis/validator.js';
import { findMigrationsDir } from '../src/database/db.js';
import { dirname } from 'node:path';

const args = new Set(process.argv.slice(2));

function fonts(): string[] {
  if (process.env.EPOCH_SHEET_FONTS) return process.env.EPOCH_SHEET_FONTS.split(':').filter(Boolean);
  try {
    return ['DejaVu Sans', 'DejaVu Sans:bold', 'DejaVu Sans Mono'].map((f) =>
      execFileSync('fc-match', ['-f', '%{file}', f], { encoding: 'utf8' }),
    );
  } catch {
    return [];
  }
}

const t0 = Date.now();
const result = generateCollection();
const errors = result.issues.filter((i) => i.level === 'error');
const warnings = result.issues.filter((i) => i.level === 'warning');
const { counts } = result.manifest;
console.log(
  `Rendered ${counts.total} emojis (${counts.static} static, ${counts.animated} animated) in ${Date.now() - t0} ms`,
);
const bytes = result.emojis.map((e) => e.data.length);
console.log(`Asset sizes: ${Math.min(...bytes)}–${Math.max(...bytes)} bytes (limit 262144)`);
for (const w of warnings) console.log(`  warning  :${w.name}: ${w.message}`);
for (const e of errors) console.log(`  ERROR    :${e.name}: ${e.message}`);
console.log(`Closest static pairs (signature distance; duplicate threshold ${DUPLICATE_THRESHOLD}):`);
for (const p of result.nearest) console.log(`  ${p.distance.toFixed(4)}  :${p.a}: ~ :${p.b}:`);

if (args.has('--check')) {
  const committed = EmojiAssets.load(findAssetsDir());
  const diffs = result.manifest.emojis
    .filter((e) => committed.entry(e.name)?.hash !== e.hash)
    .map((e) => e.name);
  const removed = committed.manifest.emojis.filter(
    (e) => !result.manifest.emojis.some((x) => x.name === e.name),
  );
  if (diffs.length || removed.length) {
    console.error(`Committed assets are stale: ${[...diffs, ...removed.map((r) => r.name)].join(', ')}`);
    process.exit(1);
  }
  console.log('Committed assets match the generator.');
} else {
  const dir = join(dirname(findMigrationsDir()), 'assets', 'emojis');
  writeCollection(result, dir, { fontFiles: fonts(), previews: !args.has('--no-previews') });
  console.log(`Wrote ${dir}`);
}
if (errors.length) process.exit(1);
