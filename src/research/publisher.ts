import type { AnalysisRecord } from './analysis.js';
import type { ItemRow } from './repository.js';

export interface PublishContext {
  item: ItemRow;
  analysis: AnalysisRecord;
  topics: string[];
  scoreLabel: string;
  breakthrough: boolean;
  /** Role IDs to mention — only ever non-empty when an administrator approved breakthrough mentions. */
  mentionRoleIds: string[];
}

/** Discord-facing side of the pipeline; mocked in tests. */
export interface Publisher {
  /** Find a message previously posted for this item (crash-safety before re-sending). */
  findExisting(guildId: string, channelId: string, itemId: number): Promise<string | null>;
  announce(guildId: string, channelId: string, ctx: PublishContext): Promise<string>;
  crossReference(
    guildId: string,
    channelId: string,
    ctx: PublishContext,
    canonical: { channelId: string; messageId: string },
  ): Promise<string>;
  markCorrected(
    guildId: string,
    channelId: string,
    messageId: string,
    item: ItemRow,
    note: string,
    kind: string,
  ): Promise<void>;
  postCorrection(
    guildId: string,
    channelId: string,
    item: ItemRow,
    note: string,
    kind: string,
    original?: { messageId: string },
  ): Promise<string>;
  postReview(
    guildId: string,
    channelId: string,
    reviewId: number,
    item: ItemRow,
    reason: string,
  ): Promise<void>;
  postReport(
    guildId: string,
    channelId: string,
    kind: 'daily' | 'weekly' | 'monthly',
    report: unknown,
  ): Promise<string>;
}
