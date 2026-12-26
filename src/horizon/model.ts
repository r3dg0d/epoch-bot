import type { Database } from '../database/db.js';

/** Rejections written for the member. Anything else is an internal error and never shown verbatim. */
export class HorizonError extends Error {}

export const HORIZON_CATEGORY = '🌌 THE HORIZON CHALLENGE';
export const HORIZON_TZ = 'America/Los_Angeles';
export const FIRST_YEAR = 2027;
export const WEIGHTS = [0.3, 0.25, 0.2, 0.15, 0.1] as const;
export const MIN_RATERS = 2;
export const PRIOR_STRENGTH = 3;
export const ASSESSMENT_STATUSES = [
  'Achieved',
  'Ahead of Schedule',
  'On Track',
  'Behind Schedule',
  'Disproven',
  'Insufficient Evidence',
] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];
export const FIELDS = [
  'AI and machine intelligence',
  'Robotics and autonomy',
  'Biotechnology and longevity',
  'Brain-computer interfaces',
  'Human augmentation',
  'Quantum technologies',
  'Advanced materials',
  'Nanotechnology',
  'Fusion and energy',
  'Space exploration',
  'Fundamental physics',
  'Computing architectures',
  'Synthetic biology',
  'Climate engineering',
  'Transportation',
  'Computational neuroscience',
  'Other',
] as const;
export const CHANNELS = [
  'horizon-challenge',
  'challenge-rules',
  'research-submissions',
  'horizon-discussion',
  'community-voting',
  'hall-of-fame',
  'prediction-archive',
] as const;
/**
 * When EPOCH reconciles the challenge (Pacific time): every minute around the noon announcements, every
 * five minutes through January, and hourly otherwise. About 19,000 runs a year instead of 525,600.
 */
export const HORIZON_SCHEDULES = [
  { name: 'horizon:teaser', cron: '* 12 31 12 *' },
  { name: 'horizon:noon', cron: '* 12 1-23 1 *' },
  { name: 'horizon:season', cron: '*/5 * * 1 *' },
  { name: 'horizon:maintenance', cron: '7 * * * *' },
] as const;
export type HorizonChannel = (typeof CHANNELS)[number];

function pacific(now: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: HORIZON_TZ,
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(new Date(now));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: part('year'), month: part('month') };
}
/** The edition an instant belongs to: the next one is prepared from December (Pacific). */
export function editionYear(now: number): number {
  const { year, month } = pacific(now);
  return Math.max(FIRST_YEAR, year + (month === 12 ? 1 : 0));
}
export const calendarYear = (now: number) => pacific(now).year;
/** All deadlines fall in Pacific Standard Time (UTC-8), never in the summer DST period. */
export function dates(year: number) {
  return {
    teaser: Date.UTC(year - 1, 11, 31, 20),
    launch: Date.UTC(year, 0, 1, 20),
    reminder: Date.UTC(year, 0, 12, 20),
    submissionsClose: Date.UTC(year, 0, 15, 7, 59),
    votingOpen: Date.UTC(year, 0, 15, 20),
    voteReminder: Date.UTC(year, 0, 19, 20),
    votingClose: Date.UTC(year, 0, 22, 7, 59),
    winners: Date.UTC(year, 0, 22, 20),
  };
}
/** Nothing about the challenge may be visible to ordinary members before the first teaser. */
export const isRevealed = (now: number) => now >= dates(FIRST_YEAR).teaser;
export function phase(year: number, now: number) {
  const d = dates(year);
  return now < d.teaser
    ? 'preparing'
    : now < d.launch
      ? 'teaser'
      : now < d.submissionsClose
        ? 'submissions'
        : now < d.votingOpen
          ? 'review'
          : now < d.votingClose
            ? 'voting'
            : now < d.winners
              ? 'tally'
              : 'finished';
}

export interface EntryPayload {
  title: string;
  field: string;
  current: string;
  breakthrough: string;
  future: string;
  /** One statement for each of MILESTONE_OFFSETS, in order. */
  milestones: string[];
  impact: string;
  limitations: string;
  confidence: number;
  sources: string;
  aiDisclosure: string;
  supporting: string;
}
export const MILESTONE_OFFSETS = [5, 10, 20, 30] as const;
/** Together with labels these always fit one 6,000-character Discord embed without truncation. */
export const ENTRY_LIMITS = {
  title: 90,
  current: 650,
  breakthrough: 650,
  future: 650,
  impact: 600,
  limitations: 600,
  sources: 700,
  aiDisclosure: 250,
  supporting: 300,
} as const;
export const MILESTONE_LIMIT = 200;

