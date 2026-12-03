import { EmbedBuilder } from 'discord.js';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { SKILLS, type SkillKey } from './evidence/types.js';
import { palette } from './page.js';

/**
 * Evidence Detective cases written by members. A curator approves them from the review queue; approved
 * cases run as the public case of the week (page id `s1-<id>`), credited to their author.
 */
export const MAX_SUBMISSIONS_PER_DAY = 3;
const LETTERS = ['A', 'B', 'C'] as const;

export interface CaseDraft {
  skill: SkillKey;
  headline: string;
  url: string;
  clues: string[];
  /** Best conclusion first, as the author wrote it. */
  answers: [string, string, string];
  why: string;
}

export interface CaseSubmission extends CaseDraft {
  id: number;
  guildId: string;
  userId: string | null;
  status: 'open' | 'approved' | 'rejected';
  postedAt: number | null;
  createdAt: number;
}

const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|[A-C][.)])\s*/i, '').trim())
    .filter(Boolean);

/** Validate the modal fields. Returns the draft or a message for the author. */
export function parseDraft(
  skill: string,
  f: { headline: string; url: string; clues: string; answers: string; why: string },
): CaseDraft | string {
  if (!(skill in SKILLS)) return 'Pick one of the listed skills.';
  const headline = f.headline.trim();
  if (headline.length < 10) return 'Quote the real headline (at least 10 characters).';
  let url: URL;
  try {
    url = new URL(f.url.trim());
  } catch {
    return 'The link must be a full address starting with https://.';
  }
  if (url.protocol !== 'https:') return 'The link must start with https://.';
  const clues = lines(f.clues);
  if (clues.length < 2 || clues.length > 5) return 'Give 2 to 5 pieces of evidence, one per line.';
  if (clues.some((c) => c.length > 300)) return 'Keep each piece of evidence under 300 characters.';
  const answers = lines(f.answers);
  if (answers.length !== 3) return 'Give exactly three conclusions, one per line, with the best one first.';
  if (answers.some((a) => a.length > 250)) return 'Keep each conclusion under 250 characters.';
  if (new Set(answers.map((a) => a.toLowerCase())).size !== 3) return 'The three conclusions must differ.';
  const why = f.why.trim();
  if (why.length < 20) return 'Explain in at least 20 characters why the first conclusion holds up.';
  return {
    skill: skill as SkillKey,
    headline,
    url: url.toString(),
    clues,
    answers: answers as [string, string, string],
    why,
  };
}

/** Where the best answer appears when posted: shuffled by id, so it is not always A. */
export function correctSlot(id: number): 0 | 1 | 2 {
  return ((((id * 7) % 3) + 3) % 3) as 0 | 1 | 2;
}

/** Display order: the best answer (index 0 in the draft) moved to correctSlot(id). */
export function displayAnswers(s: Pick<CaseSubmission, 'id' | 'answers'>): string[] {
  const [best, ...others] = s.answers;
  const out = [...others];
  out.splice(correctSlot(s.id), 0, best);
  return out;
}

interface Row {
  id: number;
  guild_id: string;
  user_id: string | null;
  skill: string;
  headline: string;
  url: string;
  clues: string;
  answers: string;
  why: string;
  status: CaseSubmission['status'];
  posted_at: number | null;
  created_at: number;
}

const toSubmission = (r: Row): CaseSubmission => ({
  id: r.id,
  guildId: r.guild_id,
  userId: r.user_id,
  skill: r.skill as SkillKey,
  headline: r.headline,
  url: r.url,
  clues: parseJson(r.clues, []),
  answers: parseJson(r.answers, ['', '', '']),
  why: r.why,
  status: r.status,
  postedAt: r.posted_at,
  createdAt: r.created_at,
});

export function submissionsToday(db: Database, guildId: string, userId: string, now: number): number {
  return (
    db.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM explore_case_submissions WHERE guild_id = ? AND user_id = ? AND created_at > ?',
      [guildId, userId, now - 864e5],
    )?.n ?? 0
  );
}

