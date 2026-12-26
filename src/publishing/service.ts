/**
 * Unified cross-platform publishing: drafts → administrator approval of an exact version → delivery to
 * each target platform at most once. Partial success is normal (Bluesky posted, Reddit waiting); a retry
 * only touches platforms that have not been delivered.
 */
import type { Logger } from 'pino';
import type { PlatformAdapter } from './adapters.js';
import type { PublicationStore, Draft, DraftInput, Delivery, Platform, RedditReceipt } from './store.js';

export type ApproveResult =
  | { status: 'published' | 'partial' | 'failed' | 'publishing'; draft: Draft; deliveries: Delivery[] }
  | { status: 'stale'; current: number }
  | { status: 'gone' };

export interface PublishingDeps {
  store: PublicationStore;
  adapters: Record<Platform, PlatformAdapter>;
  /** Create or refresh the staff review card for a draft (never throws). */
  review: (d: Draft, deliveries: Delivery[]) => Promise<void>;
  log: Logger;
}

export class PublishingService {
  readonly store: PublicationStore;
  constructor(private readonly d: PublishingDeps) {
    this.store = d.store;
  }

  adapter(p: Platform): PlatformAdapter {
    return this.d.adapters[p];
  }

  /** Platforms a new draft may target right now (enabled and able to publish). */
  available(guildId: string): Platform[] {
    return Object.values<PlatformAdapter>(this.d.adapters)
      .filter((a) => a.capabilities.publish && a.state(guildId) === 'ok')
      .map((a) => a.platform);
  }

  /**
   * Create a draft. Unavailable targets are dropped; returns 'none' when nothing remains, 'duplicate'
   * when this source already has a draft, or the validation problems per platform.
   */
  async create(
    guildId: string,
    input: DraftInput,
  ): Promise<{ draft: Draft } | { error: 'none' | 'duplicate' } | { error: 'invalid'; problems: string[] }> {
    const avail = new Set(this.available(guildId));
    const targets = input.targets.filter((t) => avail.has(t));
    if (!targets.length) return { error: 'none' };
    const problems = targets.flatMap((t) =>
      this.adapter(t)
        .validateDraft({
          ...input,
          title: input.title ?? null,
          links: input.links ?? [],
          variants: input.variants ?? {},
        } as Draft)
        .map((p) => `${this.adapter(t).label}: ${p}`),
    );
    if (problems.length) return { error: 'invalid', problems };
    const draft = this.store.create(guildId, { ...input, targets });
    if (!draft) return { error: 'duplicate' };
    await this.d.review(draft, this.store.deliveries(draft.id));
    return { draft };
  }

  async edit(id: number, patch: Parameters<PublicationStore['edit']>[1]): Promise<Draft> {
    const cur = this.store.get(id);
    if (!cur) throw new Error(`Unknown draft #${id}.`);
    const next = { ...cur, ...patch, variants: patch.variants ?? cur.variants };
    const problems = cur.targets.flatMap((t) =>
      this.adapter(t)
        .validateDraft(next)
        .map((p) => `${this.adapter(t).label}: ${p}`),
    );
    if (problems.length) throw new Error(problems.join('\n'));
    const d = this.store.edit(id, patch);
    await this.d.review(d, this.store.deliveries(id));
    return d;
  }

  /** Approve exactly `version` and publish. A changed draft must be approved again. */
  async approve(id: number, version: number, actorId: string): Promise<ApproveResult> {
    const cur = this.store.get(id);
    if (!cur || cur.status === 'discarded') return { status: 'gone' };
    if (cur.version !== version) return { status: 'stale', current: cur.version };
    if (!this.store.approve(id, version, actorId)) return { status: 'gone' };
    return this.publish(id);
  }

  /** Deliver to every target not yet delivered. Safe to call repeatedly. */
  async publish(id: number): Promise<ApproveResult> {
    const draft = this.store.get(id);
    if (!draft || draft.status === 'discarded' || draft.approvedVersion !== draft.version)
      return { status: 'gone' };
    for (const dl of this.store.deliveries(id)) {
      if (
        dl.status === 'delivered' ||
        dl.status === 'unsupported' ||
        dl.status === 'awaiting-bridge' ||
        dl.status === 'unknown'
      )
        continue;
      const adapter = this.adapter(dl.platform);
      // A platform that was switched off after the draft was approved must not receive it.
      if (!adapter.capabilities.publish || adapter.state(draft.guildId) === 'disabled') {
        this.store.settle(id, dl.platform, draft.version, ['queued', 'failed'], {
          status: 'unsupported',
          error: adapter.explain(draft.guildId),
        });
        continue;
      }
      if (!this.store.claim(id, dl.platform, draft.version)) continue; // someone else is sending it
      let outcome;
      try {
        outcome = await adapter.publishDraft(draft);
      } catch (err) {
        outcome = { status: 'failed' as const, error: (err as Error).message, transient: true };
      }
      if (outcome.status === 'delivered')
        this.store.settle(id, dl.platform, draft.version, ['sending'], {
          status: 'delivered',
          externalId: outcome.externalId,
          externalUrl: outcome.externalUrl,
          error: outcome.note ?? null,
        });
      else if (outcome.status === 'awaiting-bridge')
        this.store.settle(id, dl.platform, draft.version, ['sending'], {
          status: 'awaiting-bridge',
          error: outcome.note,
        });
      else {
        this.store.settle(id, dl.platform, draft.version, ['sending'], {
          status: outcome.status,
          error: outcome.error,
        });
        this.d.log.warn(
          { draft: id, platform: dl.platform, outcome: outcome.status },
          'publication delivery failed',
        );
      }
    }
    const status = this.store.rollup(id);
    const fresh = this.store.get(id)!;
    const deliveries = this.store.deliveries(id);
    await this.d.review(fresh, deliveries);
    return {
      status: status === 'pending' || status === 'discarded' ? 'failed' : status,
      draft: fresh,
      deliveries,
    };
  }

  /** Retry failed platforms of an approved draft (delivered ones are never sent again). */
  async retry(id: number): Promise<ApproveResult> {
    const d = this.store.get(id);
    if (!d || d.status === 'discarded') return { status: 'gone' };
    if (d.approvedVersion === null || d.approvedVersion !== d.version)
      return { status: 'stale', current: d.version };
    return this.publish(id);
  }

  async discard(id: number): Promise<boolean> {
    const ok = this.store.discard(id);
    const d = this.store.get(id);
    if (d) await this.d.review(d, this.store.deliveries(id));
    return ok;
  }

  /** A receipt from EPOCH Bridge for a Reddit hand-off (verified and de-duplicated by the caller). */
  async receipt(draftId: number, version: number, receipt: RedditReceipt): Promise<boolean> {
    if (!this.store.recordRedditReceipt(draftId, version, receipt)) return false;
    const d = this.store.get(draftId);
    if (d) await this.d.review(d, this.store.deliveries(draftId));
    return true;
  }

  /** Recover deliveries left unfinished by a stopped process. */
  recover(olderThanMs?: number): number {
    return this.store.recoverStuck(olderThanMs);
  }
}
