/**
 * epoch-admin — operator CLI for the running deployment. Uses the bot's own services, database and
 * configuration, so every action is the same code path as the slash commands and is written to the
 * audit log. Read-only unless --yes is given.
 *
 *   epoch-admin status                        health, schema, heartbeat, announcement, drift summary
 *   epoch-admin repair [--yes]                full provisioning repair (plan only without --yes)
 *   epoch-admin init <channel-key...> [--yes] update EPOCH's managed messages in those channels
 *   epoch-admin announcement refresh [--yes]  re-render the community-expansion announcement in place
 *   epoch-admin backup                        write a consistent database backup now
 *   epoch-admin invite <source...> [--yes]    permanent tracked invite per recruitment source (→ #welcome)
 *
 * Guild: --guild <id>, or the only guild EPOCH is in. On NixOS run it through the `epoch-admin` wrapper,
 * which starts it as the service user with the service's environment.
 */
import { readFileSync } from 'node:fs';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { CommunityHub } from '../src/community/hub.js';
import { implementedCommands } from '../src/commands/index.js';
import { GuildSettingsStore } from '../src/configuration/guildSettings.js';
import { loadConfig, requireRuntimeCredentials } from '../src/configuration/load.js';
import { openDatabase, readMigrations } from '../src/database/db.js';
import { syncAppEmojis, syncGuildEmojis } from '../src/discord/emojiSync.js';
import { DiscordGuildGateway } from '../src/discord/guildGateway.js';
import { DiscordInitGateway } from '../src/discord/initGateway.js';
import { EmojiRegistry } from '../src/emojis/registry.js';
import { emoji } from '../src/emojis/semantic.js';
import { ExpressionRegistry } from '../src/expressions/deploy.js';
import { InitializationService } from '../src/initialization/service.js';
import { summarizePlan } from '../src/provisioning/planner.js';
import { ProvisioningService } from '../src/provisioning/service.js';
import { backupDatabase } from '../src/services/backup.js';
import { createLogger } from '../src/services/logger.js';
import { KeyedMutex } from '../src/services/retry.js';
import { DEFAULT_RULES } from '../src/templates/content.js';
import { buildProvisionedMessage } from '../src/templates/messages.js';

const argv = process.argv.slice(2);
const flag = (f: string) => argv.includes(f);
const opt = (f: string) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : undefined;
};
const positional = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--guild');
const [cmd, ...rest] = positional;
const YES = flag('--yes');
const ACTOR = 'epoch-admin';

const USAGE = `usage: epoch-admin <status | repair [--yes] | init <channel-key...> [--yes] | announcement refresh [--yes] | invite <source...> [--yes] | backup> [--guild <id>]`;
if (!cmd || flag('--help')) {
  console.log(USAGE);
  process.exit(cmd ? 0 : 2);
}

const cfg = loadConfig();
const log = createLogger(process.env.LOG_LEVEL ?? 'warn');
const db = openDatabase(cfg.database.path, false);
const audit = (guildId: string, action: string, detail: Record<string, unknown>) =>
  db.run('INSERT INTO audit_log (guild_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)', [
    guildId,
    null,
    action,
    JSON.stringify({ via: ACTOR, ...detail }),
    Date.now(),
  ]);

if (cmd === 'backup') {
  console.log(backupDatabase(db, cfg.backups.dir));
  db.close();
  process.exit(0);
}

