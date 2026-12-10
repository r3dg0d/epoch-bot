import type { Database } from '../database/db.js';
import { xHandle, xStatusId, type Xearch } from '../integrations/xearch.js';
import { researchTerms, sharedResearchTerms } from '../research/related.js';
import type { Question } from './service.js';

const GENERIC = researchTerms(
  'launch release releases model announces officially company announce announce demonstration confirm yes no',
);
const DAY = 86_400_000;

function forecastTerms(text: string) {
  const terms = researchTerms(text);
  for (const acronym of text.match(/\b(?:NP|P|VR|LEV|AI|ASI|AGI|X)\b/g) ?? [])
    terms.add(acronym.toLowerCase());
  return terms;
}

function designatedHandle(source: string): string | undefined {
  const m = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/([\w]+)\/?(?:[?#].*)?$/i.exec(source);
  return m?.[1] ? xHandle(m[1]) : undefined;
}

/** Schedule evidence lookup for public forecast cards, without making a ruling. */
export async function checkForecastsOnX(
  db: Database,
  xearch: Pick<Xearch, 'post' | 'search'>,
  guildIds: string[],
  now = Date.now(),
): Promise<number> {
  if (!guildIds.length) return 0;
  const questions = db.all<Question>(
    `SELECT q.* FROM forecast_questions q
      LEFT JOIN forecast_x_checks x ON x.question_id = q.id
      WHERE q.status IN ('open','closed') AND q.message_id IS NOT NULL
        AND q.guild_id IN (SELECT value FROM json_each(?))
        AND COALESCE(x.next_check_at, 0) <= ?
        AND NOT EXISTS (
          SELECT 1 FROM feature_switches f
           WHERE f.guild_id = q.guild_id AND f.feature = 'forecasts' AND f.enabled = 0
        )
      ORDER BY COALESCE(x.next_check_at, 0), q.close_at, q.id LIMIT 3`,
    [JSON.stringify(guildIds), now],
  );
  let added = 0;
  for (const q of questions) {
    const source = q.criteria_source?.trim() ?? '';
    const id = xStatusId(source);
    const handle = designatedHandle(source);
    const terms = new Set(
      [...forecastTerms(q.title)].filter((term) => !GENERIC.has(term) && !/^\d+$/.test(term)),
    );
    const query = [...terms].slice(0, 8).join(' ');
    let delay = q.close_at <= now ? 6 * 3_600_000 : Math.min(DAY, q.close_at - now);
    try {
      const results = id
        ? [await xearch.post(id, true)]
        : query
          ? await xearch.search(query, { latest: true, background: true, ...(handle ? { handle } : {}) })
          : [];
      db.tx(() => {
        const current = db.get<{ status: string }>('SELECT status FROM forecast_questions WHERE id = ?', [
          q.id,
        ]);
        if (!current || !['closed', 'open'].includes(current.status)) return;
        for (const post of results) {
          if (!post || post.publishedAt > now + 300_000) continue;
          const designated = id ? post.id === id : post.handle === handle;
          const shared = sharedResearchTerms(terms, forecastTerms(post.text));
          if (id ? !designated : (handle && !designated) || shared.length < (designated ? 1 : 2)) continue;
          added += db.run(
            `INSERT OR IGNORE INTO forecast_x_leads
              (question_id, post_id, url, handle, excerpt, published_at, designated)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              q.id,
              post.id,
              post.url,
              post.handle,
              post.text.slice(0, 350),
              post.publishedAt,
              designated ? 1 : 0,
            ],
          ).changes;
        }
        db.run(
          `DELETE FROM forecast_x_leads WHERE question_id = ? AND post_id NOT IN (
            SELECT post_id FROM forecast_x_leads WHERE question_id = ?
            ORDER BY designated DESC, published_at DESC LIMIT 12
          )`,
          [q.id, q.id],
        );
      });
    } catch {
      delay = 30 * 60_000;
    }
    db.run(
      `INSERT INTO forecast_x_checks (question_id, checked_at, next_check_at)
       VALUES (?, ?, ?) ON CONFLICT(question_id) DO UPDATE SET checked_at = excluded.checked_at,
         next_check_at = excluded.next_check_at`,
      [q.id, now, now + delay],
    );
  }
  return added;
}

export function forecastXLeads(db: Database, guildId: string, question: number) {
  return db.all<{ url: string; handle: string; excerpt: string; published_at: number; designated: number }>(
    `SELECT x.* FROM forecast_x_leads x JOIN forecast_questions q ON q.id = x.question_id
     WHERE q.guild_id = ? AND x.question_id = ? ORDER BY x.designated DESC, x.published_at DESC LIMIT 3`,
    [guildId, question],
  );
}
