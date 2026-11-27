/**
 * Community promotion engine: compliant tracking of *manual* server-directory promotions.
 *
 * Detection only ever observes the directory bot's own public reply to a member's slash command
 * (official gateway events + Discord interaction metadata). Each successful promotion is recorded once
 * (UNIQUE event IDs), starts a cooldown taken from the provider's configured cooldown, and schedules one
 * persistent reminder cycle. Nothing here can execute, simulate or automate a bump or a vote.
 */
import type { Database } from '../database/db.js';
import { CONTRIBUTION_ROLE_KEYS, type ContributionTier } from '../templates/architecture.js';
import type { CommunitySettings } from '../configuration/guildSettings.js';
import { periodStart, quietUntil, type Period } from './time.js';
import type { ProviderRegistry, ProviderRow } from './providers.js';

// ── Detection ────────────────────────────────────────────────────────────────

/** The parts of a Discord message detection needs (built from discord.js Message in production). */
export interface ObservedMessage {
  id: string;
  guildId: string | null;
  channelId: string;
  authorId: string;
  authorIsBot: boolean;
  webhookId: string | null;
  /** interactionMetadata.type === ApplicationCommand */
  fromSlashCommand: boolean;
  /** The command name, when Discord still supplies it (MessageInteraction.commandName). */
  commandName: string | null;
  /** interactionMetadata.user.id — the member who ran the command. */
  invokerId: string | null;
  embeds: Array<{ title?: string | null; description?: string | null; imageUrl?: string | null }>;
  content: string;
}

export type Detection =
  | { kind: 'success'; userId: string | null }
  | { kind: 'cooldown'; waitMinutes: number | null }
  | { kind: 'ignored'; reason: string };

const SUCCESS = [/\bbump done\b/i, /\bbumped\b.*\bsuccess/i];
const SUCCESS_IMAGE = /bot-command-image-bump/i;
const COOLDOWN = [
  /please wait another\s+(\d+)\s+minute/i,
  /\bwait\b.*\buntil the server can be bumped/i,
  /cooldown/i,
];

/**
 * Classify a directory bot reply. Authenticity: the author must be the provider's configured bot user
 * (bots cannot spoof another user ID; webhooks are rejected), the message must be in a guild, and it must
 * be a slash-command response. Only an explicit success indicator counts; anything else is ignored.
 */
export function classifyReply(
  m: ObservedMessage,
  provider: Pick<ProviderRow, 'botId' | 'command'>,
): Detection {
  if (!m.guildId) return { kind: 'ignored', reason: 'not in a guild' };
  if (!provider.botId || m.authorId !== provider.botId || !m.authorIsBot)
    return { kind: 'ignored', reason: 'not the directory bot' };
  // Slash-command replies are delivered through the application's own interaction webhook, so a genuine
  // DISBOARD reply has webhook_id === DISBOARD's ID. Any other webhook (e.g. a channel webhook named
  // "DISBOARD") is rejected; channel webhooks cannot carry another user's ID.
  if (m.webhookId && m.webhookId !== m.authorId) return { kind: 'ignored', reason: 'webhook message' };
  if (!m.fromSlashCommand) return { kind: 'ignored', reason: 'not a slash-command response' };
  if (m.commandName && provider.command && m.commandName !== provider.command)
    return { kind: 'ignored', reason: `response to /${m.commandName}` };
  const text = [m.content, ...m.embeds.flatMap((e) => [e.title ?? '', e.description ?? ''])].join('\n');
  for (const re of COOLDOWN) {
    const hit = re.exec(text);
    if (hit) return { kind: 'cooldown', waitMinutes: hit[1] ? Number(hit[1]) : null };
  }
  const success =
    SUCCESS.some((re) => re.test(text)) ||
    m.embeds.some((e) => !!e.imageUrl && SUCCESS_IMAGE.test(e.imageUrl));
  if (!success) return { kind: 'ignored', reason: 'no success indicator' };
  // Attribution only from Discord's interaction metadata — never from mentions or message text.
  return { kind: 'success', userId: m.invokerId && /^\d{17,20}$/.test(m.invokerId) ? m.invokerId : null };
}

// ── Persistence ──────────────────────────────────────────────────────────────

