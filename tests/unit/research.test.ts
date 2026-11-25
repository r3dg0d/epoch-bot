import { describe, expect, it } from 'vitest';
import { classify } from '../../src/research/classify.js';
import { correctionNotice, dedupKeys, findNearDuplicate } from '../../src/research/dedup.js';
import { classifyEvidence, detectMedicalStage, moreConservative } from '../../src/research/evidence.js';
import { qualifiesAsBreakthrough, scoreItem } from '../../src/research/scoring.js';
import { arxivAdapter, parseFeed } from '../../src/research/sources/feeds.js';
import { pubmedAdapter } from '../../src/research/sources/scholarly.js';
import { canonicalUrl, normalizeDoi } from '../../src/research/sources/text.js';
import { robotsAllows } from '../../src/research/sources/web.js';
import type { AdapterContext, SourceRow } from '../../src/research/sources/types.js';
import { DEFAULT_TOPICS } from '../../src/research/topics.js';
import { fixture, ok200 } from '../helpers/ein.js';

// MOCKED: all source responses come from tests/fixtures; no network access.

const rules = DEFAULT_TOPICS.map((t) => ({
  slug: t.slug,
  keywords: t.keywords,
  exclusions: t.exclusions ?? [],
}));
const ctx = (http: (u: string) => string): AdapterContext => ({
  http: (u) => Promise.resolve(ok200(http(u))),
  config: {},
  apiKeys: {},
  maxItems: 50,
  now: Date.UTC(2026, 10, 24),
  since: Date.UTC(2026, 10, 20),
});
const src = (o: Partial<SourceRow> = {}): SourceRow => ({
  id: 1,
  guild_id: 'g',
  name: 's',
  kind: 'rss',
  url: 'https://x',
  query: 'q',
  config: '{}',
  tier: 'general',
  credibility: 0.8,
  interval_minutes: 30,
  etag: null,
  last_modified: null,
  last_success_at: null,
  ...o,
});

describe('source extraction', () => {
  it('parses RSS (ignoring DOCTYPE entities) and strips HTML', () => {
    const items = parseFeed(fixture('rss.xml'), 'official', 10);
    expect(items).toHaveLength(3);
    expect(items[0]!.title).toBe('Agency Telescope Detects Possible Biosignature on Exoplanet K2-18b');
    expect(items[0]!.abstract).not.toContain('<p>');
    expect(items[0]!.publishedAt).toBe(Date.parse('2026-11-23T14:00:00Z'));
    expect(items[0]!.authors).toEqual(['Press Office']);
  });
  it('parses Atom', () => {
    const [item] = parseFeed(fixture('atom.xml'), 'release', 10);
    expect(item!.url).toBe('https://github.com/ggml-org/llama.cpp/releases/tag/b9999');
    expect(item!.abstract).toContain('GGUF');
  });
  it('arXiv adapter yields preprints with DOI, affiliations and normalised URLs', async () => {
    const { items } = await arxivAdapter.fetch(
      src({ kind: 'arxiv', query: 'cat:cs.AI' }),
      ctx(() => fixture('arxiv.xml')),
    );
    expect(items[0]).toMatchObject({
      sourceType: 'preprint',
      url: 'https://arxiv.org/abs/2611.01234',
      doi: '10.48550/arxiv.2611.01234',
      institutions: ['Example University'],
    });
    expect(items[0]!.title).toBe('Scalable Oversight via Debate Improves Alignment of Large Language Models');
  });
  it('PubMed adapter chains esearch → esummary and flags retractions', async () => {
    const { items } = await pubmedAdapter.fetch(
      src({ kind: 'pubmed' }),
      ctx((u) => (u.includes('esearch') ? fixture('pubmed-esearch.json') : fixture('pubmed-esummary.json'))),
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      url: 'https://pubmed.ncbi.nlm.nih.gov/40000001/',
      doi: '10.1038/s43587-026-00001-x',
      sourceType: 'journal',
    });
    expect(items[1]!.extra?.retracted).toBe(true);
  });
  it('robots.txt evaluation', () => {
    const robots =
      'User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: epoch-bot\nDisallow: /no-epoch';
    expect(robotsAllows(robots, '/private/x')).toBe(true); // epoch-bot group applies instead of *
    expect(robotsAllows(robots, '/no-epoch/page')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/ok', '/private/ok/1')).toBe(true);
    expect(robotsAllows('User-agent: *\nDisallow: /private', '/private/x')).toBe(false);
  });
});

describe('deduplication', () => {
  it('normalises DOIs and URLs', () => {
    expect(normalizeDoi('https://doi.org/10.1038/ABC.123.')).toBe('10.1038/abc.123');
    expect(canonicalUrl('http://www.Example.org/a/?utm_source=x&id=2#frag')).toBe(
      'https://example.org/a?id=2',
    );
  });
  it('builds identity keys from DOI > arXiv id > URL', () => {
    const base = { title: 't', authors: [], institutions: [], sourceType: 'news' as const };
    expect(dedupKeys({ ...base, url: 'https://x', doi: '10.1234/ABC' }).primary).toBe('doi:10.1234/abc');
    expect(dedupKeys({ ...base, url: 'https://arxiv.org/abs/2611.01234' }).primary).toBe('arxiv:2611.01234');
    expect(dedupKeys({ ...base, url: 'https://x.org/a?utm_medium=y' }).primary).toBe('url:https://x.org/a');
  });
  it('detects near-duplicate titles without merging distinct papers', () => {
    const cands = [
      { id: 1, title: 'Senolytic treatment extends healthspan in aged mice' },
      { id: 2, title: 'Quantum error correction below threshold with surface codes' },
    ];
    expect(findNearDuplicate('Senolytic treatment extends the healthspan of aged mice', cands)?.id).toBe(1);
    expect(findNearDuplicate('Senolytic treatment fails to extend lifespan in aged rats', cands)).toBeNull();
    expect(findNearDuplicate('Surface code logical qubits', cands)).toBeNull();
  });
  it('recognises retraction and correction notices', () => {
    expect(correctionNotice('Retracted: Rapamycin reverses aging')).toBe('retraction');
    expect(correctionNotice('Correction: A new tokamak record')).toBe('correction');
    expect(correctionNotice('Retraction Note to: Senolytics in mice')).toBe('retraction');
    expect(correctionNotice('Retraction mechanisms in cells')).toBeNull();
    expect(correctionNotice('Correction of myopia with lasers')).toBeNull();
  });
});

