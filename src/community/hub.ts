import { createHash } from 'node:crypto';
/**
 * CommunityHub: the Discord side of the community system. Owns the services and does every Discord
 * call for them through official bot APIs: sending/editing EPOCH's own messages, assigning the opt-in
 * reminder role, reading invites (Manage Server), and resolving partner invites (no joining).
 */
import {
  ChannelType,
  InteractionType,
  PermissionFlagsBits,
  SnowflakeUtil,
  type Client,
  type Guild,
  type GuildMember,
  type Message,
  type PartialMessage,
} from 'discord.js';
import type { Logger } from 'pino';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { AppConfig } from '../configuration/schema.js';
import type { Database } from '../database/db.js';
import { emoji as semantic } from '../emojis/semantic.js';
import type { ResourceStore } from '../provisioning/store.js';
import type { KeyedMutex } from '../services/retry.js';
import { BUMP_REMINDER_ROLE } from '../templates/architecture.js';
import { AssistantGuard } from './assistantGuard.js';
import { GrowthService } from './growth.js';
import { PartnershipService, type PartnershipRow } from './partnerships.js';
import { PromotionService, classifyReply, decideReminder, type ObservedMessage } from './promotion.js';
import { DISBOARD_BOT_ID, ProviderRegistry, listings } from './providers.js';
import { RecruitmentService, type LiveInvite } from './recruitment.js';
import { SocialRegistry } from './socials.js';
import { BlueskyClient, credentialsFromEnv, publicProfile } from '../integrations/bluesky.js';
import {
  blueskyAdapter,
  discordAdapter,
  grivioAdapter,
  redditAdapter,
  xAdapter,
  type PlatformAdapter,
} from '../publishing/adapters.js';
import { announcementDraft, breakthroughDraft, milestoneDraft } from '../publishing/format.js';
import { reviewCard } from '../publishing/render.js';
import { PublishingService } from '../publishing/service.js';
import { PublicationStore, type Draft, type DraftInput, type Platform } from '../publishing/store.js';
import { EVENT_PREFIX, parsePublishKey } from '../reddit/protocol.js';
import { postNotification, safeThumbnail } from '../reddit/render.js';
import {
  MAX_BACKLOG_MS,
  RedditService,
  safePermalink,
  secretsFromEnv,
  type RedditConfig,
} from '../reddit/service.js';
import type { Evidence } from '../research/evidence.js';
import {
  EXPANSION_KIND,
  EXPANSION_VERSION,
  expansionAnnouncement,
  type ListingView,
  type SocialModel,
} from './socialRender.js';
import {
  Look,
  bumpDashboard,
  bumpThanks,
  growthReport,
  hashPayload,
  milestoneEmbed,
  partnershipAnnouncement,
  reminder,
  type Payload,
} from './render.js';

export const PRIMARY_PROVIDER = 'disboard';
/** At most this many comment notifications per 10 minutes (comments are opt-in and lower priority). */
export const COMMENT_BURST = 5;

export interface AnnouncementRow {
  id: number;
  guild_id: string;
  kind: string;
  channel_id: string;
  message_id: string;
  template_version: number;
  registry_version: number;
  content_hash: string;
  active: number;
  published_by: string | null;
  published_at: number;
  updated_at: number;
}

export type PublishResult =
  | { status: 'published'; row: AnnouncementRow }
  | { status: 'exists'; row: AnnouncementRow }
  | { status: 'no-channel' };

export type RefreshResult =
  { status: 'edited' | 'unchanged'; row: AnnouncementRow } | { status: 'missing' } | { status: 'none' };

interface DashboardRow {
  channel_id: string;
  message_id: string | null;
  content_hash: string | null;
  status: 'active' | 'missing';
}

export class CommunityHub {
  readonly providers: ProviderRegistry;
  readonly promotion: PromotionService;
  readonly recruitment: RecruitmentService;
  readonly growth: GrowthService;
  readonly partnerships: PartnershipService;
  readonly guard: AssistantGuard;
  readonly socials: SocialRegistry;
  readonly publishing: PublishingService;
  readonly reddit: RedditService;
  readonly adapters: Record<Platform, PlatformAdapter>;
  /** Creates the Bluesky client from BLUESKY_HANDLE / BLUESKY_APP_PASSWORD (null when not configured). */
  blueskyClient: () => BlueskyClient | null = () => {
    const c = credentialsFromEnv();
    return c ? new BlueskyClient(c) : null;
  };
  private ticking = false;

  constructor(
    private readonly db: Database,
    private readonly cfg: AppConfig,
    private readonly settings: GuildSettingsStore,
    private readonly store: ResourceStore,
    private readonly client: Client,
    private readonly log: Logger,
    private readonly mutex: KeyedMutex,
    private readonly clock: () => number = Date.now,
  ) {
    this.providers = new ProviderRegistry(db, clock);
    this.promotion = new PromotionService(db, this.providers, clock);
    this.recruitment = new RecruitmentService(db, clock);
    this.growth = new GrowthService(db, clock);
    this.partnerships = new PartnershipService(db, clock);
    this.guard = new AssistantGuard(db, clock);
    this.socials = new SocialRegistry(db, clock);
    this.reddit = new RedditService(db, () => secretsFromEnv(), clock);
    const community = (g: string) => this.settings.get(g).community;
    this.adapters = {
      discord: discordAdapter({
        post: (d) => this.send(d.guildId, 'announcements', this.discordPublication(d)),
        find: (d) => this.findPublication(d),
      }),
      bluesky: blueskyAdapter({
        enabled: (g) => community(g).bluesky.enabled,
        client: () => this.blueskyClient(),
      }),
      reddit: redditAdapter({
        enabled: (g) => community(g).reddit.enabled && community(g).reddit.publishing,
        subreddit: (g) => community(g).reddit.subreddit,
        secret: () => secretsFromEnv()[0] ?? null,
        endpoint: () =>
          process.env.REDDIT_BRIDGE_ENDPOINT && process.env.REDDIT_BRIDGE_TOKEN
            ? { url: process.env.REDDIT_BRIDGE_ENDPOINT, token: process.env.REDDIT_BRIDGE_TOKEN }
            : null,
      }),
      x: xAdapter,
      grivio: grivioAdapter,
    };
    this.publishing = new PublishingService({
      store: new PublicationStore(db, clock),
      adapters: this.adapters,
      review: (d, deliveries) => this.reviewDraft(d, deliveries),
      log,
    });
  }

  /** Community time zone (shared with the intelligence network's editions). */
  get tz(): string {
    return this.cfg.intelligence.briefingTimezone;
  }

  look(guildId: string): Look {
    return new Look(guildId, semantic);
  }

  /** Idempotent per-guild initialisation: providers, listings, recruitment sources, reminder recovery. */
  seed(guildId: string): { providers: number; sources: number; reminders: number } {
    return {
      providers: this.providers.seed(guildId),
      sources: this.recruitment.seed(guildId),
      reminders: this.promotion.ensureReminders(guildId),
    };
  }

  // ── Discord helpers ────────────────────────────────────────────────────────

  private async textChannel(guildId: string, channelId: string) {
    const guild = await this.client.guilds.fetch(guildId);
    const ch = await guild.channels.fetch(channelId).catch(() => null);
    return ch?.isSendable() ? ch : null;
  }