export interface EventRow {
  id: number;
  guild_id: string;
  provider_key: string;
  event_id: string;
  user_id: string | null;
  source: 'detected' | 'manual';
  recorded_by: string | null;
  channel_id: string | null;
  note: string | null;
  created_at: number;
}

export interface ReminderRow {
  id: number;
  guild_id: string;
  provider_key: string;
  cycle_event: number;
  due_at: number;
  status: 'scheduled' | 'sent' | 'superseded' | 'cancelled';
  sent_at: number | null;
  message_id: string | null;
  channel_id: string | null;
  followups_sent: number;
  next_followup_at: number | null;
}

export interface RecordInput {
  guildId: string;
  providerKey: string;
  eventId: string;
  userId: string | null;
  source: 'detected' | 'manual';
  recordedBy?: string | null;
  channelId?: string | null;
  note?: string | null;
  at?: number;
}

export interface RecordResult {
  recorded: boolean;
  event?: EventRow;
  nextEligibleAt: number | null;
  /** EPOCH's own reminder messages from the previous cycle (eligible for cleanup). */
  staleReminders: Array<{ channelId: string; messageId: string }>;
  /** All-time attributed count for the member (only when recorded and attributed). */
  memberTotal?: number;
}

export interface Stats {
  total: number;
  today: number;
  week: number;
  month: number;
  attributed: number;
  unattributed: number;
  contributors: number;
}

export type ReminderDecision =
  | { action: 'send'; mention: boolean; followUp: boolean }
  | { action: 'defer'; until: number; reason: string }
  | { action: 'drop'; reason: string };

/**
 * Pure reminder policy: quiet hours defer, the 24 h ceiling defers, a disabled provider or reminders
 * switched off drop the reminder. Follow-ups never mention the role.
 */
export function decideReminder(
  r: Pick<ReminderRow, 'status' | 'followups_sent'>,
  provider: Pick<ProviderRow, 'enabled' | 'reminders'>,
  cfg: CommunitySettings['promotion'],
  tz: string,
  now: number,
  sentLast24h: number,
  oldestSentLast24h: number | null,
): ReminderDecision {
  if (!provider.enabled || !provider.reminders || !cfg.reminders)
    return { action: 'drop', reason: 'reminders disabled' };
  const followUp = r.status === 'sent';
  if (followUp && r.followups_sent >= cfg.followUpMinutes.length)
    return { action: 'drop', reason: 'no follow-ups left' };
  if (cfg.quietHours.enabled) {
    const until = quietUntil(now, tz, cfg.quietHours.start, cfg.quietHours.end);
    if (until) return { action: 'defer', until, reason: 'quiet hours' };
  }
  if (sentLast24h >= cfg.maxPerDay)
    return {
      action: 'defer',
      until: (oldestSentLast24h ?? now) + 24 * 3_600_000 + 1000,
      reason: 'daily reminder ceiling',
    };
  return { action: 'send', mention: !followUp && cfg.mentionRole, followUp };
}

export function tierFor(count: number, t: CommunitySettings['promotion']['thresholds']): ContributionTier[] {
  const out: ContributionTier[] = [];
  if (count >= t.supporter) out.push('community-supporter');
  if (count >= t.advocate) out.push('community-advocate');
  if (count >= t.ambassador) out.push('epoch-ambassador');
  return out;
}

