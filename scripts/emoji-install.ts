/**
 * Operator CLI for the emoji collection (REST only; uses the same planner, uploader and registry as
 * /emoji). Prints the plan and changes nothing unless --yes is given.
 *
 *   epoch-emoji-install --guild <id> [--preset essential|standard|complete | --names a,b] [--yes]
 *   epoch-emoji-install --target bot --names a,b [--yes]     (EPOCH application emojis)
 *
 * Run it as the service user so it shares EPOCH's database (DATABASE_PATH); credentials come from the
 * environment (DISCORD_TOKEN, DISCORD_CLIENT_ID) exactly like the bot.
 */
import { REST, Routes } from 'discord.js';
import { loadConfig, requireRuntimeCredentials } from '../src/configuration/load.js';
import { openDatabase } from '../src/database/db.js';
import { COLLECTION } from '../src/emojis/catalog/index.js';
import { EmojiAssets, findAssetsDir } from '../src/emojis/generator.js';
import { recommend, type PresetName } from '../src/emojis/presets.js';
import { EmojiRegistry } from '../src/emojis/registry.js';
import { executeEmojiPlan, planEmojis, reconcile, type EmojiGateway } from '../src/emojis/uploader.js';
import { RestAppEmojiGateway, RestGuildEmojiGateway } from '../src/discord/emojiGateway.js';

const argv = process.argv.slice(2);
const arg = (k: string) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const target = arg('target') === 'bot' ? 'bot' : 'server';
const guildId = arg('guild');
if (target === 'server' && (!guildId || !/^\d{17,20}$/.test(guildId))) {
  console.error('usage: epoch-emoji-install --guild <id> [--preset …|--names a,b] [--yes]');
  process.exit(2);
}
const cfg = loadConfig();
const { token, clientId } = requireRuntimeCredentials(cfg);
const rest = new REST().setToken(token);
const db = openDatabase(cfg.database.path);
const registry = new EmojiRegistry(db);
const assets = EmojiAssets.load(findAssetsDir());
const gw: EmojiGateway =
  target === 'bot'
    ? new RestAppEmojiGateway(rest, clientId, clientId)
    : new RestGuildEmojiGateway(rest, guildId!, clientId);

const guild =
  target === 'bot'
    ? { name: 'EPOCH application emojis', premium_tier: 0 }
    : ((await rest.get(Routes.guild(guildId!))) as { name: string; premium_tier: number });
const rec = await reconcile(gw, registry);
const remote = await gw.list();
const slots = await gw.slots();
const free = {
  static: Math.max(0, slots.static - remote.filter((r) => !r.animated).length),
  animated: Math.max(0, slots.animated - remote.filter((r) => r.animated).length),
};
const recommendation = recommend(free, new Set(registry.installed(gw.scope).keys()));
const names = arg('names')
  ?.split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const preset = (arg('preset') as PresetName | undefined) ?? (names ? undefined : recommendation.preset);
const plan = await planEmojis(gw, registry, assets, COLLECTION, {
  mode: 'install',
  ...(names ? { names } : { preset: preset! }),
});

console.log(
  `Target: ${guild.name} (${gw.scope})${target === 'server' ? ` · boost tier ${guild.premium_tier}` : ''}`,
);
console.log(
  `Existing emojis: ${remote.length} (${remote.filter((r) => r.animated).length} animated) · reconciled: ${rec.missing.length} missing, ${rec.recovered.length} recovered`,
);
console.log(
  `Capacity: static ${plan.capacity.used.static}/${plan.capacity.total.static} (${plan.capacity.free.static} free) · animated ${plan.capacity.used.animated}/${plan.capacity.total.animated} (${plan.capacity.free.animated} free)`,
);
console.log(
  `Recommendation: ${recommendation.preset}${recommendation.fits ? '' : ' (prioritised to capacity)'} — ${recommendation.reason}`,
);
console.log(
  `Plan (${preset ?? 'names'}): ${plan.steps.length} step(s), ${plan.upToDate.length} already current`,
);
if (plan.blockers.length) console.log(`BLOCKERS:\n  ${plan.blockers.join('\n  ')}`);
const st = plan.steps.filter((s) => !s.animated).map((s) => s.name);
const an = plan.steps.filter((s) => s.animated).map((s) => s.name);
console.log(`  static (${st.length}): ${st.join(' ')}`);
console.log(`  animated (${an.length}): ${an.join(' ')}`);
const bySkip = new Map<string, string[]>();
for (const s of plan.skipped) bySkip.set(s.reason, [...(bySkip.get(s.reason) ?? []), s.name]);
for (const [k, v] of bySkip) console.log(`  skipped/${k} (${v.length}): ${v.join(' ')}`);

if (!argv.includes('--yes') || plan.blockers.length || !plan.steps.length) {
  console.log(argv.includes('--yes') ? 'Nothing executed.' : 'Dry run — pass --yes to upload.');
  process.exit(plan.blockers.length ? 1 : 0);
}
const t0 = Date.now();
const report = await executeEmojiPlan(gw, registry, assets, plan, {
  actorId: null,
  action: 'install',
  reason: 'EPOCH emoji installation (operator CLI, approved by the server owner)',
  onProgress: (done, total, last) => {
    process.stdout.write(`  [${done}/${total}] ${last.kind} :${last.name}:\n`);
  },
});
db.run('INSERT INTO audit_log (guild_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)', [
  target === 'server' ? guildId! : 'app',
  null,
  'emoji.install.cli',
  JSON.stringify({
    runId: report.runId,
    status: report.status,
    done: report.done.length,
    failed: report.failed.length,
  }),
  Date.now(),
]);
console.log(
  `Run #${report.runId}: ${report.status} · ${report.done.length} done · ${report.failed.length} failed · ${report.notAttempted.length} not attempted · ${Math.round((Date.now() - t0) / 1000)} s`,
);
for (const f of report.failed) console.log(`  FAILED :${f.step.name}: ${f.error}`);
db.close();
