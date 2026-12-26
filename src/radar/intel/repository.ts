import type { Database } from '../../database/db.js';
import { parseJson } from '../../database/db.js';
import { KnownModels, OFFICIAL_ACCOUNTS, OLD_LEAK_MS, readCheck, type ReleaseCheck } from '../known.js';
import { canonicalId, codenameSegment, labOf, normalizeName, type MentionKind } from './extract.js';
import { assess, reliability, type Assessment, type Evidence, type Stage } from './lifecycle.js';
import type { PriorItem } from './repost.js';
import type { IntelSourceDef, ResearcherSeed, Signal, SourceClass } from './types.js';

export interface SourceRow {
  id: string;
  kind: string;
  class: SourceClass;
  name: string;
  researcher: string | null;
  provider: string | null;
  technique: string;
  signal: Signal;
  lab: string | null;
  credit: string | null;
  config: string;
  enabled: number;
  gate: string | null;
  staff_disabled: number;
  interval_ms: number;
  next_poll: number;
  lease_until: number;
  failures: number;
  last_success: number | null;
  last_error: string | null;
  cursor: string | null;
}

export interface ResearcherRow {
  id: string;
  name: string;
  profile_url: string | null;
  status: 'active' | 'candidate' | 'retired';
  origin: 'seed' | 'discovered' | 'staff';
  prior_confirmed: number;
  prior_refuted: number;
  confirmed: number;
  refuted: number;
  originals: number;
  reposts: number;
  discovered_from: number | null;
  notes: string | null;
  added_at: number;
}

export interface CodenameRow {
  id: number;
  canonical: string;
  kind: string;
  lab: string | null;
  stage: Stage;
  score: number;
  first_seen: number;
  first_item: number | null;
  last_seen: number;
  stage_changed: number;
  official_name: string | null;
  credited: number;
}

export interface ItemRow {
  id: number;
  source: string;
  researcher: string | null;
  external_id: string;
  url: string;
  title: string | null;
  excerpt: string;
  published_at: number | null;
  fetched_at: number;
  images: string;
  ocr: string | null;
  original_id: number | null;
  repost_reason: string | null;
}

export interface PublicationRow {
  id: number;
  guild_id: string;
  codename_id: number;
  stage: Stage;
  score: number;
  queue_id: number | null;
  state: 'pending' | 'approved' | 'rejected' | 'sent' | 'failed';
  staff_message: string | null;
  message_id: string | null;
  actor_id: string | null;
  created_at: number;
}

/** Evidence rows for one codename, as shown to staff and members. */
export interface EvidenceRow extends ItemRow {
  class: SourceClass;
  signal: Signal;
  source_name: string;
  via: string;
  mention_kind: MentionKind;
  researcher_name: string | null;
  researcher_status: string | null;
}

