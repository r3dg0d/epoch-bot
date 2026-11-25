import { chmodSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { guildSettingsSchema } from '../configuration/guildSettings.js';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { Database } from '../database/db.js';
import type { ResourceStore } from '../provisioning/store.js';

/** Full consistent SQLite snapshot (owner-only permissions). Keeps the newest `keep` files. */
export function backupDatabase(db: Database, dir: string, keep = 14): string {
  mkdirSync(resolve(dir), { recursive: true, mode: 0o700 });
  const file = join(resolve(dir), `epoch-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.backupTo(file);
  chmodSync(file, 0o600);
  const files = readdirSync(dir)
    .filter((f) => /^epoch-.*\.db$/.test(f))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const old of files.slice(keep)) unlinkSync(join(dir, old.f));
  return file;
}

export const layoutSchema = z.object({
  format: z.literal('epoch-layout'),
  version: z.literal(1),
  guildId: z.string().regex(/^\d{17,20}$/),
  exportedAt: z.string(),
  settings: guildSettingsSchema,
  managed: z
    .array(z.object({ key: z.string().max(100), kind: z.string().max(20), discordId: z.string().max(80) }))
    .max(1000),
});
export type Layout = z.infer<typeof layoutSchema>;

/** Portable per-guild layout: settings + the managed-resource registry (no member data, no secrets). */
export function exportLayout(guildId: string, store: ResourceStore, settings: GuildSettingsStore): Layout {
  return {
    format: 'epoch-layout',
    version: 1,
    guildId,
    exportedAt: new Date().toISOString(),
    settings: settings.get(guildId),
    managed: [...store.all(guildId).values()].map((m) => ({
      key: m.key,
      kind: m.kind,
      discordId: m.discordId,
    })),
  };
}

/**
 * Restore a layout: settings are replaced, and registry entries are restored only when the referenced
 * Discord object still exists (`exists`). Anything missing is then re-created by `/setup repair`.
 */
export async function importLayout(
  raw: unknown,
  guildId: string,
  store: ResourceStore,
  settings: GuildSettingsStore,
  exists: (kind: string, id: string) => Promise<boolean>,
) {
  const layout = layoutSchema.parse(raw);
  if (layout.guildId !== guildId) throw new Error('This backup belongs to a different server.');
  settings.replace(guildId, layout.settings);
  let restored = 0;
  let missing = 0;
  for (const m of layout.managed) {
    if (await exists(m.kind, m.discordId)) {
      store.set(guildId, m.key, m.kind, m.discordId);
      restored++;
    } else missing++;
  }
  return { restored, missing };
}
