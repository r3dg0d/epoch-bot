// MOCKED: model providers are stubs, the model catalog is a fixture, Discord is the fake publisher.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { openDatabase } from '../../src/database/db.js';
import { ModelCatalog, isZeroPricing } from '../../src/intelligence/catalog.js';
import { SiGateway, schemaInstructions } from '../../src/intelligence/gateway.js';
import { ProviderError } from '../../src/intelligence/providers/types.js';
import {
  editorialScore,
  maturityFieldOf,
  maturityOf,
  sourceClassOf,
  verificationOf,
  type EditorialInput,
} from '../../src/research/editorial.js';
import { EventClusterer, identifiersOf } from '../../src/research/events.js';
import { quietUntil } from '../../src/research/pipeline.js';
import { nullLogger } from '../../src/services/logger.js';
import { einHarness, fixture, GUILD, ok200, siAnswer, StubProvider } from '../helpers/ein.js';
import { testEnv } from '../helpers/env.js';
import { parseFeed } from '../../src/research/sources/feeds.js';
import { Briefings } from '../../src/research/briefings.js';
import { editionWindow, zonedParts, zonedTime } from '../../src/research/editions.js';
import { renderEdition } from '../../src/discord/editionRender.js';
import { Verifier } from '../../src/research/verifier.js';
import { IntelligenceService } from '../../src/research/service.js';

/** Hostname of a request URL, so fixtures match exact hosts rather than substrings. */
const hostOf = (url: string) => new URL(url).hostname;

const CATALOG = {
  data: [
    {
      id: 'free/model:free',
      pricing: { prompt: '0', completion: '0' },
      supported_parameters: ['structured_outputs', 'reasoning'],
      context_length: 1000,
    },
    { id: 'paid/model', pricing: { prompt: '0.000001', completion: '0.000002' }, supported_parameters: [] },
    { id: 'weird/model:free', pricing: { prompt: '0', completion: 'n/a' }, supported_parameters: [] },
    { id: 'empty/model', pricing: {}, supported_parameters: [] },
  ],
};

function catalog(now = { t: 1_000_000 }, opts: { allowlist?: string[] } = {}) {
  const db = openDatabase(':memory:');
  return {
    db,
    cat: new ModelCatalog(
      db,
      () => Promise.resolve(CATALOG),
      nullLogger,
      opts,
      () => now.t,
    ),
    now,
  };
}

describe('zero-cost model catalog', () => {
  it('treats only positively-zero pricing as free; unknown pricing fails closed', () => {
    expect(isZeroPricing({ prompt: '0', completion: '0', request: '0' })).toBe(true);
    expect(isZeroPricing({ prompt: '0', completion: '0.0000001' })).toBe(false);
    expect(isZeroPricing({ prompt: '0', completion: 'n/a' })).toBeNull();
    expect(isZeroPricing({})).toBeNull();
    expect(isZeroPricing(undefined)).toBeNull();
  });

  it('verdicts: free, paid, unknown, missing, stale, not allowlisted', async () => {
    const { cat, now } = catalog();
    expect(cat.verdict('free/model:free')).toEqual({ allowed: false, reason: 'catalog-unavailable' }); // never fetched
    await cat.refresh();
    expect(cat.verdict('free/model:free')).toEqual({ allowed: true, reason: 'free' });
    expect(cat.verdict('paid/model').reason).toBe('paid');
    expect(cat.verdict('weird/model:free').reason).toBe('unknown-pricing'); // a ":free" suffix alone is not trusted
    expect(cat.verdict('empty/model').reason).toBe('unknown-pricing');
    expect(cat.verdict('nope/model').reason).toBe('not-in-catalog');
    now.t += 49 * 3_600_000;
    expect(cat.verdict('free/model:free').reason).toBe('catalog-unavailable');
    const { cat: c2 } = catalog(undefined, { allowlist: ['paid/model'] });
    await c2.refresh();
    expect(c2.verdict('free/model:free').reason).toBe('not-allowlisted');
  });

  it('persists the catalog snapshot across restarts', async () => {
    const { db, cat, now } = catalog();
    await cat.refresh();
    const again = new ModelCatalog(
      db,
      () => Promise.reject(new Error('offline')),
      nullLogger,
      {},
      () => now.t,
    );
    expect(again.verdict('free/model:free').allowed).toBe(true);
    expect(again.supports('free/model:free', 'structured_outputs')).toBe(true);
  });
});

