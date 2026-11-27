/**
 * Server-directory providers. Every built-in records what its official documentation says — and, where
 * no current official documentation could be verified, says so: unverified providers are registered as
 * manual listing entries only, with no cooldown, no reminders and no detection until an administrator
 * reviews the provider's rules and configures it.
 *
 * EPOCH never executes, simulates or automates a directory's bump/vote. It only reminds members, observes
 * the directory bot's own public reply to a member's manual command, and keeps statistics.
 */
import type { Database } from '../database/db.js';
import { botIdOf } from '../templates/directoryBots.js';

export const PROVIDER_METHODS = ['slash-command', 'website-bump', 'website-vote', 'listing-only'] as const;
export type ProviderMethod = (typeof PROVIDER_METHODS)[number];
export type Verification = 'bot-message' | 'manual' | 'none';

export interface ProviderDef {
  key: string;
  name: string;
  website: string | null;
  method: ProviderMethod;
  botId: string | null;
  command: string | null;
  cooldownSeconds: number | null;
  verification: Verification;
  policyStatus: 'verified' | 'unverified';
  policyNotes: string;
  instructions: string;
  reminders: boolean;
  enabled: boolean;
}

export interface ProviderRow extends ProviderDef {
  builtin: boolean;
  policyCheckedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Date the built-in policy notes were last checked against the providers' own documentation. */
export const POLICY_CHECKED = Date.UTC(2026, 10, 26);

export const DISBOARD_BOT_ID = botIdOf('disboard');
export const TOPGG_BOT_ID = botIdOf('topgg');

const UNVERIFIED =
  'Current official rules and cooldown could not be verified from the provider’s own documentation. ' +
  'Registered as a manual listing only: no cooldown, reminders or detection until an administrator reviews the rules and configures it with /promotion configure.';

export const BUILTIN_PROVIDERS: ProviderDef[] = [
  {
    key: 'disboard',
    name: 'DISBOARD',
    website: 'https://disboard.org',
    method: 'slash-command',
    botId: DISBOARD_BOT_ID,
    command: 'bump',
    cooldownSeconds: 2 * 3600,
    verification: 'bot-message',
    policyStatus: 'verified',
    policyNotes:
      'Members bump manually with DISBOARD’s **/bump**, once every 2 hours. Automated bumping (scripts, self-bots, user tokens, simulated commands) is prohibited and can get the server delisted. EPOCH only reminds and observes DISBOARD’s public success reply.',
    instructions:
      'Type **/bump** in this channel and pick the command from **DISBOARD**, not another bot. DISBOARD replies with **Bump done** when it worked. If it says to wait, the server was bumped recently.',
    reminders: true,
    enabled: true,
  },
  {
    key: 'topgg',
    name: 'Top.gg',
    website: 'https://top.gg',
    method: 'website-vote',
    botId: TOPGG_BOT_ID,
    command: 'vote',
    cooldownSeconds: 12 * 3600,
    verification: 'manual',
    policyStatus: 'verified',
    policyNotes:
      'Each member may vote once every 12 hours per listing, on the website or through the Top.gg bot’s /vote. Votes are personal; automated or incentivised vote farming is not allowed. EPOCH never votes and offers no rewards for votes.',
    instructions:
      'Open the listing page and press **Vote** while signed in to your own account. You can vote again after 12 hours.',
    reminders: false,
    enabled: false,
  },
  {
    key: 'discordme',
    name: 'Discord.me',
    website: 'https://discord.me',
    method: 'website-bump',
    // DS.ME — Discord.me's companion bot (bumps themselves still happen on the website).
    botId: botIdOf('discordme'),
    command: null,
    cooldownSeconds: 6 * 3600,
    verification: 'manual',
    policyStatus: 'verified',
    policyNotes:
      'Bumps happen on the website, by the listing owner or team members, in fixed 6-hour windows (GMT). There is no Discord command; EPOCH cannot observe these bumps, so staff record them manually.',
    instructions: 'Listing team members bump from the Discord.me dashboard (one bump per 6-hour window).',
    reminders: false,
    enabled: false,
  },
  ...(
    [
      ['discadia', 'Discadia', 'https://discadia.com', botIdOf('discadia')],
      ['discordservers', 'DiscordServers', 'https://discordservers.com', botIdOf('discordservers')],
      ['discords', 'Discords.com', 'https://discords.com', null],
      ['discolisting', 'DiscoListing', null, botIdOf('discolisting')],
      ['discordhome', 'DiscordHome', 'https://discordhome.com', botIdOf('discordhome')],
      ['tdl', 'TDL', null, botIdOf('tdl')],
      ['disradar', 'Disradar', null, botIdOf('disradar')],
    ] as const
  ).map(([key, name, website, botId]): ProviderDef => ({
    key,
    name,
    website,
    method: 'listing-only',
    botId,
    command: null,
    cooldownSeconds: null,
    verification: 'manual',
    policyStatus: 'unverified',
    policyNotes: UNVERIFIED,
    instructions: 'Follow the directory’s own instructions on its website.',
    reminders: false,
    enabled: false,
  })),
];

interface DbRow {
  key: string;
  name: string;
  website: string | null;
  method: ProviderMethod;
  bot_id: string | null;
  command: string | null;
  cooldown_seconds: number | null;
  verification: Verification;
  policy_status: 'verified' | 'unverified';
  policy_notes: string | null;
  policy_checked_at: number | null;
  instructions: string | null;
  reminders: number;
  enabled: number;
  builtin: number;
  created_at: number;
  updated_at: number;
}

const toRow = (r: DbRow): ProviderRow => ({
  key: r.key,
  name: r.name,
  website: r.website,
  method: r.method,
  botId: r.bot_id,
  command: r.command,
  cooldownSeconds: r.cooldown_seconds,
  verification: r.verification,
  policyStatus: r.policy_status,
  policyNotes: r.policy_notes ?? '',
  instructions: r.instructions ?? '',
  reminders: !!r.reminders,
  enabled: !!r.enabled,
  builtin: !!r.builtin,
  policyCheckedAt: r.policy_checked_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const KEY_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

/** Why a provider configuration would be unsafe or impossible (null = acceptable). */
export function providerProblem(
  p: Pick<
    ProviderDef,
    'method' | 'botId' | 'cooldownSeconds' | 'verification' | 'reminders' | 'policyStatus'
  >,
): string | null {
  if (p.verification === 'bot-message' && !p.botId)
    return 'Bot-message detection needs the directory bot’s user ID.';
  if (p.verification === 'bot-message' && p.method !== 'slash-command')
    return 'Only slash-command directories reply in Discord; use manual verification.';
  if (p.reminders && !p.cooldownSeconds) return 'Reminders need the provider’s actual cooldown.';
  if (p.reminders && p.policyStatus !== 'verified')
    return 'Review the provider’s rules and mark the policy as verified before enabling reminders.';
  return null;
}

export class ProviderRegistry {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Insert missing built-ins (never overwrites an administrator's edits). Returns how many were added. */
  seed(guildId: string): number {
    const t = this.clock();
    let added = 0;
    for (const p of BUILTIN_PROVIDERS) {
      const r = this.db.run(
        `INSERT OR IGNORE INTO promotion_providers (guild_id, key, name, website, method, bot_id, command, cooldown_seconds,
           verification, policy_status, policy_notes, policy_checked_at, instructions, reminders, enabled, builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          guildId,
          p.key,
          p.name,
          p.website,
          p.method,
          p.botId,
          p.command,
          p.cooldownSeconds,
          p.verification,
          p.policyStatus,
          p.policyNotes,
          POLICY_CHECKED,
          p.instructions,
          p.reminders,
          p.enabled,
          t,
          t,
        ],
      );
      // Backfill a directory bot ID learned after the provider was first seeded (never overrides an edit).
      if (!r.changes && p.botId)
        this.db.run(
          'UPDATE promotion_providers SET bot_id = ? WHERE guild_id = ? AND key = ? AND builtin = 1 AND bot_id IS NULL',
          [p.botId, guildId, p.key],
        );
      if (r.changes) {
        added++;
        this.db.run(
          `INSERT OR IGNORE INTO promotion_listings (guild_id, provider_key, status, created_at, updated_at) VALUES (?, ?, 'draft', ?, ?)`,
          [guildId, p.key, t, t],
        );
      }
    }
    return added;
  }

  all(guildId: string): ProviderRow[] {
    return this.db
      .all<DbRow>(
        'SELECT * FROM promotion_providers WHERE guild_id = ? ORDER BY builtin DESC, enabled DESC, name',
        [guildId],
      )
      .map(toRow);
  }

  get(guildId: string, key: string): ProviderRow | undefined {
    const r = this.db.get<DbRow>('SELECT * FROM promotion_providers WHERE guild_id = ? AND key = ?', [
      guildId,
      key,
    ]);
    return r ? toRow(r) : undefined;
  }

  /** Enabled providers whose bot replies are observed (authenticity = this bot ID). */
  detectableByBot(guildId: string, botId: string): ProviderRow[] {
    return this.all(guildId).filter(
      (p) =>
        p.enabled && p.verification === 'bot-message' && p.method === 'slash-command' && p.botId === botId,
    );
  }

  add(guildId: string, p: ProviderDef): void {
    if (!KEY_RE.test(p.key)) throw new Error('Provider keys are 2–32 lowercase letters, digits or hyphens.');
    if (this.get(guildId, p.key)) throw new Error(`A provider with key \`${p.key}\` already exists.`);
    const problem = providerProblem(p);
    if (problem) throw new Error(problem);
    const t = this.clock();
    this.db.tx(() => {
      this.db.run(
        `INSERT INTO promotion_providers (guild_id, key, name, website, method, bot_id, command, cooldown_seconds,
           verification, policy_status, policy_notes, policy_checked_at, instructions, reminders, enabled, builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          guildId,
          p.key,
          p.name,
          p.website,
          p.method,
          p.botId,
          p.command,
          p.cooldownSeconds,
          p.verification,
          p.policyStatus,
          p.policyNotes,
          p.policyStatus === 'verified' ? t : null,
          p.instructions,
          p.reminders,
          p.enabled,
          t,
          t,
        ],
      );
      this.db.run(
        `INSERT OR IGNORE INTO promotion_listings (guild_id, provider_key, status, created_at, updated_at) VALUES (?, ?, 'draft', ?, ?)`,
        [guildId, p.key, t, t],
      );
    });
  }

  /** Apply a validated partial update. Throws with a member-readable message when unsafe. */
  update(guildId: string, key: string, patch: Partial<ProviderDef>): ProviderRow {
    const cur = this.get(guildId, key);
    if (!cur) throw new Error(`Unknown provider \`${key}\`.`);
    const next = { ...cur, ...patch };
    const problem = providerProblem(next);
    if (problem) throw new Error(problem);
    const policyChecked =
      patch.policyStatus === 'verified' && cur.policyStatus !== 'verified'
        ? this.clock()
        : cur.policyCheckedAt;
    this.db.run(
      `UPDATE promotion_providers SET name = ?, website = ?, method = ?, bot_id = ?, command = ?, cooldown_seconds = ?,
         verification = ?, policy_status = ?, policy_notes = ?, policy_checked_at = ?, instructions = ?, reminders = ?,
         enabled = ?, updated_at = ? WHERE guild_id = ? AND key = ?`,
      [
        next.name,
        next.website,
        next.method,
        next.botId,
        next.command,
        next.cooldownSeconds,
        next.verification,
        next.policyStatus,
        next.policyNotes,
        policyChecked,
        next.instructions,
        next.reminders,
        next.enabled,
        this.clock(),
        guildId,
        key,
      ],
    );
    return this.get(guildId, key)!;
  }

  /** Remove a custom provider. Built-ins can only be disabled (their history stays meaningful). */
  remove(guildId: string, key: string): boolean {
    const cur = this.get(guildId, key);
    if (!cur) return false;
    if (cur.builtin) throw new Error('Built-in providers cannot be removed — disable them instead.');
    return (
      this.db.run('DELETE FROM promotion_providers WHERE guild_id = ? AND key = ?', [guildId, key]).changes >
      0
    );
  }
}

// ── Listings ───────────────────────────────────────────────────────────────

export const LISTING_STATUSES = [
  'draft',
  'submitted',
  'pending-review',
  'approved',
  'rejected',
  'suspended',
  'inactive',
] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export interface ListingRow {
  provider_key: string;
  listing_url: string | null;
  vote_url: string | null;
  description: string | null;
  /** Shown to members by /listings, /support and announcements. */
  public: number;
  listing_id: string | null;
  status: ListingStatus;
  submitted_at: number | null;
  approved_at: number | null;
  status_set_by: string | null;
  last_promotion_at: number | null;
  recruitment_source: string | null;
  features: string;
  notes: string | null;
  updated_at: number;
}

export function listings(db: Database, guildId: string): ListingRow[] {
  return db.all<ListingRow>(
    'SELECT l.* FROM promotion_listings l JOIN promotion_providers p ON p.guild_id = l.guild_id AND p.key = l.provider_key WHERE l.guild_id = ? ORDER BY p.builtin DESC, p.name',
    [guildId],
  );
}

export function updateListing(
  db: Database,
  guildId: string,
  providerKey: string,
  actorId: string,
  patch: {
    url?: string | null;
    voteUrl?: string | null;
    description?: string | null;
    public?: boolean;
    listingId?: string | null;
    status?: ListingStatus;
    notes?: string | null;
    source?: string | null;
  },
  now = Date.now(),
): ListingRow {
  const cur = db.get<ListingRow>('SELECT * FROM promotion_listings WHERE guild_id = ? AND provider_key = ?', [
    guildId,
    providerKey,
  ]);
  if (!cur) throw new Error(`Unknown provider \`${providerKey}\`.`);
  const status = patch.status ?? cur.status;
  db.run(
    `UPDATE promotion_listings SET listing_url = ?, vote_url = ?, description = ?, public = ?, listing_id = ?, status = ?, notes = ?, recruitment_source = ?,
       submitted_at = ?, approved_at = ?, status_set_by = ?, updated_at = ? WHERE guild_id = ? AND provider_key = ?`,
    [
      patch.url !== undefined ? patch.url : cur.listing_url,
      patch.voteUrl !== undefined ? patch.voteUrl : cur.vote_url,
      patch.description !== undefined ? patch.description : cur.description,
      patch.public !== undefined ? (patch.public ? 1 : 0) : cur.public,
      patch.listingId !== undefined ? patch.listingId : cur.listing_id,
      status,
      patch.notes !== undefined ? patch.notes : cur.notes,
      patch.source !== undefined ? patch.source : cur.recruitment_source,
      status === 'submitted' && cur.status !== 'submitted' ? now : cur.submitted_at,
      // Approval is only ever recorded from an administrator's explicit status change.
      status === 'approved' && cur.status !== 'approved'
        ? now
        : status === 'approved'
          ? cur.approved_at
          : cur.approved_at,
      patch.status ? actorId : cur.status_set_by,
      now,
      guildId,
      providerKey,
    ],
  );
  return db.get<ListingRow>('SELECT * FROM promotion_listings WHERE guild_id = ? AND provider_key = ?', [
    guildId,
    providerKey,
  ])!;
}
