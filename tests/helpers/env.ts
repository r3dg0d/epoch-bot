import { loadConfig } from '../../src/configuration/load.js';
import { GuildSettingsStore } from '../../src/configuration/guildSettings.js';
import type { AppConfig } from '../../src/configuration/schema.js';
import { openDatabase, type Database } from '../../src/database/db.js';
import { nullLogger } from '../../src/services/logger.js';

export function testConfig(overrides: Record<string, string> = {}, yaml = '{}'): AppConfig {
  return loadConfig({ env: { ...overrides }, yamlText: yaml });
}

export function testEnv(overrides: Record<string, string> = {}, yaml = '{}') {
  const cfg = testConfig(overrides, yaml);
  const db: Database = openDatabase(':memory:');
  const settings = new GuildSettingsStore(db, cfg);
  return { cfg, db, settings, log: nullLogger };
}
