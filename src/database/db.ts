import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type Param = string | number | bigint | null | undefined | boolean | Uint8Array;
export type Params = Record<string, Param> | Param[];
export type Row = Record<string, unknown>;

function normalize(p: Param): SQLInputValue {
  if (p === undefined) return null;
  if (typeof p === 'boolean') return p ? 1 : 0;
  return p;
}

/** Locate the migrations directory in source, build output, or a packaged install. */
export function findMigrationsDir(): string {
  if (process.env.EPOCH_MIGRATIONS_DIR) return resolve(process.env.EPOCH_MIGRATIONS_DIR);
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, 'migrations');
    if (existsSync(candidate) && existsSync(join(dir, 'package.json'))) return candidate;
    dir = dirname(dir);
  }
  throw new Error('Could not locate the migrations directory (set EPOCH_MIGRATIONS_DIR)');
}

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export function readMigrations(dir = findMigrationsDir()): Migration[] {
  return readdirSync(dir)
    .filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f))
    .sort()
    .map((f) => ({ version: Number(f.slice(0, 3)), name: f, sql: readFileSync(join(dir, f), 'utf8') }));
}

/**
 * Thin synchronous wrapper over Node's built-in SQLite (no native addon to compile).
 * All queries are parameterised; string interpolation into SQL is never used for values.
 */
export class Database {
  readonly raw: DatabaseSync;
  private readonly cache = new Map<string, StatementSync>();
  private txDepth = 0;

  constructor(readonly path: string) {
    if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    if (path !== ':memory:') this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  }

  private stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  private bind(params?: Params): SQLInputValue[] | [Record<string, SQLInputValue>] {
    if (params === undefined) return [];
    if (Array.isArray(params)) return params.map(normalize);
    const obj: Record<string, SQLInputValue> = {};
    for (const [k, v] of Object.entries(params)) obj[k] = normalize(v);
    return [obj];
  }

  run(sql: string, params?: Params): { changes: number; lastInsertRowid: number } {
    const r = this.stmt(sql).run(...(this.bind(params) as SQLInputValue[]));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  get<T = Row>(sql: string, params?: Params): T | undefined {
    return this.stmt(sql).get(...(this.bind(params) as SQLInputValue[])) as T | undefined;
  }

  all<T = Row>(sql: string, params?: Params): T[] {
    return this.stmt(sql).all(...(this.bind(params) as SQLInputValue[])) as T[];
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /** Run `fn` atomically. Nested calls use savepoints. */
  tx<T>(fn: () => T): T {
    const depth = this.txDepth;
    const sp = `sp_${depth}`;
    this.raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    this.txDepth = depth + 1;
    try {
      const out = fn();
      this.raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      return out;
    } catch (err) {
      try {
        if (this.raw.isTransaction)
          this.raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      } catch (rollbackError) {
        throw new AggregateError([err, rollbackError], 'SQLite transaction and rollback failed', {
          cause: rollbackError,
        });
      }
      throw err;
    } finally {
      this.txDepth = depth;
    }
  }

  /** Migrations not yet applied (used to back the database up before changing its schema). */
  pending(migrations: Migration[] = readMigrations()): Migration[] {
    this.raw.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)',
    );
    const applied = new Set(
      this.all<{ version: number }>('SELECT version FROM schema_migrations').map((r) => r.version),
    );
    return migrations.filter((m) => !applied.has(m.version));
  }

  migrate(migrations: Migration[] = readMigrations()): number[] {
    this.raw.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)',
    );
    const applied = new Set(
      this.all<{ version: number }>('SELECT version FROM schema_migrations').map((r) => r.version),
    );
    const done: number[] = [];
    for (const m of migrations) {
      if (applied.has(m.version)) continue;
      this.tx(() => {
        this.raw.exec(m.sql);
        this.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
          m.version,
          m.name,
          Date.now(),
        ]);
      });
      done.push(m.version);
    }
    return done;
  }

  /** Consistent online copy of the database (safe while the bot is running). */
  backupTo(target: string): void {
    mkdirSync(dirname(resolve(target)), { recursive: true });
    if (existsSync(target)) throw new Error(`backup target already exists: ${target}`);
    this.raw.prepare('VACUUM INTO ?').run(target);
  }

  close(): void {
    this.cache.clear();
    this.raw.close();
  }
}

/**
 * Open (and migrate) the database. When `backup` is given and migrations are pending, a full
 * consistent copy is written first — the documented rollback path for every schema change.
 */
export function openDatabase(
  path: string,
  migrate = true,
  backup?: (db: Database, pending: Migration[]) => void,
): Database {
  const db = new Database(path);
  if (migrate) {
    const pending = db.pending();
    if (pending.length && backup && path !== ':memory:') backup(db, pending);
    db.migrate();
  }
  return db;
}

export const now = (): number => Date.now();

export function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
