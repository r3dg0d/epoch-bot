import { RADAR_SOURCES } from '../radar/registry.js';
import { existsSync, readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { appConfigSchema, type AppConfig } from './schema.js';

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep-merge `b` into `a` (b wins). Arrays are replaced, not concatenated. */
export function deepMerge(a: Json, b: Json): Json {
  const out: Json = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined) continue;
    const prev = out[k];
    out[k] = isObject(prev) && isObject(v) ? deepMerge(prev, v) : v;
  }
  return out;
}

function setPath(target: Json, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur = target;
  for (const p of parts.slice(0, -1)) {
    if (!isObject(cur[p])) cur[p] = {};
    cur = cur[p] as Json;
  }
  cur[parts.at(-1)!] = value;
}

/** Environment variable → config path. Empty strings are treated as unset. */
const ENV_MAP: Record<string, string> = {
  DISCORD_TOKEN: 'discord.token',
  DISCORD_CLIENT_ID: 'discord.clientId',
  DISCORD_GUILD_ID: 'discord.guildId',
  DATABASE_PATH: 'database.path',
  LOG_LEVEL: 'logLevel',
  TIMEZONE: 'timezone',
  SERVER_NAME: 'branding.serverName',
  SERVER_DESCRIPTION: 'branding.description',
  SETUP_PRESET: 'setup.preset',
  VERIFICATION_ENABLED: 'verification.enabled',
  MIN_ACCOUNT_AGE_DAYS: 'verification.minAccountAgeDays',
  VERIFICATION_MAX_ATTEMPTS: 'verification.maxAttempts',
  VERIFICATION_MANUAL_REVIEW: 'verification.manualReview',
  SI_ENABLED: 'si.enabled',
  SI_PROVIDER: 'si.provider',
  SI_API_KEY: 'si.apiKey',
  SI_MODEL: 'si.model',
  SI_BASE_URL: 'si.baseUrl',
  SI_ALLOW_PRIVATE_ENDPOINT: 'si.allowPrivateEndpoint',
  SI_DAILY_BUDGET_USD: 'si.dailyBudgetUsd',
  SI_WEB_SEARCH: 'si.webSearch.provider',
  BRAVE_SEARCH_API_KEY: 'si.webSearch.braveApiKey',
  SEARXNG_URL: 'si.webSearch.searxngUrl',
  SEARXNG_ALLOW_PRIVATE: 'si.webSearch.searxngAllowPrivate',
  XEARCH_COMMAND: 'xearch.command',
  XEARCH_ASSISTANT: 'xearch.assistant',
  XEARCH_MONITORING: 'xearch.monitoring',
  XEARCH_FORECAST_CHECKS: 'xearch.forecastChecks',
  SI_MONTHLY_BUDGET_USD: 'si.monthlyBudgetUsd',
  RADAR_ENABLED: 'radar.enabled',
  RESEARCH_ENABLED: 'research.enabled',
  INTELLIGENCE_ENABLED: 'intelligence.enabled',
  INTELLIGENCE_CONTACT_EMAIL: 'intelligence.contactEmail',
  NCBI_API_KEY: 'intelligence.apiKeys.ncbi',
  NASA_API_KEY: 'intelligence.apiKeys.nasa',
  SEMANTIC_SCHOLAR_API_KEY: 'intelligence.apiKeys.semanticScholar',
  GITHUB_TOKEN: 'intelligence.apiKeys.github',
  BACKUP_DIR: 'backups.dir',
};

