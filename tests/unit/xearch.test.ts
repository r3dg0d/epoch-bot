import { describe, expect, it } from 'vitest';
import { ForecastCommunity } from '../../src/forecast/community.js';
import { ForecastService } from '../../src/forecast/service.js';
import { checkForecastsOnX, forecastXLeads } from '../../src/forecast/xChecks.js';
import { Xearch, type XPost } from '../../src/integrations/xearch.js';
import { citedSources, gather } from '../../src/intelligence/retrieval.js';
import { webSearch } from '../../src/intelligence/retrieval.js';
import { type SourceRow } from '../../src/research/sources/types.js';
import { searxngAdapter } from '../../src/research/sources/web.js';
import { xAccountAdapter } from '../../src/research/sources/x.js';
import { GUILD, einHarness, ok200 } from '../helpers/ein.js';
import { testEnv } from '../helpers/env.js';

const NOW = Date.UTC(2026, 11, 4);
const post: XPost = {
  id: '123456789',
  handle: 'openai',
  url: 'https://x.com/openai/status/123456789',
  text: 'OpenAI publishes its frontier language model technical report.',
  publishedAt: NOW - 1000,
  links: ['https://arxiv.org/pdf/2612.00001v1', 'https://127.0.0.1/'],
};
const source: SourceRow = {
  id: 1,
  guild_id: GUILD,
  name: 'X · @openai',
  kind: 'x-account',
  query: '@OpenAI',
  url: null,
  config: '{}',
  tier: 'general',
  credibility: 0.6,
  interval_minutes: 30,
  etag: null,
  last_modified: null,
  last_success_at: null,
};

const fakeServer = `
const readline = require('node:readline').createInterface({ input: process.stdin });
const post = {
  id: '123456789', url: 'https://x.com/OpenAI/status/123456789',
  author: { username: 'OpenAI' }, text: 'A new model.', created_at: '2026-12-03T23:59:59Z',
};
let initialized = false;
readline.on('line', (line) => {
  const req = JSON.parse(line);
  if (req.method === 'notifications/initialized') { initialized = true; return; }
  let result = { isError: true };
  if (req.method === 'initialize')
    result = { protocolVersion: '2025-11-25', capabilities: { tools: {} } };
  if (req.method === 'tools/call' && initialized && !process.env.DISCORD_TOKEN) {
    const { name, arguments: args } = req.params;
    if (name === 'get_user_tweets' && args.username === 'openai')
      result = { structuredContent: { tweets: [post, post, { ...post, id: '987654321', url: 'https://x.com/other/status/987654321', author: { username: 'other' } }, { ...post, hydrated: false }] } };
    if (name === 'get_tweet' && args.tweet === post.id)
      result = { content: [{ type: 'text', text: JSON.stringify(post) }] };
    if (name === 'search_tweets' && args.query === 'from:openai model')
      result = { structuredContent: { tweets: [post] } };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\\n');
});
`;

