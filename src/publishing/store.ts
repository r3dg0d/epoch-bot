/**
 * Publication drafts and per-platform deliveries (SQLite). Pure persistence with compare-and-set state
 * transitions; no network I/O. See migrations/011_publishing_reddit.sql.
 */
import type { Database } from '../database/db.js';

export const PLATFORMS = ['discord', 'bluesky', 'reddit', 'x', 'grivio'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const SOURCE_KINDS = [
  'announcement',
  'milestone',
  'breakthrough',
  'research',
  'event',
  'report',
  'manual',
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export type DraftStatus = 'pending' | 'publishing' | 'published' | 'partial' | 'failed' | 'discarded';
export type DeliveryStatus =
  'queued' | 'sending' | 'delivered' | 'failed' | 'awaiting-bridge' | 'unsupported' | 'unknown';

export type RedditReceipt =
  | { ok: true; externalId: string; externalUrl: string }
  | { ok: false; error: string; outcomeUnknown?: boolean };

export interface Link {
  label: string;
  url: string;
}

/** Optional platform-specific overrides of the base title/body. */
export interface Variants {
  bluesky?: { text: string };
  reddit?: { title?: string; body?: string; flair?: string };
  discord?: { title?: string; body?: string };
}

export interface Draft {
  id: number;
  guildId: string;
  sourceKind: SourceKind;
  sourceRef: string | null;
  title: string | null;
  body: string;
  links: Link[];
  variants: Variants;
  targets: Platform[];
  version: number;
  status: DraftStatus;
  approvedVersion: number | null;
  approvedBy: string | null;
  approvedAt: number | null;
  createdBy: string | null;
  reviewChannelId: string | null;
  reviewMessageId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Delivery {
  id: number;
  draftId: number;
  platform: Platform;
  draftVersion: number;
  status: DeliveryStatus;
  attempts: number;
  nextAttemptAt: number | null;
  externalId: string | null;
  externalUrl: string | null;
  error: string | null;
  updatedAt: number;
}

interface DraftRow {
  id: number;
  guild_id: string;
  source_kind: SourceKind;
  source_ref: string | null;
  title: string | null;
  body: string;
  links: string;
  variants: string;
  targets: string;
  version: number;
  status: DraftStatus;
  approved_version: number | null;
  approved_by: string | null;
  approved_at: number | null;
  created_by: string | null;
  review_channel_id: string | null;
  review_message_id: string | null;
  created_at: number;
  updated_at: number;
}

interface DeliveryRow {
  id: number;
  draft_id: number;
  platform: Platform;
  draft_version: number;
  status: DeliveryStatus;
  attempts: number;
  next_attempt_at: number | null;
  external_id: string | null;
  external_url: string | null;
  error: string | null;
  updated_at: number;
}

const parse = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

const toDraft = (r: DraftRow): Draft => ({
  id: r.id,
  guildId: r.guild_id,
  sourceKind: r.source_kind,
  sourceRef: r.source_ref,
  title: r.title,
  body: r.body,
  links: parse<Link[]>(r.links, []),
  variants: parse<Variants>(r.variants, {}),
  targets: parse<Platform[]>(r.targets, []),
  version: r.version,
  status: r.status,
  approvedVersion: r.approved_version,
  approvedBy: r.approved_by,
  approvedAt: r.approved_at,
  createdBy: r.created_by,
  reviewChannelId: r.review_channel_id,
  reviewMessageId: r.review_message_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toDelivery = (r: DeliveryRow): Delivery => ({
  id: r.id,
  draftId: r.draft_id,
  platform: r.platform,
  draftVersion: r.draft_version,
  status: r.status,
  attempts: r.attempts,
  nextAttemptAt: r.next_attempt_at,
  externalId: r.external_id,
  externalUrl: r.external_url,
  error: r.error,
  updatedAt: r.updated_at,
});

export interface DraftInput {
  sourceKind: SourceKind;
  sourceRef?: string | null;
  title?: string | null;
  body: string;
  links?: Link[];
  variants?: Variants;
  targets: Platform[];
  createdBy?: string | null;
}

export class PublicationStore {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Create a draft and its delivery rows. Returns null if this source already has a draft. */
  create(guildId: string, d: DraftInput): Draft | null {
    const t = this.clock();
    const targets = [...new Set(d.targets)];
    return this.db.tx(() => {
      const r = this.db.run(
        `INSERT OR IGNORE INTO publication_drafts (guild_id, source_kind, source_ref, title, body, links, variants, targets, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          guildId,
          d.sourceKind,
          d.sourceRef ?? null,
          d.title ?? null,
          d.body,
          JSON.stringify(d.links ?? []),
          JSON.stringify(d.variants ?? {}),
          JSON.stringify(targets),
          d.createdBy ?? null,
          t,
          t,
        ],
      );
      if (!r.changes) return null;
      const id = Number(r.lastInsertRowid);
      for (const p of targets)
        this.db.run(
          'INSERT INTO publication_deliveries (draft_id, platform, draft_version, status, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)',
          [id, p, 'queued', t, t],
        );
      return this.get(id)!;
    });
  }

  get(id: number): Draft | undefined {
    const r = this.db.get<DraftRow>('SELECT * FROM publication_drafts WHERE id = ?', [id]);
    return r ? toDraft(r) : undefined;
  }

  deliveries(draftId: number): Delivery[] {
    return this.db
      .all<DeliveryRow>('SELECT * FROM publication_deliveries WHERE draft_id = ? ORDER BY id', [draftId])
      .map(toDelivery);
  }

  delivery(draftId: number, platform: Platform): Delivery | undefined {
    const r = this.db.get<DeliveryRow>(
      'SELECT * FROM publication_deliveries WHERE draft_id = ? AND platform = ?',
      [draftId, platform],
    );
    return r ? toDelivery(r) : undefined;
  }

  list(
    guildId: string,
    opts: { statuses?: DraftStatus[]; platform?: Platform; limit?: number } = {},
  ): Draft[] {
    const st = opts.statuses ?? ['pending', 'publishing', 'partial', 'failed', 'published', 'discarded'];
    return this.db
      .all<DraftRow>(
        `SELECT * FROM publication_drafts WHERE guild_id = ? AND status IN (${st.map(() => '?').join(',')}) ORDER BY id DESC LIMIT ?`,
        [guildId, ...st, opts.limit ?? 10],
      )
      .map(toDraft)
      .filter((d) => !opts.platform || d.targets.includes(opts.platform));
  }

  setReview(id: number, channelId: string, messageId: string): void {
    this.db.run(
      'UPDATE publication_drafts SET review_channel_id = ?, review_message_id = ?, updated_at = ? WHERE id = ?',
      [channelId, messageId, this.clock(), id],
    );
  }

  /**
   * Edit content. Bumps the version and clears any approval: an approval always refers to exact content.
   * Deliveries that were not delivered move to the new version. Refused once anything was published.
   */
  edit(
    id: number,
    patch: { title?: string | null; body?: string; links?: Link[]; variants?: Variants },
  ): Draft {
    return this.db.tx(() => {
      const cur = this.get(id);
      if (!cur) throw new Error(`Unknown draft #${id}.`);
      if (cur.status === 'discarded') throw new Error(`Draft #${id} was discarded.`);
      const deliveries = this.deliveries(id);
      if (deliveries.some((d) => d.status === 'unknown'))
        throw new Error(`Reconcile the Reddit outcome before editing draft #${id}.`);
      if (deliveries.some((d) => d.status === 'awaiting-bridge') || this.activeRedditHandoff(id))
        throw new Error(`Draft #${id} has an outstanding Reddit hand-off and cannot be edited.`);
      if (deliveries.some((d) => d.status === 'delivered' || d.status === 'sending'))
        throw new Error(`Draft #${id} is already (partly) published and can no longer be edited.`);
      const t = this.clock();
      this.db.run(
        `UPDATE publication_drafts SET title = ?, body = ?, links = ?, variants = ?, version = version + 1, status = 'pending',
           approved_version = NULL, approved_by = NULL, approved_at = NULL, updated_at = ? WHERE id = ?`,
        [
          patch.title !== undefined ? patch.title : cur.title,
          patch.body ?? cur.body,
          JSON.stringify(patch.links ?? cur.links),
          JSON.stringify(patch.variants ?? cur.variants),
          t,
          id,
        ],
      );
      this.db.run(
        "UPDATE publication_deliveries SET draft_version = ?, status = 'queued', handoff_expires_at = NULL, error = NULL, updated_at = ? WHERE draft_id = ? AND status != 'delivered'",
        [cur.version + 1, t, id],
      );
      return this.get(id)!;
    });
  }

  /** Approve exactly `version`. False if the draft changed, was discarded, or is already approved. */
  approve(id: number, version: number, actorId: string): boolean {
    return (
      this.db.run(
        `UPDATE publication_drafts SET approved_version = version, approved_by = ?, approved_at = ?, status = 'publishing', updated_at = ?
         WHERE id = ? AND version = ? AND approved_version IS NULL AND status IN ('pending', 'failed')`,
        [actorId, this.clock(), this.clock(), id, version],
      ).changes > 0
    );
  }

  private activeRedditHandoff(id: number): boolean {
    return !!this.db.get(
      "SELECT 1 FROM publication_deliveries WHERE draft_id = ? AND platform = 'reddit' AND status != 'delivered' AND handoff_expires_at >= ?",
      [id, this.clock()],
    );
  }

  /** Record issuance only while this exact approved delivery can still be handed off. */
  recordRedditHandoff(id: number, version: number, expiresAt: number): boolean {
    return (
      this.db.run(
        `UPDATE publication_deliveries SET handoff_expires_at = MAX(COALESCE(handoff_expires_at, 0), ?)
       WHERE draft_id = ? AND platform = 'reddit' AND draft_version = ? AND status IN ('awaiting-bridge', 'unknown')
       AND EXISTS (SELECT 1 FROM publication_drafts d WHERE d.id = draft_id
         AND d.version = draft_version AND d.approved_version = draft_version AND d.status != 'discarded')`,
        [expiresAt, id, version],
      ).changes > 0
    );
  }

  discard(id: number): boolean {
    return this.db.tx(() => {
      if (this.delivery(id, 'reddit')?.status === 'unknown')
        throw new Error(`Reconcile the Reddit outcome before discarding draft #${id}.`);
      if (this.activeRedditHandoff(id))
        throw new Error(
          `Draft #${id} has an outstanding Reddit hand-off and cannot be discarded until it expires.`,
        );
      const now = this.clock();
      const result = this.db.run(
        `UPDATE publication_drafts SET status = 'discarded', updated_at = ?
         WHERE id = ? AND status IN ('pending', 'failed', 'partial')
         AND NOT EXISTS (SELECT 1 FROM publication_deliveries WHERE draft_id = ? AND status = 'sending')`,
        [now, id, id],
      );
      if (!result.changes) return false;
      this.db.run(
        `UPDATE publication_deliveries SET status = 'unsupported', error = 'discarded', updated_at = ?
         WHERE draft_id = ? AND status != 'delivered'`,
        [now, id],
      );
      return true;
    });
  }

  /** Claim a queued or failed delivery only while this version is still approved. */
  claim(draftId: number, platform: Platform, version: number): boolean {
    return (
      this.db.run(
        `UPDATE publication_deliveries SET status = 'sending', attempts = attempts + 1, updated_at = ?
         WHERE draft_id = ? AND platform = ? AND draft_version = ? AND status IN ('queued', 'failed')
         AND EXISTS (SELECT 1 FROM publication_drafts d WHERE d.id = draft_id
           AND d.version = draft_version AND d.approved_version = draft_version AND d.status != 'discarded')`,
        [this.clock(), draftId, platform, version],
      ).changes > 0
    );
  }

  settle(
    draftId: number,
    platform: Platform,
    version: number,
    from: DeliveryStatus[],
    r: {
      status: Exclude<DeliveryStatus, 'queued' | 'sending'>;
      externalId?: string | null;
      externalUrl?: string | null;
      error?: string | null;
      nextAttemptAt?: number | null;
    },
  ): boolean {
    return (
      this.db.run(
        `UPDATE publication_deliveries SET status = ?, external_id = COALESCE(?, external_id), external_url = COALESCE(?, external_url),
         error = ?, next_attempt_at = ?, updated_at = ?
       WHERE draft_id = ? AND platform = ? AND draft_version = ? AND status IN (${from.map(() => '?').join(',')})
       AND EXISTS (SELECT 1 FROM publication_drafts d WHERE d.id = draft_id
         AND d.version = draft_version AND d.approved_version = draft_version AND d.status != 'discarded')`,
        [
          r.status,
          r.externalId ?? null,
          r.externalUrl ?? null,
          r.error ? r.error.slice(0, 300) : null,
          r.nextAttemptAt ?? null,
          this.clock(),
          draftId,
          platform,
          version,
          ...from,
        ],
      ).changes > 0
    );
  }

  recordRedditReceipt(draftId: number, version: number, receipt: RedditReceipt): boolean {
    return this.db.tx(() => {
      const accepted = this.settle(
        draftId,
        'reddit',
        version,
        receipt.ok
          ? ['awaiting-bridge', 'failed', 'sending', 'unknown']
          : receipt.outcomeUnknown
            ? ['awaiting-bridge', 'failed', 'sending', 'unknown']
            : ['awaiting-bridge'],
        receipt.ok
          ? { status: 'delivered', externalId: receipt.externalId, externalUrl: receipt.externalUrl }
          : { status: receipt.outcomeUnknown ? 'unknown' : 'failed', error: receipt.error },
      );
      if (accepted) this.rollup(draftId);
      return accepted;
    });
  }

  /** Recompute the draft's overall status from its deliveries. */
  rollup(id: number): DraftStatus {
    const d = this.get(id)!;
    if (d.status === 'discarded') return d.status;
    const ds = this.deliveries(id).filter((x) => x.status !== 'unsupported');
    const delivered = ds.filter((x) => x.status === 'delivered').length;
    const status: DraftStatus =
      d.approvedVersion === null
        ? 'pending'
        : ds.length && delivered === ds.length
          ? 'published'
          : ds.some((x) => x.status === 'sending')
            ? 'publishing'
            : delivered > 0 || ds.some((x) => x.status === 'awaiting-bridge' || x.status === 'unknown')
              ? 'partial'
              : 'failed';
    this.db.run('UPDATE publication_drafts SET status = ?, updated_at = ? WHERE id = ?', [
      status,
      this.clock(),
      id,
    ]);
    return status;
  }

  /** Restart recovery. Reddit submissions may already have reached the remote service. */
  recoverStuck(olderThanMs = 10 * 60_000): number {
    const now = this.clock();
    return this.db.tx(() => {
      const rows = this.db.all<{ draft_id: number }>(
        `UPDATE publication_deliveries
         SET status = CASE WHEN platform = 'reddit' THEN 'unknown' ELSE 'failed' END,
           error = 'interrupted during delivery', updated_at = ?
         WHERE status = 'sending' AND updated_at <= ? RETURNING draft_id`,
        [now, now - olderThanMs],
      );
      for (const id of new Set(rows.map((row) => row.draft_id))) this.rollup(id);
      return rows.length;
    });
  }
}
