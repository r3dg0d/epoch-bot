import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Database } from '../../src/database/db.js';
import { backupDatabase } from '../../src/services/backup.js';

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'epoch-backup-test-'));
  db = new Database(':memory:');
  db.exec("CREATE TABLE fixture (value TEXT); INSERT INTO fixture VALUES ('backed up');");
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('atomic database backups', () => {
  it('stages privately, then publishes a readable owner-only snapshot', () => {
    const original = db.backupTo.bind(db);
    vi.spyOn(db, 'backupTo').mockImplementation((path) => {
      expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
      expect(readdirSync(dir).filter((name) => name.endsWith('.db'))).toEqual([]);
      original(path);
    });
    const backup = backupDatabase(db, dir);
    expect(statSync(backup).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual([backup.split('/').at(-1)]);
    const restored = new Database(backup);
    try {
      expect(restored.get('SELECT value FROM fixture')).toEqual({ value: 'backed up' });
    } finally {
      restored.close();
    }
  });

  it('keeps an existing backup if a write fails partway through', () => {
    const previous = backupDatabase(db, dir);
    const entries = readdirSync(dir);
    vi.spyOn(db, 'backupTo').mockImplementation((path) => {
      writeFileSync(path, 'incomplete data');
      throw new Error('write failed');
    });
    expect(() => backupDatabase(db, dir, 1)).toThrow('write failed');
    expect(statSync(previous).isFile()).toBe(true);
    expect(readdirSync(dir)).toEqual(entries);
  });

  it('makes unique names in the same millisecond and rotates only regular backup files', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T00:00:00.000Z'));
    const previous = backupDatabase(db, dir);
    const next = backupDatabase(db, dir);
    expect(next).not.toBe(previous);
    const nonBackup = 'epoch-unrelated.db';
    mkdirSync(join(dir, nonBackup));
    const newest = backupDatabase(db, dir, 1);
    expect(readdirSync(dir).sort()).toEqual([newest.split('/').at(-1), nonBackup].sort());
    expect(() => backupDatabase(db, dir, 0)).toThrow(RangeError);
    expect(statSync(newest).isFile()).toBe(true);
  });
});