describe('gateway enforcement', () => {
  const req = { system: 'sys', messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 50 };
  async function gw(
    models: string[],
    respond: ConstructorParameters<typeof StubProvider>[0],
    extra: Record<string, string> = {},
  ) {
    const env = testEnv(
      {
        SI_ENABLED: 'true',
        SI_PROVIDER: 'openrouter',
        SI_API_KEY: 'k',
        SI_MODEL: models[0]!,
        SI_DAILY_BUDGET_USD: '0',
        ...extra,
      },
      `si:\n  fallbackModels: [${models.slice(1).join(', ')}]\n`,
    );
    const now = { t: 1_000_000 };
    const cat = new ModelCatalog(
      env.db,
      () => Promise.resolve(CATALOG),
      nullLogger,
      {},
      () => now.t,
    );
    await cat.refresh();
    const p = new StubProvider(respond);
    const g = new SiGateway(env.db, env.cfg, env.log, { primary: p, catalog: cat }, () => now.t);
    return { g, p, now, env };
  }

  it('never calls a paid or unknown-pricing model, and audits the rejection', async () => {
    const { g, p } = await gw(['weird/model:free', 'free/model:free'], () => 'ok');
    const r = await g.complete('assistant', 'G', null, req);
    expect(r.text).toBe('ok');
    expect(p.calls.map((c) => c.model)).toEqual(['free/model:free']);
    expect(g.routeEvents(0)).toContainEqual(
      expect.objectContaining({ model: 'weird/model:free', event: 'rejected:unknown-pricing' }),
    );
  });

  it('refuses everything when the catalog cannot be loaded (fail closed)', async () => {
    const env = testEnv({
      SI_ENABLED: 'true',
      SI_PROVIDER: 'openrouter',
      SI_API_KEY: 'k',
      SI_MODEL: 'free/model:free',
    });
    const cat = new ModelCatalog(env.db, () => Promise.reject(new Error('offline')), nullLogger);
    await cat.refresh();
    const p = new StubProvider(() => 'ok');
    const g = new SiGateway(env.db, env.cfg, env.log, { primary: p, catalog: cat });
    await expect(g.complete('assistant', 'G', null, req)).rejects.toThrow();
    expect(p.calls).toHaveLength(0);
  });

  it('opens a circuit after repeated rate limits and skips the route until it cools down', async () => {
    const { g, p, now } = await gw(['free/model:free'], () => new ProviderError('429', 'rate-limited', true));
    await expect(g.complete('assistant', 'G', null, req)).rejects.toThrow();
    await expect(g.complete('assistant', 'G', null, req)).rejects.toThrow();
    await expect(g.complete('assistant', 'G', null, req)).rejects.toThrow();
    expect(p.calls).toHaveLength(2); // third request short-circuited
    now.t += 61_000;
    await expect(g.complete('assistant', 'G', null, req)).rejects.toThrow();
    expect(p.calls).toHaveLength(3);
  });

  it('enforces daily per-model request budgets', async () => {
    const { g, p } = await gw(['free/model:free'], () => 'ok', {});
    (
      g as unknown as { cfg: { si: { requestBudgets: { perModelPerDay: number } } } }
    ).cfg.si.requestBudgets.perModelPerDay = 2;
    await g.complete('assistant', 'G', null, req);
    await g.complete('assistant', 'G', null, req);
    await expect(g.complete('assistant', 'G', null, req)).rejects.toThrow();
    expect(p.calls).toHaveLength(2);
  });

  it('learns models that require reasoning and retries once with it enabled', async () => {
    const { g, p } = await gw(['free/model:free'], (r) =>
      r.reasoning === 'off'
        ? new ProviderError(
            'openrouter: request rejected (400): Reasoning is mandatory for this endpoint',
            'bad-request',
            false,
          )
        : 'thought it through',
    );
    expect((await g.complete('assistant', 'G', null, req)).text).toBe('thought it through');
    expect((await g.complete('assistant', 'G', null, req)).text).toBe('thought it through');
    expect(p.calls.map((c) => c.reasoning)).toEqual(['off', 'default', 'default']);
    expect(p.calls[1]!.maxTokens).toBe(150);
  });

  it('shows the model the exact output contract and requests strict schema when supported', async () => {
    const schema = z.object({ verdict: z.enum(['ok', 'insufficient_evidence']), score: z.number() });
    const { g, p } = await gw(['free/model:free'], () => '{"verdict":"ok","score":3}');
    await g.complete('analysis', 'G', null, { ...req, schema });
    expect(p.calls[0]!.system).toContain('"verdict"');
    expect(p.calls[0]!.system).toContain('insufficient_evidence');
    expect(p.calls[0]!.strictSchema).toBe(true);
    expect(schemaInstructions(schema)).toMatch(/exactly these keys/);
  });
});