describe('Xearch', () => {
  it('uses newline MCP, filters authors, removes duplicates and reads both result formats', async () => {
    const { cfg } = testEnv();
    const client = new Xearch({ ...cfg.xearch, command: process.execPath, args: ['-e', fakeServer] });
    try {
      const [account, single, search] = await Promise.all([
        client.account('@OpenAI', 6),
        client.post(post.id),
        client.search('model', { handle: 'OpenAI' }),
      ]);
      expect(account.map((p) => p.url)).toEqual([post.url]);
      expect(single).toMatchObject({ handle: 'openai', publishedAt: NOW - 1000 });
      expect(search).toEqual(account);
    } finally {
      client.stop();
    }
  });

  it('adds dated assistant citations and leaves web search usable when Xearch fails', async () => {
    const env = testEnv({ SI_WEB_SEARCH: 'searxng', SEARXNG_URL: 'https://example.org/searx' });
    const calls: string[] = [];
    const ctx = {
      ...env,
      client: {},
      knowledge: { search: () => [] },
      research: { search: () => [] },
      xearch: {
        search: (terms: string) => {
          calls.push(terms);
          return Promise.resolve([post]);
        },
      },
    } as unknown as Parameters<typeof gather>[0];
    const input = {
      guildId: GUILD,
      userId: 'user',
      mode: 'ask',
      question: 'Latest @OpenAI model announcement? bob@example.com',
    };
    const http = () =>
      Promise.resolve(
        ok200(
          JSON.stringify({
            results: [{ title: 'OpenAI - Wikipedia', url: 'https://en.wikipedia.org/wiki/OpenAI' }],
          }),
        ),
      );
    try {
      const result = await gather(ctx, input, http);
      expect(calls[0]).not.toContain('bob');
      expect(citedSources('It was announced [X1].', result.sources)[0]).toMatchObject({
        url: post.url,
        kind: 'x',
      });
      expect(citedSources('Background [SX1].', result.sources)).toMatchObject([
        { tag: 'SX1', url: 'https://en.wikipedia.org/wiki/OpenAI', kind: 'web' },
      ]);
      expect(result.blocks[0]?.text).toContain('2026-12-03');
      expect(result.blocks[1]?.text).toContain('[SX1] OpenAI - Wikipedia');
      ctx.xearch = { search: () => Promise.reject(new Error('outage')) } as unknown as Xearch;
      expect((await gather(ctx, input, http)).sources.map((s) => s.tag)).toEqual(['SX1']);
    } finally {
      env.db.close();
    }
  });

  it('treats a linked arXiv record as the primary source and the post as a social lead', async () => {
    const urls: string[] = [];
    const result = await xAccountAdapter.fetch(source, {
      now: NOW,
      since: NOW - 3600_000,
      maxItems: 8,
      config: {},
      apiKeys: {},
      xearch: {
        account: () => Promise.resolve([post, { ...post, id: '123456788', publishedAt: NOW - 2 * 864e5 }]),
      },
      http: (url) => {
        urls.push(url);
        return Promise.resolve(
          ok200(`<feed><entry><id>https://arxiv.org/abs/2612.00001v1</id>
          <title>Frontier language model technical report</title><published>2026-12-03T23:00:00Z</published>
          <summary>Language model methods and benchmarks.</summary></entry></feed>`),
        );
      },
    });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^https:\/\/export\.arxiv\.org\//);
    expect(result.items).toMatchObject([
      { url: 'https://arxiv.org/abs/2612.00001', sourceType: 'preprint', extra: { discoveryPost: post.url } },
      { url: post.url, sourceType: 'social' },
    ]);
    const h = einHarness();
    try {
      const src = h.source('Research source', 'rss');
      const lead = result.items[1]!;
      const primary = { ...result.items[0]!, title: lead.title };
      h.pipeline.ingest(GUILD, src, [lead]);
      expect(h.pipeline.ingest(GUILD, src, [primary]).created).toBe(1);
      expect(
        h.pipeline.ingest(GUILD, src, [{ ...lead, url: post.url.replace('openai', 'renamed') }]).duplicates,
      ).toBe(1);
    } finally {
      h.db.close();
    }
  });

  it('uses SearXNG to locate an official article for a linkless announcement', async () => {
    const result = await xAccountAdapter.fetch(source, {
      now: NOW,
      since: NOW - 3600_000,
      maxItems: 8,
      config: {},
      apiKeys: {},
      webSearch: { provider: 'searxng', searxngUrl: 'https://search.example', results: 4 },
      xearch: { account: () => Promise.resolve([{ ...post, links: [] }]) },
      http: (url) => {
        const request = new URL(url);
        if (request.hostname === 'search.example') {
          expect(request.searchParams.get('q')).toMatch(/^site:openai\.com /);
          return Promise.resolve(
            ok200(
              JSON.stringify({
                results: [
                  { title: 'Frontier language model technical report', url: 'https://wrong.example/report' },
                  {
                    title: 'Frontier language model technical report',
                    url: 'https://openai.com/index/frontier-language-model/',
                  },
                ],
              }),
            ),
          );
        }
        expect(request.hostname).toBe('openai.com');
        return Promise.resolve(
          ok200(
            request.pathname === '/robots.txt'
              ? 'User-agent: *'
              : '<title>Frontier language model technical report</title><meta property="og:description" content="Model benchmarks and limitations.">',
          ),
        );
      },
    });
    expect(result.items[0]).toMatchObject({
      url: 'https://openai.com/index/frontier-language-model/',
      sourceType: 'official',
      extra: { discoveryPost: post.url },
    });
  });

  it('queues matching forecast leads without touching outcomes or unpublished drafts', async () => {
    const { db } = testEnv();
    const service = new ForecastService(db, () => NOW);
    const community = new ForecastCommunity(db, service);
    const data = {
      title: 'Will OpenAI release its frontier language model technical report?',
      criteria: 'A public technical report must give methods and benchmarking details.',
      closeAt: NOW + 864e5,
      trackerSlug: null,
      createdBy: 'operator',
      criteriaSource: 'https://x.com/OpenAI',
    };
    try {
      const q = service.create(GUILD, data);
      service.setMessage(q.id, 'channel', 'message', false);
      const draft = service.create(GUILD, data);
      const x = {
        post: () => Promise.resolve(undefined),
        search: () => Promise.resolve([post, { ...post, id: '123456790', handle: 'impostor' }]),
      };
      expect(await checkForecastsOnX(db, x, [GUILD], NOW)).toBe(1);
      expect(await checkForecastsOnX(db, x, [GUILD], NOW)).toBe(0);
      expect(forecastXLeads(db, GUILD, draft.id)).toEqual([]);
      expect(forecastXLeads(db, GUILD, q.id)).toMatchObject([{ url: post.url, designated: 1 }]);
      expect(community.resolutionInbox(GUILD, 10, 0)).toMatchObject([{ id: q.id, x_leads: 1 }]);
      expect(service.get(q.id)).toMatchObject({ outcome: null, status: 'open' });
    } finally {
      db.close();
    }
  });
});