/** Raw form text, saved step by step. Nothing here is validated until submission. */
export const DRAFT_KEYS = [
  'title',
  'field',
  'current',
  'breakthrough',
  'future',
  'impact',
  'limitations',
  'confidence',
  'm0',
  'm1',
  'm2',
  'm3',
  'sources',
  'aiDisclosure',
  'supporting',
] as const;
export type DraftKey = (typeof DRAFT_KEYS)[number];
export type Draft = Partial<Record<DraftKey, string>>;

export interface Edition {
  guild_id: string;
  year: number;
  paused: number;
  finalized_at: number | null;
  results_json: string | null;
}
export interface Entry {
  id: number;
  guild_id: string;
  year: number;
  author_id: string;
  created_at: number;
  revised_at: number;
  revision: number;
  payload: string;
  thread_id: string | null;
  synced_revision: number;
  excluded_at: number | null;
  exclusion_reason: string | null;
}
export interface Ballot {
  entry_id: number;
  voter_id: string;
  impact: number;
  plausibility: number;
  originality: number;
  research: number;
  explanation: number;
}
export interface Ranked {
  entryId: number;
  authorId: string;
  title: string;
  ratings: number;
  raw: number;
  score: number;
  criteria: number[];
  rawCriteria: number[];
  rank: number | null;
}
export interface Results {
  year: number;
  priorMean: number;
  ranked: Ranked[];
  podium: Ranked[];
  secondary: Record<string, Ranked | null>;
}
export interface Assessment {
  entry_id: number;
  assessed_year: number;
  reviewer_id: string;
  status: AssessmentStatus;
  evidence: string;
  created_at: number;
}
/** Distinct http(s) links. Structure only: nothing is fetched and credibility is never implied. */
export function sourceUrls(text: string): string[] {
  const out = new Map<string, string>();
  for (const raw of text.match(/https?:\/\/[^\s<>"'|\\]+/gi) ?? []) {
    let candidate = raw.replace(/[\],.;:!*_]+$/, '');
    // A closing parenthesis belongs to the link only when the link opened one.
    while (candidate.endsWith(')') && candidate.split(')').length > candidate.split('(').length)
      candidate = candidate.slice(0, -1);
    try {
      const url = new URL(candidate);
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      // Real public hostnames only: no credentials, IP literals or single-label hosts.
      if (url.username || url.password || !/^[^.].*\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host)) continue;
      url.hash = '';
      for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key)) url.searchParams.delete(key);
      const same = host + url.pathname.replace(/\/+$/, '') + url.search;
      if (!out.has(same)) out.set(same, url.href);
    } catch {
      /* not a URL */
    }
  }
  return [...out.values()];
}
/** Trim, and drop control and bidirectional-override characters that could disguise text. */
const clean = (s: string | undefined) =>
  (s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();

const LABELS: Record<keyof typeof ENTRY_LIMITS, [label: string, min: number]> = {
  title: ['Technology or discovery', 5],
  current: ['Current state', 15],
  breakthrough: ['The breakthrough', 15],
  future: ['The world in thirty years', 15],
  impact: ['Civilizational impact', 15],
  limitations: ['Bottlenecks and limitations', 10],
  sources: ['Sources', 1],
  aiDisclosure: ['AI assistance disclosure', 2],
  supporting: ['Supporting material', 0],
};
/** Check a draft completely, so the form can list everything still missing at once. */
export function checkDraft(d: Draft, year: number): { entry: EntryPayload | null; problems: string[] } {
  const problems: string[] = [];
  const text = {} as Record<keyof typeof ENTRY_LIMITS, string>;
  for (const key of Object.keys(ENTRY_LIMITS) as (keyof typeof ENTRY_LIMITS)[]) {
    const [label, min] = LABELS[key];
    const value = (text[key] = clean(d[key]));
    if (!value && min) problems.push(`${label} is empty.`);
    else if (value.length < min) problems.push(`${label} needs more detail.`);
    else if (value.length > ENTRY_LIMITS[key])
      problems.push(`${label} is over ${ENTRY_LIMITS[key]} characters.`);
  }
  const field = clean(d.field);
  if (!(FIELDS as readonly string[]).includes(field)) problems.push('Choose a scientific field.');
  const raw = /^(\d{1,3})\s*%?$/.exec(clean(d.confidence));
  const confidence = raw ? Number(raw[1]) : NaN;
  if (!(confidence >= 0 && confidence <= 100))
    problems.push('Confidence must be a whole number from 0 to 100.');
  const milestones = MILESTONE_OFFSETS.map((offset, i) => {
    const value = clean(d[`m${i}` as DraftKey]);
    if (value.length < 5) problems.push(`Add a ${year + offset} milestone.`);
    else if (value.length > MILESTONE_LIMIT)
      problems.push(`The ${year + offset} milestone is over ${MILESTONE_LIMIT} characters.`);
    return value;
  });
  if (text.sources && sourceUrls(text.sources).length < 2)
    problems.push('Add at least two different source links (https://…).');
  return { entry: problems.length ? null : { ...text, field, confidence, milestones }, problems };
}
export function draftOf(p: EntryPayload): Draft {
  const { milestones, confidence, ...text } = p;
  return {
    ...text,
    confidence: String(confidence),
    ...Object.fromEntries(milestones.map((m, i) => [`m${i}`, m])),
  };
}
export function content(e: Entry): EntryPayload {
  return JSON.parse(e.payload) as EntryPayload;
}
function mean(xs: number[], fallback = 3) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : fallback;
}
function score(xs: number[]) {
  return xs.reduce((sum, x, i) => sum + x * (WEIGHTS[i] ?? 0), 0);
}
function dims(b: Ballot) {
  return [b.impact, b.plausibility, b.originality, b.research, b.explanation];
}
const clamp = (x: number) => Number(x.toFixed(6));
/** Pooled empirical prior shrinks means towards all eligible ratings (fixed strength three).
    Eligibility is independent of uneven vote counts. Scores are in the original 1–5 units. */
