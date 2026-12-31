#!/usr/bin/env node
import { DiscordRadarDelivery, RadarPublisher } from './radar/publisher.js';
import { RadarService } from './radar/service.js';
import { TesseractOcr } from './radar/intel/ocr.js';
import { DiscordIntelDelivery, IntelPublisher } from './radar/intel/publish.js';
import { IntelService } from './radar/intel/service.js';
import { deliverReminders, postCommunityRoundup } from './features/communityJobs.js';
import { pollSavedLinks, pollSourceWatches } from './features/researchTools.js';
import { featureEnabled } from './features/permissions.js';
import { Client, Events, GatewayIntentBits, Options, Partials, RESTEvents, Routes } from 'discord.js';
import { RateLimitTracker } from './discord/rateLimits.js';
import { commandPayload, implementedCommands } from './commands/index.js';
import { GuildSettingsStore } from './configuration/guildSettings.js';
import type { ConfigError } from './configuration/load.js';
import { loadConfig, redactConfig, requireRuntimeCredentials } from './configuration/load.js';
import type { AppContext } from './context.js';
import { openDatabase } from './database/db.js';
import { discordRestAgent } from './discord/restTransport.js';
import { DiscordMemberRoles } from './discord/ops.js';
import { DiscordPublisher } from './discord/publisher.js';
import { EngagementService } from './engagement/service.js';
import { EmojiAssets, findAssetsDir } from './emojis/generator.js';
import { EmojiRegistry } from './emojis/registry.js';
import { ExpressionCatalog } from './expressions/catalog.js';
import { CommunityHub } from './community/hub.js';
import { ExpressionRegistry } from './expressions/deploy.js';
import { emoji as semanticEmoji } from './emojis/semantic.js';
import { InitializationService } from './initialization/service.js';
import { syncAppEmojis, syncGuildEmojis } from './discord/emojiSync.js';
import { registerEvents } from './events/handlers.js';
import { Assistant } from './intelligence/assistant.js';
import { ModelCatalog } from './intelligence/catalog.js';
import { safeFetch } from './security/net.js';
import { SiGateway } from './intelligence/gateway.js';
import { SpamDetector } from './moderation/antispam.js';
import { CaseStore } from './moderation/cases.js';
import { ReviewQueue } from './moderation/reviewQueue.js';
import { ProvisioningService } from './provisioning/service.js';
import { ResearchRepository } from './research/repository.js';
import { checkForecastsOnX } from './forecast/xChecks.js';
import { Xearch } from './integrations/xearch.js';
import { IntelligenceService } from './research/service.js';
import { RateLimiter } from './security/rateLimit.js';
import { ActionTokens } from './security/tokens.js';
import { WorkDrain } from './services/drain.js';
import { backupDatabase } from './services/backup.js';
import { workHealth } from './services/workHealth.js';
import { startHeartbeat } from './services/heartbeat.js';
import { ForecastCommunity } from './forecast/community.js';
import { Following } from './forecast/following.js';
import { deliverForecastEvidence, deliverObservatoryDigests } from './forecast/communityViews.js';
import { ReadingClubs } from './research/readingClub.js';
import { ForecastService } from './forecast/service.js';
import { syncForecastCards } from './forecast/observatory.js';
import { createLogger } from './services/logger.js';
import { runRetention } from './services/retention.js';
import { KeyedMutex } from './services/retry.js';
import { Scheduler } from './services/scheduler.js';
import { DEFAULT_RULES } from './templates/content.js';
import { buildProvisionedMessage } from './templates/messages.js';
import { VerificationService } from './verification/service.js';
import { ok } from './commands/util.js';
import { postWeekly, revealDueWeekly } from './explore/weekly.js';
import { KnowledgeBase } from './intelligence/knowledge.js';
import { postStaffSummary } from './moderation/staffSummary.js';
import { syncScheduledEvents } from './features/scheduledEvents.js';
import { ANNUAL_SCHEDULE, AnnualRunner } from './annual/runner.js';
import { HORIZON_SCHEDULES, HORIZON_TZ } from './horizon/model.js';
import { HorizonRunner } from './horizon/service.js';
import { ensureLaunchEvent, revealHorizon } from './horizon/infrastructure.js';
import { scheduleRefresh } from './initialization/auto.js';

