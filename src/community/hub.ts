/**
 * CommunityHub: the Discord side of the community system. Owns the services and does every Discord
 * call for them through official bot APIs: sending/editing EPOCH's own messages, assigning the opt-in
 * reminder role, reading invites (Manage Server), and resolving partner invites (no joining).
 */
import {
  ChannelType,
  InteractionType,
  PermissionFlagsBits,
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
import { BlueskyClient, credentialsFromEnv } from '../integrations/bluesky.js';
import { BlueskyDrafts, draftText, type DraftKind, type DraftRow } from './blueskyDrafts.js';
import { blueskyReview } from './socialRender.js';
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
  readonly bluesky: BlueskyDrafts;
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
    this.bluesky = new BlueskyDrafts(db, clock);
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
    payload: Payload,
  ): Promise<{ channelId: string; messageId: string } | null> {
    const id = this.store.channelId(guildId, channelKey);
    if (!id) return null;
    const ch = await this.textChannel(guildId, id);
    if (!ch) return null;
    const m = await ch.send(payload);
    return { channelId: id, messageId: m.id };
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

  /** messageCreate / messageUpdate from bots. Returns true when a promotion was recorded. */
  async onBotMessage(m: Message | PartialMessage): Promise<boolean> {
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
    if (e.source === 'detected' && e.channelId) {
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
        await this.proposeBluesky(
          guild.id,
          'milestone',
          draftText.milestone(th, this.socials.invite(guild.id)),
          {
            sourceRef: `milestone:${th}`,
          },
        ).catch((err) => this.log.warn({ err }, 'bluesky milestone draft failed'));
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

  async socialModel(guildId: string): Promise<SocialModel> {
    const guild = await this.client.guilds.fetch(guildId);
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
    return expansionAnnouncement(this.look(guildId), await this.socialModel(guildId), publishedAt);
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
        await this.proposeBluesky(
          guildId,
          'announcement',
          draftText.announcement({
            invite: this.socials.invite(guildId),
            reddit: this.socials.get(guildId, 'reddit')?.url ?? null,
          }),
          { sourceRef: `expansion:${sent.messageId}` },
        ).catch((err) => this.log.warn({ err }, 'bluesky announcement draft failed'));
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

  // ── Bluesky (staff-approved posting) ─────────────────────────────────────────

  blueskyState(guildId: string): { enabled: boolean; configured: boolean } {
    return {
      enabled: this.settings.get(guildId).community.bluesky.enabled,
      configured: credentialsFromEnv() !== null,
    };
  }

  /**
   * Draft a Bluesky post and put it in front of staff. Returns 'disabled' while the integration is off,
   * 'duplicate' when this source already has a draft, or the new draft.
   */
  async proposeBluesky(
    guildId: string,
    kind: DraftKind,
    text: string,
    opts: { sourceRef?: string; createdBy?: string } = {},
  ): Promise<DraftRow | 'disabled' | 'duplicate'> {
    const cfg = this.settings.get(guildId).community.bluesky;
    if (!cfg.enabled) return 'disabled';
    const d = this.bluesky.create(guildId, kind, text, opts);
    if (!d) return 'duplicate';
    const sent = await this.send(guildId, cfg.reviewChannel, blueskyReview(this.look(guildId), d));
    if (sent) this.bluesky.setReview(d.id, sent.channelId, sent.messageId);
    return this.bluesky.get(d.id)!;
  }

  /** Post an approved draft (at most once). Caller has verified administrator access. */
  async approveBluesky(
    id: number,
    actorId: string,
  ): Promise<
    | { status: 'posted'; url: string }
    | { status: 'gone' | 'not-configured' }
    | { status: 'failed'; error: string }
  > {
    const d = this.bluesky.get(id);
    if (!d || !['pending', 'failed'].includes(d.status)) return { status: 'gone' };
    const client = this.blueskyClient();
    if (!client) return { status: 'not-configured' };
    if (!this.bluesky.claim(id, actorId)) return { status: 'gone' };
    try {
      const r = await client.post(d.text);
      this.bluesky.posted(id, r.uri, r.url);
      await this.refreshBlueskyReview(id);
      return { status: 'posted', url: r.url };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.bluesky.failed(id, error);
      await this.refreshBlueskyReview(id);
      return { status: 'failed', error };
    }
  }

  async discardBluesky(id: number, actorId: string): Promise<boolean> {
    const ok = this.bluesky.discard(id, actorId);
    if (ok) await this.refreshBlueskyReview(id);
    return ok;
  }

  private async refreshBlueskyReview(id: number): Promise<void> {
    const d = this.bluesky.get(id);
    if (!d?.review_channel_id || !d.review_message_id) return;
    await this.edit(
      d.guild_id,
      d.review_channel_id,
      d.review_message_id,
      blueskyReview(this.look(d.guild_id), d),
    ).catch(() => undefined);
  }

  /** Hook for the Intelligence Network: a published breakthrough becomes a Bluesky draft. */
  async onBreakthrough(guildId: string, item: { id: number; title: string; url: string }): Promise<void> {
    if (!this.settings.get(guildId).community.bluesky.drafts.breakthroughs) return;
    await this.proposeBluesky(guildId, 'breakthrough', draftText.breakthrough(item.title, item.url), {
      sourceRef: `item:${item.id}`,
    });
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
