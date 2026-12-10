import { describe, expect, it } from 'vitest';
import { htmlToText } from '../../src/intelligence/extract.js';
import { chunkText, ftsQuery, KnowledgeBase } from '../../src/intelligence/knowledge.js';
import {
  citedSources,
  formatChat,
  searchTerms,
  sourcesList,
  webSearch,
} from '../../src/intelligence/retrieval.js';
import { splitMessage } from '../../src/intelligence/split.js';
import { testEnv } from '../helpers/env.js';

describe('splitMessage', () => {
  it('keeps short text whole and splits long text at paragraph boundaries', () => {
    expect(splitMessage('hello', 100)).toEqual(['hello']);
    const paras = Array.from({ length: 10 }, (_, n) => `Paragraph ${n} ${'x'.repeat(300)}.`).join('\n\n');
    const parts = splitMessage(paras, 1000);
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1000);
    expect(parts.join('\n\n').replace(/\s+/g, '')).toBe(paras.replace(/\s+/g, ''));
    expect(parts[1]).toMatch(/^Paragraph/);
  });

  it('closes and reopens a code block that spans pieces', () => {
    const code = '```ts\n' + Array.from({ length: 80 }, (_, n) => `const v${n} = ${n};`).join('\n') + '\n```';
    const parts = splitMessage(code, 500);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(500);
      expect((p.match(/```/g) ?? []).length % 2).toBe(0);
    }
    expect(parts[1]).toMatch(/^```ts\n/);
  });

  it('hard-splits text with no spaces', () => {
    const parts = splitMessage('y'.repeat(2500), 1000);
    expect(parts.map((p) => p.length)).toEqual([996, 996, 508]);
  });
});

describe('retrieval helpers', () => {
  it('builds search terms without filler words or mentions', () => {
    expect(searchTerms('What is the current state of <@123> brain computer interfaces?')).toBe(
      'brain computer interfaces',
    );
  });

  it('formats recent chat oldest first, skipping opted-out members, other bots and old messages', () => {
    const msg = (id: string, author: string, at: number, content: string, bot = false) =>
      ({
        id,
        createdTimestamp: at,
        content,
        embeds: [],
        author: { id: author, username: author, bot },
        member: null,
      }) as never;
    const text = formatChat(
      [
        msg('3', 'BOB', 3000, 'and Synchron?'),
        msg('1', 'ANN', 1000, 'what about Neuralink'),
        msg('2', 'OUT', 2000, 'secret'),
        msg('4', 'OTHERBOT', 3500, 'spam', true),
        msg('5', 'EPOCH', 3600, 'previous answer', true),
        msg('0', 'ANN', 10, 'too old'),
      ],
      { botId: 'EPOCH', excludeUsers: new Set(['OUT']), since: 500, maxChars: 1000 },
    );
    expect(text).toBe('ANN: what about Neuralink\nBOB: and Synchron?\nEPOCH: previous answer');
  });

  it('lists only sources the answer cites, in order', () => {
    const sources = [
      { tag: 'W1', title: 'One', url: 'https://a.example', kind: 'web' as const },
      { tag: 'KB-4', title: 'Paper', url: null, kind: 'knowledge' as const },
      { tag: 'EIN-9', title: 'Record', url: 'https://b.example', kind: 'archive' as const },
    ];
    const cited = citedSources('See [KB-4] and [W1], again [W1], not [W7].', sources);
    expect(cited.map((s) => s.tag)).toEqual(['KB-4', 'W1']);
    expect(sourcesList(cited)).toBe('[KB-4] Paper\n[W1] [One](<https://a.example>)');
  });

  it('reads Wikipedia, Brave and SearXNG results and never throws', async () => {
    const wikiSync = (url: string) => {
      const u = new URL(url);
      if (u.searchParams.get('list') === 'search')
        return {
          status: 200,
          body: JSON.stringify({
            query: { search: [{ title: 'Brain–computer interface', snippet: '<b>BCI</b>' }] },
          }),
        };
      return {
        status: 200,
        body: JSON.stringify({
          query: { pages: { 1: { title: 'Brain–computer interface', extract: 'A BCI is a direct link.' } } },
        }),
      };
    };
    const wiki = (url: string) => Promise.resolve(wikiSync(url));
    const w = await webSearch({ provider: 'wikipedia', results: 3 }, 'bci', wiki);
    expect(w).toEqual([
      {
        provider: 'wikipedia',
        title: 'Brain–computer interface (Wikipedia)',
        url: 'https://en.wikipedia.org/wiki/Brain%E2%80%93computer_interface',
        snippet: 'A BCI is a direct link.',
      },
    ]);
    const seen: Record<string, string>[] = [];
    const brave = await webSearch({ provider: 'brave', braveApiKey: 'k', results: 2 }, 'bci', (_u, h) => {
      seen.push(h ?? {});
      return Promise.resolve({
        status: 200,
        body: JSON.stringify({
          web: {
            results: [
              { title: 'A', url: 'https://a.example', description: 'd' },
              { title: 'B', url: 'http://insecure.example' },
            ],
          },
        }),
      });
    });
    expect(brave).toMatchObject([{ provider: 'brave', url: 'https://a.example' }]);
    expect(seen[0]).toEqual({ 'x-subscription-token': 'k' });
    const searx = await webSearch(
      { provider: 'searxng', searxngUrl: 'https://searx.example', results: 2 },
      'bci',
      () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({ results: [{ title: 'S', url: 'https://s.example', content: 'c' }] }),
        }),
    );
    expect(searx).toMatchObject([{ provider: 'searxng', url: 'https://s.example' }]);
    expect(await webSearch({ provider: 'searxng', results: 2 }, 'bci', wiki)).toEqual(w);
    expect(
      await webSearch({ provider: 'wikipedia', results: 2 }, 'bci', () => Promise.reject(new Error('down'))),
    ).toEqual([]);
    expect(await webSearch({ provider: 'none', results: 2 }, 'bci', wiki)).toEqual([]);
  });

  it('extracts readable text from an article page', () => {
    const page = htmlToText(
      '<html><head><title>Old</title><meta property="og:title" content="BCI &amp; you"></head><body><nav>Menu</nav><article><h1>Heading</h1><p>First para.</p><script>x()</script><p>Second para.</p></article><footer>f</footer></body></html>',
    );
    expect(page.title).toBe('BCI & you');
    expect(page.text).toContain('First para.');
    expect(page.text).not.toMatch(/Menu|x\(\)|footer/);
  });
});