export function computeResults(year: number, entries: Entry[], ballots: Ballot[]): Results {
  const eligibleEntries = entries.filter((e) => e.excluded_at === null);
  const lookup = new Map(eligibleEntries.map((e) => [e.id, e]));
  const valid = ballots.filter(
    (b) => lookup.has(b.entry_id) && lookup.get(b.entry_id)?.author_id !== b.voter_id,
  );
  const priorCriteria = WEIGHTS.map((_, j) => mean(valid.map((b) => dims(b)[j]!)));
  const priorMean = score(priorCriteria);
  const rows = eligibleEntries.map((e) => {
    const ratings = valid.filter((b) => b.entry_id === e.id);
    const rawCriteria = WEIGHTS.map((_, j) => mean(ratings.map((b) => dims(b)[j]!)));
    const criteria = rawCriteria.map((x, j) =>
      clamp((x * ratings.length + priorCriteria[j]! * PRIOR_STRENGTH) / (ratings.length + PRIOR_STRENGTH)),
    );
    return {
      entryId: e.id,
      authorId: e.author_id,
      title: content(e).title,
      ratings: ratings.length,
      raw: clamp(score(rawCriteria)),
      score: clamp(score(criteria)),
      criteria,
      rawCriteria,
      rank: null,
    } satisfies Ranked;
  });
  const tie = (a: Ranked, b: Ranked) =>
    b.criteria[0]! - a.criteria[0]! ||
    b.criteria[1]! - a.criteria[1]! ||
    lookup.get(a.entryId)!.created_at - lookup.get(b.entryId)!.created_at ||
    a.entryId - b.entryId;
  const ranked: Ranked[] = rows.sort(
    (a, b) =>
      Number(b.ratings >= MIN_RATERS) - Number(a.ratings >= MIN_RATERS) || b.score - a.score || tie(a, b),
  );
  const eligible = ranked.filter((r) => r.ratings >= MIN_RATERS);
  eligible.forEach((r, i) => (r.rank = i + 1));
  const best = (criterion: (x: Ranked) => number) =>
    [...eligible].sort((a, b) => criterion(b) - criterion(a) || tie(a, b))[0] ?? null;
  return {
    year,
    priorMean: clamp(priorMean),
    ranked,
    podium: eligible.slice(0, 3),
    secondary: {
      'Most Overlooked Discovery': best((r) => r.criteria[2]!),
      'Most Transformative Technology': best((r) => r.criteria[0]!),
      'Best Scientific Analysis': best((r) => (r.criteria[1]! + r.criteria[3]!) / 2),
      'Most Ambitious Prediction': best((r) => (r.criteria[0]! + r.criteria[2]!) / 2),
      'Community Favorite': best((r) => r.raw),
    },
  };
}