export class PromotionService {
  constructor(
    private readonly db: Database,
    readonly providers: ProviderRegistry,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Record one successful promotion exactly once; starts the cooldown and the next reminder cycle. */
  record(input: RecordInput): RecordResult {
    const provider = this.providers.get(input.guildId, input.providerKey);
    if (!provider) throw new Error(`Unknown provider \`${input.providerKey}\`.`);
    const at = input.at ?? this.clock();
    return this.db.tx(() => {
      const ins = this.db.run(
        `INSERT OR IGNORE INTO promotion_events (guild_id, provider_key, event_id, user_id, source, recorded_by, channel_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.guildId,
          input.providerKey,
          input.eventId,
          input.userId,
          input.source,
          input.recordedBy ?? null,
          input.channelId ?? null,
          input.note ?? null,
          at,
        ],
      );
      if (!ins.changes)
        return {
          recorded: false,
          nextEligibleAt: this.nextEligible(input.guildId, input.providerKey),
          staleReminders: [],
        };
      const event = this.db.get<EventRow>('SELECT * FROM promotion_events WHERE id = ?', [
        ins.lastInsertRowid,
      ])!;
      this.db.run(
        'UPDATE promotion_listings SET last_promotion_at = MAX(COALESCE(last_promotion_at, 0), ?), updated_at = ? WHERE guild_id = ? AND provider_key = ?',
        [at, this.clock(), input.guildId, input.providerKey],
      );
      const stale = this.db.all<{ channel_id: string; message_id: string }>(
        `SELECT channel_id, message_id FROM promotion_reminders WHERE guild_id = ? AND provider_key = ? AND status = 'sent'
           AND message_id IS NOT NULL AND channel_id IS NOT NULL`,
        [input.guildId, input.providerKey],
      );
      this.db.run(
        `UPDATE promotion_reminders SET status = 'superseded', next_followup_at = NULL, updated_at = ?
         WHERE guild_id = ? AND provider_key = ? AND status IN ('scheduled','sent')`,
        [this.clock(), input.guildId, input.providerKey],
      );
      // A record that is older than the latest event (late manual entry) must not move the cooldown back.
      const latest = this.lastEvent(input.guildId, input.providerKey)!;
      if (provider.cooldownSeconds && provider.reminders) this.scheduleFor(latest, provider.cooldownSeconds);
      const memberTotal = input.userId ? this.memberCount(input.guildId, input.userId, 0) : undefined;
      return {
        recorded: true,
        event,
        nextEligibleAt: this.nextEligible(input.guildId, input.providerKey),
        staleReminders: stale.map((s) => ({ channelId: s.channel_id, messageId: s.message_id })),
        ...(memberTotal !== undefined ? { memberTotal } : {}),
      };
    });
  }

  private scheduleFor(event: EventRow, cooldownSeconds: number) {
    const t = this.clock();
    this.db.run(
      `INSERT OR IGNORE INTO promotion_reminders (guild_id, provider_key, cycle_event, due_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'scheduled', ?, ?)`,
      [event.guild_id, event.provider_key, event.id, event.created_at + cooldownSeconds * 1000, t, t],
    );
  }

  /**
   * Restart recovery: make sure the latest cycle of every reminder-enabled provider has its reminder
   * (e.g. after reminders were re-enabled or the cooldown was configured later). Never creates a second
   * reminder for a cycle (UNIQUE), and never re-sends one that was sent.
   */
  ensureReminders(guildId: string): number {
    let created = 0;
    for (const p of this.providers.all(guildId)) {
      if (!p.enabled || !p.reminders || !p.cooldownSeconds) continue;
      const last = this.lastEvent(guildId, p.key);
      if (!last) continue;
      const r = this.db.run(
        `INSERT OR IGNORE INTO promotion_reminders (guild_id, provider_key, cycle_event, due_at, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'scheduled', ?, ?)`,
        [guildId, p.key, last.id, last.created_at + p.cooldownSeconds * 1000, this.clock(), this.clock()],
      );
      created += r.changes;
    }
    return created;
  }

  lastEvent(guildId: string, providerKey: string): EventRow | undefined {
    return this.db.get<EventRow>(
      'SELECT * FROM promotion_events WHERE guild_id = ? AND provider_key = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      [guildId, providerKey],
    );
  }

  /** Next eligible time from the provider's configured cooldown; null when unknown. */
  nextEligible(guildId: string, providerKey: string): number | null {
    const p = this.providers.get(guildId, providerKey);
    const last = this.lastEvent(guildId, providerKey);
    if (!p?.cooldownSeconds || !last) return null;
    return last.created_at + p.cooldownSeconds * 1000;
  }

  /** 'available' | 'cooldown' | 'unknown' (no recorded promotion or no known cooldown). */
  availability(
    guildId: string,
    providerKey: string,
    now = this.clock(),
  ): 'available' | 'cooldown' | 'unknown' {
    const p = this.providers.get(guildId, providerKey);
    if (!p?.cooldownSeconds) return 'unknown';
    const next = this.nextEligible(guildId, providerKey);
    if (next === null) return 'unknown';
    return next <= now ? 'available' : 'cooldown';
  }

  stats(guildId: string, tz: string, providerKey?: string, now = this.clock()): Stats {
    const where = providerKey ? 'AND provider_key = ?' : '';
    const args = (since: number) => (providerKey ? [guildId, providerKey, since] : [guildId, since]);
    const count = (since: number) =>
      this.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM promotion_events WHERE guild_id = ? ${where} AND created_at >= ?`,
        args(since),
      )?.n ?? 0;
    const agg = this.db.get<{ a: number; u: number; c: number }>(
      `SELECT SUM(CASE WHEN user_id IS NOT NULL THEN 1 ELSE 0 END) AS a, SUM(CASE WHEN user_id IS NULL THEN 1 ELSE 0 END) AS u,
              COUNT(DISTINCT user_id) AS c FROM promotion_events WHERE guild_id = ? ${where} AND created_at >= ?`,
      args(0),
    );
    return {
      total: count(0),
      today: count(periodStart('daily', tz, now)),
      week: count(periodStart('weekly', tz, now)),
      month: count(periodStart('monthly', tz, now)),
      attributed: agg?.a ?? 0,
      unattributed: agg?.u ?? 0,
      contributors: agg?.c ?? 0,
    };
  }

  /** Reliably attributed promotions only, ranked; ties broken by who reached the count first. */
  leaderboard(guildId: string, period: Period, tz: string, limit = 10, now = this.clock()) {
    return this.db.all<{ user_id: string; bumps: number; last_at: number }>(
      `SELECT user_id, COUNT(*) AS bumps, MAX(created_at) AS last_at FROM promotion_events
       WHERE guild_id = ? AND user_id IS NOT NULL AND created_at >= ?
       GROUP BY user_id ORDER BY bumps DESC, MAX(created_at) ASC LIMIT ?`,
      [guildId, periodStart(period, tz, now), limit],
    );
  }

  memberCount(guildId: string, userId: string, since: number): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM promotion_events WHERE guild_id = ? AND user_id = ? AND created_at >= ?',
        [guildId, userId, since],
      )?.n ?? 0
    );
  }

