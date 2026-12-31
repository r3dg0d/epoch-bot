import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ConfigError,
  loadConfig,
  redactConfig,
  requireRuntimeCredentials,
} from '../../src/configuration/load.js';
import { GuildSettingsStore } from '../../src/configuration/guildSettings.js';
import { Database, openDatabase, readMigrations } from '../../src/database/db.js';
import { loadPresetFile, resolveArchitecture, validatePreset } from '../../src/provisioning/presets.js';
import { ResourceStore } from '../../src/provisioning/store.js';
import { ResearchRepository } from '../../src/research/repository.js';
import { backupDatabase, exportLayout, importLayout, rehearseRestore } from '../../src/services/backup.js';
import { runRetention } from '../../src/services/retention.js';
import { testConfig, testEnv } from '../helpers/env.js';

const tmp = mkdtempSync(join(tmpdir(), 'epoch-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('configuration', () => {
  it('applies documented defaults', () => {
    const c = testConfig();
    expect(c.branding.serverName).toBe('The Next Epoch');
    expect(c.setup.preset).toBe('standard');
    expect(c.verification.minAccountAgeDays).toBe(7);
    expect(c.si.enabled).toBe(false);
    expect(c.branding.colors.cyan).toBe(0x00e5ff);
  });
  it('only accepts free OpenRouter models until pricing is configured', () => {
    const env = { SI_ENABLED: 'true', SI_PROVIDER: 'openrouter', SI_API_KEY: 'k' };
    expect(() => loadConfig({ env: { ...env, SI_MODEL: 'google/gemma-4-31b-it:free' } })).not.toThrow();
    expect(() =>
      loadConfig({
        env: { ...env, SI_MODEL: 'nvidia/nemotron-3.5-super-vl:free' },
        yamlText: 'si:\n  fallbackModels: [anthropic/claude-opus-5-5]\n',
      }),
    ).toThrow(/must be free/);
    expect(() =>
      loadConfig({
        env: { ...env, SI_MODEL: 'anthropic/claude-opus-5-5' },
        yamlText: 'si:\n  pricing: { inputPerMTokUsd: 5, outputPerMTokUsd: 25 }\n',
      }),
    ).not.toThrow();
  });
  it('maps environment variables and lets env override YAML', () => {
    const c = loadConfig({
      env: { SETUP_PRESET: 'full', MIN_ACCOUNT_AGE_DAYS: '14', VERIFICATION_ENABLED: 'false' },
      yamlText: 'setup:\n  preset: minimal\nbranding:\n  serverName: Custom\n',
    });
    expect(c.setup.preset).toBe('full');
    expect(c.branding.serverName).toBe('Custom');
    expect(c.verification.minAccountAgeDays).toBe(14);
    expect(c.verification.enabled).toBe(false);
  });
  it('rejects invalid values with readable errors', () => {
    expect(() => loadConfig({ env: { SETUP_PRESET: 'huge' }, yamlText: '{}' })).toThrow(ConfigError);
    expect(() => loadConfig({ env: { DISCORD_CLIENT_ID: 'abc' }, yamlText: '{}' })).toThrow(
      /discord.clientId/,
    );
    expect(() => loadConfig({ env: { TIMEZONE: 'Mars/Olympus' }, yamlText: '{}' })).toThrow(/time zone/);
    expect(() => loadConfig({ env: {}, yamlText: '- not a mapping' })).toThrow(ConfigError);
  });
  it('requires provider credentials only when SI is enabled', () => {
    expect(() =>
      loadConfig({
        env: { SI_ENABLED: 'true', SI_PROVIDER: 'anthropic', SI_MODEL: 'claude-opus-5-5' },
        yamlText: '{}',
      }),
    ).toThrow(/SI_API_KEY/);
    expect(() =>
      loadConfig({ env: { SI_ENABLED: 'true', SI_PROVIDER: 'llamacpp', SI_MODEL: 'qwen' }, yamlText: '{}' }),
    ).toThrow(/SI_BASE_URL/);
    expect(
      loadConfig({
        env: {
          SI_ENABLED: 'true',
          SI_PROVIDER: 'llamacpp',
          SI_MODEL: 'qwen',
          SI_BASE_URL: 'http://127.0.0.1:8080/v1',
        },
        yamlText: '{}',
      }).si.provider,
    ).toBe('llamacpp');
  });
  it('requires a token only at runtime and never prints secrets', () => {
    const c = loadConfig({
      env: { DISCORD_TOKEN: 'secret-token-value', SI_API_KEY: 'sk-secret' },
      yamlText: '{}',
    });
    expect(() => requireRuntimeCredentials(c)).toThrow(/DISCORD_CLIENT_ID/);
    const text = JSON.stringify(redactConfig(c));
    expect(text).not.toContain('secret-token-value');
    expect(text).not.toContain('sk-secret');
  });
  it('validates and resolves presets', () => {
    const std = resolveArchitecture(loadPresetFile('standard'));
    const min = resolveArchitecture(loadPresetFile('minimal'));
    const full = resolveArchitecture(loadPresetFile('full'));
    const count = (a: typeof std) => a.reduce((n, c) => n + c.channels.length, 0);
    expect(count(min)).toBeLessThan(count(std));
    expect(count(std)).toBeLessThan(count(full));
    expect(count(resolveArchitecture(loadPresetFile('minimal'), ['transhumanism']))).toBe(count(min) + 6);
    expect(() => validatePreset({ name: 'bad', description: '', categories: { nope: '*' } })).toThrow(
      /unknown category/,
    );
  });
  it('stores per-guild settings with validation', () => {
    const { settings } = testEnv();
    settings.update('g', (s) => (s.verification.minAccountAgeDays = 30));
    expect(settings.verification('g').minAccountAgeDays).toBe(30);
    expect(() => settings.update('g', (s) => (s.verification.maxAttempts = 999))).toThrow();
  });
});