export function saveSubmission(
  db: Database,
  guildId: string,
  userId: string,
  d: CaseDraft,
  now: number,
): number {
  return db.run(
    `INSERT INTO explore_case_submissions (guild_id, user_id, skill, headline, url, clues, answers, why, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      guildId,
      userId,
      d.skill,
      d.headline,
      d.url,
      JSON.stringify(d.clues),
      JSON.stringify(d.answers),
      d.why,
      now,
    ],
  ).lastInsertRowid;
}

export function getSubmission(db: Database, guildId: string, id: number): CaseSubmission | undefined {
  const r = db.get<Row>('SELECT * FROM explore_case_submissions WHERE guild_id = ? AND id = ?', [
    guildId,
    id,
  ]);
  return r ? toSubmission(r) : undefined;
}

export function decideSubmission(
  db: Database,
  guildId: string,
  id: number,
  approved: boolean,
  by: string,
  now: number,
): boolean {
  return (
    db.run(
      "UPDATE explore_case_submissions SET status = ?, decided_by = ?, decided_at = ? WHERE guild_id = ? AND id = ? AND status = 'open'",
      [approved ? 'approved' : 'rejected', by, now, guildId, id],
    ).changes > 0
  );
}

/** The oldest approved case that has not run yet. */
export function nextApproved(db: Database, guildId: string): CaseSubmission | undefined {
  const r = db.get<Row>(
    "SELECT * FROM explore_case_submissions WHERE guild_id = ? AND status = 'approved' AND posted_at IS NULL ORDER BY decided_at, id LIMIT 1",
    [guildId],
  );
  return r ? toSubmission(r) : undefined;
}

export function markPosted(db: Database, guildId: string, id: number, at: number): void {
  db.run('UPDATE explore_case_submissions SET posted_at = ? WHERE guild_id = ? AND id = ?', [
    at,
    guildId,
    id,
  ]);
}

export const submissionPage = (id: number) => `s1-${id}`;
export const submissionIdFromPage = (page: string) => {
  const m = /^s1-(\d+)$/.exec(page);
  return m ? Number(m[1]) : null;
};

/** Preview for curators, with the best answer marked. */
export function reviewEmbed(s: CaseSubmission): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(palette.evidence)
    .setTitle(`Case submission #${s.id} · ${SKILLS[s.skill].title}`)
    .setDescription(
      [
        `**Headline**\n${s.headline}\n${s.url}`,
        `**Evidence**\n${s.clues.map((c, n) => `${n + 1}. ${c}`).join('\n')}`,
        `**Conclusions** (best first)\n${s.answers.map((a, n) => `${n === 0 ? '✓' : '•'} ${a}`).join('\n')}`,
        `**Why the first holds up**\n${s.why}`,
        s.userId ? `Submitted by <@${s.userId}>` : '',
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 4000),
    )
    .setFooter({ text: 'Approve to add it to the case-of-the-week rotation, credited to the author.' });
}

export function submissionPrompt(s: CaseSubmission): EmbedBuilder {
  const answers = displayAnswers(s);
  return new EmbedBuilder()
    .setColor(palette.evidence)
    .setAuthor({ name: `Case of the week · ${SKILLS[s.skill].title} · written by a member` })
    .setTitle(s.headline.slice(0, 250))
    .setDescription(
      [
        `**The real headline**\n[${s.headline.slice(0, 200)}](${s.url})`,
        `**Evidence**\n${s.clues.map((c, n) => `**${n + 1}.** ${c}`).join('\n')}`,
        `**Which conclusion holds up?**\n${answers.map((a, n) => `**${LETTERS[n]}.** ${a}`).join('\n')}`,
        s.userId ? `Case by <@${s.userId}>.` : '',
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 4000),
    )
    .setFooter({ text: 'Argue your answer in the thread. The answer is revealed in 3 days.' });
}

export function submissionReveal(s: CaseSubmission): EmbedBuilder {
  const slot = correctSlot(s.id);
  return new EmbedBuilder()
    .setColor(palette.evidence)
    .setTitle(`Answer · ${s.headline.slice(0, 200)}`)
    .setDescription(
      [
        `**${LETTERS[slot]}. ${s.answers[0]}**`,
        s.why,
        `[Source](${s.url})`,
        s.userId ? `Case by <@${s.userId}>.` : '',
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 4000),
    );
}
