/**
 * Partnership applications and partnerships. Nothing is ever published without a staff decision, EPOCH
 * never messages other servers, and partner invites are validated through Discord's invite lookup
 * (GET /invites/{code}) — which never joins the other community.
 */
import type { Database } from '../database/db.js';

export const APPLICATION_STATUSES = [
  'pending',
  'under-review',
  'approved',
  'rejected',
  'active',
  'suspended',
  'terminated',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Allowed status transitions (staff actions). Anything else is refused. */
const TRANSITIONS: Record<ApplicationStatus, ApplicationStatus[]> = {
  pending: ['under-review', 'approved', 'rejected'],
  'under-review': ['approved', 'rejected', 'pending'],
  approved: ['active', 'rejected'],
  rejected: ['under-review'],
  active: ['suspended', 'terminated'],
  suspended: ['active', 'terminated'],
  terminated: [],
};

export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

const INVITE_RE =
  /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,32})\/?$/i;

/** Extract the invite code from a Discord invite URL (only Discord's own invite hosts are accepted). */
export function parseInvite(url: string): string | null {
  const m = INVITE_RE.exec(url.trim());
  return m ? m[1]! : null;
}

export const inviteUrl = (code: string) => `https://discord.gg/${code}`;

export interface ApplicationInput {
  communityName: string;
  description: string;
  inviteUrl: string;
  memberCount: number | null;
  topics: string;
  contact: string;
  reason: string;
  collaboration?: string | null;
  additional?: string | null;
}

export interface ApplicationRow {
  id: number;
  guild_id: string;
  applicant_id: string;
  community_name: string;
  description: string;
  invite_code: string;
  invite_guild_id: string | null;
  invite_guild_name: string | null;
  member_count: number | null;
  live_member_count: number | null;
  topics: string;
  contact: string;
  reason: string;
  collaboration: string | null;
  additional: string | null;
  status: ApplicationStatus;
  reviewer_id: string | null;
  decision_note: string | null;
  review_channel_id: string | null;
  review_message_id: string | null;
  created_at: number;
  updated_at: number;
}

export interface PartnershipRow {
  id: number;
  guild_id: string;
  application_id: number;
  name: string;
  description: string;
  topics: string;
  collaboration: string | null;
  invite_url: string;
  partner_guild_id: string | null;
  status: 'active' | 'suspended' | 'terminated';
  channel_id: string | null;
  message_id: string | null;
  content_hash: string | null;
  partnered_at: number;
  updated_at: number;
}

const LIMITS = {
  communityName: [2, 100],
  description: [20, 1000],
  topics: [2, 300],
  contact: [2, 120],
  reason: [10, 1000],
  collaboration: [0, 1000],
  additional: [0, 1000],
} as const;

