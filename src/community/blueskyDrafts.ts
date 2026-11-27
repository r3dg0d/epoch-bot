/**
 * Bluesky drafts: the only path to the official Bluesky account. EPOCH proposes posts (announcement,
 * member milestone, intelligence breakthrough, or a staff-written draft); an administrator approves or
 * discards each one in a private staff channel. Approval is a compare-and-set, so a draft is posted at
 * most once even if two people press the button together.
 */
import type { Database } from '../database/db.js';
import { BSKY_LIMIT, graphemes } from '../integrations/bluesky.js';

export type DraftKind = 'announcement' | 'milestone' | 'breakthrough' | 'manual';
export type DraftStatus = 'pending' | 'posting' | 'posted' | 'discarded' | 'failed';

export interface DraftRow {
  id: number;
  guild_id: string;
  platform: 'bluesky';
  kind: DraftKind;
  source_ref: string | null;
  text: string;
  status: DraftStatus;
  review_channel_id: string | null;
  review_message_id: string | null;
  created_by: string | null;
  decided_by: string | null;
  post_uri: string | null;
  post_url: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
}

/** Shorten the head to fit Bluesky's limit; the tail (links) is never cut. */
export function fitPost(parts: { head: string; tail: string }): string {
  const head = parts.head.trim();
  const tail = parts.tail.trim();
  const join = (h: string) => (tail ? `${h}\n\n${tail}` : h);
  if (graphemes(join(head)) <= BSKY_LIMIT) return join(head);
  const budget = BSKY_LIMIT - (tail ? graphemes(tail) + 2 : 0) - 1;
  const g = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(head)].map((x) => x.segment);
  return join(`${g.slice(0, Math.max(0, budget)).join('').trimEnd()}…`);
}

export const draftText = {
  announcement(links: { invite: string | null; reddit: string | null }): string {
    const tail = [
      links.reddit ? `Reddit: ${links.reddit}` : null,
      links.invite ? `Discord: ${links.invite}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    return fitPost({
      head: 'The Next Epoch is growing beyond Discord. Join a community exploring synthetic intelligence, transhumanism, radical longevity and the future of civilization.',
      tail,
    });
  },
  milestone(members: number, invite: string | null): string {
    return fitPost({
      head: `The Next Epoch just reached ${members.toLocaleString('en-US')} members. Thank you to everyone building the future with us.`,
      tail: invite ? `Join us: ${invite}` : '',
    });
  },
  breakthrough(title: string, url: string): string {
    return fitPost({ head: title.replace(/\s+/g, ' ').trim(), tail: url });
  },
};

export class BlueskyDrafts {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Create a draft; returns null when an automatic draft for the same source already exists. */
  create(
    guildId: string,
    kind: DraftKind,
    text: string,
    opts: { sourceRef?: string | null; createdBy?: string | null } = {},
  ): DraftRow | null {
    const t = this.clock();
    const r = this.db.run(
      `INSERT OR IGNORE INTO social_drafts (guild_id, platform, kind, source_ref, text, status, created_by, created_at, updated_at)
       VALUES (?, 'bluesky', ?, ?, ?, 'pending', ?, ?, ?)`,
      [guildId, kind, opts.sourceRef ?? null, text.trim(), opts.createdBy ?? null, t, t],
    );
    return r.changes ? this.get(Number(r.lastInsertRowid))! : null;
  }

  get(id: number): DraftRow | undefined {
    return this.db.get<DraftRow>('SELECT * FROM social_drafts WHERE id = ?', [id]);
  }

  list(guildId: string, statuses: DraftStatus[] = ['pending', 'failed'], limit = 10): DraftRow[] {
    return this.db.all<DraftRow>(
      `SELECT * FROM social_drafts WHERE guild_id = ? AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY id DESC LIMIT ?`,
      [guildId, ...statuses, limit],
    );
  }

  setReview(id: number, channelId: string, messageId: string): void {
    this.db.run(
      'UPDATE social_drafts SET review_channel_id = ?, review_message_id = ?, updated_at = ? WHERE id = ?',
      [channelId, messageId, this.clock(), id],
    );
  }

  /** pending|failed → posting, exactly once. */
  claim(id: number, actorId: string): boolean {
    return (
      this.db.run(
        "UPDATE social_drafts SET status = 'posting', decided_by = ?, error = NULL, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')",
        [actorId, this.clock(), id],
      ).changes > 0
    );
  }

  posted(id: number, uri: string, url: string): void {
    this.db.run(
      "UPDATE social_drafts SET status = 'posted', post_uri = ?, post_url = ?, updated_at = ? WHERE id = ?",
      [uri, url, this.clock(), id],
    );
  }

  failed(id: number, error: string): void {
    this.db.run("UPDATE social_drafts SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", [
      error.slice(0, 300),
      this.clock(),
      id,
    ]);
  }

  discard(id: number, actorId: string): boolean {
    return (
      this.db.run(
        "UPDATE social_drafts SET status = 'discarded', decided_by = ?, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')",
        [actorId, this.clock(), id],
      ).changes > 0
    );
  }
}
