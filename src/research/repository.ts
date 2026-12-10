import type { Database } from '../database/db.js';
import { xHandle } from '../integrations/xearch.js';
import { X_SOURCE_KIND } from './sources/x.js';
import { parseJson } from '../database/db.js';
import { relatedResearch } from './related.js';
import type { SourceRow } from './sources/types.js';
import {
  DEFAULT_SOURCES,
  DEFAULT_SOURCES_V2,
  DEFAULT_TOPICS,
  TIER_INTERVALS,
  type DefaultSource,
  type TopicFamily,
} from './topics.js';

export interface TopicRow {
  id: number;
  slug: string;
  name: string;
  family: TopicFamily;
  keywords: string[];
  exclusions: string[];
  channels: string[];
  enabled: boolean;
}

export interface ItemRow {
  id: number;
  guild_id: string;
  source_id: number | null;
  source_name: string;
  dedup_key: string;
  title: string;
  url: string;
  doi: string | null;
  authors: string;
  institutions: string;
  published_at: number | null;
  abstract: string | null;
  source_type: string;
  status: string;
  topics: string;
  evidence: string | null;
  stage_label: string | null;
  score: number | null;
  score_detail: string | null;
  analysis: string | null;
  summary: string | null;
  abstain_reason: string | null;
  duplicate_of: number | null;
  flagged: string | null;
  created_at: number;
  updated_at: number;
  // EPOCH 2.0
  event_id?: number | null;
  source_class?: string | null;
  verification?: string | null;
  maturity?: string | null;
  maturity_field?: string | null;
  identifiers?: string;
  editorial?: string | null;
  band?: string | null;
}

export const ITEM_STATUSES = [
  'discovered',
  'irrelevant',
  'duplicate',
  'abstained',
  'archived',
  'review',
  'published',
  'rejected',
  'correction-notice',
  'awaiting-analysis',
] as const;

/** All EIN persistence. Every query is parameterised. */
export class ResearchRepository {
  constructor(
    readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  // ── Topics ────────────────────────────────────────────────────────────
  ensureDefaults(guildId: string): { topics: number; sources: number } {
    let topics = 0;
    let sources = 0;
    this.db.tx(() => {
      for (const t of DEFAULT_TOPICS) {
        topics += this.db.run(
          'INSERT OR IGNORE INTO ein_topics (guild_id, slug, name, family, keywords, exclusions, channels) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [
            guildId,
            t.slug,
            t.name,
            t.family,
            JSON.stringify(t.keywords),
            JSON.stringify(t.exclusions ?? []),
            JSON.stringify(t.channels),
          ],
        ).changes;
      }
      const seeded = this.db.get<{ value: string }>('SELECT value FROM runtime_state WHERE key = ?', [
        `ein-seeded:${guildId}`,
      ]);
      if (!seeded) {
        for (const s of DEFAULT_SOURCES) sources += this.addSource(guildId, s) ? 1 : 0;
        this.db.run('INSERT INTO runtime_state (key, value) VALUES (?, ?)', [
          `ein-seeded:${guildId}`,
          String(this.clock()),
        ]);
      }
      // EPOCH 2.0 sources, seeded once per server (administrators may later remove or disable any).
      if (!this.db.get('SELECT value FROM runtime_state WHERE key = ?', [`ein-seeded-v2:${guildId}`])) {
        for (const s of DEFAULT_SOURCES_V2) sources += this.addSource(guildId, s) ? 1 : 0;
        this.db.run('INSERT INTO runtime_state (key, value) VALUES (?, ?)', [
          `ein-seeded-v2:${guildId}`,
          String(this.clock()),
        ]);
      }
    });
    return { topics, sources };
  }

  topics(guildId: string, enabledOnly = true): TopicRow[] {
    return this.db
      .all<{
        id: number;
        slug: string;
        name: string;
        family: TopicFamily;
        keywords: string;
        exclusions: string;
        channels: string;
        enabled: number;
      }>(
        `SELECT * FROM ein_topics WHERE guild_id = ? ${enabledOnly ? 'AND enabled = 1' : ''} ORDER BY name`,
        [guildId],
      )
      .map((r) => ({
        ...r,
        keywords: parseJson(r.keywords, []),
        exclusions: parseJson(r.exclusions, []),
        channels: parseJson(r.channels, []),
        enabled: r.enabled === 1,
      }));
  }