  memberStats(guildId: string, userId: string, tz: string, now = this.clock()) {
    const all = this.memberCount(guildId, userId, 0);
    const rank =
      all === 0
        ? null
        : (this.db.get<{ n: number }>(
            `SELECT COUNT(*) AS n FROM (SELECT user_id, COUNT(*) AS c FROM promotion_events WHERE guild_id = ? AND user_id IS NOT NULL
               GROUP BY user_id HAVING c > ?)`,
            [guildId, all],
          )?.n ?? 0) + 1;
    const history = this.db.all<{ provider_key: string; created_at: number; source: string }>(
      'SELECT provider_key, created_at, source FROM promotion_events WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 10',
      [guildId, userId],
    );
    return {
      all,
      today: this.memberCount(guildId, userId, periodStart('daily', tz, now)),
      week: this.memberCount(guildId, userId, periodStart('weekly', tz, now)),
      month: this.memberCount(guildId, userId, periodStart('monthly', tz, now)),
      rank,
      history,
    };
  }

  // ── Reminders ──────────────────────────────────────────────────────────────

  /** Scheduled reminders that are due, and sent reminders whose next follow-up is due. */
  due(now = this.clock()): ReminderRow[] {
    return this.db.all<ReminderRow>(
      `SELECT * FROM promotion_reminders WHERE (status = 'scheduled' AND due_at <= ?)
         OR (status = 'sent' AND next_followup_at IS NOT NULL AND next_followup_at <= ?) ORDER BY due_at`,
      [now, now],
    );
  }

  scheduled(guildId: string): ReminderRow[] {
    return this.db.all<ReminderRow>(
      `SELECT * FROM promotion_reminders WHERE guild_id = ? AND (status = 'scheduled' OR next_followup_at IS NOT NULL) ORDER BY due_at`,
      [guildId],
    );
  }