export class IntelRepository {
  constructor(
    readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  // ── Registry ──────────────────────────────────────────────────────────────────────────────

  seed(
    researchers: readonly ResearcherSeed[],
    sources: readonly IntelSourceDef[],
    gate: (def: IntelSourceDef) => string | null,
  ) {
    const now = this.clock();
    this.db.tx(() => {
      for (const r of researchers)
        this.db.run(
          `INSERT INTO intel_researchers(id, name, profile_url, status, origin, prior_confirmed, prior_refuted, notes, added_at)
           VALUES (?, ?, ?, 'active', 'seed', ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, profile_url = excluded.profile_url,
             prior_confirmed = excluded.prior_confirmed, prior_refuted = excluded.prior_refuted, notes = excluded.notes
           WHERE intel_researchers.origin = 'seed'`,
          [r.id, r.name, r.profileUrl, r.prior?.[0] ?? 1, r.prior?.[1] ?? 1, r.notes ?? null, now],
        );
      const ids = new Set(sources.map((s) => s.id));
      for (const row of this.db.all<{ id: string }>('SELECT id FROM intel_sources'))
        if (!ids.has(row.id))
          this.db.run(
            "UPDATE intel_sources SET enabled = 0, gate = 'removed from the registry' WHERE id = ?",
            [row.id],
          );
      for (const s of sources) {
        const why = gate(s);
        this.db.run(
          `INSERT INTO intel_sources(id, kind, class, name, researcher, provider, technique, signal, lab, credit, config,
             enabled, gate, interval_ms, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, class = excluded.class, name = excluded.name,
             researcher = excluded.researcher, provider = excluded.provider, technique = excluded.technique,
             signal = excluded.signal, lab = excluded.lab, credit = excluded.credit, config = excluded.config,
             enabled = excluded.enabled, gate = excluded.gate, interval_ms = excluded.interval_ms, updated_at = excluded.updated_at`,
          [
            s.id,
            s.kind,
            s.class,
            s.name,
            s.researcher ?? null,
            s.provider,
            s.technique,
            s.signal,
            s.lab ?? null,
            s.credit ?? null,
            JSON.stringify(s.config),
            why ? 0 : 1,
            why,
            s.intervalMs,
            now,
          ],
        );
      }
    });
  }

  sources(): SourceRow[] {
    return this.db.all<SourceRow>('SELECT * FROM intel_sources ORDER BY class DESC, enabled DESC, id');
  }

  source(id: string) {
    return this.db.get<SourceRow>('SELECT * FROM intel_sources WHERE id = ?', [id]);
  }

  /** Due, enabled, not leased, not staff-disabled, and not tied to a retired researcher. */
  due(limit: number): SourceRow[] {
    const now = this.clock();
    return this.db.all<SourceRow>(
      `SELECT s.* FROM intel_sources s LEFT JOIN intel_researchers r ON r.id = s.researcher
       WHERE s.enabled = 1 AND s.staff_disabled = 0 AND s.next_poll <= ? AND s.lease_until <= ?
         AND (r.id IS NULL OR r.status <> 'retired')
       ORDER BY s.next_poll, s.id LIMIT ?`,
      [now, now, limit],
    );
  }

  claim(id: string, leaseMs: number): boolean {
    const now = this.clock();
    return (
      this.db.run('UPDATE intel_sources SET lease_until = ? WHERE id = ? AND lease_until <= ?', [
        now + leaseMs,
        id,
        now,
      ]).changes === 1
    );
  }

  finish(id: string, result: { cursor?: string | null; next: number; error?: string }) {
    const now = this.clock();
    if (result.error)
      this.db.run(
        `UPDATE intel_sources SET lease_until = 0, next_poll = ?, failures = failures + 1, last_error = ?, updated_at = ?
         WHERE id = ?`,
        [result.next, result.error.slice(0, 200), now, id],
      );
    else
      this.db.run(
        `UPDATE intel_sources SET lease_until = 0, next_poll = ?, failures = 0, last_success = ?, last_error = NULL,
           cursor = COALESCE(?, cursor), updated_at = ? WHERE id = ?`,
        [result.next, now, result.cursor ?? null, now, id],
      );
  }

  requestScan(id: string): boolean {
    return (
      this.db.run('UPDATE intel_sources SET next_poll = 0 WHERE id = ? AND enabled = 1', [id]).changes === 1
    );
  }

  setStaffDisabled(id: string, disabled: boolean): boolean {
    return (
      this.db.run('UPDATE intel_sources SET staff_disabled = ? WHERE id = ?', [disabled ? 1 : 0, id])
        .changes === 1
    );
  }

  hostReady(host: string): boolean {
    return !this.db.get('SELECT host FROM intel_host_limits WHERE host = ? AND next_request > ?', [
      host,
      this.clock(),
    ]);
  }

  hostWait(host: string, until: number) {
    this.db.run(
      `INSERT INTO intel_host_limits(host, next_request) VALUES (?, ?)
       ON CONFLICT(host) DO UPDATE SET next_request = MAX(next_request, excluded.next_request)`,
      [host, until],
    );
  }

  // ── Researchers ───────────────────────────────────────────────────────────────────────────

  researchers(status?: ResearcherRow['status']): ResearcherRow[] {
    return status
      ? this.db.all<ResearcherRow>('SELECT * FROM intel_researchers WHERE status = ? ORDER BY id', [status])
      : this.db.all<ResearcherRow>('SELECT * FROM intel_researchers ORDER BY status, id');
  }

  researcher(id: string) {
    return this.db.get<ResearcherRow>('SELECT * FROM intel_researchers WHERE id = ?', [id]);
  }

  /** Map an X handle or a website host to a tracked (non-retired) researcher id. */
  researcherIndex(): (key: string) => string | null {
    const map = new Map<string, string>();
    for (const r of this.db.all<{ id: string; profile_url: string | null }>(
      "SELECT id, profile_url FROM intel_researchers WHERE status <> 'retired'",
    )) {
      map.set(r.id.toLowerCase(), r.id);
      if (!r.profile_url) continue;
      try {
        const u = new URL(r.profile_url);
        const host = u.hostname.replace(/^www\./, '');
        if (host === 'x.com' || host === 'twitter.com') map.set(u.pathname.slice(1).toLowerCase(), r.id);
        else map.set(host, r.id);
      } catch {
        /* ignore malformed profile URLs */
      }
    }
    for (const s of this.db.all<{ researcher: string; config: string }>(
      "SELECT researcher, config FROM intel_sources WHERE kind = 'x-account' AND researcher IS NOT NULL",
    )) {
      const handle = parseJson<{ handle?: string }>(s.config, {}).handle;
      if (handle) map.set(handle.toLowerCase(), s.researcher);
    }
    return (key) => map.get(key.toLowerCase().replace(/^www\./, '')) ?? null;
  }

  /** Propose an account credited or seen in discovery searches as a candidate researcher. */
  discover(handle: string, fromItem: number | null): boolean {
    const id = handle.toLowerCase();
    if (!/^[a-z0-9_]{2,15}$/.test(id)) return false;
    return (
      this.db.run(
        `INSERT OR IGNORE INTO intel_researchers(id, name, profile_url, status, origin, discovered_from, added_at)
         VALUES (?, ?, ?, 'candidate', 'discovered', ?, ?)`,
        [id, `@${handle}`, `https://x.com/${handle}`, fromItem, this.clock()],
      ).changes === 1
    );
  }

  /** Staff: add or restore a researcher, optionally following their X account. */
  addResearcher(id: string, name: string, profileUrl: string, xHandle?: string) {
    const now = this.clock();
    this.db.tx(() => {
      this.db.run(
        `INSERT INTO intel_researchers(id, name, profile_url, status, origin, added_at) VALUES (?, ?, ?, 'active', 'staff', ?)
         ON CONFLICT(id) DO UPDATE SET status = 'active', name = excluded.name, profile_url = excluded.profile_url`,
        [id, name, profileUrl, now],
      );
      if (xHandle)
        this.db.run(
          `INSERT INTO intel_sources(id, kind, class, name, researcher, provider, technique, signal, config, enabled,
             interval_ms, updated_at)
           VALUES (?, 'x-account', 'researcher', ?, ?, 'x', 'public-feed', 'discussion', ?, 1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET enabled = 1, staff_disabled = 0, gate = NULL`,
          [`x-${id}`, `@${xHandle} on X`, id, JSON.stringify({ handle: xHandle }), 12 * 60_000, now],
        );
    });
  }

  setResearcherStatus(id: string, status: ResearcherRow['status']): boolean {
    return this.db.run('UPDATE intel_researchers SET status = ? WHERE id = ?', [status, id]).changes === 1;
  }

  // ── Items and mentions ────────────────────────────────────────────────────────────────────

  insertItem(row: {
    source: string;
    researcher: string | null;
    externalId: string;
    url: string;
    title?: string | undefined;
    excerpt: string;
    publishedAt?: number | undefined;
    contentHash: string;
    shingles: string[];
    images: string[];
    links: string[];
    originalId: number | null;
    repostReason: string | null;
  }): number | null {
    const r = this.db.run(
      `INSERT OR IGNORE INTO intel_items(source, researcher, external_id, url, title, excerpt, published_at, fetched_at,
         content_hash, shingles, images, links, original_id, repost_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.source,
        row.researcher,
        row.externalId.slice(0, 300),
        row.url.slice(0, 500),
        row.title?.slice(0, 300) ?? null,
        row.excerpt.slice(0, 1200),
        row.publishedAt ?? null,
        this.clock(),
        row.contentHash,
        JSON.stringify(row.shingles),
        JSON.stringify(row.images),
        JSON.stringify(row.links),
        row.originalId,
        row.repostReason,
      ],
    );
    if (!r.changes) return null;
    if (row.researcher)
      this.db.run(
        `UPDATE intel_researchers SET ${row.repostReason ? 'reposts = reposts + 1' : 'originals = originals + 1'} WHERE id = ?`,
        [row.researcher],
      );
    return r.lastInsertRowid;
  }

  exists(source: string, externalId: string): boolean {
    return !!this.db.get('SELECT 1 FROM intel_items WHERE source = ? AND external_id = ?', [
      source,
      externalId.slice(0, 300),
    ]);
  }

  /** Recent researcher items for repost comparison, newest first. */
  priorItems(sinceMs: number, limit = 500): PriorItem[] {
    return this.db
      .all<{
        id: number;
        researcher: string | null;
        url: string;
        content_hash: string;
        shingles: string;
        images: string;
        links: string;
        fetched_at: number;
        published_at: number | null;
      }>(
        `SELECT i.id, i.researcher, i.url, i.content_hash, i.shingles, i.images, i.links, i.fetched_at, i.published_at
         FROM intel_items i JOIN intel_sources s ON s.id = i.source
         WHERE s.class = 'researcher' AND i.fetched_at >= ? ORDER BY COALESCE(i.published_at, i.fetched_at) DESC LIMIT ?`,
        [this.clock() - sinceMs, limit],
      )
      .map((r) => ({
        id: r.id,
        researcher: r.researcher,
        url: r.url,
        contentHash: r.content_hash,
        shingles: parseJson<string[]>(r.shingles, []),
        images: parseJson<string[]>(r.images, []),
        links: parseJson<string[]>(r.links, []),
        at: r.published_at ?? r.fetched_at,
      }));
  }

  setOcr(itemId: number, text: string) {
    this.db.run('UPDATE intel_items SET ocr = ? WHERE id = ?', [text.slice(0, 4000), itemId]);
  }

  addMention(
    itemId: number,
    m: { identifier: string; kind: MentionKind; lab: string | null; context: string },
    via: string,
  ) {
    return (
      this.db.run(
        'INSERT OR IGNORE INTO intel_mentions(item_id, identifier, kind, lab, via, context) VALUES (?, ?, ?, ?, ?, ?)',
        [itemId, m.identifier.slice(0, 80), m.kind, m.lab, via, m.context.slice(0, 300)],
      ).changes === 1
    );
  }

  item(id: number) {
    return this.db.get<ItemRow>('SELECT * FROM intel_items WHERE id = ?', [id]);
  }

  // ── Codenames, aliases and lifecycle ──────────────────────────────────────────────────────

  /**
   * The tracked entity for an identifier: an alias match, a codename embedded in a model id, or new.
   * A new codename absorbs already-tracked model ids that embed it ("claude-nougat-eap" → "nougat").
   */
  resolve(
    identifier: string,
    kind: MentionKind,
    lab: string | null,
    itemId: number,
  ): { id: number; created: boolean } {
    const id = identifier.toLowerCase();
    const hit = this.db.get<{ codename_id: number }>(
      'SELECT codename_id FROM intel_aliases WHERE alias = ?',
      [id],
    );
    if (hit) return { id: hit.codename_id, created: false };
    const now = this.clock();
    if (kind === 'model') {
      for (const seg of id.split(/[-/]/).slice(1).filter(codenameSegment)) {
        const parent = this.db.get<{ id: number }>(
          "SELECT id FROM intel_codenames WHERE canonical = ? AND kind = 'codename'",
          [seg],
        );
        if (parent) {
          this.db.run('INSERT OR IGNORE INTO intel_aliases(alias, codename_id, added_at) VALUES (?, ?, ?)', [
            id,
            parent.id,
            now,
          ]);
          return { id: parent.id, created: false };
        }
      }
    }
    const created = this.db.run(
      `INSERT INTO intel_codenames(canonical, kind, lab, stage, score, first_seen, first_item, last_seen, stage_changed)
       VALUES (?, ?, ?, 'rumored', 0, ?, ?, ?, ?)`,
      [id, kind, lab, now, itemId, now, now],
    ).lastInsertRowid;
    this.db.run('INSERT INTO intel_aliases(alias, codename_id, added_at) VALUES (?, ?, ?)', [
      id,
      created,
      now,
    ]);
    // The hyphenated spelling ("claude-opus-5-5") matches Radar package strings and staff lookups.
    const hyphen = id.replace(/(?<=-)(\d)\.(\d)(?=$|-[a-z])/g, '$1-$2');
    if (hyphen !== id)
      this.db.run('INSERT OR IGNORE INTO intel_aliases(alias, codename_id, added_at) VALUES (?, ?, ?)', [
        hyphen,
        created,
        now,
      ]);
    this.db.run(
      'INSERT INTO intel_stage_history(codename_id, stage, at, item_id, note) VALUES (?, ?, ?, ?, ?)',
      [created, 'rumored', now, itemId, 'first seen'],
    );
    if (kind === 'codename' && codenameSegment(id))
      for (const model of this.db.all<{ id: number; canonical: string }>(
        "SELECT id, canonical FROM intel_codenames WHERE kind = 'model' AND canonical LIKE ? AND stage NOT IN ('released', 'announced')",
        [`%-${id}%`],
      ))
        if (model.canonical.split(/[-/]/).slice(1).includes(id)) this.merge(model.id, created);
    return { id: created, created: true };
  }

  /** Fold one tracked entity into another: aliases, history and first/last sightings move over. */
  merge(from: number, into: number) {
    if (from === into) return;
    this.db.tx(() => {
      this.db.run('UPDATE intel_aliases SET codename_id = ? WHERE codename_id = ?', [into, from]);
      this.db.run('UPDATE intel_stage_history SET codename_id = ? WHERE codename_id = ?', [into, from]);
      this.db.run('DELETE FROM intel_publications WHERE codename_id = ?', [from]);
      this.db.run(
        `UPDATE intel_codenames SET first_seen = MIN(first_seen, (SELECT first_seen FROM intel_codenames WHERE id = ?)),
           last_seen = MAX(last_seen, (SELECT last_seen FROM intel_codenames WHERE id = ?)),
           lab = COALESCE(lab, (SELECT lab FROM intel_codenames WHERE id = ?)) WHERE id = ?`,
        [from, from, from, into],
      );
      this.db.run('DELETE FROM intel_codenames WHERE id = ?', [from]);
    });
  }

  touch(codenameId: number, lab: string | null) {
    this.db.run('UPDATE intel_codenames SET last_seen = ?, lab = COALESCE(lab, ?) WHERE id = ?', [
      this.clock(),
      lab,
      codenameId,
    ]);
  }

  codename(id: number) {
    return this.db.get<CodenameRow>('SELECT * FROM intel_codenames WHERE id = ?', [id]);
  }

  findCodename(query: string) {
    const q = query.trim().toLowerCase().replace(/\s+/g, '-');
    const alias = this.db.get<{ codename_id: number }>(
      'SELECT codename_id FROM intel_aliases WHERE alias = ?',
      [q],
    );
    if (alias) return this.codename(alias.codename_id);
    return this.db.get<CodenameRow>(
      "SELECT c.* FROM intel_codenames c JOIN intel_aliases a ON a.codename_id = c.id WHERE a.alias LIKE ? ESCAPE '\\' ORDER BY c.last_seen DESC",
      [`%${q.replace(/[\\%_]/g, '\\$&')}%`],
    );
  }

  aliases(codenameId: number): string[] {
    return this.db
      .all<{ alias: string }>(
        'SELECT alias FROM intel_aliases WHERE codename_id = ? ORDER BY added_at, alias',
        [codenameId],
      )
      .map((r) => r.alias);
  }

  history(codenameId: number) {
    return this.db.all<{ stage: Stage; at: number; item_id: number | null; note: string | null }>(
      'SELECT stage, at, item_id, note FROM intel_stage_history WHERE codename_id = ? ORDER BY at, rowid',
      [codenameId],
    );
  }

  /** Staff: merge `alias`'s entity into `codenameId` (or record a new alias), optionally as the official name. */
  addAlias(codenameId: number, alias: string, official = false): boolean {
    const a = alias.trim().toLowerCase().replace(/\s+/g, '-');
    if (!a || a.length > 80 || !this.codename(codenameId)) return false;
    this.db.tx(() => {
      const other = this.db.get<{ codename_id: number }>(
        'SELECT codename_id FROM intel_aliases WHERE alias = ?',
        [a],
      );
      if (other && other.codename_id !== codenameId) this.merge(other.codename_id, codenameId);
      else if (!other)
        this.db.run('INSERT INTO intel_aliases(alias, codename_id, added_at) VALUES (?, ?, ?)', [
          a,
          codenameId,
          this.clock(),
        ]);
      if (official) this.db.run('UPDATE intel_codenames SET official_name = ? WHERE id = ?', [a, codenameId]);
    });
    return true;
  }

  evidenceRows(codenameId: number, limit = 200): EvidenceRow[] {
    return this.db.all<EvidenceRow>(
      `SELECT i.*, s.class, s.signal, s.name AS source_name, m.via, m.kind AS mention_kind,
              r.name AS researcher_name, r.status AS researcher_status
       FROM intel_aliases a
       JOIN intel_mentions m ON m.identifier = a.alias
       JOIN intel_items i ON i.id = m.item_id
       JOIN intel_sources s ON s.id = i.source
       LEFT JOIN intel_researchers r ON r.id = i.researcher
       WHERE a.codename_id = ?
       GROUP BY i.id
       ORDER BY COALESCE(i.published_at, i.fetched_at) LIMIT ?`,
      [codenameId, limit],
    );
  }

  /** Gather everything known about a codename for assessment. */
  evidence(codenameId: number): Evidence {
    const rows = this.evidenceRows(codenameId, 400);
    const at = (r: ItemRow) => r.published_at ?? r.fetched_at;
    const concreteItems = new Set(
      this.db
        .all<{ item_id: number }>(
          `SELECT DISTINCT m2.item_id FROM intel_aliases a JOIN intel_mentions m ON m.identifier = a.alias
           JOIN intel_mentions m2 ON m2.item_id = m.item_id
           WHERE a.codename_id = ? AND (m2.kind IN ('flag', 'endpoint') OR m.via = 'ocr')`,
          [codenameId],
        )
        .map((r) => r.item_id),
    );
    const best = new Map<string, Evidence['originals'][number]>();
    let reposts = 0;
    for (const r of rows.filter((r) => r.class === 'researcher')) {
      if (r.original_id !== null || r.repost_reason) {
        reposts++;
        continue;
      }
      if (!r.researcher || r.researcher_status === 'retired') continue;
      const res = this.researcher(r.researcher);
      if (!res) continue;
      // Candidates (discovered, not yet reviewed) count at half weight.
      const w = reliability(res) * (res.status === 'candidate' ? 0.5 : 1);
      const prev = best.get(r.researcher);
      const entry = {
        researcher: r.researcher,
        reliability: w,
        at: at(r),
        concrete: concreteItems.has(r.id),
      };
      if (!prev || entry.at < prev.at)
        best.set(r.researcher, { ...entry, concrete: entry.concrete || !!prev?.concrete });
      else if (entry.concrete) prev.concrete = true;
    }
    const aliases = this.aliases(codenameId);
    const radar = aliases.length
      ? this.db.all<{ id: number; lab: string; category: string; at: number }>(
          `SELECT id, lab, category, first_seen AS at FROM radar_events
           WHERE lower(identifier) IN (${aliases.map(() => '?').join(',')}) ORDER BY first_seen LIMIT 5`,
          aliases,
        )
      : [];
    const c = this.codename(codenameId);
    return {
      originals: [...best.values()],
      reposts,
      primary: rows
        .filter((r) => r.class === 'primary')
        .map((r) => ({ signal: r.signal, at: at(r), source: r.source })),
      radar,
      lastSeen: Math.max(c?.last_seen ?? 0, ...radar.map((r) => r.at)),
    };
  }

  /**
   * Re-assess a codename; record stage changes and settle researcher reliability when a finding is
   * confirmed (announced/released) or refuted (stale/debunked). Returns the change, if any.
   */
  reassess(
    codenameId: number,
    itemId: number | null,
    forced?: Stage,
  ): { from: Stage; to: Assessment } | null {
    const c = this.codename(codenameId);
    if (!c) return null;
    const now = this.clock();
    const result: Assessment = forced
      ? { stage: forced, score: forced === 'debunked' ? 0 : c.score, reasons: [`Set by staff: ${forced}.`] }
      : assess(this.evidence(codenameId), now, c.stage);
    return this.db.tx(() => {
      this.db.run('UPDATE intel_codenames SET score = ? WHERE id = ?', [result.score, codenameId]);
      if (result.stage === c.stage) return null;
      this.db.run('UPDATE intel_codenames SET stage = ?, stage_changed = ? WHERE id = ?', [
        result.stage,
        now,
        codenameId,
      ]);
      this.db.run(
        'INSERT INTO intel_stage_history(codename_id, stage, at, item_id, note) VALUES (?, ?, ?, ?, ?)',
        [codenameId, result.stage, now, itemId, result.reasons.join('; ').slice(0, 500)],
      );
      this.settle(c, result.stage);
      return { from: c.stage, to: result };
    });
  }

  private settle(c: CodenameRow, stage: Stage) {
    const confirmed = stage === 'announced' || stage === 'released';
    const refuted = stage === 'stale' || stage === 'debunked';
    if (!confirmed && !refuted) return;
    const target = confirmed ? 1 : -1;
    if (c.credited === target) return;
    // Credit only original reports made before the change.
    const researchers = this.db
      .all<{ researcher: string }>(
        `SELECT DISTINCT i.researcher FROM intel_aliases a JOIN intel_mentions m ON m.identifier = a.alias
         JOIN intel_items i ON i.id = m.item_id JOIN intel_sources s ON s.id = i.source
         WHERE a.codename_id = ? AND s.class = 'researcher' AND i.researcher IS NOT NULL
           AND i.original_id IS NULL AND i.repost_reason IS NULL`,
        [c.id],
      )
      .map((r) => r.researcher);
    for (const r of researchers) {
      if (c.credited === -target) {
        // Reverse an earlier settlement (e.g. a stale rumour that was later released).
        this.db.run(
          `UPDATE intel_researchers SET ${target === 1 ? 'refuted = MAX(0, refuted - 1)' : 'confirmed = MAX(0, confirmed - 1)'} WHERE id = ?`,
          [r],
        );
      }
      this.db.run(
        `UPDATE intel_researchers SET ${target === 1 ? 'confirmed = confirmed + 1' : 'refuted = refuted + 1'} WHERE id = ?`,
        [r],
      );
    }
    this.db.run('UPDATE intel_codenames SET credited = ? WHERE id = ?', [target, c.id]);
  }

  /**
   * Why a tracked model is not news, or null: it is already public, its name was misread, or the
   * provider's own account named it more than a week ago. Rows keep their evidence either way.
   */
  alreadyPublic(codenameId: number, known = KnownModels.load(this.db)): string | null {
    const c = this.codename(codenameId);
    if (!c) return null;
    const now = this.clock();
    if (c.kind === 'model' && canonicalId(c.canonical) !== c.canonical)
      return `misread name of ${canonicalId(c.canonical)}`;
    for (const name of [c.official_name, c.kind === 'model' ? c.canonical : null]) {
      const why = name ? known.reason(name, now) : null;
      if (why) return why;
    }
    for (const name of this.checkNames(codenameId)) {
      const check = readCheck(this.db, name);
      if (!check) continue;
      // A fresh announcement is news for a week; a rumour about something released is not news at all.
      if (
        check.verdict === 'released' &&
        (c.stage !== 'announced' || (check.releasedAt !== null && now - check.releasedAt > 7 * 86_400_000))
      )
        return `already released according to ${check.source ?? 'a public source'}`;
      if (
        check.firstPublic !== null &&
        c.stage !== 'announced' &&
        (this.firstProposed(codenameId) ?? now) - check.firstPublic > OLD_LEAK_MS &&
        !this.reportedBefore(codenameId)
      )
        return `publicly known since ${new Date(check.firstPublic).toISOString().slice(0, 10)}`;
    }
    const official = this.evidenceRows(codenameId, 400).find(
      (r) =>
        r.researcher !== null &&
        OFFICIAL_ACCOUNTS.has(r.researcher) &&
        now - (r.published_at ?? r.fetched_at) > 7 * 86_400_000,
    );
    return official ? `${official.researcher_name ?? official.researcher} already announced it` : null;
  }

  /** Names worth looking up for a codename: its own, its official name and model ids that embed it. */
  checkNames(codenameId: number): string[] {
    const c = this.codename(codenameId);
    if (!c) return [];
    const ids = this.aliases(codenameId).filter((a) => a.includes('-') && a.includes(c.canonical));
    const names = [c.canonical, c.official_name, ...ids].flatMap((n) =>
      n ? [canonicalId(normalizeName(n))] : [],
    );
    return [...new Set(names)].slice(0, 3);
  }

  /** Stored web double-checks for a codename; null for names that have not been looked up yet. */
  releaseChecks(codenameId: number): Array<ReleaseCheck | null> {
    return this.checkNames(codenameId).map((n) => readCheck(this.db, n));
  }

  private firstProposed(codenameId: number): number | null {
    return (
      this.db.get<{ at: number | null }>(
        "SELECT MIN(created_at) AS at FROM intel_publications WHERE codename_id = ? AND state = 'pending'",
        [codenameId],
      )?.at ?? null
    );
  }

  /** Staff already published a report on it, so later stages are updates to a story members follow. */
  private reportedBefore(codenameId: number): boolean {
    return !!this.db.get(
      "SELECT id FROM intel_publications WHERE codename_id = ? AND state IN ('approved', 'sent') LIMIT 1",
      [codenameId],
    );
  }

  /** Names behind open reviews in Radar Intel and Radar, newest first. */
  namesToCheck(): string[] {
    const intel = this.db
      .all<{ codename_id: number }>(
        "SELECT DISTINCT codename_id FROM intel_publications WHERE state = 'pending' ORDER BY id DESC LIMIT 50",
      )
      .flatMap((r) => this.checkNames(r.codename_id));
    const radar = this.db
      .all<{ identifier: string }>(
        `SELECT DISTINCT e.identifier FROM radar_reviews v JOIN radar_events e ON e.id = v.event_id
         WHERE v.decision IS NULL ORDER BY e.id DESC LIMIT 50`,
      )
      .map((r) => r.identifier.toLowerCase())
      .filter((id) => labOf(id) !== null && /^[a-z0-9.-]{4,60}$/.test(id) && /\d/.test(id));
    return [...new Set([...intel, ...radar])];
  }

  /** Codenames whose last evidence is old enough to go stale. */
  staleCandidates(beforeMs: number): number[] {
    return this.db
      .all<{ id: number }>(
        `SELECT id FROM intel_codenames WHERE stage IN ('rumored', 'sighted', 'corroborated') AND last_seen < ? LIMIT 200`,
        [this.clock() - beforeMs],
      )
      .map((r) => r.id);
  }

  latest(limit = 10, offset = 0, includeReleased = false): CodenameRow[] {
    const rows = this.db.all<CodenameRow>(
      `SELECT * FROM intel_codenames WHERE ${includeReleased ? '1' : "stage NOT IN ('released')"}
       AND (score >= 30 OR kind = 'codename')
       ORDER BY stage_changed DESC, id DESC LIMIT 1000`,
    );
    if (includeReleased) return rows.slice(offset, offset + limit);
    const known = KnownModels.load(this.db);
    const out: CodenameRow[] = [];
    for (const row of rows) {
      if (out.length >= offset + limit) break;
      if (!this.alreadyPublic(row.id, known)) out.push(row);
    }
    return out.slice(offset);
  }

  // ── Community reports ─────────────────────────────────────────────────────────────────────

  radarGuilds(): Array<{ guild_id: string; channel_id: string | null }> {
    return this.db.all(
      'SELECT guild_id, channel_id FROM radar_guilds WHERE enabled = 1 AND paused = 0 ORDER BY guild_id',
    );
  }

  propose(codenameId: number, stage: Stage, score: number): number {
    let n = 0;
    for (const g of this.radarGuilds())
      n += this.db.run(
        `INSERT OR IGNORE INTO intel_publications(guild_id, codename_id, stage, score, state, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`,
        [g.guild_id, codenameId, stage, score, this.clock()],
      ).changes;
    return n;
  }

  publication(id: number) {
    return this.db.get<PublicationRow>('SELECT * FROM intel_publications WHERE id = ?', [id]);
  }

  publications(state: PublicationRow['state'], limit = 20, guild?: string): PublicationRow[] {
    return guild
      ? this.db.all<PublicationRow>(
          'SELECT * FROM intel_publications WHERE state = ? AND guild_id = ? ORDER BY id LIMIT ?',
          [state, guild, limit],
        )
      : this.db.all<PublicationRow>('SELECT * FROM intel_publications WHERE state = ? ORDER BY id LIMIT ?', [
          state,
          limit,
        ]);
  }

  /** Staff cards that still need posting. */
  unannounced(limit = 10): PublicationRow[] {
    return this.db.all<PublicationRow>(
      "SELECT * FROM intel_publications WHERE state = 'pending' AND staff_message IS NULL ORDER BY id LIMIT ?",
      [limit],
    );
  }

  /** Claim a pending report for its staff card; only one delivery pass can win. */
  claimStaff(id: number): boolean {
    return (
      this.db.run(
        "UPDATE intel_publications SET staff_message = 'sending' WHERE id = ? AND state = 'pending' AND staff_message IS NULL",
        [id],
      ).changes === 1
    );
  }

  /** Claim an approved report for publication; only one delivery pass can win. */
  claimPublish(id: number): boolean {
    return (
      this.db.run(
        "UPDATE intel_publications SET state = 'sent', message_id = 'sending' WHERE id = ? AND state = 'approved'",
        [id],
      ).changes === 1
    );
  }

  /** Close pending reports for codenames that were released, went stale, were debunked or are not news. */
  withdrawSettled(): number {
    const pending = this.db.all<{ id: number; queue_id: number | null; codename_id: number; stage: Stage }>(
      `SELECT p.id, p.queue_id, p.codename_id, c.stage FROM intel_publications p
       JOIN intel_codenames c ON c.id = p.codename_id WHERE p.state = 'pending'`,
    );
    if (!pending.length) return 0;
    const known = KnownModels.load(this.db);
    const rows = pending.filter(
      (r) => ['released', 'stale', 'debunked'].includes(r.stage) || this.alreadyPublic(r.codename_id, known),
    );
    for (const r of rows) {
      this.db.run(
        "UPDATE intel_publications SET state = 'rejected', actor_id = 'radar-intel', decided_at = ? WHERE id = ?",
        [this.clock(), r.id],
      );
      if (r.queue_id)
        this.db.run(
          "UPDATE review_queue SET status = 'dismissed', resolved_by = 'radar-intel', resolved_at = ? WHERE id = ? AND status = 'open'",
          [this.clock(), r.queue_id],
        );
    }
    return rows.length;
  }

  setStaffMessage(id: number, message: string, queueId: number | null) {
    this.db.run(
      'UPDATE intel_publications SET staff_message = ?, queue_id = COALESCE(?, queue_id) WHERE id = ?',
      [message, queueId, id],
    );
  }

  decide(id: number, guild: string, actor: string, approve: boolean): PublicationRow | undefined {
    const changed = this.db.run(
      `UPDATE intel_publications SET state = ?, actor_id = ?, decided_at = ? WHERE id = ? AND guild_id = ? AND state = 'pending'`,
      [approve ? 'approved' : 'rejected', actor, this.clock(), id, guild],
    ).changes;
    const row = this.publication(id);
    if (changed && row?.queue_id)
      this.db.run(
        "UPDATE review_queue SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ? AND status = 'open'",
        [approve ? 'approved' : 'rejected', actor, this.clock(), row.queue_id],
      );
    return changed ? row : undefined;
  }

  markSent(id: number, message: string | null, ok: boolean) {
    this.db.run('UPDATE intel_publications SET state = ?, message_id = ? WHERE id = ?', [
      ok ? 'sent' : 'failed',
      message,
      id,
    ]);
  }

  counts() {
    return this.db.get<{
      items: number;
      codenames: number;
      researchers: number;
      sources: number;
      pending: number;
    }>(
      `SELECT (SELECT count(*) FROM intel_items) AS items, (SELECT count(*) FROM intel_codenames) AS codenames,
        (SELECT count(*) FROM intel_researchers WHERE status = 'active') AS researchers,
        (SELECT count(*) FROM intel_sources WHERE enabled = 1 AND staff_disabled = 0) AS sources,
        (SELECT count(*) FROM intel_publications WHERE state = 'pending') AS pending`,
    )!;
  }
}
