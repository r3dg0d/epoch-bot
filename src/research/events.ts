/**
 * Canonical event clustering. Many reports (papers, press releases, coverage, posts) → one event.
 *
 * Matching, strongest evidence first: persistent identifiers (DOI, PMID, NCT, arXiv), then normalised
 * title similarity reinforced by named-entity overlap inside a time window. Each linked report is
 * classified as independent coverage or syndication: ten sites repeating one press release count as
 * one source, not ten.
 */
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { normalizeDoi } from './sources/text.js';

export interface Identifiers {
  doi?: string;
  pmid?: string;
  nct?: string;
  arxiv?: string;
}

export type Relation =
  'origin' | 'coverage' | 'syndicated' | 'follow-up' | 'supporting' | 'contradicting' | 'correction';

export interface EventRow {
  id: number;
  guild_id: string;
  title: string;
  title_norm: string;
  canonical_item_id: number | null;
  identifiers: string;
  entities: string;
  topics: string;
  status: string;
  total_reports: number;
  independent_sources: number;
  best_score: number | null;
  published_item_id: number | null;
  first_seen: number;
  last_update: number;
}

/** Persistent identifiers found in metadata, URL or text. Only well-formed identifiers are accepted. */
export function identifiersOf(i: {
  doi?: string | null;
  url: string;
  title: string;
  abstract?: string | null;
  extra?: Record<string, unknown>;
}): Identifiers {
  const out: Identifiers = {};
  const doi =
    normalizeDoi(i.doi ?? undefined) ?? normalizeDoi(/doi\.org\/(10\.\d{4,9}\/[^\s?#]+)/i.exec(i.url)?.[1]);
  if (doi) out.doi = doi;
  const pmid =
    (typeof i.extra?.pmid === 'string' || typeof i.extra?.pmid === 'number' ? String(i.extra.pmid) : null) ??
    /pubmed\.ncbi\.nlm\.nih\.gov\/(\d{5,9})/.exec(i.url)?.[1];
  if (pmid && /^\d{5,9}$/.test(pmid)) out.pmid = pmid;
  const nct = /\bNCT\d{8}\b/.exec(
    `${typeof i.extra?.nctId === 'string' ? i.extra.nctId : ''} ${i.url} ${i.title} ${i.abstract ?? ''}`,
  )?.[0];
  if (nct) out.nct = nct;
  const arxiv =
    /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i.exec(i.url)?.[1] ??
    /\barXiv:\s?(\d{4}\.\d{4,5})/i.exec(`${i.title} ${i.abstract ?? ''}`)?.[1];
  if (arxiv) out.arxiv = arxiv;
  return out;
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

const STOP = new Set(
  'a an the of for and or to in on at by with from via is are was were be been new study shows show finds find into its their this that as how why what using toward towards based about over under after before more than first can could may might will'.split(
    ' ',
  ),
);

export function significantTokens(title: string): string[] {
  return [
    ...new Set(
      title
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOP.has(w)),
    ),
  ];
}

/** Named entities (capitalised terms, acronyms, numbers with units) — cheap, deterministic. */
export function entitiesOf(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(
    /\b([A-Z][a-zA-Z0-9]*(?:[- ][A-Z][a-zA-Z0-9]*)*|[A-Z]{2,}[0-9]*|\d+(?:\.\d+)?\s?(?:%|percent|mg|kg|km|GW|MW|qubits?|K|°C))\b/g,
  ))
    if (m[1] && m[1].length > 1) out.add(m[1].toLowerCase());
  return [...out].slice(0, 25);
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  const inter = a.filter((x) => sb.has(x)).length;
  return inter / (a.length + b.length - inter);
}

export class EventClusterer {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
    private readonly windowMs = 14 * 864e5,
  ) {}

  event(id: number): EventRow | undefined {
    return this.db.get<EventRow>('SELECT * FROM ein_events WHERE id = ?', [id]);
  }

  links(eventId: number) {
    return this.db.all<{
      item_id: number;
      relation: Relation;
      domain: string | null;
      title: string;
      url: string;
      source_name: string;
    }>(
      `SELECT l.item_id, l.relation, l.domain, i.title, i.url, i.source_name FROM ein_event_links l
       JOIN ein_items i ON i.id = l.item_id WHERE l.event_id = ? ORDER BY l.created_at`,
      [eventId],
    );
  }

  private byIdentifier(guildId: string, ids: Identifiers): EventRow | undefined {
    for (const k of ['doi', 'pmid', 'nct', 'arxiv'] as const) {
      const v = ids[k];
      if (!v) continue;
      const hit = this.db.get<EventRow>(
        `SELECT * FROM ein_events WHERE guild_id = ? AND json_extract(identifiers, '$.${k}') = ? ORDER BY id LIMIT 1`,
        [guildId, v],
      );
      if (hit) return hit;
    }
    return undefined;
  }

  private bySimilarity(
    guildId: string,
    title: string,
    entities: string[],
    at: number,
  ): { ev: EventRow; sim: number } | undefined {
    const toks = significantTokens(title);
    if (toks.length < 3) return undefined;
    const rows = this.db.all<EventRow>(
      'SELECT * FROM ein_events WHERE guild_id = ? AND last_update >= ? ORDER BY last_update DESC LIMIT 400',
      [guildId, at - this.windowMs],
    );
    let best: { ev: EventRow; sim: number } | undefined;
    for (const ev of rows) {
      const sim = jaccard(toks, significantTokens(ev.title));
      const ent = jaccard(entities, parseJson<string[]>(ev.entities, []));
      const score = sim >= 0.5 || (sim >= 0.34 && ent >= 0.34) ? sim + ent * 0.25 : 0;
      if (score > (best?.sim ?? 0)) best = { ev, sim: score };
    }
    return best;
  }

  /**
   * Attach an item to its event (creating one when new). Returns the relation, and whether this report
   * adds an independent source.
   */
  assign(
    guildId: string,
    itemId: number,
    i: {
      title: string;
      url: string;
      ids: Identifiers;
      topics?: string[];
      publishedAt?: number | null;
      text?: string;
      social?: boolean;
    },
  ): { eventId: number; relation: Relation; independent: boolean } {
    const t = this.clock();
    const at = i.publishedAt ?? t;
    const entities = entitiesOf(`${i.title} ${i.text ?? ''}`);
    const domain = domainOf(i.url);
    const ev = this.byIdentifier(guildId, i.ids) ?? this.bySimilarity(guildId, i.title, entities, at)?.ev;
    if (!ev) {
      const id = this.db.run(
        `INSERT INTO ein_events (guild_id, title, title_norm, canonical_item_id, identifiers, entities, topics, first_seen, last_update)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          guildId,
          i.title,
          significantTokens(i.title).join(' '),
          itemId,
          JSON.stringify(i.ids),
          JSON.stringify(entities),
          JSON.stringify(i.topics ?? []),
          t,
          t,
        ],
      ).lastInsertRowid;
      this.link(id, itemId, 'origin', domain);
      return { eventId: id, relation: 'origin', independent: true };
    }
    const existing = this.links(ev.id);
    const sameOutlet = existing.some((l) => l.domain === domain);
    const nearVerbatim =
      jaccard(significantTokens(i.title), significantTokens(ev.title)) >= 0.85 &&
      Math.abs(at - ev.first_seen) < 2 * 864e5;
    // A later report on an already-published event is a follow-up; the same outlet again, or a
    // near-verbatim republication within two days (a press release), is syndication; anything else
    // is independent coverage.
    const relation: Relation =
      ev.status === 'published' && at - ev.first_seen > 3 * 864e5
        ? 'follow-up'
        : sameOutlet || nearVerbatim
          ? 'syndicated'
          : 'coverage';
    // Social posts can lead EPOCH to a story but never count as independent corroboration.
    const independent = relation === 'coverage' && !i.social;
    const ids = { ...parseJson<Identifiers>(ev.identifiers, {}), ...i.ids };
    this.db.run(
      `UPDATE ein_events SET total_reports = total_reports + 1, independent_sources = independent_sources + ?, identifiers = ?,
         last_update = ? WHERE id = ?`,
      [independent ? 1 : 0, JSON.stringify(ids), t, ev.id],
    );
    this.link(ev.id, itemId, relation, domain);
    return { eventId: ev.id, relation, independent };
  }

  link(eventId: number, itemId: number, relation: Relation, domain: string | null = null) {
    this.db.run(
      'INSERT OR IGNORE INTO ein_event_links (event_id, item_id, relation, domain, created_at) VALUES (?, ?, ?, ?, ?)',
      [eventId, itemId, relation, domain, this.clock()],
    );
    this.db.run('UPDATE ein_items SET event_id = ? WHERE id = ? AND event_id IS NULL', [eventId, itemId]);
  }

  markPublished(eventId: number, itemId: number, score: number | null) {
    this.db.run(
      "UPDATE ein_events SET status = 'published', published_item_id = COALESCE(published_item_id, ?), best_score = MAX(COALESCE(best_score, 0), ?) WHERE id = ?",
      [itemId, score ?? 0, eventId],
    );
  }

  setStatus(eventId: number, status: 'corrected' | 'retracted' | 'archived') {
    this.db.run('UPDATE ein_events SET status = ?, last_update = ? WHERE id = ?', [
      status,
      this.clock(),
      eventId,
    ]);
  }
}