describe('knowledge base', () => {
  it('chunks long text with overlap and builds an OR query', () => {
    const text = Array.from({ length: 40 }, (_, n) => `Sentence number ${n} about cortical implants.`).join(
      ' ',
    );
    const chunks = chunkText(text, 300);
    expect(chunks.length).toBeGreaterThan(4);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(300);
    expect(ftsQuery('What is the state of "neural" implants?')).toBe('"state" OR "neural" OR "implants"');
    expect(ftsQuery('the and')).toBeNull();
  });

  it('adds, searches (one hit per document), lists and removes entries', () => {
    const env = testEnv();
    const kb = new KnowledgeBase(env.db);
    const a = kb.add(
      'G',
      {
        title: 'Synchron Stentrode',
        url: 'https://ex.org/s',
        text: 'The Stentrode is an endovascular brain computer interface. '.repeat(40),
        addedBy: 'U',
      },
      1,
    );
    kb.add(
      'G',
      {
        title: 'Fusion energy',
        url: null,
        text: 'Tokamaks confine plasma with magnetic fields. '.repeat(20),
        addedBy: 'U',
      },
      2,
    );
    kb.add(
      'OTHER',
      { title: 'Stentrode elsewhere', url: null, text: 'endovascular interface '.repeat(30), addedBy: 'X' },
      3,
    );
    expect(a.chunks).toBeGreaterThan(1);
    const hits = kb.search('G', 'endovascular brain interfaces');
    expect(hits.map((h) => h.docId)).toEqual([a.id]);
    expect(kb.search('G', 'plasma')[0]?.title).toBe('Fusion energy');
    expect(kb.addsToday('G', 'U', 10)).toBe(2);
    expect(kb.findByUrl('G', 'https://ex.org/s')?.id).toBe(a.id);
    expect(kb.list('G').map((d) => d.title)).toEqual(['Fusion energy', 'Synchron Stentrode']);
    expect(kb.remove('G', a.id)).toBe(true);
    expect(kb.search('G', 'endovascular')).toEqual([]);
    expect(kb.forget('G', 'U')).toBe(1);
    expect(() => kb.add('G', { title: 't', url: null, text: '   ', addedBy: 'U' }, 4)).toThrow(
      'no readable text',
    );
  });
});
