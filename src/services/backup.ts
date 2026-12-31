import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { guildSettingsSchema } from '../configuration/guildSettings.js';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import { Database, readMigrations } from '../database/db.js';
import type { ResourceStore } from '../provisioning/store.js';

/** Full consistent SQLite snapshot (owner-only permissions). Keeps the newest `keep` files. */
export function backupDatabase(db: Database, dir: string, keep = 14): string {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new RangeError('Keep at least one EPOCH backup.');
  const directory = resolve(dir);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `epoch-${timestamp}-${randomUUID()}.db`;
  const file = join(directory, name);
  // Write privately and publish by same-filesystem rename only after VACUUM and chmod succeed.
  const staging = mkdtempSync(join(directory, '.epoch-backup-'));
  try {
    const snapshot = join(staging, 'snapshot.db');
    db.backupTo(snapshot);
    chmodSync(snapshot, 0o600);
    renameSync(snapshot, file);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.name !== name && entry.isFile() && /^epoch-.*\.db$/.test(entry.name))
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      return stat?.isFile() ? [{ path, t: stat.mtimeMs }] : [];
    })
    .sort((a, b) => b.t - a.t || b.path.localeCompare(a.path));
  for (const old of files.slice(keep - 1)) rmSync(old.path, { force: true });
  return file;
}

const RESTORE_PROBES = {
  publication_drafts: 'id, guild_id, version, body, status',
  forecast_questions: 'id, guild_id, title, criteria, status',
  ein_items: 'id, guild_id, title, url, status',
  horizon_entries: 'id, guild_id, year, author_id, revision, payload',
  horizon_revisions: 'entry_id, revision, payload',
  horizon_ballots: 'entry_id, voter_id, impact, plausibility, originality, research, explanation',
  horizon_assessments: 'id, entry_id, status, evidence',
  annual_forecasts: 'guild_id, year, prediction_id, user_id, revision, probability',
  annual_resolutions: 'guild_id, year, prediction_id, status, reason, source_url',
} as const;

/**
 * Migrations a deployed release once recorded under a number that main later gave to another file.
 * 036: the welcome question rotation ran in production on 7 December 2026, so 036_kairo_launch_receipt.sql
 * is skipped there; publishKairoLaunch creates its own table for that reason.
 */
const SUPERSEDED_MIGRATIONS: Readonly<Record<number, string>> = { 36: '036_welcome_question_rotation.sql' };

/** Verify a standalone snapshot in a private temporary directory without loading bot configuration. */
export function rehearseRestore(snapshot: string) {
  const source = resolve(snapshot);
  const initial = statSync(source);
  if (!initial.isFile() || initial.size === 0)
    throw new Error('Provide a standalone EPOCH SQLite backup file.');
  const checkWal = () => {
    if (existsSync(`${source}-wal`) || existsSync(`${source}-journal`))
      throw new Error('The backup has SQLite sidecar files. Use a standalone EPOCH backup.');
  };
  checkWal();
  const dir = mkdtempSync(join(tmpdir(), 'epoch-restore-'));
  try {
    const copy = join(dir, 'epoch.db');
    copyFileSync(source, copy);
    chmodSync(copy, 0o600);
    checkWal();
    const current = statSync(source);
    if (current.mtimeMs !== initial.mtimeMs || current.size !== initial.size || current.ino !== initial.ino)
      throw new Error('The backup changed during copying.');

    const db = new Database(copy);
    try {
      const verify = () => {
        const integrity = db.all<{ integrity_check: string }>('PRAGMA integrity_check');
        if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok')
          throw new Error('The isolated backup failed SQLite integrity_check.');
        if (db.all('PRAGMA foreign_key_check').length)
          throw new Error('The isolated backup failed SQLite foreign_key_check.');
      };
      verify();
      const migrations = readMigrations();
      const records = db.all<{ version: number; name: string }>(
        'SELECT version, name FROM schema_migrations ORDER BY version',
      );
      const unknown = records.find(({ version, name }, i) => {
        const expected = migrations[i];
        return (
          version !== expected?.version || (name !== expected.name && name !== SUPERSEDED_MIGRATIONS[version])
        );
      });
      if (!records.length || unknown)
        throw new Error(
          'The backup does not match a supported EPOCH schema history' +
            (unknown ? ` (migration ${unknown.version} is recorded as "${unknown.name}").` : '.'),
        );

      const probe = (table: string, columns: string) => ({
        count: db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)!.count,
        sample: createHash('sha256')
          .update(JSON.stringify(db.all(`SELECT ${columns} FROM ${table} ORDER BY rowid DESC LIMIT 10`)))
          .digest('hex'),
      });
      const tables = Object.entries(RESTORE_PROBES);
      const before = new Map(
        tables
          .filter(([name]) =>
            db.get('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?', ['table', name]),
          )
          .map(([name, columns]) => [name, probe(name, columns)]),
      );
      const applied = db.migrate(migrations);
      verify();
      const counts: Record<string, number> = {};
      for (const [table, columns] of tables) {
        const result = probe(table, columns);
        const previous = before.get(table);
        if (previous && (previous.count !== result.count || previous.sample !== result.sample))
          throw new Error(`Representative restored data changed unexpectedly in ${table}.`);
        counts[table] = result.count;
      }
      return { sourceVersion: records.at(-1)!.version, applied, counts };
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
