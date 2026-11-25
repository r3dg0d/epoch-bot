import type { Logger } from 'pino';
import type { ResourceStore } from '../provisioning/store.js';
import type { Publisher } from './publisher.js';
import type { ResearchRepository } from './repository.js';

export type CorrectionKind = 'retraction' | 'correction' | 'contradiction' | 'clarification';

/**
 * Correction workflow: flag the archived record, edit every announcement in place, optionally publish
 * a visible correction notice, and keep an append-only audit trail in `ein_corrections`.
 */
export class Corrections {
  constructor(
    private readonly repo: ResearchRepository,
    private readonly publisher: Publisher,
    private readonly store: ResourceStore,
    private readonly log: Logger,
  ) {}

  async apply(
    guildId: string,
    itemId: number,
    kind: CorrectionKind,
    note: string,
    actorId: string,
    significant: boolean,
  ) {
    const item = this.repo.item(guildId, itemId);
    if (!item) return { ok: false as const, reason: 'not-found' };
    const id = this.repo.db.run(
      'INSERT INTO ein_corrections (guild_id, item_id, kind, note, actor_id, significant, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [guildId, itemId, kind, note.slice(0, 1000), actorId, significant ? 1 : 0, Date.now()],
    ).lastInsertRowid;
    this.repo.updateItem(itemId, { flagged: kind });
    const pubs = this.repo
      .publications(guildId, itemId)
      .filter((p) => p.message_id && p.kind !== 'correction');
    let edited = 0;
    for (const p of pubs) {
      try {
        await this.publisher.markCorrected(guildId, p.channel_id, p.message_id!, item, note, kind);
        edited++;
      } catch (err) {
        this.log.warn({ err: (err as Error).message, itemId }, 'could not edit announcement for correction');
      }
    }
    let noticeId: string | null = null;
    const canonical = pubs.find((p) => p.kind === 'canonical');
    if (significant || kind === 'retraction') {
      const target = canonical?.channel_id ?? this.store.channelId(guildId, 'daily-intelligence');
      if (target) {
        noticeId = await this.publisher.postCorrection(
          guildId,
          target,
          item,
          note,
          kind,
          canonical?.message_id ? { messageId: canonical.message_id } : undefined,
        );
        this.repo.db.run('UPDATE ein_corrections SET message_id = ? WHERE id = ?', [noticeId, id]);
        this.repo.reservePublication(guildId, itemId, target, 'correction');
        this.repo.setPublicationMessage(guildId, itemId, target, 'correction', noticeId);
      }
    }
    return { ok: true as const, correctionId: id, edited, noticeId };
  }

  history(guildId: string, itemId: number) {
    return this.repo.db.all<{
      kind: string;
      note: string;
      actor_id: string | null;
      created_at: number;
      significant: number;
    }>(
      'SELECT kind, note, actor_id, created_at, significant FROM ein_corrections WHERE guild_id = ? AND item_id = ? ORDER BY id',
      [guildId, itemId],
    );
  }
}
