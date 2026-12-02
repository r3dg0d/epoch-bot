import type { Database } from '../database/db.js';
import { featureEnabled } from '../features/permissions.js';
import type { Field } from './page.js';
import { forkEnding } from './futureFork.js';

/**
 * After a Future Fork ending, point the member at a related real-world forecast: an open /predict
 * question whose title matches the scenario's keywords, or a question they could propose.
 */
export function forecastField(db: Database, guildId: string, pageId: string): Field | undefined {
  const ending = forkEnding(pageId);
  const hook = ending?.scenario.forecast;
  if (!hook || !featureEnabled(db, guildId, 'forecasts')) return undefined;
  const like = hook.keywords.map(() => 'LOWER(title) LIKE ?').join(' OR ');
  const match = db.get<{ id: number; title: string }>(
    `SELECT id, title FROM forecast_questions WHERE guild_id = ? AND status = 'open' AND (${like})
     ORDER BY close_at LIMIT 1`,
    [guildId, ...hook.keywords.map((k) => `%${k.toLowerCase()}%`)],
  );
  return match
    ? {
        name: 'Try it for real',
        value: `**Open forecast #${match.id}:** ${match.title.slice(0, 300)}\nAdd your probability with \`/predict make\`.`,
      }
    : {
        name: 'Try it for real',
        value: `A real question this scenario points to:\n*${hook.idea}*\nSuggest it with \`/predict propose\` and staff can open it for everyone.`,
      };
}
