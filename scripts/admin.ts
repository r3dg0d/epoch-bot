import { syncTrialDetentionAccess } from '../src/moderation/detention.js';
/**
 * epoch-admin — operator CLI for the running deployment. Uses the bot's own services, database and
 * configuration, so every action is the same code path as the slash commands and is written to the
 * audit log. Read-only unless --yes is given.
 *
 *   epoch-admin status                        health, schema, heartbeat, drift summary
 *   epoch-admin repair [--yes]                full provisioning repair (plan only without --yes)
 *   epoch-admin init <channel-key...> [--yes] update EPOCH's managed messages in those channels
 *   epoch-admin backup                        write a consistent database backup now
 *   epoch-admin restore-drill <snapshot.db>   verify and migrate an isolated copy of a backup
 *   epoch-admin watchdog-work <heartbeat>     print watchdog-ready stalled-work signals
 *   epoch-admin enable <channel-key> [--yes]    add an optional template channel (e.g. predictions) and its guide
 *   epoch-admin forecasts publish [--yes]     post cards (with threads) for open questions not posted yet
 *   epoch-admin horizon status                phase, receipts and channel state of the Horizon Challenge
 *   epoch-admin horizon preview [--year Y]    print every announcement (offline; nothing is sent)
 *   epoch-admin horizon stage [--yes]         create the hidden channels and winner roles (arms the event)
 *   epoch-admin horizon snapshot              print server structure and permissions as JSON (read-only)
 *   epoch-admin horizon pause | resume [--yes]  stop or restart submissions, voting and announcements
 *   epoch-admin invite <source...> [--yes]    permanent tracked invite per recruitment source (→ #welcome)
 *
 * Guild: --guild <id>, or the only guild EPOCH is in. On NixOS run it through the `epoch-admin` wrapper,
 * which starts it as the service user with the service's environment.
 */
import type { AppContext } from '../src/context.js';
import { publishQuestion } from '../src/forecast/observatory.js';
import { ForecastService } from '../src/forecast/service.js';
import { enableableKeys } from '../src/provisioning/presets.js';
import { Trackers } from '../src/research/trackers.js';
import { readFileSync } from 'node:fs';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { CommunityHub } from '../src/community/hub.js';
import { publishYouTubeLaunch, YOUTUBE_GUILD } from '../src/community/youtubeLaunch.js';
import { KAIRO_NOTIFICATION, kairoLaunchPayload, publishKairoLaunch } from '../src/community/kairoLaunch.js';
import {
  announcementMedia,
  announcementPayload,
  fetchMedia,
  preflight,
  publishAnnouncement,
} from '../src/annual/announce.js';
import { currentEdition } from '../src/annual/data.js';
import { AnnualStore } from '../src/annual/store.js';
import { astraReportPayload, postAstraReport } from '../src/radar/manualReport.js';
import {
  HORIZON_CHANNELS,
  horizonEventName,
  horizonSnapshot,
  stageHorizon,
  winnerRoles,
} from '../src/horizon/infrastructure.js';
import { previewText } from '../src/horizon/messages.js';
import { HorizonStore, editionYear, phase } from '../src/horizon/model.js';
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
import { backupDatabase, rehearseRestore } from '../src/services/backup.js';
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
const positional = argv.filter(
  (a, i) => !a.startsWith('--') && !['--guild', '--year'].includes(argv[i - 1] ?? ''),
);
const [cmd, ...rest] = positional;
const YES = flag('--yes');
const ACTOR = 'epoch-admin';

const USAGE = `usage: epoch-admin <status | repair [--yes] | init <channel-key...> [--yes] | youtube-launch [--yes] | kairo-launch [--yes] | radar-astra-report [--yes] | annual status|preflight|announce|export [--yes] | horizon status|preview|stage|snapshot|pause|resume [--yes] | invite <source...> [--yes] | enable <key> [--yes] | forecasts publish [--yes] | bluesky verify|test-draft | backup | restore-drill <snapshot.db> | watchdog-work <heartbeat>> [--guild <id>]`;
if (!cmd || flag('--help')) {
  console.log(USAGE);
  process.exit(cmd ? 0 : 2);
}