describe('database', () => {
  it('applies migrations once and is idempotent across restarts', () => {
    const path = join(tmp, 'm.db');
    const db = openDatabase(path);
    const versions = readMigrations().map((m) => m.version);
    expect(
      db
        .all<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version')
        .map((r) => r.version),
    ).toEqual(versions);
    db.close();
    const again = new Database(path);
    expect(again.migrate()).toEqual([]);
    expect(again.get<{ journal_mode: string }>('PRAGMA journal_mode')!.journal_mode).toBe('wal');
    again.close();
  });
  it('upgrades existing Reddit events, hand-offs, and forecast cards', () => {
    const db = new Database(':memory:');
    const migrations = readMigrations();
    db.migrate(migrations.filter((m) => m.version <= 14));
    db.exec(`INSERT INTO reddit_events (guild_id, event_id, type, status, received_at)
        VALUES ('g1', 'event', 'reddit.bridge.heartbeat', 'processed', 100);
      INSERT INTO publication_drafts (guild_id, source_kind, body, targets, version, approved_version, status, created_at, updated_at)
        VALUES ('g1', 'manual', 'Text', '["reddit"]', 2, 2, 'partial', 100, 100);
      INSERT INTO publication_deliveries (draft_id, platform, draft_version, status, created_at, updated_at)
        VALUES (1, 'reddit', 2, 'awaiting-bridge', 100, 100);
      INSERT INTO forecast_questions (guild_id, title, criteria, close_at, status, channel_id, message_id, thread_id, created_by, created_at)
        VALUES ('g1', 'Question?', 'Criteria', 100, 'closed', 'channel', 'message', 'thread', 'staff', 10);`);
    expect(db.migrate(migrations)).toEqual(migrations.filter((m) => m.version > 14).map((m) => m.version));
    expect(db.get('SELECT event_id, attempts FROM reddit_events')).toEqual({
      event_id: 'event',
      attempts: 1,
    });
    db.run(`INSERT INTO reddit_events (guild_id, event_id, type, status, received_at)
        VALUES ('g2', 'event', 'reddit.bridge.heartbeat', 'processed', 100)`);
    expect(db.get('SELECT COUNT(*) AS count FROM reddit_events')).toEqual({ count: 2 });
    expect(db.get('SELECT draft_version, handoff_expires_at FROM publication_deliveries')).toMatchObject({
      draft_version: 2,
      handoff_expires_at: expect.any(Number) as unknown,
    });
    expect(
      db.get('SELECT card_revision, card_synced_revision, thread_id, thread_pending FROM forecast_questions'),
    ).toEqual({
      card_revision: 1,
      card_synced_revision: 0,
      thread_id: 'thread',
      thread_pending: 0,
    });
    db.close();
  });

  it('rolls back failed transactions and supports nesting', () => {
    const { db } = testEnv();
    expect(() =>
      db.tx(() => {
        db.run("INSERT INTO runtime_state (key, value) VALUES ('a', '1')");
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.get("SELECT * FROM runtime_state WHERE key = 'a'")).toBeUndefined();
    db.tx(() => {
      db.run("INSERT INTO runtime_state (key, value) VALUES ('b', '1')");
      try {
        db.tx(() => {
          db.run("INSERT INTO runtime_state (key, value) VALUES ('c', '1')");
          throw new Error('inner');
        });
      } catch {
        /* inner rolled back only */
      }
    });
    expect(db.all('SELECT key FROM runtime_state ORDER BY key')).toEqual([{ key: 'b' }]);
  });
  it('rehearses a pre-upgrade snapshot with representative data and preserves the original file', () => {
    const db = new Database(':memory:');
    const migrations = readMigrations();
    db.migrate(migrations.filter((m) => m.version <= 17));
    db.exec(`INSERT INTO publication_drafts (guild_id, source_kind, body, targets, created_at, updated_at)
        VALUES ('g1', 'manual', 'Draft text', '[]', 100, 100);
      INSERT INTO forecast_questions (guild_id, title, criteria, close_at, created_by, created_at)
        VALUES ('g1', 'Question?', 'Criteria', 100, 'staff', 10);
      INSERT INTO ein_items (guild_id, source_name, dedup_key, title, title_norm, url, created_at, updated_at)
        VALUES ('g1', 'Fixture', 'key', 'Research finding', 'research finding', 'https://example.com/item', 10, 10);`);
    const file = join(tmp, 'restore-drill.db');
    db.backupTo(file);
    db.close();
    const original = readFileSync(file);
    expect(rehearseRestore(file)).toEqual({
      sourceVersion: 17,
      applied: migrations.filter((m) => m.version > 17).map((m) => m.version),
      counts: {
        publication_drafts: 1,
        forecast_questions: 1,
        ein_items: 1,
        horizon_entries: 0,
        horizon_revisions: 0,
        horizon_ballots: 0,
        horizon_assessments: 0,
        annual_forecasts: 0,
        annual_resolutions: 0,
      },
    });
    expect(readFileSync(file)).toEqual(original);
  });

  it('accepts the migration 036 that production really ran, and names any it does not know', () => {
    const upTo37 = readMigrations().filter((m) => m.version < 38);
    const snapshot = (name: string) => {
      const file = join(tmp, `history-${name}.db`);
      const db = new Database(':memory:');
      db.migrate(upTo37.map((m) => (m.version === 36 ? { version: 36, name, sql: 'SELECT 1' } : m)));
      db.backupTo(file);
      db.close();
      return file;
    };
    expect(rehearseRestore(snapshot('036_welcome_question_rotation.sql'))).toMatchObject({
      sourceVersion: 37,
      applied: readMigrations()
        .filter((m) => m.version > 37)
        .map((m) => m.version),
    });
    expect(() => rehearseRestore(snapshot('036_something_else.sql'))).toThrow(
      'migration 36 is recorded as "036_something_else.sql"',
    );
  });

  it('rolls back a failed deferred commit and leaves the connection usable', () => {
    const { db } = testEnv();
    db.exec(`CREATE TABLE tx_parents (id INTEGER PRIMARY KEY);
      CREATE TABLE tx_children (parent INTEGER REFERENCES tx_parents(id) DEFERRABLE INITIALLY DEFERRED);`);
    expect(() => db.tx(() => db.run('INSERT INTO tx_children VALUES (123)'))).toThrow(
      'FOREIGN KEY constraint failed',
    );
    expect(db.raw.isTransaction).toBe(false);
    expect(db.all('SELECT * FROM tx_children')).toEqual([]);
    db.tx(() => {
      db.run('INSERT INTO tx_parents VALUES (123)');
      db.tx(() => db.run('INSERT INTO tx_children VALUES (123)'));
    });
    expect(db.all('SELECT * FROM tx_children')).toEqual([{ parent: 123 }]);
  });

  it('treats hostile input as data (parameterised queries, FTS quoting)', () => {
    const { db } = testEnv();
    const store = new ResourceStore(db);
    store.set("g'; DROP TABLE managed_resources; --", 'k', 'role', '1');
    expect(store.id("g'; DROP TABLE managed_resources; --", 'k')).toBe('1');
    db.run(
      "INSERT INTO ein_items (guild_id, source_name, dedup_key, title, title_norm, url, status, summary, created_at, updated_at) VALUES ('g', 's', 'k', 'Quantum error correction milestone', 'x', 'https://x', 'published', 'logical qubits', 1, 1)",
    );
    const repo = new ResearchRepository(db);
    expect(repo.search('g', 'quantum')).toHaveLength(1);
    expect(repo.search('g', 'qubits" OR NOT*')).toHaveLength(1); // FTS operators neutralised
    expect(repo.search('g', '"); DROP TABLE ein_items; --')).toEqual([]);
  });
  it('writes consistent backups and round-trips layouts', async () => {
    const { db, settings } = testEnv();
    const store = new ResourceStore(db);
    store.set('123456789012345678', 'role:verified', 'role', '111111111111111111');
    store.set('123456789012345678', 'channel:general', 'text', '222222222222222222');
    settings.update('123456789012345678', (s) => (s.preset = 'full'));
    const file = backupDatabase(db, join(tmp, 'backups'));
    expect(readdirSync(join(tmp, 'backups'))).toContain(file.split('/').pop());
    const layout = JSON.parse(JSON.stringify(exportLayout('123456789012345678', store, settings))) as unknown;
    const fresh = testEnv();
    const freshStore = new ResourceStore(fresh.db);
    const res = await importLayout(
      layout,
      '123456789012345678',
      freshStore,
      new GuildSettingsStore(fresh.db, fresh.cfg),
      (_k, id) => Promise.resolve(id.startsWith('1')),
    );
    expect(res).toEqual({ restored: 1, missing: 1 });
    await expect(
      importLayout(layout, '999999999999999999', freshStore, fresh.settings, () => Promise.resolve(true)),
    ).rejects.toThrow(/different server/);
  });
  it('retention deletes expired member data', () => {
    const { db, cfg } = testEnv();
    const old = Date.now() - 400 * 864e5;
    db.run('INSERT INTO join_events VALUES (?, ?, ?, ?)', ['g', 'u', 0, old]);
    db.run(
      'INSERT INTO si_history (guild_id, user_id, channel_id, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['g', 'u', 'c', 'user', 'hi', old],
    );
    db.run('INSERT INTO join_events VALUES (?, ?, ?, ?)', ['g', 'v', 0, Date.now()]);
    const removed = runRetention(db, cfg);
    expect(removed.join_events).toBe(1);
    expect(removed.si_history).toBe(1);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM join_events')!.n).toBe(1);
  });
});