/** Strip control characters and collapse runaway whitespace from free text. */
export function clean(text: string | null | undefined): string {
  return (
    (text ?? '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

/** Validate an application; returns a member-readable problem or the normalised input. */
export function validateApplication(
  input: ApplicationInput,
): { ok: true; value: ApplicationInput & { inviteCode: string } } | { ok: false; error: string } {
  const v = {
    communityName: clean(input.communityName),
    description: clean(input.description),
    inviteUrl: clean(input.inviteUrl),
    memberCount: input.memberCount,
    topics: clean(input.topics),
    contact: clean(input.contact),
    reason: clean(input.reason),
    collaboration: clean(input.collaboration) || null,
    additional: clean(input.additional) || null,
  };
  for (const [k, [min, max]] of Object.entries(LIMITS)) {
    const val = (v as Record<string, unknown>)[k];
    const len = typeof val === 'string' ? val.length : 0;
    if ((min > 0 && len < min) || len > max)
      return { ok: false, error: `**${k}** must be ${min}–${max} characters.` };
  }
  const code = parseInvite(v.inviteUrl);
  if (!code)
    return {
      ok: false,
      error: 'The invite must be a Discord invite link (discord.gg/… or discord.com/invite/…).',
    };
  if (
    v.memberCount !== null &&
    (!Number.isInteger(v.memberCount) || v.memberCount < 1 || v.memberCount > 50_000_000)
  )
    return { ok: false, error: 'The approximate member count must be a whole number.' };
  return { ok: true, value: { ...v, inviteCode: code } };
}

export class PartnershipService {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  private audit(
    guildId: string,
    actorId: string,
    action: string,
    ids: { app?: number; partnership?: number },
    detail: Record<string, unknown> = {},
  ) {
    this.db.run(
      'INSERT INTO partnership_audit_log (guild_id, application_id, partnership_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        guildId,
        ids.app ?? null,
        ids.partnership ?? null,
        actorId,
        action,
        JSON.stringify(detail),
        this.clock(),
      ],
    );
    this.db.run(
      'INSERT INTO audit_log (guild_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      [
        guildId,
        actorId,
        `partnership.${action}`,
        JSON.stringify({ ...detail, application: ids.app, partnership: ids.partnership }),
        this.clock(),
      ],
    );
  }

  recentByApplicant(guildId: string, userId: string, sinceMs: number): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM partnership_applications WHERE guild_id = ? AND applicant_id = ? AND created_at >= ?',
        [guildId, userId, sinceMs],
      )?.n ?? 0
    );
  }

  /** An open application or partnership for the same invite blocks duplicates. */
  duplicateOf(guildId: string, inviteCode: string, inviteGuildId: string | null): ApplicationRow | undefined {
    return this.db.get<ApplicationRow>(
      `SELECT * FROM partnership_applications WHERE guild_id = ? AND status IN ('pending','under-review','approved','active','suspended')
         AND (invite_code = ? OR (? IS NOT NULL AND invite_guild_id = ?)) LIMIT 1`,
      [guildId, inviteCode, inviteGuildId, inviteGuildId],
    );
  }

  submit(
    guildId: string,
    applicantId: string,
    v: ApplicationInput & { inviteCode: string },
    resolved: { guildId: string | null; guildName: string | null; memberCount: number | null },
  ): ApplicationRow {
    const t = this.clock();
    const id = this.db.run(
      `INSERT INTO partnership_applications (guild_id, applicant_id, community_name, description, invite_code, invite_guild_id,
         invite_guild_name, member_count, live_member_count, topics, contact, reason, collaboration, additional, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        guildId,
        applicantId,
        v.communityName,
        v.description,
        v.inviteCode,
        resolved.guildId,
        resolved.guildName,
        v.memberCount,
        resolved.memberCount,
        v.topics,
        v.contact,
        v.reason,
        v.collaboration ?? null,
        v.additional ?? null,
        t,
        t,
      ],
    ).lastInsertRowid;
    this.audit(guildId, applicantId, 'apply', { app: id }, { community: v.communityName });
    return this.application(guildId, id)!;
  }

  application(guildId: string, id: number): ApplicationRow | undefined {
    return this.db.get<ApplicationRow>(
      'SELECT * FROM partnership_applications WHERE guild_id = ? AND id = ?',
      [guildId, id],
    );
  }

  applications(guildId: string, statuses?: ApplicationStatus[]): ApplicationRow[] {
    if (!statuses?.length)
      return this.db.all<ApplicationRow>(
        'SELECT * FROM partnership_applications WHERE guild_id = ? ORDER BY id DESC LIMIT 50',
        [guildId],
      );
    return this.db.all<ApplicationRow>(
      `SELECT * FROM partnership_applications WHERE guild_id = ? AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 50`,
      [guildId, ...statuses],
    );
  }

  byApplicant(guildId: string, userId: string): ApplicationRow[] {
    return this.db.all<ApplicationRow>(
      'SELECT * FROM partnership_applications WHERE guild_id = ? AND applicant_id = ? ORDER BY id DESC LIMIT 10',
      [guildId, userId],
    );
  }

  setReviewMessage(guildId: string, id: number, channelId: string, messageId: string): void {
    this.db.run(
      'UPDATE partnership_applications SET review_channel_id = ?, review_message_id = ? WHERE guild_id = ? AND id = ?',
      [channelId, messageId, guildId, id],
    );
  }

  /**
   * Move an application through the workflow (compare-and-set on the current status, so two staff members
   * pressing buttons at once cannot both succeed). Approval creates the partnership record.
   */
  transition(
    guildId: string,
    id: number,
    to: ApplicationStatus,
    actorId: string,
    note: string | null = null,
  ): { ok: true; app: ApplicationRow; partnership?: PartnershipRow } | { ok: false; error: string } {
    return this.db.tx(() => {
      const app = this.application(guildId, id);
      if (!app) return { ok: false as const, error: `Application #${id} not found.` };
      if (!canTransition(app.status, to))
        return {
          ok: false as const,
          error: `Application #${id} is **${app.status}**; it cannot become **${to}**.`,
        };
      const changed = this.db.run(
        'UPDATE partnership_applications SET status = ?, reviewer_id = ?, decision_note = COALESCE(?, decision_note), updated_at = ? WHERE guild_id = ? AND id = ? AND status = ?',
        [to, actorId, note ? clean(note).slice(0, 500) : null, this.clock(), guildId, id, app.status],
      ).changes;
      if (!changed)
        return { ok: false as const, error: 'Another staff member changed this application first.' };
      let partnership: PartnershipRow | undefined;
      if (to === 'approved') {
        this.db.run(
          `INSERT OR IGNORE INTO partnerships (guild_id, application_id, name, description, topics, collaboration, invite_url,
             partner_guild_id, status, partnered_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
          [
            guildId,
            id,
            app.community_name,
            app.description,
            app.topics,
            app.collaboration,
            inviteUrl(app.invite_code),
            app.invite_guild_id,
            this.clock(),
            this.clock(),
          ],
        );
        partnership = this.partnershipForApp(guildId, id);
      }
      if (to === 'active' || to === 'suspended' || to === 'terminated') {
        const p = this.partnershipForApp(guildId, id);
        if (p) {
          this.db.run('UPDATE partnerships SET status = ?, updated_at = ? WHERE id = ?', [
            to === 'active' ? 'active' : to,
            this.clock(),
            p.id,
          ]);
          partnership = this.partnershipForApp(guildId, id);
        }
      }
      this.audit(
        guildId,
        actorId,
        to,
        { app: id, ...(partnership ? { partnership: partnership.id } : {}) },
        note ? { note } : {},
      );
      return {
        ok: true as const,
        app: this.application(guildId, id)!,
        ...(partnership ? { partnership } : {}),
      };
    });
  }

  partnershipForApp(guildId: string, appId: number): PartnershipRow | undefined {
    return this.db.get<PartnershipRow>(
      'SELECT * FROM partnerships WHERE guild_id = ? AND application_id = ?',
      [guildId, appId],
    );
  }

  partnership(guildId: string, id: number): PartnershipRow | undefined {
    return this.db.get<PartnershipRow>('SELECT * FROM partnerships WHERE guild_id = ? AND id = ?', [
      guildId,
      id,
    ]);
  }

  partnerships(guildId: string, statuses: PartnershipRow['status'][] = ['active']): PartnershipRow[] {
    return this.db.all<PartnershipRow>(
      `SELECT * FROM partnerships WHERE guild_id = ? AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY partnered_at`,
      [guildId, ...statuses],
    );
  }

  /** Edit the public details of a partnership (re-published by the caller). */
  update(
    guildId: string,
    id: number,
    actorId: string,
    patch: {
      name?: string;
      description?: string;
      topics?: string;
      collaboration?: string | null;
      inviteUrl?: string;
    },
  ): { ok: true; partnership: PartnershipRow } | { ok: false; error: string } {
    const p = this.partnership(guildId, id);
    if (!p) return { ok: false, error: `Partnership #${id} not found.` };
    let invite = p.invite_url;
    if (patch.inviteUrl !== undefined) {
      const code = parseInvite(patch.inviteUrl);
      if (!code) return { ok: false, error: 'The invite must be a Discord invite link.' };
      invite = inviteUrl(code);
    }
    const name = patch.name !== undefined ? clean(patch.name).slice(0, 100) : p.name;
    const description =
      patch.description !== undefined ? clean(patch.description).slice(0, 1000) : p.description;
    const topics = patch.topics !== undefined ? clean(patch.topics).slice(0, 300) : p.topics;
    if (name.length < 2 || description.length < 20)
      return { ok: false, error: 'Name or description too short.' };
    this.db.run(
      'UPDATE partnerships SET name = ?, description = ?, topics = ?, collaboration = ?, invite_url = ?, updated_at = ? WHERE id = ?',
      [
        name,
        description,
        topics,
        patch.collaboration !== undefined ? clean(patch.collaboration) || null : p.collaboration,
        invite,
        this.clock(),
        id,
      ],
    );
    this.audit(
      guildId,
      actorId,
      'update',
      { app: p.application_id, partnership: id },
      { fields: Object.keys(patch) },
    );
    return { ok: true, partnership: this.partnership(guildId, id)! };
  }

  setAnnouncement(id: number, channelId: string | null, messageId: string | null, hash: string | null): void {
    this.db.run(
      'UPDATE partnerships SET channel_id = ?, message_id = ?, content_hash = ?, updated_at = ? WHERE id = ?',
      [channelId, messageId, hash, this.clock(), id],
    );
  }

  history(guildId: string, appId: number) {
    return this.db.all<{ actor_id: string; action: string; created_at: number }>(
      'SELECT actor_id, action, created_at FROM partnership_audit_log WHERE guild_id = ? AND application_id = ? ORDER BY id',
      [guildId, appId],
    );
  }

  counts(guildId: string): Record<string, number> {
    return Object.fromEntries(
      this.db
        .all<{ status: string; n: number }>(
          'SELECT status, COUNT(*) AS n FROM partnership_applications WHERE guild_id = ? GROUP BY status',
          [guildId],
        )
        .map((r) => [r.status, r.n]),
    );
  }
}
