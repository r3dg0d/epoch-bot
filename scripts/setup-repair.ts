/**
 * Operator CLI equivalent of `/setup repair`: plans from live state and prints it; applies only with --yes.
 *   epoch-setup-repair --guild <id> [--yes]
 * Uses the same provisioning engine and database as the bot (run as the service user).
 */
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { GuildSettingsStore } from '../src/configuration/guildSettings.js';
import { loadConfig, requireRuntimeCredentials } from '../src/configuration/load.js';
import { openDatabase } from '../src/database/db.js';
import { DiscordGuildGateway } from '../src/discord/guildGateway.js';
import { summarizePlan } from '../src/provisioning/planner.js';
import { ProvisioningService } from '../src/provisioning/service.js';
import { createLogger } from '../src/services/logger.js';
import { DEFAULT_RULES } from '../src/templates/content.js';
import { buildProvisionedMessage } from '../src/templates/messages.js';

const argv = process.argv.slice(2);
const gi = argv.indexOf('--guild');
const guildId = gi >= 0 ? argv[gi + 1] : undefined;
if (!guildId || !/^\d{17,20}$/.test(guildId)) {
  console.error('usage: epoch-setup-repair --guild <id> [--yes]');
  process.exit(2);
}
const cfg = loadConfig();
const { token } = requireRuntimeCredentials(cfg);
const log = createLogger(process.env.LOG_LEVEL ?? 'warn');
const db = openDatabase(cfg.database.path);
const settings = new GuildSettingsStore(db, cfg);
const provisioning = new ProvisioningService(
  db,
  cfg,
  settings,
  log,
  buildProvisionedMessage(cfg, (g) => settings.get(g).rules ?? DEFAULT_RULES),
);
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(token);
await new Promise<void>((r) => (client.isReady() ? r() : client.once(Events.ClientReady, () => r())));
try {
  const guild = await client.guilds.fetch(guildId);
  const gw = new DiscordGuildGateway(guild);
  const { plan } = await provisioning.prepare(gw, { mode: 'repair' });
  console.log(`Repair plan for ${guild.name}: ${plan.steps.length} step(s)`);
  console.log(`  ${JSON.stringify(summarizePlan(plan))}`);
  for (const s of plan.steps)
    console.log(`  • ${s.description}${s.changes ? ` (${s.changes.join(', ')})` : ''}`);
  for (const b of plan.blockers) console.log(`  BLOCKER: ${b}`);
  for (const w of new Set(plan.warnings)) console.log(`  warning: ${w}`);
  if (argv.includes('--yes') && plan.steps.length && !plan.blockers.length) {
    const res = await provisioning.converge(gw, 'operator-cli', { mode: 'repair' });
    console.log(
      `Applied: ${res.report?.status} · ${res.report?.completed.length ?? 0} step(s)${res.report?.failed ? ` · FAILED ${res.report.failed.step}: ${res.report.failed.error}` : ''} · remaining drift ${res.remaining.steps.length}`,
    );
    for (const s of res.remaining.steps) console.log(`  remaining • ${s.description}`);
  } else if (!argv.includes('--yes')) console.log('Dry run — pass --yes to apply.');
} finally {
  await client.destroy();
  db.close();
}
