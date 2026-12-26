import type { Database } from '../database/db.js';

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
export type HorizonChannel = (typeof CHANNELS)[number];

export function editionYear(now: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: HORIZON_TZ,
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(new Date(now));
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  return Math.max(FIRST_YEAR, y + (m === 12 ? 1 : 0));
}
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
  timeline: string;
  impact: string;
  limitations: string;
  confidence: number;
  sources: string;
  aiDisclosure: string;
  supporting: string;
}
export const ENTRY_LIMITS = {
  title: 90,
  field: 80,
  current: 650,
  breakthrough: 650,
  future: 650,
  timeline: 900,
  impact: 650,
  limitations: 650,
  sources: 800,
  aiDisclosure: 250,
  supporting: 300,
} as const;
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
export function sourceUrls(text: string): string[] {
  const raw = text.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
  const out = new Set<string>();
  for (const candidate of raw) {
    try {
      const url = new URL(candidate.replace(/[),.;]+$/g, ''));
      if (!url.hostname.includes('.') || url.username || url.password) continue;
      url.hash = '';
      for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key)) url.searchParams.delete(key);
      out.add(url.href);
    } catch {
      /* invalid */
    }
  }
  return [...out];
}
export function validateEntry(input: EntryPayload, year: number): EntryPayload {
  const p = { ...input };
  for (const [key, limit] of Object.entries(ENTRY_LIMITS) as [keyof typeof ENTRY_LIMITS, number][]) {
    const val = p[key].trim();
    p[key] = val;
    if (!val && key !== 'supporting') throw new Error(`Missing required field: ${key}.`);
    if (val.length > limit) throw new Error(`${key} exceeds ${limit} characters.`);
  }
  if (
    p.title.length < 5 ||
    p.current.length < 15 ||
    p.breakthrough.length < 15 ||
    p.future.length < 15 ||
    p.impact.length < 15 ||
    p.limitations.length < 10
  )
    throw new Error(
      'Describe a specific development with meaningful analysis, rather than a broad one-line claim.',
    );
  if (!(FIELDS as readonly string[]).includes(p.field)) throw new Error('Select a valid scientific field.');
  if (!Number.isInteger(p.confidence) || p.confidence < 0 || p.confidence > 100)
    throw new Error('Confidence must be between 0 and 100%.');
  if (sourceUrls(p.sources).length < 2)
    throw new Error(
      'Provide at least two distinct valid source URLs; source credibility is subject to human review.',
    );
  for (const y of [year + 5, year + 10, year + 20, year + 30])
    if (!new RegExp(`\\b${y}\\b`).test(p.timeline))
      throw new Error(`Timeline must include ${year + 5}, ${year + 10}, ${year + 20} and ${year + 30}.`);
  return p;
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
  current(guild: string) {
    return this.ensure(guild, editionYear(this.clock()));
  }
  ensure(guild: string, year: number): Edition {
    if (!Number.isInteger(year) || year < FIRST_YEAR) throw new Error('Invalid Horizon edition.');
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
    if (edition.paused) throw new Error('Challenge temporarily paused by an administrator.');
    if (phase(year, this.clock()) !== expected) throw new Error(`The ${expected} period is not open.`);
    if (edition.finalized_at) throw new Error('Edition finalized.');
  }
  submit(guild: string, author: string, input: EntryPayload): Entry {
    const year = editionYear(this.clock());
    const p = validateEntry(input, year);
    return this.db.tx(() => {
      this.writable(guild, year, 'submissions');
      const old = this.db.get<Entry>(
        'SELECT * FROM horizon_entries WHERE guild_id=? AND year=? AND author_id=?',
        [guild, year, author],
      );
      const now = this.clock();
      const payload = JSON.stringify(p);
      if (old?.excluded_at !== null && old?.excluded_at !== undefined)
        throw new Error('Entry excluded; contact staff.');
      const id =
        old?.id ??
        this.db.run(
          'INSERT INTO horizon_entries(guild_id,year,author_id,created_at,revised_at,payload) VALUES(?,?,?,?,?,?)',
          [guild, year, author, now, now, payload],
        ).lastInsertRowid;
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
      if (!e || e.excluded_at !== null) throw new Error('Entry not eligible.');
      this.writable(guild, e.year, 'voting');
      if (e.author_id === voter) throw new Error('You cannot rate your own entry.');
      if (joinedAt > dates(e.year).launch || accountCreated > dates(e.year).launch - 7 * 24 * 3_600_000)
        throw new Error(
          'Voting requires server membership before launch and an account at least seven days old at launch.',
        );
      if (
        this.db.get('SELECT 1 FROM horizon_excluded_voters WHERE guild_id=? AND year=? AND voter_id=?', [
          guild,
          e.year,
          voter,
        ])
      )
        throw new Error('This ballot is not eligible.');
      if (ratings.length !== 5 || ratings.some((r) => !Number.isInteger(r) || r < 1 || r > 5))
        throw new Error('Each criterion must be an integer from 1 to 5.');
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
  excludeEntry(guild: string, entryId: number, reason: string) {
    const e = this.get(guild, entryId);
    if (!e || this.getEdition(guild, e.year)?.finalized_at)
      throw new Error('Entry unavailable or edition finalized.');
    this.db.run('UPDATE horizon_entries SET excluded_at=?,exclusion_reason=? WHERE id=?', [
      this.clock(),
      reason,
      entryId,
    ]);
  }
  excludeVoter(guild: string, year: number, voter: string, reason: string) {
    const e = this.getEdition(guild, year);
    if (!e || e.finalized_at) throw new Error('Edition not available or already finalized.');
    this.db.run('INSERT OR IGNORE INTO horizon_excluded_voters VALUES(?,?,?,?,?)', [
      guild,
      year,
      voter,
      reason,
      this.clock(),
    ]);
  }
  finalize(guild: string, year: number): Results {
    return this.db.tx(() => {
      const e = this.ensure(guild, year);
      if (e.results_json) return JSON.parse(e.results_json) as Results;
      if (e.paused || this.clock() < dates(year).winners) throw new Error('Results are not available.');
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
      return result;
    });
  }
  results(guild: string, year: number): Results | null {
    const e = this.getEdition(guild, year);
    return e?.results_json ? (JSON.parse(e.results_json) as Results) : null;
  }
  assessment(guild: string, entryId: number, reviewer: string, status: AssessmentStatus, evidence: string) {
    const e = this.get(guild, entryId);
    const year = editionYear(this.clock());
    if (!e || e.excluded_at !== null || year <= e.year || !this.getEdition(guild, e.year)?.finalized_at)
      throw new Error('Only accepted entries from a completed previous edition can be assessed.');
    if (!ASSESSMENT_STATUSES.includes(status) || !evidence.trim() || sourceUrls(evidence).length < 1)
      throw new Error('Include an assessment status, supporting explanation and at least one source URL.');
    this.db.run(
      'INSERT INTO horizon_assessments(entry_id,assessed_year,reviewer_id,status,evidence,created_at) VALUES(?,?,?,?,?,?)',
      [entryId, year, reviewer, status, evidence, this.clock()],
    );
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