describe('topic classification', () => {
  it('maps items to topics with title weighting and acronym case-sensitivity', () => {
    const m = classify(
      'Scalable oversight improves alignment of large language models',
      'interpretability results',
      rules,
    );
    expect(m[0]!.slug).toBe('alignment');
    expect(classify('An agile roadmap for teams', undefined, rules).map((x) => x.slug)).not.toContain('agi');
    expect(classify('Toward AGI: generalist agents', undefined, rules).map((x) => x.slug)).toContain('agi');
  });
  it('honours exclusions', () => {
    expect(
      classify('Multiple sequence alignment of proteins', undefined, rules).map((x) => x.slug),
    ).not.toContain('alignment');
  });
  it('returns nothing for irrelevant content', () => {
    expect(classify('Agency announces new cafeteria menu', 'Nothing to do with science.', rules)).toEqual([]);
  });
});

describe('evidence classification', () => {
  const item = (o: object) => ({
    title: '',
    url: 'https://x',
    authors: [],
    institutions: [],
    sourceType: 'journal' as const,
    ...o,
  });
  it('distinguishes medical stages', () => {
    expect(detectMedicalStage('treatment extends healthspan in aged mice')).toBe('animal');
    expect(detectMedicalStage('effects in cultured fibroblasts in vitro')).toBe('cell-culture');
    expect(detectMedicalStage('a randomized phase II trial')).toBe('phase-2');
    expect(detectMedicalStage('', { phases: ['PHASE3'] })).toBe('phase-3');
  });
  it('never upgrades a preprint and labels animal studies', () => {
    expect(
      classifyEvidence(item({ sourceType: 'preprint', title: 'peer-reviewed?' }), 'general').evidence,
    ).toBe('preprint');
    expect(classifyEvidence(item({ title: 'Senolytics in aged mice' }), 'general')).toEqual({
      evidence: 'animal-study',
      medicalStage: 'animal',
    });
    expect(classifyEvidence(item({ sourceType: 'news' }), 'general').evidence).toBe('unverified');
    expect(
      classifyEvidence(item({ sourceType: 'journal', extra: { pubTypes: ['Editorial'] } }), 'general')
        .evidence,
    ).toBe('expert-commentary');
  });
  it('model output can only make evidence weaker, never stronger', () => {
    expect(moreConservative('preprint', 'peer-reviewed')).toBe('preprint');
    expect(moreConservative('peer-reviewed', 'animal-study')).toBe('animal-study');
  });
});

describe('significance scoring', () => {
  const base = {
    relevance: 90,
    credibility: 0.95,
    evidence: 'peer-reviewed' as const,
    medicalStage: null,
    medical: false,
    ageHours: 2,
    duplicates: 0,
  };
  const maxSi = { novelty: 10, evidenceQuality: 10, impact: 10, maturity: 10, relevance: 100 };
  const t = { exceptionalReview: 95 };
  it('caps scores without detailed analysis', () => {
    expect(scoreItem(base, t).score).toBeLessThanOrEqual(70);
  });
  it('caps weak evidence regardless of what a model says', () => {
    expect(scoreItem({ ...base, evidence: 'unverified', si: maxSi }, t).score).toBeLessThanOrEqual(45);
    expect(scoreItem({ ...base, evidence: 'preprint', si: maxSi }, t).score).toBeLessThanOrEqual(85);
    expect(
      scoreItem({ ...base, medical: true, medicalStage: 'animal', evidence: 'animal-study', si: maxSi }, t)
        .caps,
    ).toContain('preclinical result — not demonstrated in humans');
    expect(scoreItem({ ...base, evidence: 'official-announcement', si: maxSi }, t).score).toBeLessThanOrEqual(
      90,
    );
  });
  it('flags exceptional scores for review and classifies bands', () => {
    const r = scoreItem(
      { ...base, evidence: 'replicated', duplicates: 4, si: maxSi },
      { exceptionalReview: 90 },
    );
    expect(r.needsReview).toBe(true);
    expect(scoreItem({ ...base, relevance: 10, credibility: 0.5, ageHours: 400 }, t).label).toMatch(
      /Routine|Noteworthy/,
    );
  });
  it('gates major-breakthrough posts on evidence and credibility, not just score', () => {
    expect(qualifiesAsBreakthrough(90, 'preprint', 0.9, 85)).toBe(false);
    expect(qualifiesAsBreakthrough(90, 'peer-reviewed', 0.5, 85)).toBe(false);
    expect(qualifiesAsBreakthrough(90, 'peer-reviewed', 0.9, 85)).toBe(true);
  });
});
