import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appConfigSchema } from '../../src/configuration/schema.js';
import { openDatabase, type Database } from '../../src/database/db.js';
import { ReviewQueue } from '../../src/moderation/reviewQueue.js';
import {
  canonicalId,
  creditedHandles,
  fixOcrIdentifier,
  extractMentions,
  normalizeName,
} from '../../src/radar/intel/extract.js';
import { FETCHERS, parseIntelFeed } from '../../src/radar/intel/fetchers.js';
import { assess, reliability, reportable, type Evidence } from '../../src/radar/intel/lifecycle.js';
import { allowed, PERMISSIONS, TECHNIQUES } from '../../src/radar/intel/permissions.js';
import { readCheck, storeCheck, type ReleaseCheck } from '../../src/radar/known.js';
import { IntelPublisher, type IntelDelivery } from '../../src/radar/intel/publish.js';
import {
  contentHash,
  detectRepost,
  jaccard,
  shingles,
  type PriorItem,
} from '../../src/radar/intel/repost.js';
import { IntelService } from '../../src/radar/intel/service.js';
import { INTEL_SOURCES, RESEARCHERS } from '../../src/radar/intel/sources.js';
import type { FetchContext, IntelFetcher, IntelItem, IntelSourceDef } from '../../src/radar/intel/types.js';
import { RADAR_SOURCES } from '../../src/radar/registry.js';
import { radarSourceGate } from '../../src/radar/service.js';
import { HttpError, type FetchResult } from '../../src/security/net.js';
import { requiredLevel } from '../../src/security/authz.js';

const ASTRA_RSS = `<?xml version="1.0"?>
<rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" version="2.0"><channel>
<title>TestingCatalog AI News</title>
<item>
  <title><![CDATA[ OpenAI preps GPT-6.3 Astra with persistent reasoning option ]]></title>
  <description><![CDATA[ GPT-6.3 Astra entries with a new persistent reasoning option appeared on OpenAI&#x27;s Codex enterprise page. ]]></description>
  <link>https://www.testingcatalog.com/openai-preps-gpt-6-3-astra/</link>
  <guid isPermaLink="false">6b1a5f60d797920001cb9261</guid>
  <category><![CDATA[ OpenAI ]]></category>
  <dc:creator><![CDATA[ Alexey Shabanov ]]></dc:creator>
  <pubDate>Thu, 10 Dec 2026 09:36:20 +0000</pubDate>
  <media:content url="https://storage.ghost.io/content/images/2026/12/banner-30.webp" medium="image"/>
</item>
</channel></rss>`;

describe('Radar Intel mention extraction', () => {
  it('finds published model ids, display names, codenames, flags and endpoints', () => {
    const m = extractMentions(
      'OpenAI preps GPT-6.3 Astra; strings show MCID_NOUGAT_EAP, claude-fruitcake-eap and FEATURE_MODE_PERSISTENT_REASONING. The new /v1/responses/compact endpoint is live. Anthropic codenamed it "Nougat".',
    );
    const ids = (kind: string) => m.filter((x) => x.kind === kind).map((x) => x.identifier);
    expect(ids('model')).toEqual(expect.arrayContaining(['gpt-6.3-astra', 'claude-fruitcake-eap']));
    expect(ids('codename')).toEqual(expect.arrayContaining(['nougat', 'fruitcake', 'persistent-reasoning']));
    expect(ids('flag')).toContain('FEATURE_MODE_PERSISTENT_REASONING');
    expect(ids('endpoint')).toContain('/v1/responses/compact');
    expect(m.find((x) => x.identifier === 'gpt-6.3-astra')?.lab).toBe('OpenAI');
    expect(m.find((x) => x.identifier === 'nougat')?.lab).toBe('Anthropic');
  });

  it('ignores bare family names and ordinary words', () => {
    const m = extractMentions('Claude and Gemini are great. The codename is "the" and the model is new.');
    expect(m).toEqual([]);
  });

  it('normalises display names and finds credited handles', () => {
    expect(normalizeName('Claude Opus 5.6')).toBe('claude-opus-5.6');
    expect(creditedHandles('Big if true (via @btibor91, h/t @Sonuv_Dev)')).toEqual(['btibor91', 'sonuv_dev']);
  });
});

describe('Radar Intel identifier spelling', () => {
  it('folds hyphenated version numbers into one canonical spelling without touching dates', () => {
    expect(canonicalId('claude-opus-5-5')).toBe('claude-opus-5.5');
    expect(canonicalId('claude-3-5-sonnet')).toBe('claude-3.5-sonnet');
    expect(canonicalId('gpt-4o-2024-08-06')).toBe('gpt-4o-2024-08-06');
    expect(extractMentions('vercel adds claude-sonnet-5-5').map((m) => m.identifier)).toEqual([
      'claude-sonnet-5.5',
    ]);
    expect(extractMentions('new claude-session helper and llama-style tokenizer')).toEqual([]);
  });
});

