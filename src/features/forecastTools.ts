import { validateUrl } from '../security/net.js';
import type { Database } from '../database/db.js';

export function forecastCheckup(criteria: string, closes: number, source?: string | null): string[] {
  const issues: string[] = [];
  const vague = criteria.match(
    /\b(significant(?:ly)?|substantial(?:ly)?|major|meaningful|successful(?:ly)?|widespread|material(?:ly)?|near future|on track|soon|roughly|approximately)\b/i,
  );
  if (vague) issues.push(`Define “${vague[0]}” with a measurable threshold or an explicit YES/NO test.`);
  if (
    !vague &&
    /\b(?:threshold|target|benchmark|cutoff)\b/i.test(criteria) &&
    !/\d|\b(?:named|published|official)\b/i.test(criteria)
  )
    issues.push('Provide the threshold value and unit, or cite the specific benchmark that defines it.');
  if (!/\b(?:otherwise|resolve(?:s)? (?:as )?no|no if|outcome is no)\b/i.test(criteria))
    issues.push('Specify when to resolve NO.');
  if (
    !/\b(?:unavailable|missing|cancel(?:led|ed|lation)?|annul(?:led|ment)?|fallback|unresolv(?:ed|able))\b/i.test(
      criteria,
    )
  )
    issues.push('Describe what to do when the deciding evidence is missing or the event is cancelled.');
  const end = new Date(closes).toISOString().slice(0, 10);
  const deadlines = [
    ...criteria.matchAll(/\b(?:by|before|through|until|as of|on or before)\s+(\d{4}-\d{2}-\d{2})\b/gi),
  ].map((m) => m[1]!);
  if (new Set(deadlines).size > 1)
    issues.push('The criteria contain multiple deadlines. Identify the deciding date and time zone.');
  if (deadlines.some((date) => date < end))
    issues.push(
      `An evidence deadline comes before the ${end} UTC close. Confirm members stop forecasting before the deciding evidence is known.`,
    );
  if (!source) issues.push('Name an enduring, public deciding source and a fallback.');
  else {
    try {
      const url = validateUrl(source, { allowHttp: false });
      if (
        /^(?:www\.)?(?:x\.com|twitter\.com|discord\.com|docs\.google\.com|t\.co|bit\.ly)$/.test(
          url.hostname,
        ) ||
        /\/(?:live|latest|breaking)\b/i.test(url.pathname)
      )
        issues.push(
          'The deciding source may change or disappear. Cite an archived version or a stable fallback.',
        );
      else if (url.pathname === '/' && !url.search)
        issues.push('Link to a specific official record or release instead of a homepage.');
    } catch {
      issues.push('Provide a public HTTPS link, or identify the exact publication and name a fallback.');
    }
  }
  return issues;
}

export function practiceQuestion(db: Database, guild: string, user: string, id?: number) {
  return db.get<{ id: number; title: string; criteria: string; close_at: number }>(
    `SELECT q.id, q.title, q.criteria, q.close_at FROM forecast_questions q
     WHERE q.guild_id = ? AND q.status = 'resolved' AND q.outcome IS NOT NULL
       AND (? IS NULL OR q.id = ?)
       AND NOT EXISTS (SELECT 1 FROM forecast_practice p WHERE p.question_id = q.id AND p.user_id = ?)
       AND NOT EXISTS (SELECT 1 FROM forecast_predictions p WHERE p.question_id = q.id AND p.user_id = ?)
     ORDER BY RANDOM() LIMIT 1`,
    [guild, id, id, user, user],
  );
}

export function submitPractice(db: Database, guild: string, user: string, id: number, probability: number) {
  return db.tx(() => {
    if (!practiceQuestion(db, guild, user, id)) return undefined;
    db.run('INSERT INTO forecast_practice VALUES (?, ?, ?, ?, ?)', [
      guild,
      id,
      user,
      probability,
      Date.now(),
    ]);
    return db.get<{ outcome: number; resolution_source: string | null; resolution_note: string | null }>(
      'SELECT outcome, resolution_source, resolution_note FROM forecast_questions WHERE guild_id = ? AND id = ?',
      [guild, id],
    );
  });
}
