import type { Database } from '../database/db.js';
import type { Catalog } from './catalog.js';
import { CASES } from './evidence/cases.js';
import { forkEnding, scenarios } from './futureFork.js';
import { TREES } from './lineage/trees.js';
import { EXHIBITS } from './museum/exhibits.js';

/**
 * Private, per-member progress through the explore catalogs. Nothing here is shown to anyone else;
 * `/my-data` exports and clears it.
 */
export type ProgressKind = 'case' | 'tree' | 'node' | 'exhibit' | 'ending';

export interface ProgressEvent {
  kind: ProgressKind;
  key: string;
  detail?: string;
}

interface Row {
  kind: ProgressKind;
  entry_key: string;
  detail: string | null;
  updated_at: number;
}

const caseByKey = new Map(CASES.map((c) => [c.key, c]));
const exhibitKeys = new Set(EXHIBITS.map((e) => e.key));
const treeByKey = new Map(TREES.map((t) => [t.key, t]));
const scenarioBySlug = new Map(scenarios.map((s) => [s.slug, s]));

/** Which progress, if any, reaching this page counts as. Prompts and overviews count for nothing. */
export function progressEvent(id: string): ProgressEvent | undefined {
  const evidence = /^e1-([a-z0-9]+)-([ABC])$/.exec(id);
  if (evidence) {
    const c = caseByKey.get(evidence[1]!);
    if (!c) return;
    return { kind: 'case', key: c.key, detail: 'ABC'[c.correct] === evidence[2] ? 'solved' : 'reviewed' };
  }
  const museum = /^m1-([a-z0-9]+)-(?:a|b|reveal)$/.exec(id);
  if (museum && exhibitKeys.has(museum[1]!)) return { kind: 'exhibit', key: museum[1]! };
  const lineage = /^l1-([a-z0-9-]+)_([a-z0-9]+)$/.exec(id);
  if (lineage && treeByKey.get(lineage[1]!)?.nodes[lineage[2]!])
    return { kind: 'node', key: `${lineage[1]}_${lineage[2]}` };
  const fork = forkEnding(id);
  if (fork) return { kind: 'ending', key: `${fork.scenario.slug}:${fork.ending}` };
  return undefined;
}

function upsert(db: Database, guildId: string, userId: string, e: ProgressEvent, at: number) {
  db.run(
    `INSERT INTO explore_progress (guild_id, user_id, kind, entry_key, detail, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (guild_id, user_id, kind, entry_key) DO UPDATE SET
       -- A case solved once stays solved, even if the member later reviews another answer.
       detail = CASE WHEN explore_progress.detail = 'solved' THEN 'solved' ELSE excluded.detail END,
       updated_at = excluded.updated_at`,
    [guildId, userId, e.kind, e.key, e.detail ?? null, at],
  );
}

/** Record progress for a page a member just opened. Returns the event, if the page counted. */
export function recordProgress(
  db: Database,
  guildId: string,
  userId: string,
  pageId: string,
  at = Date.now(),
): ProgressEvent | undefined {
  const e = progressEvent(pageId);
  if (!e) return;
  db.tx(() => {
    upsert(db, guildId, userId, e, at);
    if (e.kind !== 'node') return;
    // A tree is finished once every milestone on its main line has been opened.
    const tree = treeByKey.get(e.key.split('_')[0]!)!;
    const seen = new Set(
      db
        .all<{ entry_key: string }>(
          "SELECT entry_key FROM explore_progress WHERE guild_id = ? AND user_id = ? AND kind = 'node'",
          [guildId, userId],
        )
        .map((r) => r.entry_key)
        .filter((k) => k.startsWith(`${tree.key}_`)),
    );
    if (tree.trunk.every((k) => seen.has(`${tree.key}_${k}`)))
      upsert(db, guildId, userId, { kind: 'tree', key: tree.key }, at);
  });
  return e;
}

export interface Progress {
  /** Page IDs the member has completed: cases, exhibits, trees, milestones and scenarios. */
  done: ReadonlySet<string>;
  /** Entry pages in the order the member last touched them, most recent first. */
  recent: readonly string[];
  solved: number;
}

const EMPTY: Progress = { done: new Set(), recent: [], solved: 0 };

export function loadProgress(db: Database, guildId: string, userId: string): Progress {
  const rows = db.all<Row>(
    'SELECT kind, entry_key, detail, updated_at FROM explore_progress WHERE guild_id = ? AND user_id = ? ORDER BY updated_at DESC',
    [guildId, userId],
  );
  if (!rows.length) return EMPTY;
  const done = new Set<string>();
  const recent: string[] = [];
  let solved = 0;
  for (const r of rows) {
    let page: string | undefined;
    if (r.kind === 'case') {
      page = `e1-${r.entry_key}`;
      if (r.detail === 'solved') solved++;
      done.add(page);
    } else if (r.kind === 'exhibit') {
      page = `m1-${r.entry_key}`;
      done.add(page);
    } else if (r.kind === 'tree') {
      done.add(`l1-${r.entry_key}`);
    } else if (r.kind === 'node') {
      done.add(`l1-${r.entry_key}`);
      page = `l1-${r.entry_key.split('_')[0]}`;
    } else {
      const s = scenarioBySlug.get(r.entry_key.split(':')[0]!);
      if (s) {
        page = s.id;
        done.add(page);
      }
    }
    if (page && !recent.includes(page)) recent.push(page);
  }
  return { done, recent, solved };
}

/** Where "Continue where you left off" goes: the unfinished entry last touched, else the next one. */
export function continueTarget(catalog: Catalog, progress: Progress): string {
  const pages = catalog.entries.map((e) => e.page);
  const last = progress.recent.find((p) => pages.includes(p));
  if (!last) return catalog.startHere;
  if (!progress.done.has(last)) return last;
  const start = pages.indexOf(last);
  for (let step = 1; step <= pages.length; step++) {
    const next = pages[(start + step) % pages.length]!;
    if (!progress.done.has(next)) return next;
  }
  return catalog.home;
}

/** "12 of 48 cases" style summary for a catalog home. */
export function progressSummary(catalog: Catalog, progress: Progress, noun: string): string | undefined {
  const count = catalog.entries.filter((e) => progress.done.has(e.page)).length;
  if (!count) return undefined;
  return `Your progress: ${count} of ${catalog.entries.length} ${noun}${count === catalog.entries.length ? ' · all done!' : ''}`;
}