describe('Radar Intel names without surrounding words', () => {
  it.each([
    ['claude-opus-5.6-takes', 'claude-opus-5.6'],
    ['claude-sonnet-5-6-makes', 'claude-sonnet-5.6'],
    ['claude-sonnet-5.5-claude', 'claude-sonnet-5.5'],
    ['gpt-6.3-gemini', 'gpt-6.3'],
    ['claude-opus-5-5-medium', 'claude-opus-5.5'],
    ['claude-onigiri-eap-2-xhigh', 'claude-onigiri-eap-2'],
    ['gpt-6.2astra', 'gpt-6.2-astra'],
    ['glm-53', 'glm-5.3'],
    ['gpt-35-turbo', 'gpt-3.5-turbo'],
  ])('%s → %s', (raw, clean) => {
    expect(canonicalId(raw)).toBe(clean);
    expect(canonicalId(clean)).toBe(clean);
  });
  it('leaves real model names alone', () => {
    for (const id of [
      'gpt-6.3-astra',
      'gpt-6.2-sol-pro',
      'gpt-5.1-codex-max',
      'gpt-4o-mini-2024-07-18',
      'gpt-oss-120b',
      'gemini-4.1-flash-live',
      'gemini-3.5-flash-lite',
      'grok-4.20-multi-agent',
      'mistral-medium-3',
      'claude-3.7-sonnet',
      'glm-130b',
    ])
      expect(canonicalId(id)).toBe(id);
  });
});

describe('Radar Intel OCR clean-up', () => {
  it('undoes 0/1/5 confusions in word segments only', () => {
    expect(fixOcrIdentifier('gpt-5.6-s0l')).toBe('gpt-5.6-sol');
    expect(fixOcrIdentifier('claude-0nigiri-eap')).toBe('claude-onigiri-eap');
    for (const id of ['deepseek-r1', 'qwen3-235b-a22b', 'gpt-5.6-sol', 'o3-mini', 'gemini-3.1-flash'])
      expect(fixOcrIdentifier(id)).toBe(id);
  });
});