  topic(guildId: string, slug: string): TopicRow | undefined {
    return this.topics(guildId, false).find((t) => t.slug === slug);
  }

  upsertTopic(
    guildId: string,
    t: {
      slug: string;
      name: string;
      family: TopicFamily;
      keywords: string[];
      exclusions: string[];
      channels: string[];
      enabled?: boolean;
    },
  ): void {
    this.db.run(
      `INSERT INTO ein_topics (guild_id, slug, name, family, keywords, exclusions, channels, enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, slug) DO UPDATE SET name = excluded.name, family = excluded.family, keywords = excluded.keywords,
         exclusions = excluded.exclusions, channels = excluded.channels, enabled = excluded.enabled`,
      [
        guildId,
        t.slug,
        t.name,
        t.family,
        JSON.stringify(t.keywords),
        JSON.stringify(t.exclusions),
        JSON.stringify(t.channels),
        t.enabled === false ? 0 : 1,
      ],
    );
  }

  removeTopic(guildId: string, slug: string): boolean {
    return (
      this.db.run('DELETE FROM ein_topics WHERE guild_id = ? AND slug = ?', [guildId, slug]).changes === 1
    );
  }

  // ── Sources ───────────────────────────────────────────────────────────
  addSource(guildId: string, s: DefaultSource & { intervalMinutes?: number }): boolean {
    const query = s.kind === X_SOURCE_KIND ? xHandle(s.query ?? '') : s.query;
    if (
      s.kind === X_SOURCE_KIND &&
      (!query ||
        this.db.get('SELECT 1 FROM ein_sources WHERE guild_id = ? AND kind = ? AND query = ?', [
          guildId,
          X_SOURCE_KIND,
          query,
        ]))
    )
      return false;
    return (
      this.db.run(
        `INSERT OR IGNORE INTO ein_sources (guild_id, name, kind, url, query, config, tier, priority, credibility, interval_minutes, next_poll_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          guildId,
          s.name,
          s.kind,
          s.url ?? null,
          query ?? null,
          JSON.stringify(s.config ?? {}),
          s.tier,
          s.priority,
          s.credibility,
          s.intervalMinutes ?? TIER_INTERVALS[s.tier],
          this.clock(),
          this.clock(),
        ],
      ).changes === 1
    );
  }

  sources(guildId: string) {
    return this.db.all<
      SourceRow & {
        enabled: number;
        priority: number;
        next_poll_at: number;
        last_error: string | null;
        consecutive_failures: number;
      }
    >('SELECT * FROM ein_sources WHERE guild_id = ? ORDER BY priority DESC, name', [guildId]);
  }

  source(guildId: string, idOrName: string) {
    const asId = /^\d+$/.test(idOrName) ? Number(idOrName) : -1;
    return this.sources(guildId).find(
      (s) => s.id === asId || s.name.toLowerCase() === idOrName.toLowerCase(),
    );
  }

  setSourceEnabled(guildId: string, id: number, enabled: boolean) {
    return (
      this.db.run('UPDATE ein_sources SET enabled = ?, next_poll_at = ? WHERE guild_id = ? AND id = ?', [
        enabled ? 1 : 0,
        this.clock(),
        guildId,
        id,
      ]).changes === 1
    );
  }

  setSourcePriority(guildId: string, id: number, priority: number) {
    return (
      this.db.run('UPDATE ein_sources SET priority = ? WHERE guild_id = ? AND id = ?', [
        priority,
        guildId,
        id,
      ]).changes === 1
    );
  }

  removeSource(guildId: string, id: number) {
    return this.db.run('DELETE FROM ein_sources WHERE guild_id = ? AND id = ?', [guildId, id]).changes === 1;
  }

  dueSources(now: number, xAccounts = false) {
    return this.db.all<SourceRow & { consecutive_failures: number }>(
      `SELECT * FROM ein_sources WHERE enabled = 1 AND next_poll_at <= ? AND kind ${xAccounts ? '=' : '!='} ?
       ORDER BY ${xAccounts ? 'next_poll_at, priority DESC, id' : 'priority DESC, next_poll_at, id'}`,
      [now, X_SOURCE_KIND],
    );
  }

  recordPollSuccess(id: number, nextAt: number, etag?: string, lastModified?: string) {
    this.db.run(
      'UPDATE ein_sources SET last_success_at = ?, last_error = NULL, consecutive_failures = 0, next_poll_at = ?, etag = COALESCE(?, etag), last_modified = COALESCE(?, last_modified) WHERE id = ?',
      [this.clock(), nextAt, etag ?? null, lastModified ?? null, id],
    );
  }

  recordPollFailure(id: number, error: string, nextAt: number) {
    this.db.run(
      'UPDATE ein_sources SET last_error = ?, consecutive_failures = consecutive_failures + 1, next_poll_at = ? WHERE id = ?',
      [error.slice(0, 500), nextAt, id],
    );
  }

  // ── Items ─────────────────────────────────────────────────────────────
  item(guildId: string, id: number): ItemRow | undefined {
    return this.db.get<ItemRow>('SELECT * FROM ein_items WHERE guild_id = ? AND id = ?', [guildId, id]);
  }

  itemByKey(guildId: string, key: string): ItemRow | undefined {
    return this.db.get<ItemRow>('SELECT * FROM ein_items WHERE guild_id = ? AND dedup_key = ?', [
      guildId,
      key,
    ]);
  }

  itemByDoi(guildId: string, doi: string): ItemRow | undefined {
    return this.db.get<ItemRow>(
      "SELECT * FROM ein_items WHERE guild_id = ? AND doi = ? AND status != 'correction-notice' ORDER BY id LIMIT 1",
      [guildId, doi],
    );
  }

  recentTitles(guildId: string, sinceMs: number): Array<{ id: number; title: string }> {
    return this.db.all(
      `SELECT id, title FROM ein_items WHERE guild_id = ? AND created_at > ? AND status NOT IN ('irrelevant', 'duplicate')
         AND NOT (source_type = 'social' AND url LIKE 'https://x.com/%/status/%') ORDER BY id DESC LIMIT 3000`,
      [guildId, sinceMs],
    );
  }

  updateItem(id: number, patch: Partial<Record<keyof ItemRow, string | number | null>>) {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    const allowed = new Set([
      'status',
      'topics',
      'evidence',
      'stage_label',
      'score',
      'score_detail',
      'analysis',
      'summary',
      'abstain_reason',
      'duplicate_of',
      'flagged',
      'institutions',
    ]);
    const cols = keys.filter((k) => allowed.has(k));
    this.db.run(
      `UPDATE ein_items SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      [...cols.map((c) => patch[c as keyof ItemRow] ?? null), this.clock(), id],
    );
  }

  /** Library search via SQLite FTS5 (bm25 ranking). User text is quoted to prevent FTS syntax injection. */
  search(guildId: string, query: string, limit = 10): ItemRow[] {
    const terms = query
      .replace(/["*^():]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1 && !['AND', 'OR', 'NOT', 'NEAR'].includes(w.toUpperCase()))
      .slice(0, 12)
      .map((w) => `"${w}"`);
    if (!terms.length) return [];
    return this.db.all<ItemRow>(
      `SELECT i.* FROM ein_items_fts f JOIN ein_items i ON i.id = f.rowid
       WHERE ein_items_fts MATCH ? AND i.guild_id = ? AND i.status IN ('published', 'archived', 'review')
       ORDER BY bm25(ein_items_fts, 5.0, 2.0, 1.0, 1.0) LIMIT ?`,
      [terms.join(' '), guildId, limit],
    );
  }

  latest(
    guildId: string,
    opts: { topic?: string; minScore?: number; limit?: number; statuses?: string[] } = {},
  ): ItemRow[] {
    const statuses = opts.statuses ?? ['published'];
    const rows = this.db.all<ItemRow>(
      `SELECT * FROM ein_items WHERE guild_id = ? AND status IN (${statuses.map(() => '?').join(',')}) AND COALESCE(score, 0) >= ?
       ORDER BY COALESCE(published_at, created_at) DESC LIMIT ?`,
      [guildId, ...statuses, opts.minScore ?? 0, (opts.limit ?? 10) * (opts.topic ? 5 : 1)],
    );
    return (
      opts.topic ? rows.filter((r) => parseJson<string[]>(r.topics, []).includes(opts.topic!)) : rows
    ).slice(0, opts.limit ?? 10);
  }

  itemAvailable(item: ItemRow): boolean {
    if (item.status === 'published' || item.status === 'archived') return true;
    // A member can click the Discord announcement before the separate archival job finishes.
    return !!this.db.get(
      `SELECT 1 FROM ein_publications WHERE guild_id = ? AND item_id = ?
       AND kind IN ('canonical', 'crossref', 'breakthrough') AND message_id IS NOT NULL`,
      [item.guild_id, item.id],
    );
  }

  related(guildId: string, item: ItemRow, limit = 5): ItemRow[] {
    return this.relatedMatches(guildId, item, limit).map((match) => match.item);
  }

  relatedMatches(guildId: string, item: ItemRow, limit = 5) {
    return relatedResearch(this.db, guildId, item, limit);
  }

  between(guildId: string, from: number, to: number, minScore: number): ItemRow[] {
    return this.db.all<ItemRow>(
      `SELECT * FROM ein_items WHERE guild_id = ? AND status IN ('published', 'archived') AND COALESCE(score, 0) >= ?
       AND created_at >= ? AND created_at < ? ORDER BY score DESC, created_at DESC LIMIT 200`,
      [guildId, minScore, from, to],
    );
  }

  counts(guildId: string, sinceMs: number): Record<string, number> {
    const rows = this.db.all<{ status: string; n: number }>(
      'SELECT status, COUNT(*) AS n FROM ein_items WHERE guild_id = ? AND created_at >= ? GROUP BY status',
      [guildId, sinceMs],
    );
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }

  // ── Publications ──────────────────────────────────────────────────────
  publications(guildId: string, itemId: number) {
    return this.db.all<{ channel_id: string; message_id: string | null; kind: string }>(
      'SELECT channel_id, message_id, kind FROM ein_publications WHERE guild_id = ? AND item_id = ?',
      [guildId, itemId],
    );
  }

  /** Reserve a publication slot before sending; the UNIQUE constraint prevents duplicate posts across restarts. */
  reservePublication(guildId: string, itemId: number, channelId: string, kind: string): boolean {
    return (
      this.db.run(
        'INSERT OR IGNORE INTO ein_publications (guild_id, item_id, channel_id, kind, created_at) VALUES (?, ?, ?, ?, ?)',
        [guildId, itemId, channelId, kind, this.clock()],
      ).changes === 1
    );
  }

  setPublicationMessage(guildId: string, itemId: number, channelId: string, kind: string, messageId: string) {
    this.db.run(
      'UPDATE ein_publications SET message_id = ? WHERE guild_id = ? AND item_id = ? AND channel_id = ? AND kind = ?',
      [messageId, guildId, itemId, channelId, kind],
    );
  }

  publicationPending(guildId: string, itemId: number, channelId: string, kind: string): boolean {
    return !!this.db.get(
      'SELECT 1 FROM ein_publications WHERE guild_id = ? AND item_id = ? AND channel_id = ? AND kind = ? AND message_id IS NULL',
      [guildId, itemId, channelId, kind],
    );
  }

  publishedInLastHour(guildId: string): number {
    return (
      this.db.get<{ n: number }>(
        `SELECT (SELECT COUNT(DISTINCT item_id) FROM ein_publications WHERE guild_id = ? AND kind = 'canonical' AND created_at > ?) +
          (SELECT count(*) FROM radar_publications WHERE guild_id = ? AND attempted_at > ?) AS n`,
        [guildId, this.clock() - 3_600_000, guildId, this.clock() - 3_600_000],
      )?.n ?? 0
    );
  }
}