const { token } = requireRuntimeCredentials(cfg);
const settings = new GuildSettingsStore(db, cfg);
new EmojiRegistry(db).hydrate();
let init: InitializationService | null = null;
const provisioning = new ProvisioningService(
  db,
  cfg,
  settings,
  log,
  buildProvisionedMessage(
    cfg,
    (g) => settings.get(g).rules ?? DEFAULT_RULES,
    () => (k, g) => init!.renderProvisioned(k, g),
  ),
);
init = new InitializationService(db, cfg, settings, provisioning.store, emoji, null, implementedCommands);
const expressions = new ExpressionRegistry(db);
init.stickerId = (g, s) => expressions.discordId(g, 'sticker', s);

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildExpressions],
  allowedMentions: { parse: [] },
});
await client.login(token);
const ready = await new Promise<Client<true>>((r) =>
  client.isReady() ? r(client) : client.once(Events.ClientReady, (c) => r(c)),
);
let code = 0;
try {
  const guildId =
    opt('--guild') ?? (client.guilds.cache.size === 1 ? client.guilds.cache.firstKey() : undefined);
  if (!guildId) throw new Error('EPOCH is in several servers: pass --guild <id>.');
  const guild = await client.guilds.fetch(guildId);
  await syncAppEmojis(ready);
  await syncGuildEmojis(guild);
  const hub = new CommunityHub(db, cfg, settings, provisioning.store, client, log, new KeyedMutex());
  hub.seed(guildId);
  const gw = new DiscordGuildGateway(guild);

  switch (cmd) {
    case 'status': {
      const applied = db.all<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version');
      const latest = readMigrations().at(-1)?.version;
      console.log(`guild        ${guild.name} (${guild.id}) · ${guild.memberCount} members`);
      console.log(`schema       v${applied.at(-1)?.version ?? 0} (latest ${latest})`);
      const hbFile = process.env.HEARTBEAT_FILE;
      if (hbFile) {
        try {
          const hb = JSON.parse(readFileSync(hbFile, 'utf8')) as { ts: number; ws: number; pingMs: number };
          console.log(
            `heartbeat    ${Math.round((Date.now() - hb.ts) / 1000)}s ago · gateway ${hb.ws === 0 ? 'ready' : `status ${hb.ws}`} · ping ${hb.pingMs} ms`,
          );
        } catch {
          console.log('heartbeat    none yet');
        }
      }
      const a = hub.activeAnnouncement(guildId);
      console.log(
        `announcement ${a ? `https://discord.com/channels/${guildId}/${a.channel_id}/${a.message_id} (registry v${a.registry_version}, current v${hub.socials.version(guildId)})` : 'not published'}`,
      );
      console.log(
        `bluesky      ${JSON.stringify(hub.blueskyState(guildId))} · ${hub.bluesky.list(guildId).length} draft(s) waiting`,
      );
      const { plan } = await provisioning.prepare(gw, { mode: 'repair' });
      console.log(
        `drift        ${plan.steps.length} step(s)${plan.steps.length ? ' — run `epoch-admin repair`' : ''}`,
      );
      break;
    }
    case 'repair': {
      const { plan, desired } = await provisioning.prepare(gw, { mode: 'repair' });
      console.log(summarizePlan(plan));
      if (!plan.steps.length || !YES) {
        if (plan.steps.length) console.log('\nPlan only. Re-run with --yes to apply.');
        break;
      }
      if (plan.blockers.length) throw new Error('Blockers present; not applying.');
      const report = await provisioning.apply(gw, plan, desired, ACTOR);
      const { plan: after } = await provisioning.prepare(gw, { mode: 'repair' });
      audit(guildId, 'setup.repair', { steps: plan.steps.length, status: report.status });
      console.log(
        `\n${report.status} · ${JSON.stringify(report.counts)} · remaining drift ${after.steps.length}`,
      );
      if (report.status !== 'completed') code = 1;
      break;
    }
    case 'init': {
      if (!rest.length)
        throw new Error('Name one or more channel keys, e.g. `epoch-admin init bump server-guide`.');
      const igw = new DiscordInitGateway(guild);
      for (const key of rest) {
        const chId = provisioning.store.channelId(guildId, key);
        if (!chId) {
          console.log(`${key}: no managed channel`);
          continue;
        }
        const p = await init.plan(igw, 'channel', { channelId: chId });
        if (!YES) {
          console.log(
            `${key}: ${p.items.map((x) => `${x.template.key} → ${x.action}`).join(', ') || 'nothing to do'}`,
          );
          continue;
        }
        const r = await init.execute(igw, p, ACTOR);
        console.log(
          `${key}: created ${r.created} · updated ${r.updated} · unchanged ${r.unchanged}${r.failed.length ? ` · failed ${JSON.stringify(r.failed)}` : ''}`,
        );
      }
      if (!YES) console.log('\nPlan only. Re-run with --yes to apply.');
      break;
    }
    case 'announcement': {
      if (rest[0] !== 'refresh') throw new Error('usage: epoch-admin announcement refresh [--yes]');
      const a = hub.activeAnnouncement(guildId);
      if (!a) throw new Error('No announcement is published.');
      if (!YES) {
        console.log(
          `Would re-render message ${a.message_id} (registry v${a.registry_version} → v${hub.socials.version(guildId)}). Re-run with --yes.`,
        );
        break;
      }
      const r = await hub.refreshExpansion(guildId);
      audit(guildId, 'socials.refresh', { status: r.status });
      console.log(r.status);
      break;
    }
    case 'invite': {
      const sources = hub.recruitment.sources(guildId);
      const existing = hub.recruitment.invites(guildId);
      const welcome = provisioning.store.channelId(guildId, 'welcome');
      if (!welcome) throw new Error('No managed #welcome channel.');
      for (const source of rest) {
        if (!sources.some((s) => s.key === source)) {
          console.log(`${source}: unknown source (known: ${sources.map((s) => s.key).join(', ')})`);
          continue;
        }
        const have = existing.find((x) => x.source_key === source && x.status === 'active');
        if (have) {
          console.log(`${source}: already tracked → https://discord.gg/${have.code}`);
          continue;
        }
        if (!YES) {
          console.log(`${source}: would create a permanent invite to #welcome`);
          continue;
        }
        const inv = await hub.createSourceInvite(guild, source, welcome, ACTOR);
        audit(guildId, 'recruitment.create', { source, code: inv.code });
        console.log(`${source}: https://discord.gg/${inv.code}`);
      }
      if (!YES) console.log('\nPlan only. Re-run with --yes to create.');
      break;
    }
    default:
      console.error(USAGE);
      code = 2;
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  code = 1;
} finally {
  await client.destroy();
  db.close();
}
process.exit(code);