  sentWindow(guildId: string, now = this.clock()): { count: number; oldest: number | null } {
    const since = now - 24 * 3_600_000;
    // Each sent reminder counts once, each follow-up once more (tracked in audit-free counters).
    const r = this.db.get<{ n: number; o: number | null }>(
      `SELECT COALESCE(SUM(1 + followups_sent), 0) AS n, MIN(sent_at) AS o FROM promotion_reminders
       WHERE guild_id = ? AND sent_at IS NOT NULL AND sent_at >= ?`,
      [guildId, since],
    );
    return { count: r?.n ?? 0, oldest: r?.o ?? null };
  }

  defer(id: number, until: number): void {
    this.db.run(
      `UPDATE promotion_reminders SET due_at = CASE WHEN status = 'scheduled' THEN ? ELSE due_at END,
         next_followup_at = CASE WHEN status = 'sent' THEN ? ELSE next_followup_at END, updated_at = ? WHERE id = ?`,
      [until, until, this.clock(), id],
    );
  }

  drop(id: number): void {
    this.db.run(
      `UPDATE promotion_reminders SET status = CASE WHEN status = 'scheduled' THEN 'cancelled' ELSE status END,
         next_followup_at = NULL, updated_at = ? WHERE id = ?`,
      [this.clock(), id],
    );
  }

  /**
   * Claim a due reminder before sending (compare-and-set on its state), so overlapping ticks or a
   * restart in the middle of a tick can never send the same reminder twice.
   */
  claim(r: ReminderRow): boolean {
    const t = this.clock();
    if (r.status === 'scheduled')
      return (
        this.db.run(
          `UPDATE promotion_reminders SET status = 'sent', sent_at = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'`,
          [t, t, r.id],
        ).changes === 1
      );
    return (
      this.db.run(
        `UPDATE promotion_reminders SET followups_sent = followups_sent + 1, next_followup_at = NULL, updated_at = ?
         WHERE id = ? AND status = 'sent' AND followups_sent = ?`,
        [t, r.id, r.followups_sent],
      ).changes === 1
    );
  }

  /** After a successful send: remember the message and schedule the next follow-up (if any). */
  sent(id: number, channelId: string, messageId: string, followUpMinutes: number[]): void {
    const r = this.db.get<ReminderRow>('SELECT * FROM promotion_reminders WHERE id = ?', [id]);
    if (!r || r.status !== 'sent') return;
    const nextOffset = followUpMinutes[r.followups_sent];
    this.db.run(
      'UPDATE promotion_reminders SET channel_id = ?, message_id = ?, next_followup_at = ?, updated_at = ? WHERE id = ?',
      [
        channelId,
        messageId,
        nextOffset !== undefined ? (r.sent_at ?? this.clock()) + nextOffset * 60_000 : null,
        this.clock(),
        id,
      ],
    );
  }

  // ── Subscriptions & milestones ─────────────────────────────────────────────

  setSubscribed(guildId: string, userId: string, subscribed: boolean): void {
    this.db.run(
      `INSERT INTO promotion_subscriptions (guild_id, user_id, subscribed, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET subscribed = excluded.subscribed, updated_at = excluded.updated_at`,
      [guildId, userId, subscribed, this.clock()],
    );
  }

  subscriberCount(guildId: string): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM promotion_subscriptions WHERE guild_id = ? AND subscribed = 1',
        [guildId],
      )?.n ?? 0
    );
  }

  /** Tiers newly reached by a member (recorded as awarded; caller assigns the roles). */
  newTiers(
    guildId: string,
    userId: string,
    thresholds: CommunitySettings['promotion']['thresholds'],
  ): ContributionTier[] {
    const count = this.memberCount(guildId, userId, 0);
    const out: ContributionTier[] = [];
    for (const tier of tierFor(count, thresholds)) {
      const r = this.db.run(
        'INSERT OR IGNORE INTO contribution_milestones (guild_id, user_id, tier, bumps, awarded_at) VALUES (?, ?, ?, ?, ?)',
        [guildId, userId, tier, count, this.clock()],
      );
      if (r.changes) out.push(tier);
    }
    return out;
  }

  tiers(): readonly ContributionTier[] {
    return CONTRIBUTION_ROLE_KEYS;
  }

  /** Everything recorded, for /promotion export (CSV-ready rows). */
  exportEvents(guildId: string) {
    return this.db.all<EventRow>('SELECT * FROM promotion_events WHERE guild_id = ? ORDER BY created_at', [
      guildId,
    ]);
  }
}