describe('SearXNG configuration', () => {
  it('shares a host-configured endpoint and restricts private access to that endpoint', async () => {
    const config = {
      provider: 'searxng' as const,
      results: 4,
      searxngUrl: 'http://127.0.0.1:8080/metasearch/',
      searxngAllowPrivate: true,
    };
    const payload = ok200(
      JSON.stringify({ results: [{ title: 'Journal report', url: 'https://example.org/paper' }] }),
    );
    const src = { ...source, kind: 'searxng', query: 'research' };
    let allowPrivate: boolean | undefined;
    const context: Parameters<typeof searxngAdapter.fetch>[1] = {
      webSearch: config,
      config: { categories: 'science', timeRange: 'week' },
      maxItems: 10,
      now: NOW,
      since: NOW - 864e5,
      apiKeys: {},
      http: (url, options) => {
        const u = new URL(url);
        expect(u.pathname).toBe('/metasearch/search');
        expect(u.searchParams.get('categories')).toBe('science');
        expect(u.searchParams.get('time_range')).toBe('week');
        allowPrivate = options?.allowPrivate;
        if (allowPrivate) expect(options?.maxRedirects).toBe(0);
        return Promise.resolve(payload);
      },
    };
    expect((await searxngAdapter.fetch(src, context)).items).toHaveLength(1);
    expect(allowPrivate).toBe(true);
    await searxngAdapter.fetch({ ...src, url: 'https://custom.example/metasearch' }, context);
    expect(allowPrivate).toBeUndefined();
    expect(
      await webSearch(config, 'research', (url, _headers, privateAccess) => {
        expect(new URL(url).pathname).toBe('/metasearch/search');
        expect(privateAccess).toBe(true);
        return Promise.resolve(payload);
      }),
    ).toHaveLength(1);
  });
});