  async send(
    guildId: string,
    channelKey: string,
    payload: Payload & { nonce?: string; enforceNonce?: boolean },
  ): Promise<{ channelId: string; messageId: string } | null> {
    const id = this.store.channelId(guildId, channelKey);
    if (!id) return null;
    const ch = await this.textChannel(guildId, id);
    if (!ch) return null;
    const m = await ch.send(payload);
    return { channelId: id, messageId: m.id };
  }

  /** Whether one of EPOCH's own messages still exists. */
  async messageExists(guildId: string, channelId: string, messageId: string): Promise<boolean> {
    return this.messageAlive(guildId, channelId, messageId).catch(() => false);
  }

  /** Edit one of EPOCH's own messages; false when it no longer exists. */
  async edit(guildId: string, channelId: string, messageId: string, payload: Payload): Promise<boolean> {
    const ch = await this.textChannel(guildId, channelId);
    if (!ch) return false;
    try {
      const m = await ch.messages.fetch(messageId);
      if (m.author.id !== this.client.user?.id) return false;
      await m.edit(payload);
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 10008) return false;
      throw err;
    }
  }

  /** Delete one of EPOCH's own messages (never anyone else's). */
  async deleteOwn(guildId: string, channelId: string, messageId: string): Promise<void> {
    const ch = await this.textChannel(guildId, channelId);
    const m = await ch?.messages.fetch(messageId).catch(() => null);
    if (m && m.author.id === this.client.user?.id) await m.delete().catch(() => undefined);
  }

  // ── Promotion: detection ───────────────────────────────────────────────────

  static observe(m: Message | PartialMessage): ObservedMessage | null {
    if (m.partial || !m.author) return null;
    const meta = m.interactionMetadata;
    return {
      id: m.id,
      guildId: m.guildId,
      channelId: m.channelId,
      authorId: m.author.id,
      authorIsBot: m.author.bot,
      webhookId: m.webhookId,
      fromSlashCommand: meta?.type === InteractionType.ApplicationCommand,
      // Deprecated in discord.js but still the only field naming the command.
      commandName: m.interaction?.commandName ?? null,
      invokerId: meta?.user.id ?? null,
      embeds: m.embeds.map((e) => ({
        title: e.title,
        description: e.description,
        imageUrl: e.image?.url ?? null,
      })),
      content: m.content ?? '',
    };
  }

  /**
   * Recover bumps EPOCH missed (downtime, or before a fix): re-read recent directory replies in #bump, oldest
   * first. Idempotent (event id = message id); recovered bumps are recorded quietly at their real time, so the
   * cooldown and the next reminder are correct. Returns how many were newly recorded.
   */
  async rescanBumps(guildId: string, limit = 50): Promise<number> {
    const id = this.store.channelId(guildId, 'bump');
    if (!id) return 0;
    const ch = await this.textChannel(guildId, id);
    const msgs = await ch?.messages.fetch({ limit }).catch(() => null);
    let n = 0;
    for (const m of [...(msgs?.values() ?? [])].sort((a, b) => a.createdTimestamp - b.createdTimestamp))
      if (m.author.bot && (await this.onBotMessage(m, { announce: false }))) n++;
    return n;
  }

  /** messageCreate / messageUpdate from bots. Returns true when a promotion was recorded. */
  async onBotMessage(m: Message | PartialMessage, opts: { announce?: boolean } = {}): Promise<boolean> {
    if (!m.guildId || !m.author?.bot) return false;
    if (this.cfg.discord.guildId && m.guildId !== this.cfg.discord.guildId) return false;
    const providers = this.providers.detectableByBot(m.guildId, m.author.id);
    if (!providers.length) return false;
    const obs = CommunityHub.observe(m);
    if (!obs) return false;
    for (const p of providers) {
      const d = classifyReply(obs, p);
      if (d.kind !== 'success') {
        if (d.kind === 'cooldown')
          this.log.debug({ provider: p.key, wait: d.waitMinutes }, 'directory cooldown reply (not counted)');
        continue;
      }
      return this.recordPromotion(m.guildId, p.key, {
        eventId: m.id,
        userId: d.userId,
        source: 'detected',
        channelId: m.channelId,
        // The bump happened when the directory replied, not when EPOCH noticed (matters after downtime).
        at: m.createdTimestamp,
        announce: opts.announce ?? true,
      });
    }
    return false;
  }

  /** Shared by detection and `/promotion record`. */
  async recordPromotion(
    guildId: string,
    providerKey: string,
    e: {
      eventId: string;
      userId: string | null;
      source: 'detected' | 'manual';
      channelId?: string | null;
      recordedBy?: string;
      note?: string;
      at?: number;
      /** Post the thank-you message (false for bumps recovered after downtime). */
      announce?: boolean;
    },
  ): Promise<boolean> {
    const res = this.promotion.record({ guildId, providerKey, ...e });
    if (!res.recorded) return false;
    this.log.info(
      { guildId, provider: providerKey, attributed: !!e.userId, source: e.source },
      'promotion recorded',
    );
    const g = this.settings.get(guildId).community.promotion;
    if (g.cleanupReminders)
      for (const s of res.staleReminders)
        await this.deleteOwn(guildId, s.channelId, s.messageId).catch(() => undefined);
    if (e.source === 'detected' && e.channelId && e.announce !== false) {
      const ch = await this.textChannel(guildId, e.channelId).catch(() => null);
      await ch
        ?.send({
          embeds: [bumpThanks(this.look(guildId), e.userId, res.nextEligibleAt, res.memberTotal)],
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    }
    if (e.userId && g.milestoneRoles)
      await this.awardTiers(guildId, e.userId).catch((err: unknown) =>
        this.log.warn({ err }, 'tier award failed'),
      );
    await this.refreshDashboard(guildId).catch((err: unknown) =>
      this.log.warn({ err: (err as Error).message }, 'dashboard refresh failed'),
    );
    return true;
  }

  private async awardTiers(guildId: string, userId: string) {
    const tiers = this.promotion.newTiers(
      guildId,
      userId,
      this.settings.get(guildId).community.promotion.thresholds,
    );
    const roleIds = tiers.map((t) => this.store.roleId(guildId, t)).filter((x): x is string => !!x);
    if (!roleIds.length) return;
    const guild = await this.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) await member.roles.add(roleIds, 'EPOCH: honorary contribution milestone');
  }

  // ── Promotion: subscriptions ───────────────────────────────────────────────

  async setSubscription(member: GuildMember, subscribe: boolean): Promise<'ok' | 'no-role' | 'unchanged'> {
    const roleId = this.store.roleId(member.guild.id, BUMP_REMINDER_ROLE);
    if (!roleId) return 'no-role';
    const has = member.roles.cache.has(roleId);
    if (has === subscribe) {
      this.promotion.setSubscribed(member.guild.id, member.id, subscribe);
      return 'unchanged';
    }
    if (subscribe) await member.roles.add(roleId, 'EPOCH: subscribed to bump reminders');
    else await member.roles.remove(roleId, 'EPOCH: unsubscribed from bump reminders');
    this.promotion.setSubscribed(member.guild.id, member.id, subscribe);
    return 'ok';
  }

  // ── Promotion: dashboard ───────────────────────────────────────────────────

  dashboardRow(guildId: string): DashboardRow | undefined {
    return this.db.get<DashboardRow>(
      "SELECT channel_id, message_id, content_hash, status FROM promotion_dashboards WHERE guild_id = ? AND kind = 'bump'",
      [guildId],
    );
  }

  dashboardPayload(guildId: string): Payload {
    const provider = this.providers.get(guildId, PRIMARY_PROVIDER);
    const last = this.promotion.lastEvent(guildId, PRIMARY_PROVIDER);
    const all = this.providers.all(guildId);
    const ls = listings(this.db, guildId);
    const roleId = this.store.roleId(guildId, BUMP_REMINDER_ROLE);
    let subscribers = this.promotion.subscriberCount(guildId);
    const guild = this.client.guilds.cache.get(guildId);
    if (roleId && guild?.roles.cache.get(roleId))
      subscribers = guild.roles.cache.get(roleId)!.members.size || subscribers;
    return bumpDashboard(this.look(guildId), {
      provider,
      availability: this.promotion.availability(guildId, PRIMARY_PROVIDER),
      lastAt: last?.created_at ?? null,
      lastBy: last?.user_id ?? null,
      nextAt: this.promotion.nextEligible(guildId, PRIMARY_PROVIDER),
      stats: this.promotion.stats(guildId, this.tz, PRIMARY_PROVIDER),
      top: this.promotion.leaderboard(guildId, 'all', this.tz, 5),
      listings: all.map((p) => ({ provider: p, listing: ls.find((l) => l.provider_key === p.key) })),
      subscribers,
    });
  }

  /**
   * Edit the persistent dashboard in #bump when its content changed; recreate it if it was deleted.
   * Never posts a second dashboard while the first exists.
   */
  async refreshDashboard(
    guildId: string,
    opts: { create?: boolean; verify?: boolean } = {},
  ): Promise<'unchanged' | 'edited' | 'created' | 'skipped'> {
    return this.mutex.run(`dashboard:${guildId}`, async () => {
      let row = this.dashboardRow(guildId);
      // Start-up check: a dashboard deleted while EPOCH was offline produced no delete event.
      if (opts.verify && row?.message_id && row.status === 'active') {
        const ch = await this.textChannel(guildId, row.channel_id).catch(() => null);
        const exists = await ch?.messages.fetch(row.message_id).then(
          () => true,
          () => false,
        );
        if (!exists) {
          this.markDeleted(row.message_id);
          row = this.dashboardRow(guildId);
        }
      }
      if (row?.status === 'missing') opts = { ...opts, create: true };
      if (!row && !opts.create) return 'skipped';
      const channelId = this.store.channelId(guildId, 'bump');
      if (!channelId) return 'skipped';
      const payload = this.dashboardPayload(guildId);
      const hash = hashPayload(payload);
      if (row?.message_id && row.status === 'active' && row.channel_id === channelId) {
        if (row.content_hash === hash) return 'unchanged';
        if (await this.edit(guildId, channelId, row.message_id, payload)) {
          this.saveDashboard(guildId, channelId, row.message_id, hash);
          return 'edited';
        }
      }
      const sent = await this.send(guildId, 'bump', payload);
      if (!sent) return 'skipped';
      this.saveDashboard(guildId, sent.channelId, sent.messageId, hash);
      const ch = await this.textChannel(guildId, sent.channelId);
      await ch?.messages
        .fetch(sent.messageId)
        .then((m) => m.pin('EPOCH: bump dashboard'))
        .catch(() => undefined);
      return 'created';
    });
  }

  private saveDashboard(guildId: string, channelId: string, messageId: string, hash: string) {
    this.db.run(
      `INSERT INTO promotion_dashboards (guild_id, kind, channel_id, message_id, content_hash, status, updated_at) VALUES (?, 'bump', ?, ?, ?, 'active', ?)
       ON CONFLICT (guild_id, kind) DO UPDATE SET channel_id = excluded.channel_id, message_id = excluded.message_id,
         content_hash = excluded.content_hash, status = 'active', updated_at = excluded.updated_at`,
      [guildId, channelId, messageId, hash, this.clock()],
    );
  }

  /** messageDelete: the dashboard is recreated on the next tick. */
  markDeleted(messageId: string): boolean {
    const t = this.clock();
    const announcement = this.db.run(
      'UPDATE community_announcements SET active = 0, updated_at = ? WHERE message_id = ? AND active = 1',
      [t, messageId],
    ).changes;
    return (
      this.db.run(
        "UPDATE promotion_dashboards SET status = 'missing', updated_at = ? WHERE message_id = ? AND status = 'active'",
        [t, messageId],
      ).changes +
        announcement >
      0
    );
  }

  // ── Promotion: reminders (scheduler tick, every minute) ────────────────────

  async tick(): Promise<{ sent: number; deferred: number; dropped: number }> {
    const out = { sent: 0, deferred: 0, dropped: 0 };
    if (this.ticking) return out;
    this.ticking = true;
    try {
      const now = this.clock();
      for (const r of this.promotion.due(now)) {
        const provider = this.providers.get(r.guild_id, r.provider_key);
        if (!provider) continue;
        const cfg = this.settings.get(r.guild_id).community.promotion;
        const win = this.promotion.sentWindow(r.guild_id, now);
        const d = decideReminder(r, provider, cfg, this.tz, now, win.count, win.oldest);
        if (d.action === 'drop') {
          this.promotion.drop(r.id);
          out.dropped++;
          continue;
        }
        if (d.action === 'defer') {
          this.promotion.defer(r.id, d.until);
          out.deferred++;
          continue;
        }
        if (!this.promotion.claim(r)) continue;
        const roleId = d.mention ? (this.store.roleId(r.guild_id, BUMP_REMINDER_ROLE) ?? null) : null;
        try {
          const sent = await this.send(
            r.guild_id,
            'bump',
            reminder(this.look(r.guild_id), provider, { roleId, followUp: d.followUp, text: cfg.message }),
          );
          if (sent) {
            this.promotion.sent(r.id, sent.channelId, sent.messageId, cfg.followUpMinutes);
            out.sent++;
          }
        } catch (err) {
          this.log.warn({ err: (err as Error).message, guildId: r.guild_id }, 'reminder send failed');
        }
      }
      // Availability flips at the cooldown boundary; dashboards also come back after deletion.
      for (const g of this.client.guilds.cache.values()) {
        const row = this.dashboardRow(g.id);
        if (row)
          await this.refreshDashboard(g.id, { create: row.status === 'missing' }).catch(() => undefined);
      }
    } finally {
      this.ticking = false;
    }
    return out;
  }

  // ── Recruitment ────────────────────────────────────────────────────────────

  async liveInvites(guild: Guild): Promise<{ invites: LiveInvite[] | null; vanity: number | null }> {
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ManageGuild)) return { invites: null, vanity: null };
    try {
      const list = await guild.invites.fetch({ cache: false });
      const invites = [...list.values()].map((i) => ({
        code: i.code,
        uses: i.uses ?? 0,
        maxUses: i.maxUses ?? null,
        expiresAt: i.expiresTimestamp ?? null,
        channelId: i.channelId ?? null,
        inviterId: i.inviterId ?? null,
      }));
      const vanity = guild.vanityURLCode
        ? ((await guild.fetchVanityData().catch(() => null))?.uses ?? null)
        : null;
      return { invites, vanity };
    } catch (err) {
      this.log.warn({ err: (err as Error).message, guildId: guild.id }, 'invite fetch failed');
      return { invites: null, vanity: null };
    }
  }

  /** Create a permanent, unlimited invite attributed to a recruitment source (shared by /recruitment and epoch-admin). */
  async createSourceInvite(
    guild: Guild,
    source: string,
    channelId: string,
    actorId: string,
  ): Promise<{ code: string; channelId: string }> {
    if (!this.recruitment.sources(guild.id).some((s) => s.key === source))
      throw new Error(`Unknown source \`${source}\`.`);
    const ch = await guild.channels.fetch(channelId).catch(() => null);
    if (!ch || !('createInvite' in ch)) throw new Error('That channel cannot hold invites.');
    const inv = await ch.createInvite({
      maxAge: 0,
      maxUses: 0,
      unique: true,
      reason: `EPOCH recruitment source: ${source} (by ${actorId})`,
    });
    this.recruitment.register(guild.id, inv.code, source, { createdByEpoch: true, channelId: ch.id });
    await this.syncInvites(guild).catch(() => undefined);
    return { code: inv.code, channelId: ch.id };
  }

  async syncInvites(guild: Guild): Promise<boolean> {
    return this.mutex.run(`invites:${guild.id}`, async () => {
      const { invites, vanity } = await this.liveInvites(guild);
      if (!invites) return false;
      this.recruitment.sync(guild.id, invites, vanity);
      return true;
    });
  }

  async onJoin(member: GuildMember): Promise<void> {
    if (member.user.bot) return;
    await this.mutex.run(`invites:${member.guild.id}`, async () => {
      const { invites, vanity } = await this.liveInvites(member.guild);
      this.recruitment.onJoin(member.guild.id, member.id, invites, vanity);
    });
    await this.checkMilestones(member.guild).catch((err: unknown) =>
      this.log.warn({ err }, 'milestone check failed'),
    );
  }

  onLeave(guildId: string, userId: string): void {
    this.recruitment.markLeft(guildId, userId);
  }

  /** guildMemberUpdate: the Verified role was granted. */
  onVerified(guildId: string, userId: string): void {
    this.recruitment.markVerified(guildId, userId);
  }

  // ── Growth ─────────────────────────────────────────────────────────────────

  async counts(guild: Guild): Promise<{ members: number; verified: number | null }> {
    const verifiedId = this.store.roleId(guild.id, 'verified');
    let verified: number | null = null;
    if (verifiedId) {
      await guild.members.fetch().catch(() => undefined);
      verified = guild.roles.cache.get(verifiedId)?.members.size ?? null;
    }
    return { members: guild.memberCount, verified };
  }

  async checkMilestones(guild: Guild): Promise<number[]> {
    const g = this.settings.get(guild.id).community.growth;
    const reached = this.growth.reachMilestones(guild.id, guild.memberCount, g.milestones);
    for (const th of reached) {
      const look = this.look(guild.id);
      await this.send(guild.id, g.reportChannel, {
        embeds: [milestoneEmbed(look, th, guild.memberCount, false)],
        components: [],
        allowedMentions: { parse: [] },
      }).catch(() => undefined);
      if (g.publicMilestones)
        await this.send(guild.id, 'announcements', {
          embeds: [milestoneEmbed(look, th, guild.memberCount, true)],
          components: [],
          allowedMentions: { parse: [] },
        }).catch(() => undefined);
      this.growth.markAnnounced(guild.id, th);
      if (this.settings.get(guild.id).community.bluesky.drafts.milestones)
        await this.propose(guild.id, milestoneDraft(th, this.inviteFor(guild.id, 'bluesky'))).catch((err) =>
          this.log.warn({ err }, 'milestone draft failed'),
        );
    }
    return reached;
  }

  /** Daily job: snapshot, then whichever reports are due (each period is published exactly once). */
  async daily(guildId: string): Promise<string[]> {
    const guild = await this.client.guilds.fetch(guildId);
    const current = await this.counts(guild);
    this.growth.snapshot(guildId, current.members, current.verified, this.tz);
    this.recruitment.prune(guildId, this.settings.get(guildId).community.growth.retentionDays);
    await this.syncInvites(guild).catch(() => undefined);
    const g = this.settings.get(guildId).community.growth;
    const due: Array<'daily' | 'weekly' | 'monthly'> = [];
    if (g.dailySummary) due.push('daily');
    if (g.weeklyReport) due.push('weekly');
    if (g.monthlyReport) due.push('monthly');
    const posted: string[] = [];
    for (const period of due) if (await this.report(guildId, period, current)) posted.push(period);
    return posted;
  }

  /** Publish the report for the previous complete period, unless it was already published. */
  async report(
    guildId: string,
    period: 'daily' | 'weekly' | 'monthly',
    current?: { members: number; verified: number | null },
    force = false,
  ): Promise<boolean> {
    const { start, end } = this.growth.previousPeriod(period, this.tz);
    // Scheduled reports only cover periods EPOCH tracked completely (no misleading empty reports).
    const since = this.growth.trackingSince(guildId);
    if (!force && (since === null || start < since)) return false;
    const s = this.growth.summary(guildId, period, start, end, this.tz);
    const id = force ? null : this.growth.claimReport(guildId, period, s.startDay);
    if (!force && id === null) return false;
    const now = current ?? (await this.counts(await this.client.guilds.fetch(guildId)));
    const embed = growthReport(
      this.look(guildId),
      s,
      this.recruitment.sourceStats(guildId, start).filter((x) => x.joins),
      now,
      this.platformSummary(guildId, start, end),
    );
    try {
      const sent = await this.send(guildId, this.settings.get(guildId).community.growth.reportChannel, {
        embeds: [embed],
        components: [],
        allowedMentions: { parse: [] },
      });
      if (!sent) {
        if (id !== null) this.growth.releaseReport(id);
        return false;
      }
      if (id !== null) this.growth.setReportMessage(id, sent.channelId, sent.messageId);
      return true;
    } catch (err) {
      if (id !== null) this.growth.releaseReport(id);
      throw err;
    }
  }

  // ── Partnerships ───────────────────────────────────────────────────────────

  /** Resolve a partner invite through Discord's invite API (never joins). */
  async resolveInvite(
    code: string,
  ): Promise<{ guildId: string | null; guildName: string | null; memberCount: number | null } | null> {
    try {
      const inv = await this.client.fetchInvite(code); // discord.js requests with_counts
      return {
        guildId: inv.guild?.id ?? null,
        guildName: inv.guild?.name ?? null,
        memberCount: inv.memberCount ?? null,
      };
    } catch {
      return null;
    }
  }

  /** Create or update the public announcement in #server-partnerships (one message per partnership). */
  async publishPartnership(
    guildId: string,
    p: PartnershipRow,
  ): Promise<'created' | 'edited' | 'unchanged' | 'no-channel'> {
    const payload = partnershipAnnouncement(this.look(guildId), p);
    const hash = hashPayload(payload);
    if (p.message_id && p.channel_id) {
      if (p.content_hash === hash) return 'unchanged';
      if (await this.edit(guildId, p.channel_id, p.message_id, payload)) {
        this.partnerships.setAnnouncement(p.id, p.channel_id, p.message_id, hash);
        return 'edited';
      }
    }
    const sent = await this.send(guildId, 'server-partnerships', payload);
    if (!sent) return 'no-channel';
    this.partnerships.setAnnouncement(p.id, sent.channelId, sent.messageId, hash);
    return 'created';
  }

  async removeAnnouncement(guildId: string, p: PartnershipRow): Promise<void> {
    if (p.channel_id && p.message_id) await this.deleteOwn(guildId, p.channel_id, p.message_id);
    this.partnerships.setAnnouncement(p.id, null, null, null);
  }

  // ── Official platforms, listings and managed announcements ─────────────────

  /** Listings administrators marked public, verified-policy directories first. */
  publicListings(guildId: string): ListingView[] {
    const ls = new Map(listings(this.db, guildId).map((l) => [l.provider_key, l]));
    return this.providers
      .all(guildId)
      .map((provider) => ({ provider, listing: ls.get(provider.key) }))
      .filter((v) => v.listing?.public)
      .sort(
        (a, b) =>
          Number(b.provider.policyStatus === 'verified') - Number(a.provider.policyStatus === 'verified') ||
          Number(!!b.listing?.listing_url) - Number(!!a.listing?.listing_url) ||
          a.provider.name.localeCompare(b.provider.name),
      );
  }

  socialModel(guild: Guild): SocialModel {
    const guildId = guild.id;
    return {
      guildId,
      platforms: this.socials.all(guildId, { enabledOnly: true }),
      listings: this.publicListings(guildId),
      logoUrl: guild.iconURL({ size: 256, extension: 'png' }),
      bannerUrl: guild.bannerURL({ size: 1024, extension: 'png' }),
      bumpChannelId: this.store.channelId(guildId, 'bump') ?? null,
    };
  }

  activeAnnouncement(guildId: string, kind = EXPANSION_KIND): AnnouncementRow | undefined {
    return this.db.get<AnnouncementRow>(
      'SELECT * FROM community_announcements WHERE guild_id = ? AND kind = ? AND active = 1',
      [guildId, kind],
    );
  }

  announcementHistory(guildId: string, kind = EXPANSION_KIND): AnnouncementRow[] {
    return this.db.all<AnnouncementRow>(
      'SELECT * FROM community_announcements WHERE guild_id = ? AND kind = ? ORDER BY id DESC LIMIT 10',
      [guildId, kind],
    );
  }

  async expansionPayload(guildId: string, publishedAt: number): Promise<Payload> {
    return expansionAnnouncement(
      this.look(guildId),
      this.socialModel(await this.client.guilds.fetch(guildId)),
      publishedAt,
    );
  }

  private async messageAlive(guildId: string, channelId: string, messageId: string): Promise<boolean> {
    const ch = await this.textChannel(guildId, channelId);
    if (!ch) return false;
    try {
      const m = await ch.messages.fetch(messageId);
      return m.author.id === this.client.user?.id;
    } catch (err) {
      if ((err as { code?: number }).code === 10008) return false;
      throw err;
    }
  }

  /**
   * Publish the community-expansion announcement. Refuses to duplicate a live one unless `forceNew`
   * (the explicit administrator option); a deleted one is retired automatically. Never mentions anyone.
   */
  async publishExpansion(
    guildId: string,
    actorId: string,
    opts: { forceNew?: boolean; channelKey?: string } = {},
  ): Promise<PublishResult> {
    return this.mutex.run(`announce:${guildId}`, async () => {
      const cur = this.activeAnnouncement(guildId);
      if (cur) {
        if (await this.messageAlive(guildId, cur.channel_id, cur.message_id)) {
          if (!opts.forceNew) return { status: 'exists' as const, row: cur };
        }
        this.db.run('UPDATE community_announcements SET active = 0, updated_at = ? WHERE id = ?', [
          this.clock(),
          cur.id,
        ]);
      }
      const t = this.clock();
      const payload = await this.expansionPayload(guildId, t);
      const sent = await this.send(guildId, opts.channelKey ?? 'announcements', payload);
      if (!sent) return { status: 'no-channel' as const };
      const r = this.db.run(
        `INSERT INTO community_announcements (guild_id, kind, channel_id, message_id, template_version, registry_version, content_hash, active, published_by, published_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        [
          guildId,
          EXPANSION_KIND,
          sent.channelId,
          sent.messageId,
          EXPANSION_VERSION,
          this.socials.version(guildId),
          hashPayload(payload),
          actorId,
          t,
          t,
        ],
      );
      if (this.settings.get(guildId).community.bluesky.drafts.announcements)
        await this.propose(
          guildId,
          announcementDraft({
            messageId: sent.messageId,
            invite: this.inviteFor(guildId, 'bluesky'),
            reddit: this.socials.get(guildId, 'reddit')?.url ?? null,
          }),
        ).catch((err) => this.log.warn({ err }, 'announcement draft failed'));
      return {
        status: 'published' as const,
        row: this.db.get<AnnouncementRow>('SELECT * FROM community_announcements WHERE id = ?', [
          Number(r.lastInsertRowid),
        ])!,
      };
    });
  }

  /** Re-render the live announcement from the current registry and edit it in place (no new message). */
  async refreshExpansion(guildId: string): Promise<RefreshResult> {
    return this.mutex.run(`announce:${guildId}`, async () => {
      const cur = this.activeAnnouncement(guildId);
      if (!cur) return { status: 'none' as const };
      const payload = await this.expansionPayload(guildId, cur.published_at);
      const hash = hashPayload(payload);
      if (hash === cur.content_hash && (await this.messageAlive(guildId, cur.channel_id, cur.message_id)))
        return { status: 'unchanged' as const, row: cur };
      if (!(await this.edit(guildId, cur.channel_id, cur.message_id, payload))) {
        this.db.run('UPDATE community_announcements SET active = 0, updated_at = ? WHERE id = ?', [
          this.clock(),
          cur.id,
        ]);
        return { status: 'missing' as const };
      }
      this.db.run(
        'UPDATE community_announcements SET content_hash = ?, template_version = ?, registry_version = ?, updated_at = ? WHERE id = ?',
        [hash, EXPANSION_VERSION, this.socials.version(guildId), this.clock(), cur.id],
      );
      return {
        status: 'edited' as const,
        row: this.db.get<AnnouncementRow>('SELECT * FROM community_announcements WHERE id = ?', [cur.id])!,
      };
    });
  }

  // ── Cross-platform publishing ─────────────────────────────────────────────────

  blueskyState(guildId: string): { enabled: boolean; configured: boolean } {
    return {
      enabled: this.settings.get(guildId).community.bluesky.enabled,
      configured: credentialsFromEnv() !== null,
    };
  }

  /**
   * The tracked invite for a platform (Bluesky → the Bluesky invite, …), so growth reports attribute
   * joins correctly; falls back to the official invite.
   */
  inviteFor(guildId: string, platform: 'bluesky' | 'reddit' | 'x' | 'grivio'): string | null {
    const source = platform === 'x' ? 'x-twitter' : platform;
    const tracked = this.recruitment
      .invites(guildId)
      .find((i) => i.source_key === source && i.status === 'active' && i.created_by_epoch);
    return tracked ? `https://discord.gg/${tracked.code}` : this.socials.invite(guildId);
  }

  /** Propose a draft for staff review. Silently skipped when no target platform is available. */
  async propose(guildId: string, input: DraftInput): Promise<Draft | null> {
    const r = await this.publishing.create(guildId, input);
    if ('draft' in r) return r.draft;
    if (r.error === 'invalid')
      this.log.warn({ problems: r.problems, kind: input.sourceKind }, 'draft not created');
    return null;
  }

  private async reviewDraft(d: Draft, deliveries: ReturnType<PublishingService['store']['deliveries']>) {
    try {
      const payload = reviewCard(d, deliveries, this.adapters);
      if (d.reviewChannelId && d.reviewMessageId) {
        if (await this.edit(d.guildId, d.reviewChannelId, d.reviewMessageId, payload)) return;
      }
      const channel = this.settings.get(d.guildId).community.bluesky.reviewChannel;
      const sent = await this.send(d.guildId, channel, payload);
      if (sent) this.publishing.store.setReview(d.id, sent.channelId, sent.messageId);
    } catch (err) {
      this.log.warn({ err, draft: d.id }, 'review card update failed');
    }
  }

  private discordPublication(d: Draft) {
    const look = this.look(d.guildId);
    const e = look.embed('identity', d.title ? d.title.slice(0, 256) : '◈ THE NEXT EPOCH');
    e.setDescription(d.variants.discord?.body ?? d.body);
    if (d.links.length)
      e.addFields({
        name: 'Sources',
        value: d.links
          .map((l) => `[${l.label}](${l.url})`)
          .join('\n')
          .slice(0, 1024),
      });
    // The marker lets a retry find this message instead of posting it twice.
    e.setFooter({ text: `THE NEXT EPOCH · publication #${d.id}.${d.createdAt}` });
    return { embeds: [e.toJSON()], components: [], allowedMentions: { parse: [] as [] } };
  }

  private async findPublication(d: Draft): Promise<{ channelId: string; messageId: string } | null> {
    const id = this.store.channelId(d.guildId, 'announcements');
    if (!id) return null;
    const ch = await this.textChannel(d.guildId, id);
    const recent = await ch?.messages.fetch({ limit: 50 }).catch(() => null);
    const marker = `publication #${d.id}.${d.createdAt}`;
    const m = recent?.find(
      (x) => x.author.id === this.client.user?.id && x.embeds.some((e) => e.footer?.text.includes(marker)),
    );
    return m ? { channelId: id, messageId: m.id } : null;
  }

  /** Hook for the Intelligence Network: a published breakthrough becomes a draft (Bluesky + Reddit). */
  async onBreakthrough(guildId: string, item: { id: number; title: string; url: string }): Promise<void> {
    const c = this.settings.get(guildId).community;
    if (!c.bluesky.drafts.breakthroughs) return;
    const row = this.db.get<{
      source_name: string;
      evidence: string | null;
      topics: string;
      summary: string | null;
      analysis: string | null;
    }>('SELECT source_name, evidence, topics, summary, analysis FROM ein_items WHERE id = ?', [item.id]);
    if (!row) return;
    let analysis: { summary?: string; whyItMatters?: string | null; limitations?: string[] } = {};
    try {
      analysis = JSON.parse(row.analysis ?? '{}') as typeof analysis;
    } catch {
      /* deterministic fallback below */
    }
    const topics = ((): string[] => {
      try {
        return JSON.parse(row.topics) as string[];
      } catch {
        return [];
      }
    })();
    await this.propose(
      guildId,
      breakthroughDraft(
        {
          id: item.id,
          title: item.title,
          url: item.url,
          sourceName: row.source_name,
          evidence: (row.evidence as Evidence | null) ?? null,
          topics,
          summary: analysis.summary ?? row.summary ?? item.title,
          whyItMatters: analysis.whyItMatters ?? null,
          limitations: analysis.limitations ?? [],
        },
        { redditFlair: c.reddit.breakthroughFlair, targets: ['bluesky', 'reddit'] },
      ),
    );
  }

  // ── Reddit (EPOCH Bridge) ─────────────────────────────────────────────────────

  redditConfig(guildId: string): RedditConfig & { ingestChannel: string; feedChannel: string } {
    return this.settings.get(guildId).community.reddit;
  }

  isBridgeMessage(m: {
    guildId: string | null;
    channelId: string;
    webhookId: string | null;
    content: string;
  }): boolean {
    if (!m.guildId || !m.webhookId || !m.content.startsWith(`${EVENT_PREFIX}.`)) return false;
    return this.store.channelId(m.guildId, this.redditConfig(m.guildId).ingestChannel) === m.channelId;
  }

  /**
   * Handle one Bridge webhook message: verify, act, then delete it so the staff channel stays clean.
   * Returns what happened (for logs and tests). Never echoes Reddit content into logs.
   */
  async onBridgeMessage(m: {
    guildId: string;
    channelId: string;
    id: string;
    content: string;
    /** When Discord received the message (snowflake time); enables catch-up after downtime. */
    postedAt?: number;
    delete?: () => Promise<unknown>;
  }): Promise<string> {
    const cfg = this.redditConfig(m.guildId);
    const r = await this.reddit.ingest(
      m.guildId,
      m.content,
      cfg,
      m.postedAt !== undefined ? { postedAt: m.postedAt } : {},
    );
    if (r.status === 'rejected') {
      if (r.reason.startsWith('wrong subreddit'))
        this.log.debug({ reason: r.reason }, 'reddit bridge event rejected');
      else this.log.warn({ reason: r.reason }, 'reddit bridge event rejected');
    }
    // Receipt and validated payload are already committed. Discord history can now be cleared safely.
    const result = r.status === 'queued' ? await this.processBridgeEvent(m.guildId, r.event.id) : r.status;
    await m.delete?.().catch(() => undefined);
    return cfg.enabled ? result : 'disabled';
  }

  async drainBridgeInbox(guildId: string): Promise<void> {
    for (const id of this.reddit.dueEvents(guildId)) await this.processBridgeEvent(guildId, id);
  }

  private async processBridgeEvent(guildId: string, eventId: string): Promise<string> {
    return this.mutex.run(`reddit-event:${guildId}:${eventId}`, async () => {
      const ev = this.reddit.queuedEvent(guildId, eventId);
      if (!ev) return 'ignored';
      const cfg = this.redditConfig(guildId);
      if (this.clock() - ev.ts > MAX_BACKLOG_MS) {
        this.reddit.finishEvent(guildId, eventId, 'failed', 'event expired before application');
        return 'failed';
      }
      const why = !cfg.enabled ? 'integration disabled' : this.reddit.filter(ev, cfg);
      if (why) {
        this.reddit.finishEvent(guildId, eventId, 'ignored', why);
        return 'ignored';
      }
      let result: string;
      try {
        result = await this.applyBridgeEvent(guildId, ev);
        this.reddit.finishEvent(guildId, eventId, result === 'ignored' ? 'ignored' : 'processed');
      } catch (err) {
        this.reddit.retryEvent(guildId, eventId);
        this.log.warn(
          { err, type: ev.type, guildId, eventId },
          'reddit bridge event retry scheduled or exhausted',
        );
        return 'pending';
      }
      // Posts have their own durable, rate-limited Discord delivery queue.
      if (result === 'post' && ev.object)
        await this.flushRedditNotifications(guildId, { [ev.object]: ev }).catch((err: unknown) =>
          this.log.warn({ err, guildId }, 'reddit notification flush failed'),
        );
      return result;
    });
  }

  /** Treat an already-deleted Discord message as success and retry transient deletion failures. */
  private async removeRedditNotification(
    guildId: string,
    channelId: string,
    messageId: string,
  ): Promise<void> {
    try {
      const guild = await this.client.guilds.fetch(guildId);
      const channel = await guild.channels.fetch(channelId);
      if (!channel?.isTextBased()) return;
      const m = await channel.messages.fetch(messageId);
      if (m.author.id === this.client.user?.id) await m.delete();
    } catch (err) {
      const { code } = err as { code?: number };
      if (code !== 10008 && code !== 10003) throw err;
    }
  }

  private async applyBridgeEvent(
    guildId: string,
    ev: Parameters<RedditService['filter']>[0],
  ): Promise<string> {
    const cfg = this.redditConfig(guildId);
    switch (ev.type) {
      case 'reddit.bridge.heartbeat':
        this.reddit.setState(
          guildId,
          'reddit',
          'ok',
          `Bridge ${String(ev.data.appVersion)} · publishing: ${String(ev.data.publishing)}`,
        );
        return 'heartbeat';
      case 'reddit.community.snapshot':
        if (typeof ev.data.subscribers === 'number')
          this.reddit.recordBridgeSnapshot(guildId, ev.data.subscribers, ev.ts);
        return 'snapshot';
      case 'reddit.post.created': {
        const cached = this.reddit.cachePost(guildId, ev, cfg.subreddit);
        if (!cached) {
          this.reddit.mark(guildId, ev.id, 'ignored', 'unsafe permalink');
          return 'ignored';
        }
        return 'post';
      }
      case 'reddit.post.removed': {
        if (!ev.object) return 'ignored';
        const n = this.reddit.markRemoved(guildId, ev.object);
        // Quietly take the notification down; moderation details are never posted publicly.
        if (n) await this.removeRedditNotification(guildId, n.channelId, n.messageId);
        return 'removed';
      }
      case 'reddit.comment.created': {
        // Opt-in (off by default), compact, rate-limited, and only for posts EPOCH knows and has not removed.
        if (!ev.object) return 'ignored';
        const parent = this.reddit.post(guildId, String(ev.data.postId));
        const url = safePermalink(String(ev.data.permalink), cfg.subreddit);
        if (!parent || parent.removed || !parent.title || !url) {
          this.reddit.mark(guildId, ev.id, 'ignored', 'unknown or removed post');
          return 'ignored';
        }
        if (!this.reddit.recordComment(guildId, ev.object, parent.post_id)) {
          this.reddit.mark(guildId, ev.id, 'ignored', 'already seen or removed');
          return 'ignored';
        }
        if (this.reddit.commentNotificationsSince(guildId, this.clock() - 10 * 60_000) >= COMMENT_BURST) {
          this.reddit.mark(guildId, ev.id, 'ignored', 'comment rate limit');
          return 'ignored';
        }
        const author =
          typeof ev.data.author === 'string' ? ev.data.author.replace(/[^A-Za-z0-9_-]/g, '') : '';
        const sent = await this.send(guildId, cfg.feedChannel, {
          nonce: createHash('sha256').update(`${guildId}:${ev.id}`).digest('hex').slice(0, 24),
          enforceNonce: true,
          content: `💬 New reply${author ? ` from **u/${author}**` : ''} in **${parent.title.replace(/[*_`~|>[\]()@<#:]/g, '').slice(0, 120)}**`,
          embeds: [],
          components: [{ type: 1, components: [{ type: 2, style: 5, label: 'View Comment', url }] }],
          allowedMentions: { parse: [] },
        });
        if (!sent) throw new Error('Reddit feed channel unavailable');
        this.reddit.setCommentNotified(guildId, ev.object, sent.channelId, sent.messageId);
        return 'comment';
      }
      case 'reddit.comment.removed': {
        if (!ev.object) return 'ignored';
        const n = this.reddit.commentRemoved(
          guildId,
          ev.object,
          typeof ev.data.postId === 'string' ? ev.data.postId : null,
        );
        if (n) await this.removeRedditNotification(guildId, n.channelId, n.messageId);
        return 'comment-removed';
      }
      case 'reddit.publication.receipt':
      case 'reddit.publication.failed': {
        const key = parsePublishKey(String(ev.data.key));
        if (!key || key.guildId !== guildId) return 'ignored';
        const d = this.publishing.store.get(key.draftId);
        if (!d || d.createdAt !== key.createdAt || d.guildId !== guildId) return 'ignored';
        const link =
          ev.type === 'reddit.publication.receipt'
            ? safePermalink(String(ev.data.permalink), cfg.subreddit)
            : null;
        if (ev.type === 'reddit.publication.receipt' && (!link || !ev.object)) return 'ignored';
        const accepted = await this.publishing.receipt(
          d.id,
          key.version,
          ev.type === 'reddit.publication.receipt' && link && ev.object
            ? { ok: true, externalId: ev.object, externalUrl: link }
            : {
                ok: false,
                error: String(ev.data.error ?? 'EPOCH Bridge could not publish the post'),
                outcomeUnknown: ev.data.outcomeUnknown === true,
              },
        );
        if (!accepted) this.reddit.mark(guildId, ev.id, 'ignored', 'no matching approved Reddit delivery');
        return accepted ? 'receipt' : 'ignored';
      }
    }
    return 'ignored';
  }

  /** Send queued post notifications, respecting the minimum interval (bursts wait, nothing is dropped). */
  async flushRedditNotifications(
    guildId: string,
    fresh: Record<string, Parameters<RedditService['filter']>[0]> = {},
  ): Promise<number> {
    return this.mutex.run(`reddit-notify:${guildId}`, () =>
      this.sendPendingRedditNotifications(guildId, fresh),
    );
  }

  private async sendPendingRedditNotifications(
    guildId: string,
    fresh: Record<string, Parameters<RedditService['filter']>[0]>,
  ): Promise<number> {
    const cfg = this.redditConfig(guildId);
    if (!cfg.enabled || !cfg.events.posts) return 0;
    const channelId = this.store.channelId(guildId, cfg.feedChannel);
    if (!channelId) return 0;
    let sent = 0;
    for (const p of this.reddit.pendingNotifications(guildId)) {
      if (this.reddit.post(guildId, p.post_id)?.removed) continue;
      if (this.clock() - this.reddit.lastNotifiedAt(guildId) < cfg.minIntervalSeconds * 1000) break;
      const ev = fresh[p.post_id];
      const url = safePermalink(p.permalink, cfg.subreddit);
      if (!url) continue;
      let out: { channelId: string; messageId: string } | null = null;
      try {
        out = await this.send(
          guildId,
          cfg.feedChannel,
          postNotification({
            subreddit: cfg.subreddit,
            title: p.title,
            author: p.author,
            flair: p.flair,
            preview: typeof ev?.data.preview === 'string' ? ev.data.preview : null,
            url,
            createdAt: p.created_at,
            thumbnail: safeThumbnail(ev?.data.thumbnail),
            spoiler: ev?.data.spoiler === true,
            nsfw: ev?.data.nsfw === true,
          }),
        );
      } catch (err) {
        this.log.warn({ err: (err as Error).message, post: p.post_id }, 'reddit notification send failed');
      }
      if (!out) {
        // Discord unavailable or the channel is gone: retry later with back-off (bounded), keep order.
        this.reddit.notifyFailed(guildId, p.post_id);
        break;
      }
      this.reddit.setNotified(guildId, p.post_id, out.channelId, out.messageId);
      // A removal can set the tombstone while send() is waiting for Discord.
      if (this.reddit.post(guildId, p.post_id)?.removed)
        await this.deleteOwn(guildId, out.channelId, out.messageId);
      sent++;
    }
    return sent;
  }

  /** Replay a bounded slice of the ingest channel, oldest first, from the last completed message. */
  async backfillBridge(guildId: string, max = 500): Promise<number> {
    return this.mutex.run(`reddit-backfill:${guildId}`, async () => {
      const id = this.store.channelId(guildId, this.redditConfig(guildId).ingestChannel);
      if (!id || max < 1) return 0;
      const timestamp = Math.max(Number(SnowflakeUtil.epoch), this.clock() - MAX_BACKLOG_MS - 1);
      const floor = SnowflakeUtil.generate({ timestamp, workerId: 0n, processId: 0n, increment: 0n });
      const saved = BigInt(this.reddit.backfillCursor(guildId, id) ?? floor);
      let cursor = String(saved > floor ? saved : floor);
      let count = 0;
      let scanned = 0;
      let oldestAgeMs: number | undefined;
      try {
        const guild = await this.client.guilds.fetch(guildId);
        const ch = await guild.channels.fetch(id);
        if (!ch?.isSendable()) throw new Error('Bridge ingest channel is unavailable');
        while (scanned < max) {
          const limit = Math.min(100, max - scanned);
          const page = await ch.messages.fetch({ after: cursor, limit, cache: false });
          // Discord returns results newest first. Compare snowflakes to order messages sent in the same ms.
          const ordered = [...page.values()].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
          for (const m of ordered) {
            if (this.isBridgeMessage(m)) {
              oldestAgeMs ??= Math.max(0, this.clock() - m.createdTimestamp);
              await this.onBridgeMessage({
                guildId,
                channelId: m.channelId,
                id: m.id,
                content: m.content,
                postedAt: m.createdTimestamp,
                delete: () => m.delete(),
              });
              count++;
            }
            this.reddit.advanceBackfillCursor(guildId, id, m.id);
            cursor = m.id;
            scanned++;
          }
          if (page.size < limit) break;
        }
      } catch (err) {
        this.log.warn(
          { err, guildId, channelId: id, cursor, scanned, oldestAgeMs },
          'Bridge backfill interrupted',
        );
        throw err;
      }
      if (count || scanned === max)
        this.log.info(
          { guildId, channelId: id, count, scanned, oldestAgeMs, batchLimitReached: scanned === max },
          'Bridge backlog scanned',
        );
      return count;
    });
  }

  /** Integration health for the heartbeat file (read by the external watchdog). No secrets. */
  integrationHealth(guildId: string): Record<string, { state: string; detail: string }> {
    const c = this.settings.get(guildId).community;
    const bsky = this.reddit.getState(guildId, 'bluesky');
    const failed = this.publishing.store.list(guildId, { statuses: ['failed'], limit: 50 }).length;
    return {
      bluesky: !c.bluesky.enabled
        ? { state: 'disabled', detail: 'off' }
        : !credentialsFromEnv()
          ? { state: 'not-configured', detail: 'no app password' }
          : { state: bsky?.state ?? 'ok', detail: bsky?.detail ?? 'not checked yet' },
      reddit: (() => {
        const h = this.reddit.bridgeHealth(guildId, c.reddit.enabled, {
          feedChannel: !!this.store.channelId(guildId, c.reddit.feedChannel),
        });
        return { state: h.state, detail: h.detail };
      })(),
      publishing: { state: failed ? 'error' : 'ok', detail: failed ? `${failed} draft(s) failed` : 'ok' },
    };
  }

  /**
   * Cross-platform lines for growth reports. Every figure names its source and time; missing data is
   * shown as unavailable and data older than two days as stale — nothing is estimated.
   */
  platformSummary(guildId: string, start: number, end: number): string[] {
    const ago = (t: number) => `<t:${Math.floor(t / 1000)}:R>`;
    const metric = (platform: string, name: string, label: string, source: string, missing: string) => {
      const m = this.reddit.latestMetric(guildId, platform, name);
      if (!m) return `${label}: unavailable — ${missing}`;
      const stale = this.clock() - m.observed_at > 2 * 86_400_000 ? ' (stale)' : '';
      return `${label}: **${m.value.toLocaleString('en-US')}** (${source}, ${ago(m.observed_at)})${stale}`;
    };
    const lines = [
      metric('reddit', 'subscribers', 'Reddit members', 'EPOCH Bridge', 'EPOCH Bridge is not connected'),
      metric('bluesky', 'followers', 'Bluesky followers', 'Bluesky public API', 'not checked yet'),
    ];
    const pubs = this.db.all<{ platform: string; status: string; n: number }>(
      `SELECT d.platform, d.status, COUNT(*) AS n FROM publication_deliveries d JOIN publication_drafts p ON p.id = d.draft_id
       WHERE p.guild_id = ? AND d.updated_at >= ? AND d.updated_at < ? AND d.status IN ('delivered', 'failed') GROUP BY d.platform, d.status`,
      [guildId, start, end],
    );
    if (pubs.length) {
      const by = new Map<string, { ok: number; failed: number }>();
      for (const p of pubs) {
        const cur = by.get(p.platform) ?? { ok: 0, failed: 0 };
        if (p.status === 'delivered') cur.ok += p.n;
        else cur.failed += p.n;
        by.set(p.platform, cur);
      }
      lines.push(
        `Publications: ${[...by].map(([k, v]) => `${k} ${v.ok}/${v.ok + v.failed} delivered`).join(' · ')}`,
      );
    } else lines.push('Publications: none in this period');
    const tracked = this.recruitment
      .sourceStats(guildId, start)
      .filter((x) => ['reddit', 'x-twitter', 'bluesky', 'grivio'].includes(x.source));
    lines.push(
      `Tracked invites: ${tracked.map((x) => `${x.label} ${x.joins} joined`).join(' · ') || 'no tracked joins in this period'}`,
    );
    return lines;
  }

  /** Hourly: Bluesky session check (when enabled) and public follower count. */
  async checkPlatforms(guildId: string): Promise<void> {
    const c = this.settings.get(guildId).community;
    if (c.bluesky.enabled && credentialsFromEnv()) {
      const h = await this.adapters.bluesky.healthCheck(guildId);
      this.reddit.setState(
        guildId,
        'bluesky',
        h.ok ? 'ok' : 'error',
        h.ok ? `signed in as ${h.detail}` : h.detail.slice(0, 200),
      );
    }
    const handle =
      credentialsFromEnv()?.handle ?? this.socials.get(guildId, 'bluesky')?.url.split('/profile/')[1];
    if (handle) {
      const p = await publicProfile(handle);
      if (p) {
        this.reddit.recordMetric(guildId, 'bluesky', 'followers', p.followers, 'bluesky-public-api');
        this.reddit.recordMetric(guildId, 'bluesky', 'posts', p.posts, 'bluesky-public-api');
      }
    }
  }

  // ── Bot-commands hygiene ───────────────────────────────────────────────────

  isChannel(guildId: string, channelId: string, parentId: string | null, key: string): boolean {
    const id = this.store.channelId(guildId, key);
    return !!id && (channelId === id || parentId === id);
  }

  /** The channel behind a thread (for "is this #epoch-assistant or one of its threads"). */
  static parentOf(ch: { type: ChannelType; parentId: string | null } | null): string | null {
    if (!ch) return null;
    return ch.type === ChannelType.PublicThread ||
      ch.type === ChannelType.PrivateThread ||
      ch.type === ChannelType.AnnouncementThread
      ? ch.parentId
      : null;
  }
}

export { DISBOARD_BOT_ID };