describe('Radar Intel feeds', () => {
  it('parses TestingCatalog RSS with the screenshot and the Astra mention', () => {
    const [item] = parseIntelFeed(ASTRA_RSS);
    expect(item!.url).toBe('https://www.testingcatalog.com/openai-preps-gpt-6-3-astra/');
    expect(item!.images).toEqual(['https://storage.ghost.io/content/images/2026/12/banner-30.webp']);
    expect(item!.publishedAt).toBe(Date.UTC(2026, 11, 10, 9, 36, 20));
    expect(extractMentions(item!.text).map((m) => m.identifier)).toContain('gpt-6.3-astra');
  });

  const ctx = (
    responses: Record<string, Partial<FetchResult>>,
    cursor: string | null = null,
  ): FetchContext => ({
    http: (url) => {
      const r = responses[url];
      return Promise.resolve({ status: 404, url, headers: {}, body: '', ...r });
    },
    robots: (url) => Promise.resolve(!url.includes('blocked')),
    env: { RADAR_OPENAI_API_KEY: 'k' },
    now: Date.UTC(2026, 11, 10),
    cursor,
  });
  const def = (
    kind: string,
    config: Record<string, unknown> = {},
    extra: Partial<IntelSourceDef> = {},
  ): IntelSourceDef => ({
    id: kind,
    kind,
    class: 'primary',
    name: kind,
    provider: 'p',
    technique: 'public-api',
    signal: 'listed',
    config,
    intervalMs: 1,
    ...extra,
  });

  it('reads OpenRouter, Design Arena, iTunes, USPTO and provider model lists', async () => {
    const or = await FETCHERS.get('openrouter-models')!.fetch(
      def('openrouter-models'),
      ctx({
        'https://openrouter.ai/api/v1/models': {
          status: 200,
          body: JSON.stringify({
            data: [{ id: 'openai/gpt-6.3-astra', name: 'OpenAI: GPT-6.3 Astra', created: 1765400000 }],
          }),
        },
      }),
    );
    expect(or.items[0]!.mentions!.map((m) => m.identifier)).toEqual(['gpt-6.3-astra']);
    const da = await FETCHERS.get('designarena')!.fetch(
      def('designarena'),
      ctx({
        'https://www.designarena.ai/api/registry': {
          status: 200,
          body: JSON.stringify({
            models: { 'claude-nougat': { displayName: 'Nougat', provider: 'anthropic' } },
          }),
        },
      }),
    );
    expect(da.items[0]!.mentions![0]).toMatchObject({ identifier: 'claude-nougat', lab: 'Anthropic' });
    const ios = await FETCHERS.get('itunes')!.fetch(
      def('itunes', { appId: '6448311069' }),
      ctx({
        'https://itunes.apple.com/lookup?id=6448311069&country=us': {
          status: 200,
          body: JSON.stringify({
            results: [{ trackName: 'ChatGPT', version: '1.2026.340', releaseNotes: 'Adds GPT-6.3 Astra.' }],
          }),
        },
      }),
    );
    expect(ios.items[0]).toMatchObject({ externalId: '6448311069@1.2026.340' });
    const tm = await FETCHERS.get('uspto')!.fetch(
      def('uspto', { owner: 'OpenAI OpCo, LLC' }),
      ctx({
        'https://tmsearch.uspto.gov/prod-v1-0-0/tmsearch': {
          status: 200,
          body: JSON.stringify({
            hits: {
              hits: [
                {
                  id: '99123456',
                  source: {
                    ownerName: ['OpenAI OpCo, LLC (Delaware)'],
                    wordmark: 'ASTRA',
                    filedDate: '2026-12-01',
                  },
                },
                {
                  id: '99123457',
                  source: { ownerName: ['Someone Else'], wordmark: 'OTHER', filedDate: '2026-12-01' },
                },
              ],
            },
          }),
        },
      }),
    );
    expect(tm.items.map((i) => i.externalId)).toEqual(['99123456']);
    expect(tm.items[0]!.mentions).toContainEqual(
      expect.objectContaining({ identifier: 'astra', kind: 'codename' }),
    );
    const pm = await FETCHERS.get('provider-models')!.fetch(
      def('provider-models', { provider: 'openai' }, { requires: 'RADAR_OPENAI_API_KEY' }),
      ctx({
        'https://api.openai.com/v1/models': {
          status: 200,
          body: JSON.stringify({ data: [{ id: 'gpt-6.3-astra', created: 1765400000 }] }),
        },
      }),
    );
    expect(pm.items[0]!.mentions![0]).toMatchObject({ identifier: 'gpt-6.3-astra', lab: 'OpenAI' });
  });

  it('treats an organisation’s Hugging Face models as released', async () => {
    const r = await FETCHERS.get('huggingface-models')!.fetch(
      def('huggingface-models', { org: 'deepseek-ai' }, { lab: 'DeepSeek' }),
      ctx({
        'https://huggingface.co/api/models?author=deepseek-ai&sort=createdAt&direction=-1&limit=500': {
          status: 200,
          body: JSON.stringify([{ id: 'deepseek-ai/DeepSeek-OCR-2', createdAt: '2026-01-27T02:56:54.000Z' }]),
        },
      }),
    );
    expect(r.items[0]!.mentions![0]).toMatchObject({ identifier: 'deepseek-ocr-2', lab: 'DeepSeek' });
  });

  it('reports only newly listed identifiers on a docs page and honours robots.txt', async () => {
    const docs = FETCHERS.get('docs')!;
    const page = { status: 200, body: '# Models\n| gpt-6.2 | gpt-6.3-astra |' };
    const first = await docs.fetch(
      def('docs', { url: 'https://docs.example.com/models.md' }),
      ctx({ 'https://docs.example.com/models.md': page }),
    );
    expect(first.items.map((i) => i.externalId).sort()).toEqual(['gpt-6.2', 'gpt-6.3-astra']);
    const again = await docs.fetch(
      def('docs', { url: 'https://docs.example.com/models.md' }),
      ctx({ 'https://docs.example.com/models.md': page }, first.cursor),
    );
    expect(again.items).toEqual([]);
    await expect(docs.fetch(def('docs', { url: 'https://blocked.example.com/x' }), ctx({}))).rejects.toThrow(
      /robots/,
    );
  });

  it('waits for the advertised quota reset when GitHub refuses anonymous requests', async () => {
    const reset = Math.floor(Date.now() / 1000) + 1800;
    const err = await FETCHERS.get('github-diff')!
      .fetch(def('github-diff', { repo: 'vercel/ai' }), {
        ...ctx({}),
        http: (url) =>
          Promise.resolve({
            status: 403,
            url,
            body: '',
            headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
          }),
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).retryAfterMs).toBeGreaterThan(29 * 60_000);
  });

  it('extracts identifiers added (not moved) by a public commit', async () => {
    const sha = 'a'.repeat(40);
    const r = await FETCHERS.get('github-diff')!.fetch(
      def('github-diff', { repo: 'BerriAI/litellm' }),
      ctx({
        [`https://api.github.com/repos/BerriAI/litellm/commits?per_page=20&since=${encodeURIComponent(new Date(Date.UTC(2026, 11, 7)).toISOString())}`]:
          {
            status: 200,
            body: JSON.stringify([{ sha }]),
          },
        [`https://api.github.com/repos/BerriAI/litellm/commits/${sha}`]: {
          status: 200,
          body: JSON.stringify({
            html_url: `https://github.com/BerriAI/litellm/commit/${sha}`,
            commit: { message: 'add models', committer: { date: '2026-12-09T10:00:00Z' } },
            files: [{ patch: '-  "gpt-6.2": {}\n+  "gpt-6.2": {}\n+  "gpt-6.3-astra": {}' }],
          }),
        },
      }),
    );
    expect(r.items[0]!.mentions!.map((m) => m.identifier)).toEqual(['gpt-6.3-astra']);
    expect(r.cursor).toBe('2026-12-09T10:00:01.000Z');
  });
});

