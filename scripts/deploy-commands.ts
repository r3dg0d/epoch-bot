/**
 * Register slash commands without starting the bot.
 *   node dist/scripts/deploy-commands.js            → global (propagates to every server)
 *   DISCORD_GUILD_ID=… node dist/scripts/…          → one server (instant; for development)
 *   node dist/scripts/deploy-commands.js --print    → print the payload, no network
 */
import { REST, Routes } from 'discord.js';
import { commandPayload } from '../src/commands/index.js';
import { loadConfig, requireRuntimeCredentials } from '../src/configuration/load.js';

const body = commandPayload();
if (process.argv.includes('--print')) {
  console.log(JSON.stringify(body, null, 2));
  console.error(`${body.length} commands`);
  process.exit(0);
}
const cfg = loadConfig();
const { token, clientId } = requireRuntimeCredentials(cfg);
const rest = new REST().setToken(token);
const route = cfg.discord.guildId
  ? Routes.applicationGuildCommands(clientId, cfg.discord.guildId)
  : Routes.applicationCommands(clientId);
await rest.put(route, { body });
console.log(
  `Registered ${body.length} commands ${cfg.discord.guildId ? `in guild ${cfg.discord.guildId}` : 'globally'}.`,
);
