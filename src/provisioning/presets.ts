import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { PresetName } from '../configuration/schema.js';
import { CATEGORIES, type CategorySpec } from '../templates/architecture.js';
import { findMigrationsDir } from '../database/db.js';

const presetSchema = z.object({
  name: z.string(),
  description: z.string().default(''),
  categories: z.record(z.string(), z.union([z.literal('*'), z.array(z.string())])),
});
export type PresetFile = z.infer<typeof presetSchema>;

export function presetsDir(): string {
  if (process.env.EPOCH_PRESETS_DIR) return process.env.EPOCH_PRESETS_DIR;
  return join(dirname(findMigrationsDir()), 'presets');
}

export function loadPresetFile(name: PresetName, dir = presetsDir()): PresetFile {
  const path = join(dir, `${name}.yaml`);
  if (!existsSync(path)) throw new Error(`preset file not found: ${path}`);
  const parsed = presetSchema.parse(parseYaml(readFileSync(path, 'utf8')));
  validatePreset(parsed);
  return parsed;
}

export function validatePreset(p: PresetFile): void {
  for (const [catKey, channels] of Object.entries(p.categories)) {
    const cat = CATEGORIES.find((c) => c.key === catKey);
    if (!cat) throw new Error(`preset "${p.name}": unknown category "${catKey}"`);
    if (channels === '*') continue;
    for (const ch of channels) {
      if (!cat.channels.some((c) => c.key === ch)) {
        throw new Error(`preset "${p.name}": unknown channel "${ch}" in category "${catKey}"`);
      }
    }
  }
}

/**
 * Resolve the desired category/channel set: a preset plus any extra categories or channels the
 * administrators enabled later (`/setup update enable:<key>`). Template order is preserved.
 */
export function resolveArchitecture(preset: PresetFile, extras: string[] = []): CategorySpec[] {
  const extraSet = new Set(extras);
  const out: CategorySpec[] = [];
  for (const cat of CATEGORIES) {
    const selected = preset.categories[cat.key];
    const wholeCategory = selected === '*' || extraSet.has(cat.key);
    const keys = new Set(Array.isArray(selected) ? selected : []);
    const channels = cat.channels.filter((ch) => wholeCategory || keys.has(ch.key) || extraSet.has(ch.key));
    if (channels.length) out.push({ ...cat, channels });
  }
  return out;
}

/** Keys an administrator may pass to `/setup update enable:` — every category and channel key. */
export function enableableKeys(): string[] {
  return CATEGORIES.flatMap((c) => [c.key, ...c.channels.map((ch) => ch.key)]);
}
