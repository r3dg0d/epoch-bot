import { createHash } from 'node:crypto';
import type { AppContext } from '../context.js';
import { parseJson, type Database } from '../database/db.js';
import { normalizeDoi, stripHtml } from '../research/sources/text.js';
import { safeFetch, validateUrl, type FetchOptions } from '../security/net.js';
import { sanitizeInline, truncate } from '../services/embeds.js';
import { channelIssues, featureEnabled } from './permissions.js';

export const DAY = 86_400_000;
const request: FetchOptions = { allowHttp: false, allowPrivate: false, timeoutMs: 8_000, maxBytes: 750_000 };

export function publicUrl(raw: string): string {
  return validateUrl(raw.trim(), { allowHttp: false, allowPrivate: false }).toString();
}

interface Watch {
  id: number;
  guild_id: string;
  channel_id: string;
  url: string;
  anchor: string;
  excerpt: string | null;
  observed_at: number | null;
}

export function watchExcerpt(body: string, anchor: string): string {
  const content = stripHtml(body.replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, ' '))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
  if (!anchor) return content;
  const start = content.toLowerCase().indexOf(anchor.toLowerCase());
  if (start === -1) throw new Error('Watched passage was not found.');
  return content.slice(start, start + 2500);
}

export function changedPassage(before: string, after: string): [string, string] {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return [a.slice(start, endA).join('\n'), b.slice(start, endB).join('\n')];
}

export async function pollSourceWatches(ctx: AppContext, now: number, http = safeFetch) {
  const { db } = ctx;
  db.run('DELETE FROM source_changes WHERE sent_at < ?', [now - 90 * DAY]);
  const watches = db.all<Watch>(
    `SELECT w.* FROM source_watches w
     LEFT JOIN feature_switches f ON f.guild_id = w.guild_id AND f.feature = 'research'
     WHERE w.next_check <= ? AND COALESCE(f.enabled, 1) = 1 ORDER BY w.next_check, w.id LIMIT 5`,
    [now],
  );
  await Promise.all(
    watches.map(async (w) => {
      try {
        const res = await http(w.url, request);
        if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
        if (!/^(?:text\/|application\/(?:xhtml\+xml|json))/i.test(res.headers['content-type'] ?? ''))
          throw new Error('The source did not return a text page.');
        let next;
        try {
          next = watchExcerpt(res.body, w.anchor);
        } catch (err) {
          if (w.excerpt === null) throw err;
          next = '';
        }
        if (!next && !w.anchor) throw new Error('The source returned an empty page.');
        db.tx(() => {
          const updated = db.run(
            `UPDATE source_watches SET excerpt = ?, observed_at = ?, next_check = ?, last_error = NULL
          WHERE id = ? AND next_check <= ?`,
            [next, now, now + 6 * 3_600_000, w.id, now],
          );
          if (updated.changes && w.excerpt !== null && w.excerpt !== next) {
            const [before, after] = changedPassage(w.excerpt, next);
            db.run(
              'INSERT INTO source_changes (watch_id, before_text, after_text, before_at, after_at) VALUES (?, ?, ?, ?, ?)',
              [w.id, before.slice(0, 900), after.slice(0, 900), w.observed_at ?? now, now],
            );
          }
        });
      } catch (err) {
        db.run('UPDATE source_watches SET last_error = ?, next_check = ? WHERE id = ?', [
          truncate((err as Error).message, 180),
          now + 3_600_000,
          w.id,
        ]);
      }
    }),
  );
  const changes = db.all<{
    id: number;
    guild_id: string;
    channel_id: string;
    url: string;
    before_text: string;
    after_text: string;
    before_at: number;
    after_at: number;
  }>(
    `SELECT c.*, w.guild_id, w.channel_id, w.url FROM source_changes c JOIN source_watches w ON c.watch_id = w.id
     LEFT JOIN feature_switches f ON f.guild_id = w.guild_id AND f.feature = 'research'
     WHERE c.sent_at IS NULL AND COALESCE(f.enabled, 1) = 1
       AND (c.retry_at IS NULL OR c.retry_at <= ?) ORDER BY c.id LIMIT 10`,
    [now],
  );
  for (const change of changes) {
    const retry = db.run(
      'UPDATE source_changes SET retry_at = ? WHERE id = ? AND sent_at IS NULL AND (retry_at IS NULL OR retry_at <= ?)',
      [now + 3_600_000, change.id, now],
    );
    if (!retry.changes || !featureEnabled(db, change.guild_id, 'research')) continue;
    try {
      const guild = ctx.client.guilds.cache.get(change.guild_id);
      const ch = await guild?.channels.fetch(change.channel_id);
      if (!ch?.isSendable() || channelIssues(ch, 'post').length) continue;
      await ch.send({
        embeds: [
          {
            title: 'Source passage changed',
            url: change.url,
            fields: [
              {
                name: 'Previously observed',
                value: `<t:${Math.floor(change.before_at / 1000)}:f>\n${sanitizedPassage(change.before_text)}`,
              },
              {
                name: 'New observation',
                value: `<t:${Math.floor(change.after_at / 1000)}:f>\n${sanitizedPassage(change.after_text)}`,
              },
            ],
          },
        ],
        nonce: createHash('sha256').update(`source-change:${change.id}`).digest('hex').slice(0, 24),
        enforceNonce: true,
        allowedMentions: { parse: [] },
      });
      db.run('UPDATE source_changes SET sent_at = ? WHERE id = ?', [now, change.id]);
    } catch (err) {
      ctx.log.warn({ err, id: change.id }, 'source alert delivery failed');
    }
  }
}

function sanitizedPassage(value: string) {
  return truncate(sanitizeInline(value), 875) || 'Passage absent';
}