async function main() {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n`);
    process.exit(78); // EX_CONFIG — systemd will not restart-loop on bad config (RestartPreventExitStatus)
  }
  const log = createLogger(cfg.logLevel);
  const work = new WorkDrain();
  let stopping = false;
  let creds;
  try {
    creds = requireRuntimeCredentials(cfg);
  } catch (err) {
    log.fatal((err as ConfigError).message);
    process.exit(78);
  }
  log.info({ config: redactConfig(cfg) }, 'EPOCH starting');

  const db = openDatabase(cfg.database.path, true, (d, pending) => {
    const file = backupDatabase(d, cfg.backups.dir);
    log.info({ file, pending: pending.map((m) => m.name) }, 'database backed up before migrating');
  });
  const settings = new GuildSettingsStore(db, cfg);
  const restAgent = discordRestAgent();
  const client = new Client({
    rest: { agent: restAgent },
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers, // privileged: join verification and raid detection
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages, // staff applications are opt-in; other DMs are ignored
      GatewayIntentBits.MessageContent, // privileged: anti-spam / link safety heuristics
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildExpressions, // emoji deletions keep the emoji registry accurate
      GatewayIntentBits.GuildScheduledEvents,
      GatewayIntentBits.GuildInvites, // invite create/delete keeps recruitment attribution accurate
    ],
    // Message partials let EPOCH notice when one of its managed panels is deleted, even if uncached.
    partials: [Partials.GuildMember, Partials.Message, Partials.Channel],
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      MessageManager: 50,
      PresenceManager: 0,
      ReactionManager: 0,
    }),
    sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 3600, lifetime: 1800 } },
    allowedMentions: { parse: [] },
  });
  // Discord rate-limit waits on emoji, sticker and sound uploads are logged and shown in /emoji status,
  // /sticker status and /soundboard status (discord.js waits them out silently).
  const rateLimits = new RateLimitTracker();
  client.rest.on(RESTEvents.RateLimited, (info) => {
    const wait = rateLimits.note(info);
    if (wait && wait.until - Date.now() > 5_000)
      log.warn(
        {
          kind: wait.kind,
          scope: wait.scope,
          route: wait.route,
          global: wait.global,
          waitMs: wait.until - Date.now(),
        },
        'Discord rate limit: uploads paused until the limit resets',
      );
  });

  const roleOps = new DiscordMemberRoles(client);
  let initRef: InitializationService | undefined;
  const provisioning = new ProvisioningService(
    db,
    cfg,
    settings,
    log,
    buildProvisionedMessage(
      cfg,
      (g) => settings.get(g).rules ?? DEFAULT_RULES,
      () => (initRef ? (key, g) => initRef!.renderProvisioned(key, g) : undefined),
    ),
  );
  const store = provisioning.store;
  const gateway = new SiGateway(db, cfg, log.child({ module: 'si' }));
  // Zero-cost guard: remote models are callable only when OpenRouter's live catalog shows them free.
  const catalog = new ModelCatalog(
    db,
    async (url) =>
      JSON.parse(
        (await safeFetch(url, { maxBytes: 16_000_000, userAgent: cfg.http.userAgent, timeoutMs: 30_000 }))
          .body,
      ) as unknown,
    log.child({ module: 'model-catalog' }),
    { allowlist: [cfg.si.model, ...cfg.si.fallbackModels].filter((m): m is string => !!m) },
  );
  let catalogTimer: NodeJS.Timeout | undefined;
  if (cfg.si.provider === 'openrouter') {
    gateway.catalog = catalog;
    const refreshCatalog = async () => {
      const r = await catalog.refresh();
      const verdicts = [cfg.si.model, ...cfg.si.fallbackModels]
        .filter((m): m is string => !!m)
        .map((m) => `${m}=${catalog.verdict(m).reason}`);
      log.info({ ok: r.ok, models: r.count, verdicts }, 'model catalog refreshed');
    };
    const refresh = () =>
      work.run(refreshCatalog, (err) => log.warn({ err }, 'model catalog refresh failed'));
    refresh();
    catalogTimer = setInterval(refresh, 6 * 3_600_000).unref();
  }
  const research = new ResearchRepository(db);
  const publisher = new DiscordPublisher(client, cfg);
  const xearch = cfg.xearch.command ? new Xearch(cfg.xearch) : undefined;
  const intelligence = new IntelligenceService(
    cfg,
    settings,
    store,
    gateway.available ? gateway : null,
    publisher,
    log.child({ module: 'ein' }),
    research,
    undefined,
    xearch,
  );
  const scheduler = new Scheduler(db, log.child({ module: 'scheduler' }));
  const engagement = new EngagementService(db);
  const emojiRegistry = new EmojiRegistry(db);
  const emojiAssets = EmojiAssets.load(findAssetsDir());
  const expressionCatalog = ExpressionCatalog.load();
  const expressionRegistry = new ExpressionRegistry(db);
  log.info(
    {
      stickers: expressionCatalog.of('sticker').length,
      sounds: expressionCatalog.of('sound').length,
      updated: expressionCatalog.sync(db),
    },
    'expression catalogue loaded',
  );
  log.info(
    { installed: emojiRegistry.hydrate(), collection: emojiAssets.manifest.counts.total },
    'emoji registry loaded',
  );

  const mutex = new KeyedMutex();
  const community = new CommunityHub(
    db,
    cfg,
    settings,
    store,
    client,
    log.child({ module: 'community' }),
    mutex,
  );
  intelligence.pipeline.onBreakthrough = (guildId, item) => community.onBreakthrough(guildId, item);
  const forecasts = new ForecastService(db);
  const forecastCommunity = new ForecastCommunity(db, forecasts);
  intelligence.pipeline.onResearchPublished = (item) => {
    if (featureEnabled(db, item.guild_id, 'forecasts')) forecastCommunity.onResearchPublished(item);
  };
  const radar = new RadarService(cfg, db, log.child({ module: 'radar' }));
  const radarPublisher = new RadarPublisher(cfg, radar.repo, new DiscordRadarDelivery(client), {
    hourlyLimit: (guild) =>
      Math.min(4, settings.get(guild).intelligence.maxPostsPerHour ?? cfg.intelligence.maxPostsPerHour),
    channelLimit: cfg.intelligence.perChannelPerHour,
    flashCooldownHours: cfg.intelligence.flashCooldownHours,
    staffChannel: (guild) => store.channelId(guild, 'radar-review'),
    discussion: (guild) => {
      const id = store.channelId(guild, 'radar-discussion');
      return id ? `https://discord.com/channels/${guild}/${id}` : undefined;
    },
    role: (guild) => store.roleId(guild, 'notify-radar'),
    present: (guild) => client.guilds.cache.has(guild),
  });
  const radarIntel = new IntelService(cfg, db, log.child({ module: 'radar-intel' }), {
    http: safeFetch,
    ...(xearch
      ? { xearch: { account: (h, n) => xearch.account(h, n), search: (q, o) => xearch.search(q, o) } }
      : {}),
    ocr: new TesseractOcr(cfg.http.userAgent),
  });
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
    radar,
    radarIntel,
    intelligence,
    ...(xearch ? { xearch } : {}),
    scheduler,
    engagement,
    emoji: { registry: emojiRegistry, assets: emojiAssets },
    expressions: { catalog: expressionCatalog, registry: expressionRegistry },
    init: (initRef = new InitializationService(
      db,
      cfg,
      settings,
      store,
      semanticEmoji,
      gateway.available ? gateway : null,
      implementedCommands,
    )),
    mutex,
    community,
    forecasts,
    forecastCommunity,
    following: new Following(db),
    readingClubs: new ReadingClubs(db),
    knowledge: new KnowledgeBase(db),
    rateLimits,
    startedAt: Date.now(),
  };

  // /initialize attaches community stickers (when installed) to the messages that suit them.
  ctx.init.stickerId = (guildId, slug) => expressionRegistry.discordId(guildId, 'sticker', slug);
  intelligence.registerJobs(scheduler);
  scheduler.register(
    'maintenance:retention',
    () => {
      const removed = runRetention(db, cfg);
      ctx.tokens.prune();
      log.debug({ removed }, 'retention pass');
      return Promise.resolve();
    },
    true,
  );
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
        embeds: [ok(ctx, '◈ DAILY DISCUSSION', engagement.pickTopic(guildId).q)],
        allowedMentions: { parse: [] },
      });
  });

  // Community growth & utilities: reminders/dashboards every minute; growth snapshot + reports daily.
  let lastPlatformCheck = 0;
  let lastCatchUp = Date.now();
  /**
   * Catch up on what arrived while EPOCH could not see it (host asleep, network loss, gateway reconnect):
   * Bridge messages waiting in the ingest channel and directory bump replies in #bump. Idempotent.
   */
  const catchUp = async (why: string) => {
    lastCatchUp = Date.now();
    for (const g of client.guilds.cache.values()) {
      const bridge = await community.backfillBridge(g.id).catch(() => 0);
      const bumps = await community.rescanBumps(g.id).catch(() => 0);
      if (bridge || bumps) log.info({ guildId: g.id, why, bridge, bumps }, 'caught up on missed events');
    }
  };
  // A resumed session replays missed events; a new session (after a long sleep) does not — catch up either way.
  const catchUpInBackground = (why: string) =>
    work.run(
      () => catchUp(why),
      (err) => log.warn({ err }, 'gateway catch-up failed'),
    );
  client.on(Events.ShardResume, () => catchUpInBackground('gateway resumed'));
  client.on(Events.ShardReady, () => {
    if (client.isReady()) catchUpInBackground('gateway reconnected');
  });
  scheduler.register('community:tick', async () => {
    const r = await community.tick();
    if (r.sent || r.deferred || r.dropped) log.info(r, 'promotion reminders processed');
    for (const g of client.guilds.cache.values()) {
      // Queued Reddit notifications (rate-limited) and hourly platform health/statistics.
      await community
        .flushRedditNotifications(g.id)
        .catch((err: unknown) => log.warn({ err }, 'reddit notify failed'));
      if (Date.now() - lastPlatformCheck > 3_600_000)
        await community
          .checkPlatforms(g.id)
          .catch((err: unknown) => log.warn({ err }, 'platform check failed'));
    }
    if (Date.now() - lastPlatformCheck > 3_600_000) lastPlatformCheck = Date.now();
    // Safety net: also catch up every 10 minutes (and after the clock jumps, e.g. waking from suspend).
    if (Date.now() - lastCatchUp > 10 * 60_000) await catchUp('periodic');
  });
  scheduler.register('reddit:inbox', async () => {
    for (const g of client.guilds.cache.values())
      await community
        .drainBridgeInbox(g.id)
        .catch((err: unknown) => log.warn({ err, guildId: g.id }, 'Bridge inbox drain failed'));
  });
  db.run("UPDATE exchange_entries SET status = 'uncertain' WHERE status = 'sending'");
  scheduler.register('tools:reminders', (_guildId, at) => deliverReminders(ctx, at));
  scheduler.register('tools:source-watches', (_guildId, at) => pollSourceWatches(ctx, at));
  scheduler.register('tools:saved-links', (_guildId, at) => pollSavedLinks(db, at));
  scheduler.register('tools:roundup', async (_guildId, at) => {
    for (const guild of client.guilds.cache.values()) await postCommunityRoundup(ctx, guild.id, at);
  });
  scheduler.register('forecasts:sync', () => syncForecastCards(ctx), true);
  scheduler.register('forecasts:evidence', () => deliverForecastEvidence(ctx));
  scheduler.register('forecasts:x-checks', async () => {
    if (!xearch || !cfg.xearch.forecastChecks) return;
    const added = await checkForecastsOnX(db, xearch, [...client.guilds.cache.keys()]);
    if (added) log.info({ added }, 'forecast X leads added');
  });
  scheduler.register('observatory:digests', () => deliverObservatoryDigests(ctx));
  scheduler.register('explore:weekly', async (_guildId, at) => {
    for (const g of client.guilds.cache.values())
      await postWeekly(ctx, g.id, at).catch((err: unknown) =>
        log.warn({ err, guildId: g.id }, 'case of the week failed'),
      );
  });
  scheduler.register('moderation:staff-summary', async (_guildId, at) => {
    for (const g of client.guilds.cache.values())
      await postStaffSummary(ctx, g.id, at).catch((err: unknown) =>
        log.warn({ err, guildId: g.id }, 'staff summary failed'),
      );
  });
  scheduler.register('explore:reveal', async (_guildId, at) => {
    await revealDueWeekly(ctx, at);
  });
  const syncCommands = async (): Promise<number> => {
    const body = commandPayload();
    const route = cfg.discord.guildId
      ? Routes.applicationGuildCommands(creds.clientId, cfg.discord.guildId)
      : Routes.applicationCommands(creds.clientId);
    await client.rest.put(route, { body });
    return body.length;
  };

  const horizon = new HorizonRunner(ctx, {
    reveal: async (guild, year, now) => {
      await revealHorizon(guild, year, now, store.channelId(guild.id, 'general'));
      // The public server guide leaves hidden channels out, so it needs a refresh once they open.
      scheduleRefresh(ctx, guild, ['server-guide'], 'Horizon Challenge revealed', 60_000, work);
    },
    launchEvent: async (guild, year, now) => {
      const event = await ensureLaunchEvent(guild, year, now);
      if (!event.cover) log.warn({ guildId: guild.id, year }, 'Horizon launch event has no cover image');
      return event.id;
    },
    syncCommands,
  });
  for (const { name } of HORIZON_SCHEDULES) scheduler.register(name, () => horizon.tick(), true);
  const annual = new AnnualRunner(ctx);
  scheduler.register(ANNUAL_SCHEDULE.name, () => annual.tick(), true);
  scheduler.register('events:sync', async (_guildId, at) => {
    for (const g of client.guilds.cache.values())
      await syncScheduledEvents(ctx, g.id, at).catch((err: unknown) =>
        log.warn({ err, guildId: g.id }, 'scheduled event sync failed'),
      );
  });
  scheduler.register('community:daily', async (guildId) => {
    community.reddit.prune(90);
    const posted = await community.daily(guildId);
    if (posted.length) log.info({ guildId, posted }, 'growth reports published');
  });

  const recovered = community.publishing.recover(0);
  if (recovered) log.info({ recovered }, 'interrupted publication deliveries recovered');
  registerEvents(ctx, client, work);

  const initialize = async (c: Client<true>) => {
    log.info({ user: c.user.tag, guilds: c.guilds.cache.size }, 'connected to Discord');
    // Live emoji discovery: what actually exists on each server and on the application right now.
    try {
      const app = await syncAppEmojis(c);
      let guildEmojis = 0;
      for (const g of c.guilds.cache.values()) {
        await syncGuildEmojis(g);
        guildEmojis += semanticEmoji.available(g.id);
      }
      log.info({ application: app, usable: guildEmojis }, 'custom emojis discovered');
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'emoji discovery failed; using the registry');
    }
    // Global maintenance schedules live under the pseudo-guild "global".
    scheduler.ensure('global', 'maintenance:retention', '17 * * * *', 'UTC');
    scheduler.ensure('global', 'maintenance:backup', '30 3 * * *', 'UTC');
    scheduler.ensure('global', 'community:tick', '* * * * *', 'UTC');
    scheduler.ensure('global', 'tools:reminders', '* * * * *', 'UTC');
    scheduler.ensure('global', 'tools:source-watches', '*/10 * * * *', 'UTC');
    scheduler.ensure('global', 'tools:saved-links', '*/15 * * * *', 'UTC');
    scheduler.ensure('global', 'tools:roundup', '0 18 * * 1', 'UTC');
    scheduler.ensure('global', 'forecasts:sync', '* * * * *', 'UTC');
    scheduler.ensure('global', 'forecasts:evidence', '* * * * *', 'UTC');
    if (xearch && cfg.xearch.forecastChecks)
      scheduler.ensure('global', 'forecasts:x-checks', '*/10 * * * *', 'UTC');
    scheduler.ensure('global', 'observatory:digests', '*/10 * * * *', 'UTC');
    scheduler.ensure('global', 'explore:weekly', '0 16 * * 1', 'UTC');
    scheduler.ensure('global', 'explore:reveal', '5 * * * *', 'UTC');
    scheduler.ensure('global', 'moderation:staff-summary', '0 15 * * 1', 'UTC');
    scheduler.ensure('global', ANNUAL_SCHEDULE.name, ANNUAL_SCHEDULE.cron, ANNUAL_SCHEDULE.tz);
    for (const s of HORIZON_SCHEDULES) scheduler.ensure('global', s.name, s.cron, HORIZON_TZ);
    scheduler.ensure('global', 'events:sync', '*/15 * * * *', 'UTC');
    scheduler.ensure('global', 'reddit:inbox', '* * * * *', 'UTC');
    for (const g of c.guilds.cache.values()) {
      if (settings.intelligenceEnabled(g.id)) intelligence.enableGuild(g.id, scheduler);
      scheduler.ensure(
        g.id,
        'engagement:daily-topic',
        '0 17 * * *',
        cfg.timezone,
        settings.get(g.id).engagement.dailyTopic,
      );
      // Community system: seed per-guild data, recover reminders, take the invite baseline.
      try {
        const seeded = community.seed(g.id);
        scheduler.ensure(g.id, 'community:daily', '5 0 * * *', community.tz);
        const invites = await community.syncInvites(g);
        // Research trackers: apply improved built-in keywords, then drop milestones that never matched.
        intelligence.pipeline.trackers.ensure(g.id);
        const corrected = intelligence.pipeline.trackers.reconcile(g.id);
        if (corrected.length) log.info({ guildId: g.id, corrected }, 'tracker milestones corrected');
        // Bumps made while EPOCH was offline: record them quietly at their real time (idempotent).
        const missedBumps = await community.rescanBumps(g.id).catch(() => 0);
        if (missedBumps) log.info({ guildId: g.id, missedBumps }, 'recovered bumps from #bump history');
        await community.refreshDashboard(g.id, { verify: true });
        const backfilled = await community.backfillBridge(g.id).catch(() => 0);
        if (backfilled) log.info({ guildId: g.id, backfilled }, 'Bridge backfill at startup');
        log.info({ guildId: g.id, ...seeded, invites }, 'community system ready');
      } catch (err) {
        log.warn({ err: (err as Error).message, guildId: g.id }, 'community start-up step failed');
      }
    }
    if (process.env.EPOCH_SYNC_COMMANDS !== 'false') {
      try {
        const count = await syncCommands();
        log.info({ count, scope: cfg.discord.guildId ? 'guild' : 'global' }, 'slash commands synchronised');
      } catch (err) {
        log.error({ err }, 'failed to synchronise slash commands');
      }
    }
    if (stopping) return;
    radar.register(scheduler, () => radarPublisher.tick());
    const intelPublisher = new IntelPublisher(cfg, radarIntel.repo, new DiscordIntelDelivery(client), {
      staffChannel: (guild) => store.channelId(guild, 'radar-review'),
      channel: (guild) => radar.repo.guild(guild)?.channel_id ?? store.channelId(guild, 'ai-radar'),
      present: (guild) => client.guilds.cache.has(guild),
      reviews: ctx.reviews,
      releases: radarIntel.releases,
      // Same opt-in role and server switch as Radar's own discoveries (/radar configure notifications).
      role: (guild) =>
        radar.repo.guild(guild)?.notifications ? store.roleId(guild, 'notify-radar') : undefined,
    });
    radarIntel.register(scheduler, () => intelPublisher.tick());
    scheduler.start();
    // Catch up at once after a restart instead of waiting for the next Horizon run.
    work.run(
      () => horizon.tick(),
      (err) => log.warn({ err }, 'Horizon catch-up failed'),
    );
    radar.kick();
    if (cfg.intelligence.enabled) intelligence.start();
    if (process.env.HEARTBEAT_FILE)
      stopHeartbeat = startHeartbeat(
        client,
        process.env.HEARTBEAT_FILE,
        (err) => log.warn({ err }, 'heartbeat write failed'),
        60_000,
        () => {
          const g = client.guilds.cache.first();
          return {
            ...(g ? community.integrationHealth(g.id) : {}),
            radar: radar.health(),
            radarIntel: radarIntel.health(),
          };
        },
        () => {
          const health = workHealth(db, client.guilds.cache.keys());
          const status = radar.health();
          if (status.state === 'degraded') health.issues.push(`Radar: ${status.detail}`);
          return health;
        },
      );
  };
  client.once(Events.ClientReady, (c) =>
    work.run(
      () => initialize(c),
      (err) => log.error({ err }, 'Discord startup initialization failed'),
    ),
  );

  let stopHeartbeat = () => {};
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    stopHeartbeat();
    clearInterval(catalogTimer);
    const deadline = setTimeout(() => {
      log.warn({ signal }, 'shutdown drain timed out; unfinished work will recover at startup');
      process.exit(1);
    }, 20_000);
    xearch?.stop();
    await Promise.allSettled([
      scheduler.stop(),
      intelligence.stop(),
      radar.stop(),
      radarIntel.stop(),
      work.stop(),
    ]);
    await client.destroy().catch(() => undefined);
    await restAgent.destroy().catch(() => undefined);
    db.close();
    clearTimeout(deadline);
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