describe('Radar Intel repost detection', () => {
  const prior: PriorItem[] = [
    {
      id: 1,
      researcher: 'testingcatalog',
      url: 'https://x.com/testingcatalog/status/111111',
      contentHash: contentHash(
        'OpenAI preps GPT-6.3 Astra with a persistent reasoning option on the Codex enterprise page',
      ),
      shingles: shingles(
        'OpenAI preps GPT-6.3 Astra with a persistent reasoning option on the Codex enterprise page',
      ),
      images: ['https://pbs.twimg.com/media/astra.jpg'],
      links: [],
      at: 1,
    },
  ];
  const known = (k: string) =>
    ({ testingcatalog: 'testingcatalog', 'testingcatalog.com': 'testingcatalog' })[k] ?? null;
  const base = {
    researcher: 'kimmonismus',
    author: 'kimmonismus',
    url: 'https://x.com/kimmonismus/status/2',
    links: [],
    images: [],
  };

  it('treats retweets, quotes, credits, links, copies and re-used screenshots as reposts', () => {
    expect(detectRepost({ ...base, text: 'RT @testingcatalog: GPT-6.3 Astra' }, prior, known).reason).toMatch(
      /retweet/,
    );
    expect(
      detectRepost(
        { ...base, text: 'wow', links: ['https://x.com/testingcatalog/status/111111'] },
        prior,
        known,
      ),
    ).toMatchObject({ originalId: 1, reason: 'quotes @testingcatalog' });
    expect(
      detectRepost({ ...base, text: 'GPT-6.3 Astra soon (via @testingcatalog)' }, prior, known).reason,
    ).toBe('credits @testingcatalog');
    expect(
      detectRepost(
        { ...base, text: 'Astra!', links: ['https://www.testingcatalog.com/openai-preps/'] },
        prior,
        known,
      ).reason,
    ).toBe('links testingcatalog.com');
    expect(
      detectRepost(
        {
          ...base,
          text: 'OpenAI preps GPT-6.3 Astra with a persistent reasoning option on the Codex enterprise page!!',
        },
        prior,
        known,
      ),
    ).toMatchObject({ originalId: 1, reason: 'identical text' });
    expect(
      detectRepost(
        { ...base, text: 'new model', images: ['https://pbs.twimg.com/media/astra.jpg'] },
        prior,
        known,
      ).reason,
    ).toBe('same image');
    expect(
      detectRepost(
        {
          ...base,
          text: 'Breaking: OpenAI preps GPT-6.3 Astra with a persistent reasoning option on the Codex page',
        },
        prior,
        known,
      ).reason,
    ).toBe('near-duplicate text');
  });

  it('keeps independent findings original and records credited handles', () => {
    const v = detectRepost(
      { ...base, text: 'Found claude-nougat-eap in a new build, spotted by @newfinder' },
      prior,
      known,
    );
    expect(v.originalId).toBeNull();
    expect(v.credits).toEqual(['newfinder']);
    expect(v.reason).toBe('credits @newfinder');
    expect(
      detectRepost({ ...base, text: 'Found claude-nougat-eap in a new build' }, prior, known).reason,
    ).toBeNull();
    expect(jaccard(['a', 'b'], ['b', 'c'])).toBeCloseTo(1 / 3);
  });
});

describe('Radar Intel lifecycle and reliability', () => {
  const now = Date.UTC(2026, 11, 10);
  const ev = (over: Partial<Evidence>): Evidence => ({
    originals: [],
    reposts: 0,
    primary: [],
    radar: [],
    lastSeen: now,
    ...over,
  });
  const r = (id: string, w = 0.5, concrete = false) => ({
    researcher: id,
    reliability: w,
    at: now,
    concrete,
  });

  it('moves from rumored to sighted, corroborated, announced and released', () => {
    expect(assess(ev({ originals: [r('a')] }), now).stage).toBe('rumored');
    expect(assess(ev({ originals: [r('a', 0.5, true)] }), now).stage).toBe('sighted');
    expect(assess(ev({ radar: [{ id: 7, lab: 'OpenAI', category: 'model', at: now }] }), now).stage).toBe(
      'sighted',
    );
    expect(assess(ev({ originals: [r('a'), r('b')] }), now).stage).toBe('corroborated');
    expect(
      assess(ev({ originals: [r('a')], primary: [{ signal: 'code', at: now, source: 'gh' }] }), now).stage,
    ).toBe('corroborated');
    expect(
      assess(ev({ originals: [r('a')], primary: [{ signal: 'announced', at: now, source: 'blog' }] }), now),
    ).toMatchObject({
      stage: 'announced',
      score: 90,
    });
    expect(assess(ev({ primary: [{ signal: 'listed', at: now, source: 'or' }] }), now)).toMatchObject({
      stage: 'released',
      score: 100,
    });
    expect(assess(ev({ originals: [r('a')], lastSeen: now - 121 * 86_400_000 }), now).stage).toBe('stale');
    expect(assess(ev({ originals: [r('a'), r('b')] }), now, 'debunked').stage).toBe('debunked');
  });

  it('weights independent researchers by reliability and never counts reposts', () => {
    const one = assess(ev({ originals: [r('a', 0.9)] }), now).score;
    const weak = assess(ev({ originals: [r('a', 0.25)] }), now).score;
    const reposted = assess(ev({ originals: [r('a', 0.9)], reposts: 5 }), now).score;
    expect(one).toBeGreaterThan(weak);
    expect(reposted).toBe(one);
    expect(reliability({ prior_confirmed: 1, prior_refuted: 1, confirmed: 3, refuted: 0 })).toBe(0.8);
    expect(reportable('rumored', 37)).toBe(true);
    expect(reportable('rumored', 28)).toBe(false);
    expect(reportable('released', 100)).toBe(false);
    expect(reportable('sighted', 25)).toBe(false);
    expect(reportable('corroborated', 39)).toBe(true);
    expect(reportable('announced', 90)).toBe(true);
  });
});

