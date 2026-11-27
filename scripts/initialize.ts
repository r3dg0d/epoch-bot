/**
 * Operator CLI equivalent of `/initialize`: discovers the live server, writes a full Markdown preview,
 * and (with --yes) publishes, posting the completion report to #bot-status.
 *   epoch-initialize --guild <id> [--mode all|refresh|repair|emojis] [--preview <file.md>] [--yes]
 * Runs as the service user so it shares EPOCH's database.
 */
import { writeFileSync } from 'node:fs';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { implementedCommands } from '../src/commands/index.js';
import { GuildSettingsStore } from '../src/configuration/guildSettings.js';
import { loadConfig, requireRuntimeCredentials } from '../src/configuration/load.js';
import { openDatabase } from '../src/database/db.js';
import { syncAppEmojis, syncGuildEmojis } from '../src/discord/emojiSync.js';
import { DiscordInitGateway } from '../src/discord/initGateway.js';
import { EmojiRegistry } from '../src/emojis/registry.js';
import { emoji } from '../src/emojis/semantic.js';
import type { AppContext } from '../src/context.js';
import { previewMarkdown, reportEmbed } from '../src/initialization/commands.js';
import { InitializationService, type PlanMode } from '../src/initialization/service.js';
import { ResourceStore } from '../src/provisioning/store.js';

const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const guildId = arg('guild');
const mode = (arg('mode') ?? 'all') as PlanMode;
if (!guildId || !/^\d{17,20}$/.test(guildId) || !['all', 'refresh', 'repair', 'emojis'].includes(mode)) {
  console.error(
    'usage: epoch-initialize --guild <id> [--mode all|refresh|repair|emojis] [--preview file.md] [--yes]',
  );
  process.exit(2);
}
const cfg = loadConfig();
const { token } = requireRuntimeCredentials(cfg);
const db = openDatabase(cfg.database.path);
new EmojiRegistry(db).hydrate();
const settings = new GuildSettingsStore(db, cfg);
const store = new ResourceStore(db);
const svc = new InitializationService(db, cfg, settings, store, emoji, null, implementedCommands);
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildExpressions] });
await client.login(token);
await new Promise<void>((r) => (client.isReady() ? r() : client.once(Events.ClientReady, () => r())));
try {
  const guild = await client.guilds.fetch(guildId);
  await syncAppEmojis(client as Client<true>);
  await syncGuildEmojis(guild);
  const gw = new DiscordInitGateway(guild);
  const plan = await svc.plan(gw, mode);
  const c = { create: 0, update: 0, adopt: 0, unchanged: 0, pin: 0 };
  for (const i of plan.items) {
    c[i.action]++;
    if (i.pin) c.pin++;
  }
  const missing = [...new Set(plan.items.flatMap((i) => i.missingConcepts))];
  console.log(`Server: ${guild.name}`);
  console.log(
    `Channels discovered: ${plan.discovery.channels.filter((x) => x.type !== 'category').length} · messages planned: ${plan.items.length} · custom emojis available: ${plan.emojisAvailable}`,
  );
  console.log(
    `Create ${c.create} · update ${c.update} · take over ${c.adopt} · unchanged ${c.unchanged} · pin ${c.pin}`,
  );
  console.log(
    `Emojis selected: ${new Set(plan.items.flatMap((i) => i.emojiIds)).size} distinct · concepts using text fallback: ${missing.join(', ') || 'none'}`,
  );
  console.log(
    `Blocked (permissions): ${plan.blocked.map((b) => `#${b.channel.name} (${b.missing.join(', ')})`).join(', ') || 'none'}`,
  );
  console.log(
    `Invalid: ${
      plan.items
        .filter((i) => i.errors.length)
        .map((i) => `${i.template.key}: ${i.errors.join('; ')}`)
        .join(' | ') || 'none'
    }`,
  );
  console.log(`Skipped: ${plan.skipped.map((s) => `#${s.channel.name} (${s.reason})`).join(', ') || 'none'}`);
  console.log(`Templates without a channel here: ${plan.unplaced.join(', ') || 'none'}`);
  const out = arg('preview');
  if (out) {
    writeFileSync(out, previewMarkdown(plan));
    console.log(`Preview written to ${out}`);
  }
  if (argv.includes('--yes')) {
    const report = await svc.execute(gw, plan, null, (d, t) => {
      if (d % 10 === 0 || d === t) console.log(`  ${d}/${t}`);
    });
    console.log(
      `Run #${report.runId}: ${report.created} created · ${report.updated} updated · ${report.adopted} taken over · ${report.unchanged} unchanged · ${report.pinned} pinned · ${report.componentsConfigured} components · ${report.emojisIntegrated} emojis · ${report.failed.length} failed · ${(report.durationMs / 1000).toFixed(1)} s`,
    );
    for (const f of report.failed) console.log(`  FAILED ${f.key}: ${f.error}`);
    // Administrative completion report (same embed /initialize posts).
    const statusId = store.channelId(guildId, 'bot-status');
    if (statusId) {
      const ch = await guild.channels.fetch(statusId);
      if (ch?.isSendable())
        await ch.send({
          embeds: [reportEmbed({ cfg } as AppContext, guildId, plan, report)],
          allowedMentions: { parse: [] },
        });
    }
  } else console.log('Dry run — pass --yes to publish.');
} finally {
  await client.destroy();
  db.close();
}