if (cmd === 'restore-drill' || cmd === 'watchdog-work') {
  try {
    const path = rest[0];
    if (!path) throw new Error(`A file path is required for ${cmd}.`);
    if (cmd === 'restore-drill') {
      console.log(JSON.stringify(rehearseRestore(path), null, 2));
    } else {
      const heartbeat = JSON.parse(readFileSync(path, 'utf8')) as { work?: { issues?: unknown } };
      if (Array.isArray(heartbeat.work?.issues))
        for (const issue of heartbeat.work.issues as unknown[])
          if (typeof issue === 'string') console.log(issue);
    }
    process.exit(0);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}

if (cmd === 'horizon' && rest[0] === 'preview') {
  console.log(previewText(Number(opt('--year') ?? editionYear(Date.now()))));
  process.exit(0);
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
  if (
    (cmd === 'horizon' ||
      cmd === 'youtube-launch' ||
      cmd === 'kairo-launch' ||
      cmd === 'annual' ||
      cmd === 'radar-astra-report') &&
    guildId !== YOUTUBE_GUILD
  )
    throw new Error('This command is restricted to The Next Epoch.');
  const guild = await client.guilds.fetch(guildId);
  const oneTime =
    cmd === 'horizon' ||
    cmd === 'youtube-launch' ||
    cmd === 'kairo-launch' ||
    cmd === 'annual' ||
    cmd === 'radar-astra-report';
  if (!oneTime) {
    await syncAppEmojis(ready);
    await syncGuildEmojis(guild);
  }
  const hub = new CommunityHub(db, cfg, settings, provisioning.store, client, log, new KeyedMutex());
  if (!oneTime) hub.seed(guildId);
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
      for (const [k, v] of Object.entries(hub.integrationHealth(guildId)))
        console.log(`${k.padEnd(12)} ${v.state} — ${v.detail}`);
      const sk = hub.reddit.signingKey(guildId);
      console.log(
        `signing      ${sk ? `Bridge signs with the ${sk.key} secret (last seen ${new Date(sk.at).toISOString()})` : 'no valid event since this was tracked'}`,
      );
      console.log(
        `drafts       ${hub.publishing.store.list(guildId, { statuses: ['pending', 'partial', 'failed'] }).length} waiting or incomplete`,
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
      if (!YES) {
        if (plan.steps.length) console.log('\nPlan only. Re-run with --yes to apply.');
        break;
      }
      if (plan.blockers.length) throw new Error('Blockers present; not applying.');
      const report = plan.steps.length ? await provisioning.apply(gw, plan, desired, ACTOR) : null;
      if (report?.status === 'completed' || !report) {
        if (await syncTrialDetentionAccess(provisioning.store, guild))
          console.log('Verified trial co-founder access to #detention.');
      }
      const { plan: after } = await provisioning.prepare(gw, { mode: 'repair' });
      audit(guildId, 'setup.repair', { steps: plan.steps.length, status: report?.status ?? 'completed' });
      console.log(
        `\n${report?.status ?? 'completed'} · ${JSON.stringify(report?.counts ?? {})} · remaining drift ${after.steps.length}`,
      );
      if (report && report.status !== 'completed') code = 1;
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
    case 'youtube-launch': {
      const channelId = provisioning.store.channelId(guildId, 'announcements');
      if (!channelId) throw new Error('No provisioned #announcements channel.');
      const url = `https://discord.com/channels/${guildId}/${channelId}`;
      if (!YES) {
        console.log(
          `Plan only: post the YouTube launch embed and one @everyone reply in ${url}. Re-run with --yes.`,
        );
        break;
      }
      const receipt = await publishYouTubeLaunch(db, guild, channelId);
      console.log(`Launch embed: ${url}/${receipt.announcement_id}`);
      console.log(`Notification reply: ${url}/${receipt.notification_id}`);
      console.log(`Discord confirmed @everyone mention: ${receipt.mentioned_everyone ? 'yes' : 'no'}`);
      if (!receipt.mentioned_everyone) code = 1;
      break;
    }
    case 'kairo-launch': {
      const channelId = provisioning.store.channelId(guildId, 'announcements');
      if (!channelId) throw new Error('No provisioned #announcements channel.');
      const url = `https://discord.com/channels/${guildId}/${channelId}`;
      if (!YES) {
        const embed = kairoLaunchPayload().embeds![0] as {
          toJSON(): { title?: string; description?: string };
        };
        const e = embed.toJSON();
        console.log(
          `Plan only: post this embed (with Kairo's art) and one @everyone reply in ${url}. Re-run with --yes.\n`,
        );
        console.log(
          `# ${e.title}\n\n${e.description}\n\n[image: kairo-hero.png]\n\nReply:\n${KAIRO_NOTIFICATION}`,
        );
        break;
      }
      const receipt = await publishKairoLaunch(db, guild, channelId);
      console.log(`Announcement embed: ${url}/${receipt.announcement_id}`);
      console.log(`Notification reply: ${url}/${receipt.notification_id}`);
      console.log(`Discord confirmed @everyone mention: ${receipt.mentioned_everyone ? 'yes' : 'no'}`);
      if (!receipt.mentioned_everyone) code = 1;
      break;
    }
    case 'radar-astra-report': {
      const channelId = provisioning.store.channelId(guildId, 'ai-radar');
      if (!channelId) throw new Error('No provisioned #ai-radar channel.');
      const url = `https://discord.com/channels/${guildId}/${channelId}`;
      if (!YES) {
        const e = (
          astraReportPayload().embeds![0] as { toJSON(): { title?: string; description?: string } }
        ).toJSON();
        console.log(`Plan only: post this embed (no mentions) in ${url}. Re-run with --yes.\n`);
        console.log(`# ${e.title}\n\n${e.description}`);
        break;
      }
      const id = await postAstraReport(guild, channelId);
      audit(guildId, 'radar.manual-report', { message: id });
      console.log(`Report: ${url}/${id}`);
      break;
    }
    case 'annual': {
      const e = currentEdition();
      const store = new AnnualStore(db);
      if (rest[0] === 'export') {
        // Public tracker data for the website: npm run forecast:site picks this file up.
        console.log(JSON.stringify(store.tracker(guildId, e.year), null, 1));
        break;
      }
      const receipts = ['announcement', 'thread', 'thread-seed'].map(
        (k) => `${k.padEnd(13)} ${store.receipt(guildId, e.year, k)?.phase ?? 'not sent'}`,
      );
      if (rest[0] === 'status') {
        const p = store.participation(guildId, e.year);
        console.log(
          `${e.title} · ${e.predictions.length} predictions · baseline ${e.baselineSha256}\n${p.members} members, ${p.forecasts} forecasts · ${store.statuses(guildId, e.year).size} predictions with history\n${receipts.join('\n')}`,
        );
        break;
      }
      if (rest[0] !== 'preflight' && rest[0] !== 'announce') throw new Error(USAGE);
      const issues = await preflight(e, guild);
      const media = announcementMedia(e, guild.premiumTier);
      const film = await fetchMedia(e, media).catch((err: unknown) => {
        issues.push((err as Error).message);
        return null;
      });
      const channelId = provisioning.store.channelId(guildId, 'announcements');
      if (!channelId) issues.push('No #announcements channel is configured.');
      console.log(
        `film ${media.file} (${(media.bytes / 1e6).toFixed(1)} MB) for boost level ${guild.premiumTier}`,
      );
      console.log(issues.length ? `NOT READY\n- ${issues.join('\n- ')}` : 'READY');
      if (rest[0] === 'preflight') break;
      if (issues.length || !film || !channelId)
        throw new Error('Fix the issues above first. Nothing was posted.');
      if (!YES) {
        const [embed] = announcementPayload(e, film).embeds!;
        console.log(JSON.stringify(embed, null, 2));
        console.log(
          `${receipts.join('\n')}\n\nPlan only. --yes posts this once in #announcements, without pinging anyone, and opens the discussion thread.`,
        );
        break;
      }
      const done = await publishAnnouncement(db, guild, channelId, e, film);
      audit(guildId, 'annual.announce', { year: e.year, ...done });
      console.log(`announcement ${done.announcement}\nthread       ${done.thread}`);
      break;
    }
    case 'horizon': {
      const store = new HorizonStore(db);
      const year = editionYear(Date.now());
      const template = provisioning.store.channelId(guildId, 'general');
      const describe = async () => {
        const snap = await horizonSnapshot(guild, template);
        const have = new Map(snap.horizon.channels.map((c) => [c.name, c]));
        for (const { name } of HORIZON_CHANNELS) {
          const c = have.get(name);
          console.log(
            `  #${name.padEnd(22)} ${c ? `${c.stagedHidden ? 'hidden ' : 'VISIBLE'} ${c.url}` : 'missing'}`,
          );
        }
        for (const { name } of winnerRoles(year)) {
          const r = snap.roles.find((x) => x.name === name);
          console.log(`  @${name.padEnd(29)} ${r ? `${r.id} · permissions ${r.permissions}` : 'missing'}`);
        }
        const event = snap.events.find((e) => e.name === horizonEventName(year));
        console.log(
          `  event  ${event ? `${event.url} · cover ${event.coverPresent ? 'yes' : 'no'}` : 'not created (EPOCH creates it at the teaser)'}`,
        );
      };
      switch (rest[0]) {
        case 'status': {
          const ed = store.getEdition(guildId, year);
          console.log(
            `edition ${year} · phase ${phase(year, Date.now())}${ed?.paused ? ' · PAUSED' : ''}${ed?.finalized_at ? ' · final' : ''} · ${store.list(guildId, year).length} entries`,
          );
          await describe();
          const receipts = db.all<{ key: string; discord_id: string; created_at: number }>(
            'SELECT key, discord_id, created_at FROM horizon_deliveries WHERE guild_id=? AND year=? ORDER BY created_at',
            [guildId, year],
          );
          for (const r of receipts)
            console.log(`  ${new Date(r.created_at).toISOString()}  ${r.key.padEnd(26)} ${r.discord_id}`);
          break;
        }
        case 'snapshot':
          console.log(JSON.stringify(await horizonSnapshot(guild, template), null, 2));
          break;
        case 'stage': {
          if (!YES) {
            await describe();
            console.log(
              '\nPlan only. --yes creates whatever is missing above, hidden from members, and arms the event: EPOCH then reveals it at the teaser and publishes each phase by itself.',
            );
            break;
          }
          await stageHorizon(guild, year, Date.now(), template);
          store.ensure(guildId, year);
          audit(guildId, 'horizon.stage', { year });
          await describe();
          break;
        }
        case 'pause':
        case 'resume': {
          if (!YES) {
            console.log(`Would ${rest[0]} the ${year} edition. Re-run with --yes.`);
            break;
          }
          store.setPaused(guildId, year, rest[0] === 'pause');
          audit(guildId, `horizon.${rest[0]}`, { year });
          console.log(`Horizon ${year}: ${rest[0]}d`);
          break;
        }
        default:
          throw new Error('usage: epoch-admin horizon status|preview|stage|snapshot|pause|resume [--yes]');
      }
      break;
    }
    case 'enable': {
      const key = rest[0];
      if (!key || !enableableKeys().includes(key))
        throw new Error('usage: epoch-admin enable <category-or-channel-key> [--yes]');
      const before = settings.get(guildId).extras;
      if (YES && !before.includes(key)) settings.update(guildId, (st) => void st.extras.push(key));
      const { plan, desired } = await provisioning.prepare(gw, { mode: 'repair' });
      if (!YES) {
        // Show what enabling would do; the setting is always restored afterwards.
        settings.update(guildId, (st) => void (st.extras.includes(key) || st.extras.push(key)));
        try {
          console.log(summarizePlan((await provisioning.prepare(gw, { mode: 'repair' })).plan));
        } finally {
          settings.update(guildId, (st) => void (st.extras = before));
        }
        console.log('\nPlan only. Re-run with --yes to apply.');
        break;
      }
      console.log(summarizePlan(plan));
      if (plan.blockers.length) throw new Error('Blockers present; not applying.');
      const report = plan.steps.length ? await provisioning.apply(gw, plan, desired, ACTOR) : null;
      audit(guildId, 'setup.update', {
        enable: key,
        steps: plan.steps.length,
        status: report?.status ?? 'no-op',
      });
      const chId = provisioning.store.channelId(guildId, key);
      if (chId) {
        const igw = new DiscordInitGateway(guild);
        const r = await init.execute(igw, await init.plan(igw, 'channel', { channelId: chId }), ACTOR);
        console.log(`guide: created ${r.created} · updated ${r.updated} · pinned ${r.pinned}`);
      }
      const { plan: after } = await provisioning.prepare(gw, { mode: 'repair' });
      console.log(`${report?.status ?? 'nothing to apply'} · remaining drift ${after.steps.length}`);
      break;
    }
    case 'forecasts': {
      if (rest[0] !== 'publish') throw new Error('usage: epoch-admin forecasts publish [--yes]');
      const fc = new ForecastService(db);
      const ctx = {
        db,
        cfg,
        settings,
        store: provisioning.store,
        client: ready,
        forecasts: fc,
        mutex: new KeyedMutex(),
        log,
        community: hub,
        intelligence: { pipeline: { trackers: new Trackers(db) } },
      } as unknown as AppContext;
      const todo = fc.unpublished(guildId);
      if (!YES) {
        for (const q of todo) console.log(`would post #${q.id} ${q.title}`);
        console.log(
          `\n${todo.length} question(s). Re-run with --yes to post them in #${settings.get(guildId).community.forecasts.channel}.`,
        );
        break;
      }
      for (const q of todo) {
        const r = await publishQuestion(ctx, q);
        if (!r)
          throw new Error(
            `No #${settings.get(guildId).community.forecasts.channel} channel — run \`epoch-admin enable predictions --yes\` first.`,
          );
        audit(guildId, 'forecast.post', { question: q.id });
        console.log(`#${q.id} posted ${r.threadId ? 'with thread' : '(no thread)'}`);
      }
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