describe('Radar Intel permissions registry', () => {
  it('keeps unverified terms distinct from confirmed restrictions', () => {
    expect(allowed('openai', 'proprietary-static')).toMatchObject({ ok: false });
    expect(allowed('openai', 'proprietary-static').why).toMatch(/^restricted/);
    const xai = allowed('xai', 'proprietary-static');
    expect(xai.ok).toBe(false);
    expect(xai.why).toMatch(/unverified/);
    expect(xai.why).not.toMatch(/restricted/);
    expect(allowed('uspto', 'public-api').ok).toBe(true);
    expect(allowed('uspto', 'public-api').why).toMatch(/unverified/);
    expect(allowed('anyone', 'url-guessing').ok).toBe(false);
    expect(allowed('apkmirror', 'proprietary-static').why).toMatch(/robots-disallowed/);
    expect(allowed('openai', 'open-source-static').ok).toBe(true);
    for (const t of TECHNIQUES)
      expect(
        PERMISSIONS.some((p) => p.provider === '*' && p.technique === t) ||
          t === 'proprietary-static' ||
          t === 'web-app-bundle',
      ).toBe(true);
  });

  it('gates the proprietary Claude Code package and keeps open-source packages', () => {
    const claude = RADAR_SOURCES.find((s) => s.id === 'claude-code')!;
    expect(radarSourceGate(claude)).toMatch(/restricted/);
    for (const s of RADAR_SOURCES.filter((s) => s.id !== 'claude-code'))
      expect(radarSourceGate(s)).toBeNull();
  });

  it('only registers sources whose technique the registry allows for their provider', () => {
    for (const s of INTEL_SOURCES) expect(allowed(s.provider, s.technique).ok, s.id).toBe(true);
    expect(new Set(INTEL_SOURCES.map((s) => s.id)).size).toBe(INTEL_SOURCES.length);
    const researchers = new Set(RESEARCHERS.map((r) => r.id));
    for (const s of INTEL_SOURCES.filter((s) => s.researcher))
      expect(researchers.has(s.researcher!), s.id).toBe(true);
    for (const s of INTEL_SOURCES) expect(FETCHERS.has(s.kind), s.kind).toBe(true);
  });
});

describe('/radar-intel command', () => {
  it('is registered within Discord limits with staff-only mutations', async () => {
    const { COMMANDS } = await import('../../src/commands/index.js');
    const cmd = COMMANDS.find((c) => c.data.name === 'radar-intel')!;
    expect(cmd).toBeDefined();
    expect(COMMANDS.length).toBeLessThanOrEqual(100);
    expect(cmd.data.options!.length).toBeLessThanOrEqual(25);
    expect(requiredLevel('radar-intel', 'latest')).toBe('member');
    expect(requiredLevel('radar-intel', 'debunk')).toBe('moderator');
    expect(requiredLevel('radar-intel', 'check')).toBe('moderator');
    expect(requiredLevel('radar-intel', 'add-researcher')).toBe('admin');
  });
});

// ── Service end to end, offline ──────────────────────────────────────────────────────────────

