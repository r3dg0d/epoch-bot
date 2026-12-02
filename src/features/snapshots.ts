import type { Database } from '../database/db.js';
import { publicUrl } from './researchTools.js';

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function link(url: string | null, label: string): string {
  if (!url) return '';
  try {
    return `<a rel="noreferrer" href="${escape(publicUrl(url))}">${escape(label)}</a>`;
  } catch {
    return '';
  }
}

export function observatorySnapshot(
  db: Database,
  guild: string,
  trackers: string[],
  questions: number[],
  now: number,
) {
  const content: string[] = [];
  for (const slug of trackers) {
    const t = db.get<{ id: number; name: string; status: string; next_milestone: string | null }>(
      'SELECT id, name, status, next_milestone FROM ein_trackers WHERE guild_id = ? AND slug = ?',
      [guild, slug],
    );
    if (!t) throw new Error(`Unknown tracker: ${slug}`);
    const sources = db.all<{ title: string; url: string }>(
      `SELECT i.title, i.url FROM ein_tracker_milestones m
      JOIN ein_items i ON i.id = m.item_id
      WHERE m.tracker_id = ? AND i.guild_id = ? AND i.status IN ('published','archived')
      ORDER BY m.occurred_at DESC LIMIT 8`,
      [t.id, guild],
    );
    const links = sources
      .map((s) => link(s.url, s.title))
      .filter(Boolean)
      .map((a) => `<li>${a}</li>`)
      .join('');
    content.push(
      `<section><h2>${escape(t.name)}</h2><p>${escape(t.status)}</p>${
        t.next_milestone ? `<p>Next milestone: ${escape(t.next_milestone)}</p>` : ''
      }${links ? `<ul>${links}</ul>` : ''}</section>`,
    );
  }
  for (const id of questions) {
    const q = db.get<{ title: string; criteria: string; outcome: number; resolution_source: string | null }>(
      `SELECT title, criteria, outcome, resolution_source FROM forecast_questions
       WHERE guild_id = ? AND id = ? AND status = 'resolved' AND outcome IS NOT NULL`,
      [guild, id],
    );
    if (!q) throw new Error(`Forecast #${id} is unavailable or unresolved.`);
    const evidence = db.all<{ title: string; url: string }>(
      `SELECT i.title, i.url FROM forecast_evidence e JOIN ein_items i ON i.id = e.item_id
       WHERE e.question_id = ? AND i.guild_id = ? AND i.status IN ('published','archived')
       ORDER BY e.attached_at DESC LIMIT 8`,
      [id, guild],
    );
    const links = evidence
      .map((s) => link(s.url, s.title))
      .filter(Boolean)
      .map((a) => `<li>${a}</li>`)
      .join('');
    content.push(`<section><h2>${escape(q.title)}</h2><p><strong>Resolved ${q.outcome ? 'YES' : 'NO'}</strong></p>
      <p>${escape(q.criteria)}</p><p>${link(q.resolution_source, 'Deciding source')}</p>
      ${links ? `<ul>${links}</ul>` : ''}</section>`);
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
    <title>EPOCH Observatory snapshot</title>
    <style>body{margin:3rem auto;padding:0 1rem;max-width:48rem;font:1.1rem/1.6 system-ui;color:#14252e}
    h1,h2{line-height:1.2} section{border-top:1px solid #9ba9af;padding:1rem 0;overflow-wrap:anywhere} a{color:#00516e}</style>
    <main><h1>EPOCH Observatory snapshot</h1><p>Exported <time datetime="${new Date(now).toISOString()}">${new Date(now).toISOString().slice(0, 10)} UTC</time></p>
    ${content.join('\n')}</main></html>`;
}