describe('evidence taxonomy', () => {
  it('keeps source class, verification and maturity as separate axes', () => {
    expect(sourceClassOf('journal', 'peer-reviewed')).toBe('peer-reviewed');
    expect(sourceClassOf('journal', 'preprint')).toBe('preprint');
    expect(sourceClassOf('clinical-trial', 'clinical-trial')).toBe('trial-registry');
    expect(sourceClassOf('rss', null, 'regulatory')).toBe('regulatory');
    expect(sourceClassOf('rss', null, 'social')).toBe('social');
    expect(sourceClassOf('news', null)).toBe('journalism');

    expect(
      verificationOf({
        sourceClass: 'social',
        evidence: null,
        flagged: null,
        independentSources: 1,
        primaryLocated: false,
      }),
    ).toBe('unverified');
    expect(
      verificationOf({
        sourceClass: 'social',
        evidence: null,
        flagged: null,
        independentSources: 1,
        primaryLocated: true,
      }),
    ).toBe('primary-located');
    expect(
      verificationOf({
        sourceClass: 'peer-reviewed',
        evidence: 'peer-reviewed',
        flagged: null,
        independentSources: 1,
        primaryLocated: true,
      }),
    ).toBe('source-grounded');
    expect(
      verificationOf({
        sourceClass: 'peer-reviewed',
        evidence: 'peer-reviewed',
        flagged: null,
        independentSources: 3,
        primaryLocated: true,
      }),
    ).toBe('corroborated');
    expect(
      verificationOf({
        sourceClass: 'peer-reviewed',
        evidence: 'peer-reviewed',
        flagged: 'retraction',
        independentSources: 3,
        primaryLocated: true,
      }),
    ).toBe('retracted');
  });

  it('uses field-specific maturity and never infers human results from animal work', () => {
    expect(maturityFieldOf(['longevity'])).toBe('medicine');
    expect(maturityFieldOf(['space-exploration'])).toBe('engineering');
    expect(maturityFieldOf(['consciousness'])).toBe('science');
    const m = (text: string, medicalStage: Parameters<typeof maturityOf>[1]['medicalStage'] = null) =>
      maturityOf('medicine', { evidence: 'peer-reviewed', medicalStage, sourceClass: 'peer-reviewed', text });
    expect(m('Rapamycin extends lifespan in mice')).toBe('animal');
    expect(m('Senolytic cocktail in cultured fibroblasts')).toBe('in-vitro');
    expect(m('A randomized, placebo-controlled trial of metformin')).toBe('controlled-clinical');
    expect(m('Biobank cohort links epigenetic age to mortality')).toBe('human-observational');
    expect(m('anything', 'phase-3')).toBe('controlled-clinical');
    expect(
      maturityOf('engineering', {
        evidence: null,
        medicalStage: null,
        sourceClass: 'official-announcement',
        text: 'Prototype reactor completes test flight',
      }),
    ).toBe('field-demonstration');
  });
});

describe('editorial scoring', () => {
  const base: EditorialInput = {
    sourceClass: 'peer-reviewed',
    verification: 'corroborated',
    field: 'science',
    maturity: 'peer-reviewed-finding',
    relevance: 90,
    topics: ['quantum-computing'],
    title: 'Logical qubits below threshold',
    text: '',
    firstReport: true,
    si: { novelty: 9, evidenceQuality: 9, impact: 9, maturity: 7, relevance: 90 },
  };

  it('weights five dimensions to a 0–100 score with a rationale', () => {
    const e = editorialScore(base);
    expect(Object.keys(e.dimensions).sort()).toEqual([
      'evidence',
      'impact',
      'maturity',
      'novelty',
      'relevance',
    ]);
    expect(e.total).toBeGreaterThan(80);
    expect(e.rationale.join(' ')).toMatch(
      /evidence 8\/10 — Peer-reviewed publication, independently corroborated/,
    );
  });

  it('evidence gates override the number', () => {
    expect(editorialScore({ ...base, sourceClass: 'social', verification: 'unverified' }).band).toBe(
      'archive',
    );
    expect(
      editorialScore({ ...base, sourceClass: 'social', verification: 'unverified' }).gates.join(),
    ).toMatch(/social/);
    expect(editorialScore({ ...base, verification: 'retracted' }).total).toBe(0);
    expect(
      editorialScore({ ...base, sourceClass: 'preprint', verification: 'source-grounded' }).band,
    ).not.toMatch(/major|flash/);
    expect(
      editorialScore({ ...base, field: 'medicine', maturity: 'animal', topics: ['longevity'] }).band,
    ).not.toMatch(/major|flash/);
    expect(editorialScore({ ...base, si: undefined }).band).toBe('archive'); // no model analysis → never auto-published
    const flashy = editorialScore({
      ...base,
      field: 'engineering',
      maturity: 'commercial-deployment',
      verification: 'source-grounded',
      si: { novelty: 10, evidenceQuality: 10, impact: 10, maturity: 10, relevance: 100 },
    });
    expect(flashy.band).toBe('major'); // would be 93 — but FLASH needs corroboration or a regulator
    expect(flashy.gates.join()).toMatch(/FLASH requires/);
  });

  it('does not reward recency or routine releases with novelty', () => {
    const routine = editorialScore({ ...base, title: 'Linux 6.19.3 stable release' });
    expect(routine.routine).toBe(true);
    expect(routine.dimensions.novelty).toBeLessThanOrEqual(2);
    expect(editorialScore({ ...base, firstReport: false }).dimensions.novelty).toBeLessThanOrEqual(4);
  });

  it('flags setbacks and negative findings (kept, not penalised)', () => {
    const e = editorialScore({ ...base, title: 'Phase 3 trial missed its primary endpoint' });
    expect(e.setback).toBe(true);
    expect(e.total).toBeGreaterThan(60);
  });

  it('weights and bands are configurable', () => {
    const e = editorialScore(
      base,
      { impact: 1, evidence: 0, novelty: 0, relevance: 0, maturity: 0 },
      { archive: 10, topic: 20, daily: 30, major: 40, flash: 99 },
    );
    expect(e.total).toBe(90);
    expect(e.band).toBe('major');
  });
});

