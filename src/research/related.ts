import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import type { ItemRow } from './repository.js';

const COMMON = new Set(
  'about above after among analysis and are around based before being between could during early evidence find findings first from have into latest more most new news other over paper predicts prediction report reports research results review says show shows study studies than that their these this through under using what when where which while will with would year years'.split(
    ' ',
  ),
);

export function researchTerms(text: string): Set<string> {
  const words =
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(
    words.filter((w) => (w.length >= 4 || /^(ai|agi|asi|llm|gpu|nct|ar|vr)$/.test(w)) && !COMMON.has(w)),
  );
}

export function sharedResearchTerms(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((word) => b.has(word));
}

function itemTopics(raw: string): string[] {
  const decoded = parseJson<unknown>(raw, null);
  return Array.isArray(decoded) ? decoded.filter((topic): topic is string => typeof topic === 'string') : [];
}

export interface RelatedMatch {
  item: ItemRow;
  reason: string;
}

/** Combine documented links with loose title search. Topic-only results are explicitly labelled. */
export function relatedResearch(db: Database, guildId: string, item: ItemRow, limit: number): RelatedMatch[] {
  if (item.guild_id !== guildId || !Number.isSafeInteger(limit) || limit < 1) return [];
  const terms = researchTerms(item.title);
  const topics = new Set(itemTopics(item.topics));
  const visible =
    "i.guild_id = ? AND i.id != ? AND i.status IN ('published', 'archived') AND i.duplicate_of IS NULL";
  const recorded = db.all<ItemRow & { shared_trackers: number }>(
    `SELECT i.*, (
       SELECT COUNT(*) FROM ein_tracker_milestones a
       JOIN ein_tracker_milestones b USING (tracker_id) WHERE a.item_id = ? AND b.item_id = i.id
     ) AS shared_trackers FROM ein_items i WHERE ${visible}
     AND ((? IS NOT NULL AND i.event_id = ?) OR shared_trackers > 0 OR EXISTS (
       SELECT 1 FROM json_each(CASE WHEN json_valid(i.topics) THEN i.topics ELSE '[]' END) t
       JOIN json_each(?) own ON own.value = t.value
     )) ORDER BY COALESCE(i.event_id = ?, 0) DESC, shared_trackers DESC,
       COALESCE(i.published_at, i.created_at) DESC LIMIT 60`,
    [
      item.id,
      guildId,
      item.id,
      item.event_id ?? null,
      item.event_id ?? null,
      JSON.stringify([...topics]),
      item.event_id ?? null,
    ],
  );
  const query = [...terms]
    .slice(0, 12)
    .map((word) => `"${word}"`)
    .join(' OR ');
  const text = query
    ? db.all<ItemRow>(
        `SELECT i.* FROM ein_items_fts f JOIN ein_items i ON i.id = f.rowid
         WHERE ein_items_fts MATCH ? AND ${visible}
         ORDER BY bm25(ein_items_fts, 8.0, 2.0, 0.5, 0.2) LIMIT 50`,
        [`{title summary abstract}: (${query})`, guildId, item.id],
      )
    : [];

  const candidates = new Map(recorded.map((row) => [row.id, { row, trackers: row.shared_trackers }]));
  for (const row of text)
    if (!candidates.has(row.id)) candidates.set(row.id, { row: { ...row, shared_trackers: 0 }, trackers: 0 });
  return [...candidates.values()]
    .flatMap(({ row, trackers }) => {
      const sameEvent = !!item.event_id && item.event_id === row.event_id;
      const sharedTopics = itemTopics(row.topics).filter((topic) => topics.has(topic));
      const titleHits = sharedResearchTerms(terms, researchTerms(row.title));
      const bodyHits = sharedResearchTerms(
        terms,
        researchTerms([row.title, row.summary, row.abstract].filter(Boolean).join(' ')),
      );
      const lexical =
        titleHits.length >= 2 || bodyHits.length >= 2 || titleHits.some((word) => word.length >= 8);
      if (!sameEvent && !trackers && !sharedTopics.length && !lexical) return [];
      const reason = sameEvent
        ? 'Same research event'
        : trackers
          ? 'Shared technology tracker'
          : lexical
            ? 'Overlapping research terms'
            : 'Same research topic';
      const score =
        (sameEvent ? 100 : 0) +
        Math.min(trackers, 3) * 15 +
        sharedTopics.length * 4 +
        titleHits.length * 5 +
        Math.min(bodyHits.length, 6);
      return [{ item: row, reason, score }];
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.item.published_at ?? b.item.created_at) - (a.item.published_at ?? a.item.created_at) ||
        b.item.id - a.item.id,
    )
    .slice(0, Math.min(limit, 20))
    .map(({ item: row, reason }) => ({ item: row, reason }));
}