export class HorizonStore {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}
  ensure(guild: string, year: number): Edition {
    if (!Number.isInteger(year) || year < FIRST_YEAR) throw new HorizonError('Invalid Horizon edition.');
    this.db.run('INSERT OR IGNORE INTO horizon_editions(guild_id,year,created_at) VALUES(?,?,?)', [
      guild,
      year,
      this.clock(),
    ]);
    return this.db.get<Edition>('SELECT * FROM horizon_editions WHERE guild_id=? AND year=?', [guild, year])!;
  }
  getEdition(guild: string, year: number): Edition | undefined {
    return this.db.get<Edition>('SELECT * FROM horizon_editions WHERE guild_id=? AND year=?', [guild, year]);
  }
  editions(guild: string) {
    return this.db.all<Edition>('SELECT * FROM horizon_editions WHERE guild_id=? ORDER BY year DESC', [
      guild,
    ]);
  }
  get(guild: string, id: number) {
    return this.db.get<Entry>('SELECT * FROM horizon_entries WHERE guild_id=? AND id=?', [guild, id]);
  }
  list(guild: string, year: number) {
    return this.db.all<Entry>('SELECT * FROM horizon_entries WHERE guild_id=? AND year=? ORDER BY id', [
      guild,
      year,
    ]);
  }
  private writable(guild: string, year: number, expected: 'submissions' | 'voting') {
    const edition = this.ensure(guild, year);
    if (edition.paused) throw new HorizonError('The Horizon Challenge is paused by an administrator.');
    if (phase(year, this.clock()) !== expected || edition.finalized_at)
      throw new HorizonError(expected === 'voting' ? 'Voting is not open.' : 'Submissions are not open.');
  }
  own(guild: string, year: number, author: string) {
    return this.db.get<Entry>('SELECT * FROM horizon_entries WHERE guild_id=? AND year=? AND author_id=?', [
      guild,
      year,
      author,
    ]);
  }
  /** The saved draft, or the accepted entry when the author is starting a revision. */
  draft(guild: string, author: string): Draft {
    const year = editionYear(this.clock());
    const row = this.db.get<{ payload: string }>(
      'SELECT payload FROM horizon_drafts WHERE guild_id=? AND year=? AND author_id=?',
      [guild, year, author],
    );
    if (row) return JSON.parse(row.payload) as Draft;
    const entry = this.own(guild, year, author);
    return entry ? draftOf(content(entry)) : {};
  }
  /** Merge one form step into the draft. Incomplete text is kept; validation happens on submission. */
  saveDraft(guild: string, author: string, part: Draft): Draft {
    const year = editionYear(this.clock());
    return this.db.tx(() => {
      this.writable(guild, year, 'submissions');
      const next = { ...this.draft(guild, author) };
      for (const key of DRAFT_KEYS) if (part[key] !== undefined) next[key] = clean(part[key]).slice(0, 1000);
      this.db.run(
        `INSERT INTO horizon_drafts(guild_id,year,author_id,payload,updated_at) VALUES(?,?,?,?,?)
         ON CONFLICT(guild_id,year,author_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`,
        [guild, year, author, JSON.stringify(next), this.clock()],
      );
      return next;
    });
  }
  discardDraft(guild: string, author: string) {
    this.db.run('DELETE FROM horizon_drafts WHERE guild_id=? AND year=? AND author_id=?', [
      guild,
      editionYear(this.clock()),
      author,
    ]);
  }
  /** Accept the draft as the member's one entry, or as its next revision. */
  submit(guild: string, author: string, draft: Draft = this.draft(guild, author)): Entry {
    const year = editionYear(this.clock());
    return this.db.tx(() => {
      this.writable(guild, year, 'submissions');
      const { entry: p, problems } = checkDraft(draft, year);
      if (!p) throw new HorizonError(problems.join('\n'));
      const old = this.own(guild, year, author);
      const now = this.clock();
      const payload = JSON.stringify(p);
      if (old && old.excluded_at !== null)
        throw new HorizonError('This entry was excluded by staff. Contact a moderator.');
      const id =
        old?.id ??
        this.db.run(
          'INSERT INTO horizon_entries(guild_id,year,author_id,created_at,revised_at,payload) VALUES(?,?,?,?,?,?)',
          [guild, year, author, now, now, payload],
        ).lastInsertRowid;
      this.discardDraft(guild, author);
      if (old && old.payload === payload) return old;
      const rev = (old?.revision ?? 0) + 1;
      if (old)
        this.db.run('UPDATE horizon_entries SET payload=?,revision=?,revised_at=? WHERE id=?', [
          payload,
          rev,
          now,
          id,
        ]);
      this.db.run('INSERT INTO horizon_revisions(entry_id,revision,created_at,payload) VALUES(?,?,?,?)', [
        id,
        rev,
        now,
        payload,
      ]);
      return this.get(guild, id)!;
    });
  }
  rememberThread(entry: Entry, thread: string, revision: number) {
    this.db.run('UPDATE horizon_entries SET thread_id=?,synced_revision=MAX(synced_revision,?) WHERE id=?', [
      thread,
      revision,
      entry.id,
    ]);
  }
  vote(
    guild: string,
    entryId: number,
    voter: string,
    ratings: number[],
    joinedAt: number,
    accountCreated: number,
  ) {
    this.db.tx(() => {
      const e = this.get(guild, entryId);
      if (!e || e.excluded_at !== null) throw new HorizonError('That entry is not open for ratings.');
      this.writable(guild, e.year, 'voting');
      if (e.author_id === voter) throw new HorizonError('You cannot rate your own entry.');
      if (joinedAt > dates(e.year).launch || accountCreated > dates(e.year).launch - 7 * 24 * 3_600_000)
        throw new HorizonError(
          'Voting requires having joined this server before the launch, with an account at least seven days old by then.',
        );
      if (
        this.db.get('SELECT 1 FROM horizon_excluded_voters WHERE guild_id=? AND year=? AND voter_id=?', [
          guild,
          e.year,
          voter,
        ])
      )
        throw new HorizonError('Staff have excluded you from voting in this edition.');
      if (ratings.length !== 5 || ratings.some((r) => !Number.isInteger(r) || r < 1 || r > 5))
        throw new HorizonError('Each criterion must be an integer from 1 to 5.');
      this.db.run(
        `INSERT INTO horizon_ballots(entry_id,voter_id,impact,plausibility,originality,research,explanation,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(entry_id,voter_id) DO UPDATE SET impact=excluded.impact,plausibility=excluded.plausibility,originality=excluded.originality,research=excluded.research,explanation=excluded.explanation,updated_at=excluded.updated_at`,
        [entryId, voter, ...ratings, this.clock()],
      );
    });
  }
  setPaused(guild: string, year: number, paused: boolean) {
    this.ensure(guild, year);
    this.db.run('UPDATE horizon_editions SET paused=? WHERE guild_id=? AND year=?', [
      paused ? 1 : 0,
      guild,
      year,
    ]);
  }
  /** Staff eligibility decisions. Reversible until results are final; the audit log keeps every change. */
  excludeEntry(guild: string, entryId: number, reason: string, undo = false): Entry {
    const e = this.get(guild, entryId);
    if (!e) throw new HorizonError('Entry not found.');
    if (this.getEdition(guild, e.year)?.finalized_at)
      throw new HorizonError('That edition is final and can no longer change.');
    if ((e.excluded_at !== null) !== undo)
      throw new HorizonError(undo ? 'That entry is not excluded.' : 'That entry is already excluded.');
    this.db.run('UPDATE horizon_entries SET excluded_at=?,exclusion_reason=? WHERE id=?', [
      undo ? null : this.clock(),
      undo ? null : reason,
      entryId,
    ]);
    return e;
  }
  excludeVoter(guild: string, year: number, voter: string, reason: string, undo = false) {
    if (this.ensure(guild, year).finalized_at)
      throw new HorizonError('That edition is final and can no longer change.');
    const { changes } = undo
      ? this.db.run('DELETE FROM horizon_excluded_voters WHERE guild_id=? AND year=? AND voter_id=?', [
          guild,
          year,
          voter,
        ])
      : this.db.run('INSERT OR IGNORE INTO horizon_excluded_voters VALUES(?,?,?,?,?)', [
          guild,
          year,
          voter,
          reason,
          this.clock(),
        ]);
    if (!changes)
      throw new HorizonError(undo ? 'That voter is not excluded.' : 'That voter is already excluded.');
  }
  finalize(guild: string, year: number): Results {
    return this.db.tx(() => {
      const e = this.ensure(guild, year);
      if (e.results_json) return JSON.parse(e.results_json) as Results;
      if (e.paused || this.clock() < dates(year).winners)
        throw new HorizonError('Results are not available.');
      const ballots = this.db.all<Ballot>(
        `SELECT b.* FROM horizon_ballots b JOIN horizon_entries e ON e.id=b.entry_id
      LEFT JOIN horizon_excluded_voters x ON x.guild_id=e.guild_id AND x.year=e.year AND x.voter_id=b.voter_id
      WHERE e.guild_id=? AND e.year=? AND x.voter_id IS NULL`,
        [guild, year],
      );
      const result = computeResults(year, this.list(guild, year), ballots);
      this.db.run('UPDATE horizon_editions SET finalized_at=?,results_json=? WHERE guild_id=? AND year=?', [
        this.clock(),
        JSON.stringify(result),
        guild,
        year,
      ]);
      this.db.run('DELETE FROM horizon_drafts WHERE guild_id=? AND year=?', [guild, year]);
      return result;
    });
  }
  results(guild: string, year: number): Results | null {
    const e = this.getEdition(guild, year);
    return e?.results_json ? (JSON.parse(e.results_json) as Results) : null;
  }
  assessment(guild: string, entryId: number, reviewer: string, status: AssessmentStatus, evidence: string) {
    const e = this.get(guild, entryId);
    const year = calendarYear(this.clock());
    if (!e || e.excluded_at !== null || year <= e.year || !this.getEdition(guild, e.year)?.finalized_at)
      throw new HorizonError('Only accepted entries from a completed earlier edition can be assessed.');
    if (!ASSESSMENT_STATUSES.includes(status) || sourceUrls(evidence).length < 1)
      throw new HorizonError('Explain the assessment and include at least one evidence link.');
    this.db.run(
      'INSERT INTO horizon_assessments(entry_id,assessed_year,reviewer_id,status,evidence,created_at) VALUES(?,?,?,?,?,?)',
      [entryId, year, reviewer, status, clean(evidence), this.clock()],
    );
    return e;
  }
  assessments(entryId: number) {
    return this.db.all<Assessment>(
      'SELECT * FROM horizon_assessments WHERE entry_id=? ORDER BY assessed_year DESC,id DESC',
      [entryId],
    );
  }
  delivery(guild: string, year: number, key: string) {
    return this.db.get<{ discord_id: string }>(
      'SELECT discord_id FROM horizon_deliveries WHERE guild_id=? AND year=? AND key=?',
      [guild, year, key],
    )?.discord_id;
  }
  forget(guild: string, year: number, key: string) {
    this.db.run('DELETE FROM horizon_deliveries WHERE guild_id=? AND year=? AND key=?', [guild, year, key]);
  }
  record(guild: string, year: number, key: string, id: string) {
    this.db.run('INSERT OR IGNORE INTO horizon_deliveries VALUES(?,?,?,?,?)', [
      guild,
      year,
      key,
      id,
      this.clock(),
    ]);
  }
  revision(entryId: number, rev: number) {
    return this.db.get<{ payload: string; created_at: number }>(
      'SELECT payload,created_at FROM horizon_revisions WHERE entry_id=? AND revision=?',
      [entryId, rev],
    );
  }
}