export function coverageGaps(db: Database, guild: string, since: number, after: string) {
  return db.all<{ slug: string; name: string; total: number; sources: number; without_primary: number }>(
    `WITH coverage AS (
      SELECT t.slug, t.name, COUNT(i.id) AS total,
         COUNT(DISTINCT COALESCE(CAST(i.source_id AS TEXT), NULLIF(i.source_name, ''))) AS sources,
         SUM(CASE WHEN i.id IS NULL OR i.source_class IN ('peer-reviewed','preprint','technical-report','trial-registry','regulatory')
           OR (json_valid(i.score_detail) AND json_extract(i.score_detail, '$.registry.primaryLocated') = 1)
           OR EXISTS (SELECT 1 FROM ein_event_links l JOIN ein_items primary_item ON primary_item.id = l.item_id
             WHERE l.event_id = i.event_id AND primary_item.guild_id = t.guild_id
               AND primary_item.status IN ('published','archived')
               AND primary_item.source_type IN ('journal','preprint','clinical-trial','official','release'))
           THEN 0 ELSE 1 END) AS without_primary
      FROM ein_topics t LEFT JOIN ein_items i ON i.guild_id = t.guild_id
        AND i.status IN ('published','archived') AND COALESCE(i.published_at, i.created_at) >= ?
        AND EXISTS (SELECT 1 FROM json_each(i.topics) WHERE value = t.slug)
      WHERE t.guild_id = ? AND t.enabled = 1 AND t.slug > ?
      GROUP BY t.id
    ) SELECT * FROM coverage WHERE total = 0 OR sources <= 1 OR without_primary > 0
    ORDER BY slug LIMIT 12`,
    [since, guild, after],
  );
}

export function quietTrackers(db: Database, guild: string, since: number, after: string) {
  return db.all<{ slug: string; name: string; last_update: number | null }>(
    `SELECT slug, name, last_update FROM ein_trackers WHERE guild_id = ? AND slug > ?
     AND (last_update IS NULL OR last_update < ?) ORDER BY slug LIMIT 8`,
    [guild, after, since],
  );
}

interface LinkRow {
  id: number;
  guild_id: string;
  url: string;
  doi: string | null;
  score_detail: string | null;
}
export function replacementLinks(item: Pick<LinkRow, 'doi' | 'url' | 'score_detail'>): string[] {
  const doi = normalizeDoi(item.doi);
  const records =
    parseJson<{ registry?: { records?: { registry: string; id: string; found: boolean }[] } }>(
      item.score_detail,
      {},
    ).registry?.records ?? [];
  const candidates = doi ? [`https://doi.org/${doi.split('/').map(encodeURIComponent).join('/')}`] : [];
  for (const r of records) {
    if (!r.found) continue;
    if (r.registry === 'pubmed' && /^\d+$/.test(r.id))
      candidates.push(`https://pubmed.ncbi.nlm.nih.gov/${r.id}/`);
    if (r.registry === 'clinicaltrials' && /^NCT\d{8}$/i.test(r.id))
      candidates.push(`https://clinicaltrials.gov/study/${r.id}`);
    if (r.registry === 'arxiv' && /^(?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?$/i.test(r.id))
      candidates.push(`https://arxiv.org/abs/${r.id}`);
  }
  const nct = /\bNCT\d{8}\b/i.exec(item.url)?.[0];
  if (nct) candidates.push(`https://clinicaltrials.gov/study/${nct.toUpperCase()}`);
  return [...new Set(candidates)].filter((url) => url !== item.url);
}

export async function checkResearchLink(db: Database, item: LinkRow, now: number) {
  const check = async (url: string) => {
    const res = await safeFetch(url, { ...request, method: 'HEAD' }).catch(() => null);
    if (!res) return 0;
    if (![403, 405, 501].includes(res.status)) return res.status;
    return safeFetch(url, { ...request, headers: { Range: 'bytes=0-4095' } })
      .then((r) => r.status)
      .catch(() => 0);
  };
  const status = await check(item.url);
  const state = status >= 200 && status < 300 ? 'ok' : [404, 410].includes(status) ? 'broken' : 'unavailable';
  let replacement: string | null = null;
  if (state === 'broken') {
    const candidates = replacementLinks(item).slice(0, 3);
    const codes = await Promise.all(candidates.map(check));
    replacement = candidates.find((_candidate, idx) => codes[idx]! >= 200 && codes[idx]! < 300) ?? null;
  }
  db.run(
    `INSERT INTO research_link_checks VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, item_id, original_url) DO UPDATE SET replacement_url = excluded.replacement_url,
      state = excluded.state, checked_at = excluded.checked_at
      WHERE research_link_checks.state <> 'repaired'`,
    [item.guild_id, item.id, item.url, replacement, state, now],
  );
}

export async function pollSavedLinks(db: Database, now: number) {
  const due = db.all<LinkRow>(
    `SELECT i.id, i.guild_id, i.url, i.doi, i.score_detail
    FROM ein_items i LEFT JOIN research_link_checks c ON c.item_id = i.id AND c.guild_id = i.guild_id AND c.original_url = i.url
    LEFT JOIN feature_switches f ON f.guild_id = i.guild_id AND f.feature = 'research'
    WHERE i.status IN ('published','archived') AND COALESCE(f.enabled, 1) = 1
      AND EXISTS (SELECT 1 FROM ein_saved s WHERE s.guild_id = i.guild_id AND s.item_id = i.id)
      AND COALESCE(c.checked_at, 0) <= ?
    ORDER BY COALESCE(c.checked_at, 0), i.id LIMIT 4`,
    [now - 7 * DAY],
  );
  await Promise.all(due.map((item) => checkResearchLink(db, item, now)));
}