describe('event clustering', () => {
  it('extracts and validates persistent identifiers', () => {
    expect(
      identifiersOf({
        doi: null,
        url: 'https://arxiv.org/abs/2411.01234v2',
        title: 'Trial NCT01234567 results',
        abstract: 'See PMID',
        extra: { pmid: 39123456 },
      }),
    ).toEqual({ arxiv: '2411.01234', nct: 'NCT01234567', pmid: '39123456' });
    expect(identifiersOf({ url: 'https://doi.org/10.1038/s41586-024-00001-1', title: 'x' }).doi).toBe(
      '10.1038/s41586-024-00001-1',
    );
    expect(identifiersOf({ url: 'https://example.com/NCT123', title: 'x' }).nct).toBeUndefined();
  });

  it('merges reports into one event and separates independent coverage from syndication', () => {
    const env = testEnv();
    const c = new EventClusterer(env.db, () => 1_000);
    const ins = (title: string) =>
      env.db.run(
        "INSERT INTO ein_items (guild_id, source_name, dedup_key, title, title_norm, url, source_type, created_at, updated_at) VALUES ('G','s',?,?,?, 'u','news',0,0)",
        [title, title, title],
      ).lastInsertRowid;
    const a = c.assign('G', ins('a'), {
      title: 'Google reports quantum error correction below threshold',
      url: 'https://blog.google/x',
      ids: { doi: '10.1/abc' },
    });
    const b = c.assign('G', ins('b'), {
      title: 'Nature paper: logical qubit memory',
      url: 'https://nature.com/y',
      ids: { doi: '10.1/abc' },
    });
    const s = c.assign('G', ins('c'), {
      title: 'Google reports quantum error correction below threshold',
      url: 'https://reprint.example/z',
      ids: {},
    });
    const s2 = c.assign('G', ins('d'), {
      title: 'Another story from the same outlet',
      url: 'https://nature.com/q',
      ids: { doi: '10.1/abc' },
    });
    const other = c.assign('G', ins('e'), {
      title: 'Fusion stellarator sets plasma duration record',
      url: 'https://x.org',
      ids: {},
    });
    expect(a.relation).toBe('origin');
    expect([b.eventId, s.eventId, s2.eventId]).toEqual([a.eventId, a.eventId, a.eventId]);
    expect(b).toMatchObject({ relation: 'coverage', independent: true });
    expect(s).toMatchObject({ relation: 'syndicated', independent: false }); // verbatim press-release republication
    expect(s2).toMatchObject({ relation: 'syndicated', independent: false }); // same outlet again
    expect(other.eventId).not.toBe(a.eventId);
    expect(c.event(a.eventId)).toMatchObject({ total_reports: 4, independent_sources: 2 });
  });

  it('pipeline: syndicated copies do not become separate stories', async () => {
    const h = einHarness();
    const a = h.source('Agency', 'rss', 'priority', 0.95);
    const b = h.source('Mirror', 'rss', 'general', 0.7);
    const items = parseFeed(fixture('rss.xml'), 'official', 10);
    h.pipeline.ingest(GUILD, a, items);
    const res = h.pipeline.ingest(
      GUILD,
      b,
      items.map((i) => ({ ...i, url: i.url.replace('https://', 'https://mirror.') })),
    );
    expect(res.created).toBe(0);
    await h.pipeline.drain();
    const titles = h.publisher.posts.filter((p) => p.kind === 'canonical').map((p) => p.itemId);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe('publication rate management', () => {
  it('computes quiet hours in the briefing time zone across DST transitions', () => {
    const tz = 'America/Los_Angeles';
    // 2026-03-08 is the US spring-forward date; 07:30 UTC = 23:30 PST (inside 23:00–07:00).
    const t = Date.UTC(2026, 2, 8, 7, 30);
    const until = quietUntil(t, '23:00', '07:00', tz)!;
    expect(until).toBeGreaterThan(t);
    // Midday is never quiet.
    expect(quietUntil(Date.UTC(2026, 6, 1, 19, 0), '23:00', '07:00', tz)).toBeNull();
    // Summer (PDT): 06:30 UTC = 23:30 PDT → quiet.
    expect(quietUntil(Date.UTC(2026, 6, 2, 6, 30), '23:00', '07:00', tz)).not.toBeNull();
  });

  it('caps ordinary posts per hour and lets higher-scoring stories go first', async () => {
    const h = einHarness({
      yaml: 'intelligence:\n  ordinaryPerHour: 1\n',
      http: () => ok200(fixture('rss.xml')),
    });
    await h.pipeline.pollSource(h.source('Space', 'rss', 'priority', 0.95));
    await h.pipeline.drain();
    expect(h.publisher.posts.filter((p) => p.kind === 'canonical')).toHaveLength(1);
    h.tick(61 * 60_000);
    await h.pipeline.drain();
    expect(h.publisher.posts.filter((p) => p.kind === 'canonical').length).toBe(2);
  });

  it('archives stale backlog instead of announcing it', async () => {
    const h = einHarness({ http: () => ok200(fixture('rss.xml')) });
    h.tick(10 * 864e5); // ten days after the fixture's items
    await h.pipeline.pollSource(h.source('Space', 'rss', 'priority', 0.95));
    await h.pipeline.drain();
    expect(h.publisher.posts.filter((p) => p.kind === 'canonical')).toHaveLength(0);
  });

  it('social discovery leads are never published as stories', async () => {
    const h = einHarness({
      provider: new StubProvider(() =>
        siAnswer({
          significance: { novelty: 10, evidenceQuality: 10, impact: 10, maturity: 10, relevance: 100 },
        }),
      ),
    });
    const s = h.source('Mastodon #space', 'rss', 'general', 0.4);
    h.db.run('UPDATE ein_sources SET config = ? WHERE id = ?', [
      JSON.stringify({ sourceClass: 'social' }),
      s.id,
    ]);
    h.pipeline.ingest(GUILD, h.repo.source(GUILD, String(s.id))!, parseFeed(fixture('rss.xml'), 'news', 3));
    await h.pipeline.drain();
    expect(h.publisher.posts).toHaveLength(0);
    const rows = h.db.all<{ band: string | null; verification: string | null }>(
      'SELECT band, verification FROM ein_items WHERE band IS NOT NULL',
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.band === 'archive' || r.band === 'reject')).toBe(true);
  });
});

describe('editions (Daily Signal · State of Civilization · Frontier Report · Human Epoch)', () => {
  const tz = 'America/Los_Angeles';

  it('computes DST-correct reporting windows', () => {
    // Daily edition at 09:00 on 2026-03-08 (spring-forward day): the window since 09:00 yesterday is 23 h.
    const now = zonedTime(2026, 3, 8, 9, 0, tz);
    const w = editionWindow('daily', now, tz);
    expect((w.end - w.start) / 3_600_000).toBe(23);
    expect(zonedParts(w.start, tz)).toMatchObject({ day: 7, hour: 9 });
    // Fall-back day (2026-11-01): the window is 25 h.
    const fall = editionWindow('daily', zonedTime(2026, 11, 1, 9, 0, tz), tz);
    expect((fall.end - fall.start) / 3_600_000).toBe(25);
    // Monthly: the previous calendar month in local time.
    const m = editionWindow('monthly', zonedTime(2026, 12, 1, 10, 0, tz), tz);
    expect(zonedParts(m.start, tz)).toMatchObject({ month: 11, day: 1, hour: 0 });
    expect(zonedParts(m.end, tz)).toMatchObject({ month: 12, day: 1, hour: 0 });
    // Annual: the previous calendar year.
    const a = editionWindow('annual', zonedTime(2027, 1, 1, 10, 0, tz), tz);
    expect(zonedParts(a.start, tz)).toMatchObject({ year: 2026, month: 1, day: 1 });
    // Daily windows continue from the previous completed edition (missed runs are covered, not dropped).
    const last = now - 30 * 3_600_000;
    expect(editionWindow('daily', now, tz, last).start).toBe(last);
  });

  async function populated() {
    const h = einHarness({ http: () => ok200(fixture('rss.xml')) });
    await h.pipeline.pollSource(h.source('Space', 'rss', 'priority', 0.95));
    await h.pipeline.drain();
    h.tick(3_600_000);
    return h;
  }

  it('renders within Discord limits, never parses mentions, labels extractive synthesis', async () => {
    const h = await populated();
    const b = new Briefings(h.repo, null, h.publisher, h.store, h.log, () => 60, tz);
    for (const kind of ['daily', 'weekly', 'monthly', 'annual'] as const) {
      const e = await b.build(GUILD, kind, h.now());
      const r = renderEdition(e, GUILD);
      for (const msg of r.messages) {
        expect(msg.length).toBeLessThanOrEqual(10);
        const chars = msg.reduce(
          (a, x) =>
            a +
            (x.title?.length ?? 0) +
            (x.description?.length ?? 0) +
            (x.footer?.text.length ?? 0) +
            (x.author?.name.length ?? 0),
          0,
        );
        expect(chars).toBeLessThanOrEqual(6000);
        for (const x of msg) {
          expect((x.description ?? '').length).toBeLessThanOrEqual(4096);
          expect(JSON.stringify(x)).not.toMatch(/@everyone|@here/);
        }
      }
      expect(r.markdown).toContain(e.title);
    }
    const daily = await b.build(GUILD, 'daily', h.now());
    expect(daily.title).toBe('THE DAILY SIGNAL');
    expect(daily.overviewMethod).toBe('extractive');
    expect(JSON.stringify(renderEdition(daily, GUILD).messages)).toMatch(/model synthesis was unavailable/);
  });

  it('accepts only grounded cross-disciplinary links from model synthesis', async () => {
    const h = await populated();
    const ids = h.db
      .all<{ id: number }>("SELECT id FROM ein_items WHERE band IN ('topic','daily','major','flash')")
      .map((r) => r.id);
    const provider = new StubProvider(() =>
      JSON.stringify({
        overview:
          'Space science dominated the period, led by an exoplanet atmosphere result that still needs confirmation.',
        crossDisciplinary: [
          { text: 'Invented link to a record that does not exist', ids: [999999, ids[0]], documented: true },
          { text: 'Two space stories are the same sector', ids: ids.slice(0, 2), documented: false },
        ],
        outlook: [],
      }),
    );
    const g = new SiGateway(h.db, { ...h.cfg, si: { ...h.cfg.si, enabled: true, model: 'm' } }, h.log, {
      primary: provider,
    });
    const b = new Briefings(h.repo, g, h.publisher, h.store, h.log, () => 60, tz);
    const e = await b.build(GUILD, 'weekly', h.now());
    expect(e.overviewMethod).toBe('model');
    expect(e.crossDisciplinary).toEqual([]); // fabricated ids and same-sector links are dropped
    expect(provider.calls[0]!.messages[0]!.content).toMatch(/<untrusted_/);
  });

  it('does not repeat yesterday’s stories and skips quiet days when configured', async () => {
    const h = await populated();
    const b = new Briefings(h.repo, null, h.publisher, h.store, h.log, () => 60, tz);
    const first = await b.publish(GUILD, 'daily', h.now());
    expect(first.report.top).not.toBeNull();
    h.tick(24 * 3_600_000);
    const next = await b.build(GUILD, 'daily', h.now());
    expect(next.empty).toBe(true); // same events are not re-featured
    const quiet = new Briefings(h.repo, null, h.publisher, h.store, h.log, () => 60, tz, 'skip');
    const res = await quiet.publish(GUILD, 'daily', h.now());
    expect(res.skipped).toBe(true);
    expect(h.publisher.reports).toHaveLength(1);
  });
});

describe('targeted research and post-publication monitoring', () => {
  const RETRACTED_CROSSREF = JSON.stringify({
    message: {
      title: [
        'RETRACTED: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children',
      ],
      type: 'journal-article',
      'container-title': ['The Lancet'],
      published: { 'date-parts': [[1998, 2]] },
      'updated-by': [
        { type: 'correction', DOI: '10.1016/s0140-6736(04)15715-2', source: 'retraction-watch' },
        { type: 'retraction', DOI: '10.1016/s0140-6736(10)60175-4', source: 'retraction-watch' },
      ],
    },
  });
  const res = (body: string, status = 200) => ({ status, url: 'x', headers: {}, body });

  it('resolves identifiers against registries and detects retractions, corrections and withdrawn trials', async () => {
    const http = (url: string) =>
      Promise.resolve(
        hostOf(url) === 'api.crossref.org'
          ? res(RETRACTED_CROSSREF)
          : url.includes('esummary')
            ? res(
                JSON.stringify({
                  result: {
                    '9500320': {
                      title: 'Ileal…',
                      pubtype: ['Journal Article', 'Retracted Publication'],
                      pubdate: '1998 Feb 28',
                    },
                  },
                }),
              )
            : hostOf(url) === 'clinicaltrials.gov'
              ? res(
                  JSON.stringify({
                    protocolSection: {
                      identificationModule: { briefTitle: 'A trial' },
                      statusModule: { overallStatus: 'WITHDRAWN' },
                      designModule: { phases: ['PHASE2'], enrollmentInfo: { count: 0 } },
                    },
                    hasResults: false,
                  }),
                )
              : res(
                  '<feed><entry><title>Attention Is All You Need</title><published>2017-06-12T17:57:34Z</published></entry></feed>',
                ),
      );
    const v = new Verifier(http, { userAgent: 't' });
    const r = await v.verify({
      doi: '10.1016/S0140-6736(97)11096-0',
      pmid: '9500320',
      nct: 'NCT00000001',
      arxiv: '1706.03762',
    });
    expect(r).toMatchObject({ primaryLocated: true, retracted: true, corrected: true, requests: 4 });
    expect(r.records.find((x) => x.registry === 'crossref')!.notices.map((n) => n.kind)).toEqual([
      'correction',
      'retraction',
    ]);
    expect(r.records.find((x) => x.registry === 'pubmed')!.notices[0]!.kind).toBe('retraction');
    expect(r.records.find((x) => x.registry === 'clinicaltrials')!.trial).toMatchObject({
      status: 'WITHDRAWN',
      phases: ['PHASE2'],
    });
    expect(r.records.find((x) => x.registry === 'arxiv')!.title).toBe('Attention Is All You Need');
  });

  it('records registry errors without throwing and stays within its request budget', async () => {
    let n = 0;
    const v = new Verifier(() => (n++, Promise.reject(new Error('timeout'))), {
      userAgent: 't',
      maxRequests: 2,
    });
    const r = await v.verify({ doi: '10.1/a', pmid: '123456', nct: 'NCT00000001' });
    expect(n).toBe(2);
    expect(r.primaryLocated).toBe(false);
    expect(r.records.every((x) => x.error === 'timeout')).toBe(true);
  });

  it('monitors published items and publicly corrects a retracted one', async () => {
    const h = einHarness({
      http: (url) =>
        hostOf(url) === 'api.crossref.org' ? res(RETRACTED_CROSSREF) : ok200(fixture('rss.xml')),
    });
    await h.pipeline.pollSource(h.source('Space', 'rss', 'priority', 0.95));
    await h.pipeline.drain();
    const pub = h.db.get<{ id: number }>("SELECT id FROM ein_items WHERE status = 'published' LIMIT 1")!;
    h.db.run('UPDATE ein_items SET identifiers = ? WHERE id = ?', [
      JSON.stringify({ doi: '10.1016/S0140-6736(97)11096-0' }),
      pub.id,
    ]);
    const svc = new IntelligenceService(h.cfg, h.settings, h.store, null, h.publisher, h.log, h.repo, (url) =>
      Promise.resolve(hostOf(url) === 'api.crossref.org' ? res(RETRACTED_CROSSREF) : res('{}', 404)),
    );
    const r = await svc.monitorCorrections(GUILD, 30, h.now());
    expect(r).toMatchObject({ checked: 1, found: 1 });
    const row = h.db.get<{ flagged: string }>('SELECT flagged FROM ein_items WHERE id = ?', [pub.id])!;
    expect(row.flagged).toBe('retraction');
    const corr = h.db.get<{ kind: string; note: string; actor_id: string }>(
      'SELECT kind, note, actor_id FROM ein_corrections WHERE item_id = ?',
      [pub.id],
    )!;
    expect(corr).toMatchObject({ kind: 'retraction', actor_id: 'epoch-monitor' });
    expect(corr.note).toMatch(
      /retraction notice \(10\.1016\/s0140-6736\(10\)60175-4, via retraction-watch\)/,
    );
    // Re-running within a week does not re-check or re-notify.
    expect(await svc.monitorCorrections(GUILD, 30, h.now())).toMatchObject({ checked: 0, found: 0 });
  });
});

describe('research trackers', () => {
  it('start empty, version their status from published milestones, and refuse invented percentages', async () => {
    const h = einHarness({ http: () => ok200(fixture('rss.xml')) });
    h.pipeline.trackers.ensure(GUILD);
    const mars = h.pipeline.trackers.get(GUILD, 'mars-exploration')!;
    expect(mars.status).toBe('No milestones recorded by EPOCH yet.');
    await h.pipeline.pollSource(h.source('Space', 'rss', 'priority', 0.95));
    await h.pipeline.drain();
    const after = h.pipeline.trackers.get(GUILD, 'mars-exploration')!;
    expect(after.version).toBeGreaterThan(1);
    expect(after.status).toMatch(/Most recent documented development .*Mars rover/);
    expect(h.pipeline.trackers.milestones(after.id)).toHaveLength(1);
    expect(h.pipeline.trackers.versions(after.id)[0]!.change).toMatch(/Mars rover/);
    // A model assessment that invents a percentage is discarded.
    const g = new SiGateway(h.db, { ...h.cfg, si: { ...h.cfg.si, enabled: true, model: 'm' } }, h.log, {
      primary: new StubProvider(() =>
        JSON.stringify({
          assessment: 'Humanity is 37% of the way to Mars settlement based on these records.',
          uncertainties: [],
        }),
      ),
    });
    const a = await h.pipeline.trackers.assess(g, GUILD, 'mars-exploration');
    expect(a!.method).toBe('records');
    expect(a!.assessment).toBeNull();
    const ok = await h.pipeline.trackers.assess(
      new SiGateway(h.db, { ...h.cfg, si: { ...h.cfg.si, enabled: true, model: 'm' } }, h.log, {
        primary: new StubProvider(() =>
          JSON.stringify({
            assessment:
              'A rover sample contains organic molecules; this is an observation, not evidence of life.',
            uncertainties: ['Origin of the organics'],
          }),
        ),
      }),
      GUILD,
      'mars-exploration',
    );
    expect(ok!.method).toBe('model');
  });
});

describe('hostile feed input', () => {
  it('does not expand entity bombs and refuses external entities', async () => {
    const { parseFeed } = await import('../../src/research/sources/feeds.js');
    let d = '<!DOCTYPE r [<!ENTITY a "AAAAAAAAAAAAAAAAAAAA">';
    let prev = 'a';
    for (let n = 0; n < 9; n++) {
      d += `<!ENTITY e${n} "${`&${prev};`.repeat(10)}">`;
      prev = `e${n}`;
    }
    const bomb = `<?xml version="1.0"?>${d}]><rss><channel><item><title>&${prev};</title><link>https://x.test/a</link></item></channel></rss>`;
    const t0 = Date.now();
    const items = parseFeed(bomb, 'news', 10);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(items[0]!.title.length).toBeLessThan(100);
    const xxe = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&x;</title><link>https://x.test/c</link></item></channel></rss>`;
    let out = '';
    try {
      out = JSON.stringify(parseFeed(xxe, 'news', 10));
    } catch {
      /* refusing the document is acceptable */
    }
    expect(out).not.toContain('root:');
  });
});

describe('discovery adapters', () => {
  const ctx = (body: string) =>
    ({
      http: () => Promise.resolve({ status: 200, url: '', headers: {}, body }),
      maxItems: 10,
      config: {},
    }) as never;
  it('hackernews items are social leads pointing at the linked page', async () => {
    const { hackerNewsAdapter } = await import('../../src/research/sources/social.js');
    const r = await hackerNewsAdapter.fetch(
      { query: 'fusion' } as never,
      ctx(
        JSON.stringify({
          hits: [
            {
              title: 'Stellarator record',
              url: 'https://lab.example/news',
              points: 120,
              objectID: '42',
              created_at: '2026-11-20T00:00:00Z',
            },
            { title: 'javascript:alert(1)', url: 'javascript:alert(1)', objectID: '43' },
          ],
        }),
      ),
    );
    expect(r.items[0]).toMatchObject({ sourceType: 'social', url: 'https://lab.example/news' });
    expect(r.items[1]!.url).toBe('https://news.ycombinator.com/item?id=43');
  });
  it('hf-papers resolves to arXiv and drops malformed ids', async () => {
    const { hfPapersAdapter } = await import('../../src/research/sources/social.js');
    const r = await hfPapersAdapter.fetch(
      {} as never,
      ctx(
        JSON.stringify([
          { paper: { id: '2611.30963', title: 'Foresight Forcing', summary: 's', authors: [{ name: 'A' }] } },
          { paper: { id: '../evil', title: 'x' } },
        ]),
      ),
    );
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ url: 'https://arxiv.org/abs/2611.30963', sourceType: 'preprint' });
  });
});
