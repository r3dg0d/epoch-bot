/**
 * Operator CLI for stickers and soundboard sounds (REST only; same planner, deployer and registry as
 * /sticker and /soundboard). Prints the plan and changes nothing unless --yes is given.
 *
 *   epoch-expression-install --guild <id> --kind sticker|sound [--preset essential|standard|complete | --names a,b] [--yes]
 *
 * Run it as the service user so it shares EPOCH's database; credentials come from the environment
 * (DISCORD_TOKEN, DISCORD_CLIENT_ID) exactly like the bot. Only generated catalogue assets can be
 * uploaded; assets EPOCH did not create are never modified.
 */
import { REST } from 'discord.js';
import { loadConfig, requireRuntimeCredentials } from '../src/configuration/load.js';
import { openDatabase } from '../src/database/db.js';
import { RestSoundboardGateway, RestStickerGateway } from '../src/discord/expressionGateway.js';
import { EmojiRegistry } from '../src/emojis/registry.js';
import {
  ExpressionCatalog,
  type ExpressionAsset,
  type ExpressionPreset,
} from '../src/expressions/catalog.js';
import {
  ExpressionRegistry,
  executeExpressionPlan,
  planExpressions,
  reconcileExpressions,
  type EmojiChoice,
} from '../src/expressions/deploy.js';

const argv = process.argv.slice(2);
const arg = (k: string) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : undefined);
const guildId = arg('guild');
const kind = arg('kind');
if (!guildId || !/^\d{17,20}$/.test(guildId) || (kind !== 'sticker' && kind !== 'sound')) {
  console.error(
    'usage: epoch-expression-install --guild <id> --kind sticker|sound [--preset …|--names a,b] [--yes]',
  );
  process.exit(2);
}
const cfg = loadConfig();
const { token, clientId } = requireRuntimeCredentials(cfg);
const rest = new REST().setToken(token);
const db = openDatabase(cfg.database.path);
const catalog = ExpressionCatalog.load();
catalog.sync(db);
const registry = new ExpressionRegistry(db);
const gw =
  kind === 'sticker'
    ? new RestStickerGateway(rest, guildId, clientId)
    : new RestSoundboardGateway(rest, guildId, clientId);
const rec = await reconcileExpressions(gw, registry, catalog);
const names = arg('names')
  ?.split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const unknown = names?.filter((n) => !catalog.find(kind, n)) ?? [];
if (unknown.length) {
  console.error(`unknown ${kind}(s): ${unknown.join(', ')}`);
  process.exit(2);
}
const preset = (arg('preset') as ExpressionPreset | undefined) ?? 'essential';
const plan = await planExpressions(gw, registry, catalog, {
  mode: 'install',
  preset,
  ...(names ? { slugs: names.map((n) => catalog.find(kind, n)!.slug) } : {}),
});
console.log(
  `Reconciled: missing ${rec.missing.length}, recovered ${rec.recovered.length}, adopted ${rec.adopted.length}`,
);
console.log(
  `Capacity: ${plan.used}/${plan.capacity} used, ${plan.free} free${plan.blockers.length ? ` — BLOCKED: ${plan.blockers.join(' ')}` : ''}`,
);
for (const s of plan.steps)
  console.log(
    `  ${s.action.padEnd(8)} ${s.asset.name} (${s.asset.slug}, ${(s.asset.bytes / 1024).toFixed(1)} KiB)`,
  );
if (plan.upToDate.length) console.log(`  up to date: ${plan.upToDate.map((a) => a.name).join(', ')}`);
if (plan.deferred.length) console.log(`  deferred (no slots): ${plan.deferred.length}`);
if (plan.conflicts.length)
  console.log(
    `  skipped (name owned by someone else): ${plan.conflicts.map((c) => c.asset.name).join(', ')}`,
  );
if (!argv.includes('--yes') || plan.blockers.length || !plan.steps.length)
  process.exit(plan.blockers.length ? 1 : 0);

const installed = new EmojiRegistry(db).installed(guildId);
const resolveEmoji = (a: ExpressionAsset): EmojiChoice => {
  if (a.kind === 'sticker') return { name: a.tag ?? 'robot' };
  const row = a.emoji ? installed.get(a.emoji) : undefined;
  return row?.emoji_id ? { id: row.emoji_id } : { name: a.unicode };
};
const report = await executeExpressionPlan(gw, registry, plan, {
  actorId: 'operator-cli',
  action: 'install',
  preset,
  reason: 'EPOCH expression install (operator CLI)',
  resolveEmoji,
  onProgress: (d, t) => void process.stdout.write(`\r  ${d}/${t}`),
});
db.run('INSERT INTO audit_log (guild_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)', [
  guildId,
  'operator-cli',
  `${kind}.install`,
  JSON.stringify({
    runId: report.runId,
    status: report.status,
    done: report.done.length,
    failed: report.failed.length,
  }),
  Date.now(),
]);
console.log(`\nRun #${report.runId}: ${report.status} · verified ${report.verified}`);
for (const d of report.done) console.log(`  ✓ ${d.name} → ${d.id}`);
for (const f of report.failed) console.log(`  ✗ ${f.name}: ${f.error}`);
for (const d of report.deferred) console.log(`  … deferred ${d.name}`);
process.exit(report.failed.length ? 1 : 0);