describe('Radar Intel service', () => {
  let db: Database;
  let now: number;
  let feeds: Record<string, IntelItem[]>;
  let failures: Record<string, Error>;
  let service: IntelService;
  let ocrText: string;

  const fake: IntelFetcher = {
    kind: 'fake',
    description: 'fixture',
    host: (def) => (typeof def.config.host === 'string' ? def.config.host : def.id),
    fetch(def) {
      if (failures[def.id]) return Promise.reject(failures[def.id]!);
      return Promise.resolve({ items: feeds[def.id] ?? [] });
    },
  };
  const src = (id: string, extra: Partial<IntelSourceDef>): IntelSourceDef => ({
    id,
    kind: 'fake',
    class: 'researcher',
    name: id,
    provider: 'x',
    technique: 'public-feed',
    signal: 'discussion',
    config: {},
    intervalMs: 60_000,
    ...extra,
  });
  const sources = [
    src('tc', { researcher: 'testingcatalog', provider: 'testingcatalog.com' }),
    src('kim', { researcher: 'kimmonismus' }),
    src('sonu', { researcher: 'sonuv_dev' }),
    src('or', { class: 'primary', provider: 'openrouter', technique: 'public-api', signal: 'listed' }),
    src('keyed', {
      class: 'primary',
      provider: 'openai',
      technique: 'public-api',
      signal: 'listed',
      requires: 'RADAR_TEST_KEY',
    }),
    src('restricted', {
      class: 'primary',
      provider: 'openai',
      technique: 'proprietary-static',
      signal: 'code',
    }),
    src('same-host-a', { config: { host: 'shared.example' }, researcher: 'kimmonismus' }),
    src('same-host-b', { config: { host: 'shared.example' }, researcher: 'kimmonismus' }),
  ];
  const post = (id: string, text: string, extra: Partial<IntelItem> = {}): IntelItem => ({
    externalId: id,
    url: `https://x.com/u/status/${id}`,
    text,
    publishedAt: now,
    ...extra,
  });
  const tick = async () => {
    now += 61 * 60_000;
    return service.tick();
  };

  beforeEach(async () => {
    db = openDatabase(':memory:');
    now = Date.UTC(2026, 11, 1);
    feeds = {};
    failures = {};
    ocrText = '';
    const cfg = appConfigSchema.parse({ discord: {}, radar: { enabled: true } });
    service = new IntelService(
      cfg,
      db,
      pino({ level: 'silent' }),
      {
        http: () => Promise.reject(new Error('no network in tests')),
        fetchers: new Map([['fake', fake]]),
        sources,
        researchers: RESEARCHERS,
        env: {},
        ocr: { available: () => Promise.resolve(true), read: () => Promise.resolve(ocrText) },
      },
      () => now,
    );
    db.run(
      "INSERT INTO radar_guilds(guild_id, enabled, paused, configured_at, channel_id) VALUES ('g1', 1, 0, 0, 'c-radar')",
    );
    await tick(); // baseline polls
  });

  it('gates sources by permissions and missing keys, and paces shared hosts', () => {
    const rows = new Map(service.repo.sources().map((s) => [s.id, s]));
    expect(rows.get('keyed')).toMatchObject({ enabled: 0, gate: 'set RADAR_TEST_KEY to enable' });
    expect(rows.get('restricted')!.gate).toMatch(/^permissions: restricted/);
    const polled = ['same-host-a', 'same-host-b'].filter((id) => rows.get(id)!.last_success !== null);
    expect(polled).toHaveLength(1);
  });

  it('tracks a codename from one report to corroboration and release, crediting only originals', async () => {
    feeds.tc = [
      post('1', 'OpenAI preps GPT-6.3 Astra with a persistent reasoning option', {
        url: 'https://www.testingcatalog.com/astra/',
      }),
    ];
    const changes = await tick();
    expect(changes).toContainEqual(expect.objectContaining({ identifier: 'gpt-6.3-astra', to: 'rumored' }));
    const astra = service.repo.findCodename('gpt-6.3-astra')!;
    // TestingCatalog's prior (2:1) makes a single report worth review.
    expect(service.repo.publications('pending')).toHaveLength(1);

    feeds.kim = [post('2', 'GPT-6.3 Astra is coming (via @testingcatalog)')];
    await tick();
    expect(service.repo.codename(astra.id)!.stage).toBe('rumored');
    expect(service.repo.researcher('kimmonismus')!.reposts).toBe(1);

    feeds.sonu = [
      post('3', 'Look at this enterprise page', { images: ['https://pbs.twimg.com/media/x.jpg'] }),
    ];
    ocrText = 'Model picker: GPT-6.3 Astra (persistent reasoning)';
    await tick();
    const c = service.repo.codename(astra.id)!;
    expect(c.stage).toBe('corroborated');
    expect(
      service.repo
        .evidence(astra.id)
        .originals.map((o) => o.researcher)
        .sort(),
    ).toEqual(['sonuv_dev', 'testingcatalog']);
    expect(
      service.repo.evidence(astra.id).originals.find((o) => o.researcher === 'sonuv_dev')!.concrete,
    ).toBe(true);
    expect(service.repo.publications('pending').map((p) => p.stage)).toEqual(['rumored', 'corroborated']);

    feeds.or = [
      {
        externalId: 'openai/gpt-6.3-astra',
        url: 'https://openrouter.ai/openai/gpt-6.3-astra',
        text: 'GPT-6.3 Astra',
        mentions: [{ identifier: 'gpt-6.3-astra', kind: 'model' }],
      },
    ];
    await tick();
    expect(service.repo.codename(astra.id)!.stage).toBe('released');
    expect(service.repo.researcher('testingcatalog')!.confirmed).toBe(1);
    expect(service.repo.researcher('sonuv_dev')!.confirmed).toBe(1);
    expect(service.repo.researcher('kimmonismus')!.confirmed).toBe(0);
    expect(service.repo.history(astra.id).map((h) => h.stage)).toEqual([
      'rumored',
      'corroborated',
      'released',
    ]);
  });

  it('records credited accounts as candidate researchers', async () => {
    feeds.kim = [post('9', 'claude-nougat-eap spotted, credit: @deepfinder')];
    await tick();
    expect(service.repo.researcher('deepfinder')).toMatchObject({
      status: 'candidate',
      origin: 'discovered',
    });
  });

  it('joins model ids to tracked codenames, merges aliases and correlates Radar detections', async () => {
    feeds.kim = [post('20', 'Anthropic codenamed it "Nougat"')];
    await tick();
    feeds.kim = [post('21', 'claude-nougat-eap appears in the model list config')];
    await tick();
    const nougat = service.repo.findCodename('nougat')!;
    expect(service.repo.aliases(nougat.id)).toEqual(['nougat', 'claude-nougat-eap']);
    db.run(
      "INSERT INTO radar_events(lab, event_key, identifier, family, category, first_seen) VALUES ('Anthropic', 'k', 'claude-nougat-eap', 'claude', 'model', ?)",
      [now],
    );
    const changes = await tick();
    expect(changes).toContainEqual(expect.objectContaining({ codename: nougat.id, to: 'corroborated' }));
    expect(service.repo.history(nougat.id).at(-1)!.note).toMatch(/Radar package-string detection/);
    feeds.kim = [post('22', 'Claude Opus 5.6 released')];
    await tick();
    const opus = service.repo.findCodename('claude-opus-5.6')!;
    expect(service.repo.addAlias(nougat.id, 'claude-opus-5.6', true)).toBe(true);
    expect(service.repo.codename(opus.id)).toBeUndefined();
    expect(service.repo.codename(nougat.id)!.official_name).toBe('claude-opus-5.6');
  });

  it('backs off a failing source and paces its host after HTTP 429', async () => {
    failures.kim = new HttpError(429, 'slow down', 120_000);
    await tick();
    const row = service.repo.source('kim')!;
    expect(row.failures).toBe(1);
    expect(row.last_error).toBe('HTTP 429');
    expect(service.repo.hostReady('kim')).toBe(false);
  });

  it('posts staff cards, files a review item and publishes approved community reports', async () => {
    feeds.tc = [post('1', 'OpenAI preps GPT-6.3 Astra', { url: 'https://www.testingcatalog.com/astra/' })];
    await tick();
    const staff = vi.fn<IntelDelivery['staff']>(() => Promise.resolve('staff-msg'));
    const publish = vi.fn<IntelDelivery['publish']>(() => Promise.resolve('public-msg'));
    const delivery: IntelDelivery = { staff, publish };
    const reviews = new ReviewQueue(db);
    const cfg = appConfigSchema.parse({ discord: {}, radar: { enabled: true } });
    const publisher = new IntelPublisher(cfg, service.repo, delivery, {
      staffChannel: () => 'c-review',
      channel: () => 'c-radar',
      reviews,
      role: () => 'role-radar',
    });
    await publisher.tick();
    const [pub] = service.repo.publications('pending');
    expect(staff).toHaveBeenCalledTimes(1);
    expect(reviews.list('g1', 'radar-intel')).toHaveLength(1);
    expect(service.repo.decide(pub!.id, 'other-guild', 'u', true)).toBeUndefined();
    expect(service.repo.decide(pub!.id, 'g1', 'u', true)).toBeDefined();
    expect(reviews.list('g1', 'radar-intel')).toHaveLength(0);
    await publisher.tick();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]![4]).toEqual(['role-radar']);
    const embed = publish.mock.calls[0]![2].toJSON();
    expect(embed.description).toContain('Community report: not confirmed by the provider');
    expect(embed.description).toContain(
      'First reported by [TestingCatalog](https://www.testingcatalog.com/astra/)',
    );
    expect(service.repo.publication(pub!.id)!.state).toBe('sent');
  });
  it('ignores app version titles and does not propose trademark-only reports', async () => {
    const app = sources.find((x) => x.id === 'or')!;
    const original = { ...app };
    Object.assign(app, { signal: 'app-release' });
    try {
      service = new IntelService(
        appConfigSchema.parse({ discord: {}, radar: { enabled: true } }),
        db,
        pino({ level: 'silent' }),
        {
          http: () => Promise.reject(new Error('offline')),
          fetchers: new Map([['fake', fake]]),
          sources,
          env: {},
        },
        () => now,
      );
      feeds.or = [
        {
          externalId: 'v2',
          url: 'https://apps.apple.com/x',
          title: 'Grok 1.4 for iOS',
          text: 'Grok 1.4 for iOS\nBug fixes.',
        },
      ];
      await tick();
      expect(service.repo.findCodename('grok-1.4')).toBeUndefined();
    } finally {
      Object.assign(app, original);
    }
    const tm = sources.find((x) => x.id === 'or')!;
    Object.assign(tm, { signal: 'trademark' });
    try {
      service = new IntelService(
        appConfigSchema.parse({ discord: {}, radar: { enabled: true } }),
        db,
        pino({ level: 'silent' }),
        {
          http: () => Promise.reject(new Error('offline')),
          fetchers: new Map([['fake', fake]]),
          sources,
          env: {},
        },
        () => now,
      );
      feeds.or = [
        {
          externalId: '99000001',
          url: 'https://tsdr.uspto.gov/x',
          text: 'Trademark SCOTCH BONNET',
          mentions: [{ identifier: 'scotch-bonnet', kind: 'codename' }],
        },
      ];
      await tick();
      expect(service.repo.findCodename('scotch-bonnet')!.stage).toBe('sighted');
      expect(service.repo.publications('pending')).toEqual([]);
    } finally {
      Object.assign(tm, original);
    }
  });
  it('records older posts as evidence but never reports them as new', async () => {
    feeds.tc = [
      post('old', 'Anthropic tests claude-onigiri-eap internally', {
        publishedAt: now - 60 * 86_400_000,
        url: 'https://www.testingcatalog.com/onigiri/',
      }),
    ];
    await tick();
    expect(service.repo.findCodename('onigiri')).toBeDefined();
    expect(service.repo.publications('pending')).toEqual([]);
    feeds.tc = [post('new', 'OpenAI preps GPT-6.3 Astra', { url: 'https://www.testingcatalog.com/astra/' })];
    await tick();
    expect(service.repo.publications('pending')).toHaveLength(1);
  });

  it('looks names up before staff see them, withholds released and old leaks, and shows the result', async () => {
    const answer = (extra: Partial<ReleaseCheck>): ReleaseCheck => ({
      at: now,
      verdict: 'none',
      releasedAt: null,
      firstPublic: null,
      source: null,
      url: null,
      checked: ['Hacker News', 'X'],
      failed: [],
      ...extra,
    });
    const answers: Record<string, Partial<ReleaseCheck>> = {
      'gpt-6.4-orbit': { verdict: 'released', source: 'the lab’s announcement', url: 'https://openai.com/x' },
      'claude-opus-5.9': { firstPublic: now - 40 * 86_400_000 },
      'grok-7': { firstPublic: now - 86_400_000 },
    };
    feeds.tc = Object.keys(answers).map((id) =>
      post(id, `Spotted ${id} in testing`, { url: `https://www.testingcatalog.com/${id}/` }),
    );
    await tick();
    expect(service.repo.publications('pending')).toHaveLength(3);
    const staff = vi.fn<IntelDelivery['staff']>(() => Promise.resolve('m'));
    const check = vi.fn((name: string) => {
      const result = answer(answers[name] ?? {});
      storeCheck(db, name, result);
      return Promise.resolve(result);
    });
    const publisher = new IntelPublisher(
      appConfigSchema.parse({ discord: {}, radar: { enabled: true } }),
      service.repo,
      { staff, publish: vi.fn<IntelDelivery['publish']>(() => Promise.resolve('m')) },
      {
        staffChannel: () => 'c-review',
        channel: () => 'c-radar',
        releases: { due: (n) => !readCheck(db, n), check },
      },
    );
    await publisher.tick();
    expect(check.mock.calls.map(([n]) => n).sort()).toEqual(Object.keys(answers).sort());
    expect(staff).toHaveBeenCalledTimes(1);
    const field = staff.mock.calls[0]![2].toJSON().fields!.find((f) => f.name === 'Release check')!;
    expect(field.value).toContain('`grok-7`: No release found in Hacker News, X.');
    expect(field.value).toContain('Earliest public mention found');
    expect(service.repo.publications('rejected')).toHaveLength(2);
    await publisher.tick();
    expect(check).toHaveBeenCalledTimes(3);
  });

  const at = (when: number) => {
    now = when;
    return service.tick();
  };
  const proposed = () =>
    service.repo.publications('pending').map((p) => service.repo.codename(p.codename_id)!.canonical);
  const listed = (id: string, created: number): IntelItem => ({
    externalId: `openai/${id}`,
    url: `https://openrouter.ai/openai/${id}`,
    text: id,
    publishedAt: created,
    mentions: [{ identifier: id, kind: 'model' }],
  });

  it('does not report old or misread models from the December 2026 false positives', async () => {
    const day = Date.UTC(2026, 11, 28);
    feeds.or = [
      listed('gpt-6-sol', Date.UTC(2026, 8, 22)),
      listed('gpt-6.3-astra', Date.UTC(2026, 11, 11)),
      listed('claude-opus-5.6', Date.UTC(2026, 11, 21)),
      listed('claude-opus-5.5', Date.UTC(2026, 8, 22)),
      listed('grok-4.7', Date.UTC(2026, 8, 21)),
    ];
    await at(day);
    feeds.tc = [
      ['a', 'New tests mention gpt-3.5-turbo, gpt-3.5-turbo-instruct and claude-3-haiku-20240307'],
      ['b', 'Claude Opus 5.6 Takes the Crown in Coding'],
      ['c', 'The picker shows claude-opus-5.5-medium and claude-opus-5.5-xhigh'],
      ['d', 'Screenshot: GPT-6.3 Gemini comparison'],
      ['e', 'Grok 1.5 Lite and Claude 3.7 and gpt-5.6 are discussed again'],
    ].map(([id, text]) =>
      post(id!, text!, { url: `https://www.testingcatalog.com/${id}/`, publishedAt: day + 60_000 }),
    );
    await at(day + 2 * 3_600_000);
    expect(proposed()).toEqual([]);
    expect(service.repo.latest(50)).toEqual([]);
    expect(service.repo.findCodename('gpt-3.5-turbo')).toBeDefined(); // kept as evidence

    // Something really new still gets through.
    feeds.tc = [
      post('new', 'OpenAI is testing GPT-6.4 Orbit and Claude Opus 5.7', {
        url: 'https://www.testingcatalog.com/new/',
        publishedAt: day + 3 * 3_600_000,
      }),
    ];
    await at(day + 4 * 3_600_000);
    expect(proposed().sort()).toEqual(['claude-opus-5.7', 'gpt-6.4-orbit']);
  });

  it('withdraws reports that were already waiting when they turn out to be old or misread', async () => {
    feeds.tc = [post('1', 'OpenAI preps GPT-6.4 Orbit', { url: 'https://www.testingcatalog.com/orbit/' })];
    await tick();
    const [pending] = service.repo.publications('pending');
    db.run("UPDATE intel_codenames SET canonical = 'claude-opus-5.6-takes' WHERE id = ?", [
      pending!.codename_id,
    ]);
    expect(service.repo.alreadyPublic(pending!.codename_id)).toBe('misread name of claude-opus-5.6');
    expect(service.repo.withdrawSettled()).toBe(1);
    expect(service.repo.publications('pending')).toEqual([]);
  });

  it('treats a post from the provider’s own account as the announcement', async () => {
    service.repo.discover('openai', null);
    db.run("UPDATE intel_sources SET researcher = 'openai' WHERE id = 'kim'");
    feeds.kim = [post('1', 'Introducing GPT-6.4 Orbit', { publishedAt: now })];
    await tick();
    const { id } = service.repo.findCodename('gpt-6.4-orbit')!;
    expect(service.repo.alreadyPublic(id)).toBeNull();
    now += 8 * 86_400_000;
    expect(service.repo.alreadyPublic(id)).toBe('@openai already announced it');
  });

  it('posts each staff card once even when delivery passes overlap, and withdraws settled reports', async () => {
    feeds.tc = [post('1', 'OpenAI preps GPT-6.3 Astra', { url: 'https://www.testingcatalog.com/astra/' })];
    await tick();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const staff = vi.fn<IntelDelivery['staff']>(async () => {
      await gate;
      return 'staff-msg';
    });
    const publisher = new IntelPublisher(
      appConfigSchema.parse({ discord: {}, radar: { enabled: true } }),
      service.repo,
      { staff, publish: vi.fn<IntelDelivery['publish']>(() => Promise.resolve('m')) },
      { staffChannel: () => 'c-review', channel: () => 'c-radar' },
    );
    const passes = [publisher.tick(), publisher.tick(), publisher.tick()];
    release();
    await Promise.all(passes);
    expect(staff).toHaveBeenCalledTimes(1);
    feeds.or = [
      {
        externalId: 'openai/gpt-6.3-astra',
        url: 'https://openrouter.ai/openai/gpt-6.3-astra',
        text: 'GPT-6.3 Astra',
        mentions: [{ identifier: 'gpt-6.3-astra', kind: 'model' }],
      },
    ];
    await tick();
    await publisher.tick();
    expect(service.repo.publications('pending')).toEqual([]);
    expect(service.repo.publications('rejected')).toHaveLength(1);
  });
});
