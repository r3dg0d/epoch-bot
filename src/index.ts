#!/usr/bin/env node
import { Client, Events, GatewayIntentBits, Options, Partials, REST, Routes } from 'discord.js';
import { commandPayload } from './commands/index.js';
import { GuildSettingsStore } from './configuration/guildSettings.js';
import type { ConfigError } from './configuration/load.js';
import { loadConfig, redactConfig, requireRuntimeCredentials } from './configuration/load.js';
import type { AppContext } from './context.js';
import { openDatabase } from './database/db.js';
import { DiscordMemberRoles } from './discord/ops.js';
import { DiscordPublisher } from './discord/publisher.js';
import { EngagementService } from './engagement/service.js';
import { registerEvents } from './events/handlers.js';
import { Assistant } from './intelligence/assistant.js';
import { SiGateway } from './intelligence/gateway.js';
import { SpamDetector } from './moderation/antispam.js';
import { CaseStore } from './moderation/cases.js';
import { ReviewQueue } from './moderation/reviewQueue.js';
import { ProvisioningService } from './provisioning/service.js';
import { ResearchRepository } from './research/repository.js';
import { IntelligenceService } from './research/service.js';
import { RateLimiter } from './security/rateLimit.js';
import { ActionTokens } from './security/tokens.js';
import { backupDatabase } from './services/backup.js';
import { createLogger } from './services/logger.js';
import { runRetention } from './services/retention.js';
import { KeyedMutex } from './services/retry.js';
import { Scheduler } from './services/scheduler.js';
import { DEFAULT_RULES } from './templates/content.js';
import { buildProvisionedMessage } from './templates/messages.js';
import { VerificationService } from './verification/service.js';
import { ok } from './commands/util.js';

async function main() {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n`);
    process.exit(78); // EX_CONFIG — systemd will not restart-loop on bad config (RestartPreventExitStatus)
  }
  const log = createLogger(cfg.logLevel);
  let creds;
  try {
    creds = requireRuntimeCredentials(cfg);
  } catch (err) {
    log.fatal((err as ConfigError).message);
    process.exit(78);
  }
  log.info({ config: redactConfig(cfg) }, 'EPOCH starting');

  const db = openDatabase(cfg.database.path);
  const settings = new GuildSettingsStore(db, cfg);
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers, // privileged: join verification and raid detection
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent, // privileged: anti-spam / link safety heuristics
      GatewayIntentBits.GuildModeration,
    ],
    partials: [Partials.GuildMember],
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      MessageManager: 50,
      PresenceManager: 0,
      ReactionManager: 0,
    }),
    sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 3600, lifetime: 1800 } },
    allowedMentions: { parse: [] },
  });

  const roleOps = new DiscordMemberRoles(client);
  const provisioning = new ProvisioningService(
    db,
    cfg,
    settings,
    log,
    buildProvisionedMessage(cfg, (g) => settings.get(g).rules ?? DEFAULT_RULES),
  );
  const store = provisioning.store;
  const gateway = new SiGateway(db, cfg, log.child({ module: 'si' }));
  const research = new ResearchRepository(db);
  const publisher = new DiscordPublisher(client, cfg);
  const intelligence = new IntelligenceService(
    cfg,
    settings,
    store,
    gateway.available ? gateway : null,
    publisher,
    log.child({ module: 'ein' }),
    research,
  );
  const scheduler = new Scheduler(db, log.child({ module: 'scheduler' }));
  const engagement = new EngagementService(db);

  const ctx: AppContext = {
    cfg,
    db,
    log,
    client,
    settings,
    store,
    provisioning,
    tokens: new ActionTokens(db),
    limiter: new RateLimiter(),
    verification: new VerificationService(
      db,
      settings,
      store,
      roleOps,
      log.child({ module: 'verification' }),
    ),
    cases: new CaseStore(db),
    reviews: new ReviewQueue(db),
    spam: new SpamDetector(cfg.moderation.antiSpam),
    gateway,
    assistant: new Assistant(db, cfg, settings, gateway),
    research,
    intelligence,
    scheduler,
    engagement,
    mutex: new KeyedMutex(),
    startedAt: Date.now(),
  };

  intelligence.registerJobs(scheduler);
  scheduler.register('maintenance:retention', () => {
    const removed = runRetention(db, cfg);
    ctx.tokens.prune();
    log.debug({ removed }, 'retention pass');
    return Promise.resolve();
  });
  scheduler.register('maintenance:backup', () => {
    const file = backupDatabase(db, cfg.backups.dir);
    log.info({ file }, 'scheduled database backup written');
    return Promise.resolve();
  });
  scheduler.register('engagement:daily-topic', async (guildId) => {
    if (!settings.get(guildId).engagement.dailyTopic) return;
    const chId = store.channelId(guildId, 'general');
    if (!chId) return;
    const ch = await (await client.guilds.fetch(guildId)).channels.fetch(chId);
    if (ch?.isSendable())
      await ch.send({
        embeds: [ok(ctx, '◈ DAILY DISCUSSION', engagement.pickTopic(guildId))],
        allowedMentions: { parse: [] },
      });
  });

  registerEvents(ctx, client);

  client.once(Events.ClientReady, async (c) => {
    log.info({ user: c.user.tag, guilds: c.guilds.cache.size }, 'connected to Discord');
    // Global maintenance schedules live under the pseudo-guild "global".
    scheduler.ensure('global', 'maintenance:retention', '17 * * * *', 'UTC');
    scheduler.ensure('global', 'maintenance:backup', '30 3 * * *', 'UTC');
    for (const g of c.guilds.cache.values()) {
      if (settings.intelligenceEnabled(g.id)) intelligence.enableGuild(g.id, scheduler);
      scheduler.ensure(
        g.id,
        'engagement:daily-topic',
        '0 17 * * *',
        cfg.timezone,
        settings.get(g.id).engagement.dailyTopic,
      );
    }
    if (process.env.EPOCH_SYNC_COMMANDS !== 'false') {
      const rest = new REST().setToken(creds.token);
      const body = commandPayload();
      try {
        if (cfg.discord.guildId)
          await rest.put(Routes.applicationGuildCommands(creds.clientId, cfg.discord.guildId), { body });
        else await rest.put(Routes.applicationCommands(creds.clientId), { body });
        log.info(
          { count: body.length, scope: cfg.discord.guildId ? 'guild' : 'global' },
          'slash commands synchronised',
        );
      } catch (err) {
        log.error({ err }, 'failed to synchronise slash commands');
      }
    }
    scheduler.start();
    if (cfg.intelligence.enabled) intelligence.start();
  });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    scheduler.stop();
    intelligence.stop();
    await client.destroy().catch(() => undefined);
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => log.error({ err }, 'unhandled rejection'));

  try {
    await client.login(creds.token);
  } catch (err) {
    const code = (err as { code?: string }).code;
    log.fatal({ err }, 'Discord login failed');
    db.close();
    // Bad token → EX_CONFIG (no restart loop); anything else (network, outage) → 1 so systemd retries.
    process.exit(code === 'TokenInvalid' || code === 'DisallowedIntents' ? 78 : 1);
  }
}

void main();