export function envToConfig(env: NodeJS.ProcessEnv): Json {
  const out: Json = {};
  for (const [name, path] of Object.entries(ENV_MAP)) {
    const v = env[name];
    if (v !== undefined && v.trim() !== '') setPath(out, path, v.trim());
  }
  return out;
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

export interface LoadOptions {
  env?: NodeJS.ProcessEnv;
  /** Explicit YAML path; falls back to CONFIG_PATH, then ./config.yaml if present. */
  yamlPath?: string;
  /** Raw YAML text (tests). */
  yamlText?: string;
}

export function loadConfig(opts: LoadOptions = {}): AppConfig {
  const env = opts.env ?? process.env;
  let fileCfg: Json = {};
  const yamlText =
    opts.yamlText ??
    (() => {
      const p =
        opts.yamlPath ?? env.CONFIG_PATH ?? (existsSync('./config.yaml') ? './config.yaml' : undefined);
      return p ? readFileSync(p, 'utf8') : undefined;
    })();
  if (yamlText) {
    const parsed: unknown = parseYaml(yamlText);
    if (parsed !== null && parsed !== undefined && !isObject(parsed)) {
      throw new ConfigError(['config YAML must be a mapping at the top level']);
    }
    fileCfg = (parsed as Json | null) ?? {};
  }
  const merged = deepMerge(deepMerge({ discord: {} }, fileCfg), envToConfig(env));
  const result = appConfigSchema.safeParse(merged);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`));
  }
  const cfg = result.data;
  const problems: string[] = [];
  const approvedRadarSources = new Set(RADAR_SOURCES.map((source) => source.id));
  for (const id of cfg.radar.sources ?? [])
    if (!approvedRadarSources.has(id)) problems.push(`radar.sources: unknown source "${id}"`);
  if (
    cfg.si.enabled &&
    !['ollama', 'llamacpp', 'openai-compatible'].includes(cfg.si.provider) &&
    !cfg.si.apiKey
  ) {
    problems.push(`si.apiKey (SI_API_KEY) is required for provider "${cfg.si.provider}"`);
  }
  if (
    cfg.si.enabled &&
    ['ollama', 'llamacpp', 'openai-compatible'].includes(cfg.si.provider) &&
    !cfg.si.baseUrl
  ) {
    problems.push(`si.baseUrl (SI_BASE_URL) is required for provider "${cfg.si.provider}"`);
  }
  if (cfg.si.enabled && !cfg.si.model) problems.push('si.model (SI_MODEL) is required when SI is enabled');
  // Spend safety: EPOCH's budget ledger prices calls with si.pricing. With OpenRouter and no pricing,
  // a paid model would be billed by OpenRouter while EPOCH believed it cost $0, so only `:free`
  // models are accepted until pricing is configured.
  if (
    cfg.si.enabled &&
    cfg.si.provider === 'openrouter' &&
    cfg.si.pricing.inputPerMTokUsd === 0 &&
    cfg.si.pricing.outputPerMTokUsd === 0
  ) {
    const paid = [cfg.si.model, ...cfg.si.fallbackModels, ...Object.values(cfg.si.models)].filter(
      (m): m is string => !!m && !m.endsWith(':free'),
    );
    if (paid.length)
      problems.push(
        `si.pricing is not set, so OpenRouter models must be free (":free"); got ${paid.join(', ')}. Set si.pricing to use paid models with budget enforcement.`,
      );
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: cfg.timezone });
  } catch {
    problems.push(`timezone "${cfg.timezone}" is not a valid IANA time zone`);
  }
  if (problems.length) throw new ConfigError(problems);
  return cfg;
}

/** Fails fast with a readable error when the bot is about to log in. */
export function requireRuntimeCredentials(cfg: AppConfig): { token: string; clientId: string } {
  const issues: string[] = [];
  if (!cfg.discord.token) issues.push('DISCORD_TOKEN is not set');
  if (!cfg.discord.clientId) issues.push('DISCORD_CLIENT_ID is not set');
  if (issues.length) throw new ConfigError(issues);
  return { token: cfg.discord.token!, clientId: cfg.discord.clientId! };
}

/** A copy of the config that is safe to print or log. */
export function redactConfig(cfg: AppConfig): unknown {
  const clone = structuredClone(cfg) as unknown as Json;
  const mask = (path: string) => {
    const parts = path.split('.');
    let cur: Json | undefined = clone;
    for (const p of parts.slice(0, -1)) cur = isObject(cur?.[p]) ? cur[p] : undefined;
    const last = parts.at(-1)!;
    if (cur && typeof cur[last] === 'string' && cur[last] !== '') cur[last] = '[redacted]';
  };
  [
    'discord.token',
    'si.apiKey',
    'si.webSearch.braveApiKey',
    'intelligence.apiKeys.ncbi',
    'intelligence.apiKeys.nasa',
    'intelligence.apiKeys.semanticScholar',
    'intelligence.apiKeys.github',
  ].forEach(mask);
  return clone;
}

export const snowflake = z.string().regex(/^\d{17,20}$/);
