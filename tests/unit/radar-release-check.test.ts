import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type Database } from '../../src/database/db.js';
import type { XPost } from '../../src/integrations/xearch.js';
import { KnownModels, readCheck } from '../../src/radar/known.js';
import { nameRx, ReleaseChecker, type ReleaseCheckDeps } from '../../src/radar/releaseCheck.js';

const now = Date.UTC(2026, 11, 26);
const sec = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 1000;

describe('release check', () => {
  let db: Database;
  let clock: number;
  let stories: Array<{ title: string; url: string; created_at_i: number }>;
  let changelog: string;
  let http: ReturnType<typeof vi.fn<ReleaseCheckDeps['http']>>;
  const make = (extra: Partial<ReleaseCheckDeps> = {}) =>
    new ReleaseChecker(db, { http, robots: () => Promise.resolve(true), ...extra }, () => clock);
  const post = (handle: string, text: string, publishedAt: number): XPost => ({
    id: '12345',
    handle,
    url: `https://x.com/${handle}/status/12345`,
    text,
    publishedAt,
    links: [],
  });

  beforeEach(() => {
    db = openDatabase(':memory:');
    clock = now;
    stories = [];
    changelog = '';
    http = vi.fn<ReleaseCheckDeps['http']>((url) =>
      Promise.resolve({
        status: 200,
        body: url.includes('algolia') ? JSON.stringify({ hits: stories }) : changelog,
      }),
    );
  });

  it('matches names however they are written, but not other versions or variants', () => {
    for (const s of ['GPT-6.3 Astra', 'gpt-6-3-astra', 'GPT 6.3-Astra is out.'])
      expect(nameRx('gpt-6.3-astra').test(s), s).toBe(true);
    expect(nameRx('gpt-6').test('GPT-6.3 Astra')).toBe(false);
    expect(nameRx('gpt-6.3', true).test('use `gpt-6.3-astra`')).toBe(false);
    expect(nameRx('gpt-6.3', true).test('We released gpt-6.3.')).toBe(true);
    expect(nameRx('opus-5').test('claude-opus-5')).toBe(false);
  });

  it('finds the lab’s dated announcement and remembers it', async () => {
    stories = [
      { title: 'GPT-7 Comet debuts', url: 'https://www.axios.com/a', created_at_i: sec(2026, 9, 2) },
      { title: 'GPT-7 Comet', url: 'https://openai.com/index/gpt-7-comet/', created_at_i: sec(2026, 9, 3) },
    ];
    const checker = make();
    const r = await checker.check('GPT-7-Comet');
    expect(r).toMatchObject({
      verdict: 'released',
      releasedAt: Date.UTC(2026, 8, 3),
      url: 'https://openai.com/index/gpt-7-comet/',
    });
    expect(readCheck(db, 'gpt-7-comet')).toEqual(r);
    expect(checker.due('gpt-7-comet')).toBe(false);
    expect(KnownModels.load(db).releasedReason('gpt-7-comet', now)).toMatch(/already released/);
  });

  it('does not mistake news, rumours, shared chats or look-alike domains for a release', async () => {
    stories = [
      'https://www.testingcatalog.com/leak',
      'https://chat.openai.com/share/1',
      'https://notopenai.com/x',
      'https://x.com/someone/status/1',
      'not a url',
    ].map((url) => ({ title: 'GPT-7 Nova leaked', url, created_at_i: sec(2026, 12, 20) }));
    expect(await make().check('gpt-7-nova')).toMatchObject({
      verdict: 'none',
      firstPublic: Date.UTC(2026, 11, 20),
      checked: ['Hacker News', 'OpenAI changelog'],
    });
  });

  it('reads the lab’s changelog, also for names whose version comes last', async () => {
    changelog = '* **Gemini Live 1 (`gemini-live-1`) generally available**';
    expect(await make().check('gemini-live-1')).toMatchObject({
      verdict: 'released',
      source: 'Gemini API changelog',
    });
  });

  it('uses X for the age of a leak and for official posts, ignoring unrelated uses of a word', async () => {
    const x = vi.fn<NonNullable<ReleaseCheckDeps['x']>>(() =>
      Promise.resolve([
        post('chef', 'Best onigiri in town', Date.UTC(2020, 0, 1)),
        post('leaker', 'New Claude codename: onigiri', Date.UTC(2026, 9, 15)),
      ]),
    );
    expect(await make({ x }).check('onigiri')).toMatchObject({
      verdict: 'none',
      firstPublic: Date.UTC(2026, 9, 15),
      checked: ['X'],
    });
    x.mockResolvedValue([post('openai', 'Introducing GPT-7 Nova', Date.UTC(2026, 11, 1))]);
    expect(await make({ x }).check('gpt-7-nova')).toMatchObject({ verdict: 'released', source: '@openai' });
  });

  it('uses free web search but never metered Brave', async () => {
    const wiki = { provider: 'wikipedia', results: 4 } as const;
    http.mockImplementation((url) =>
      Promise.resolve({
        status: 200,
        body: url.includes('list=search')
          ? JSON.stringify({
              query: { search: [{ title: 'GPT-7', snippet: 'GPT-7 Nova was released on 1 December' }] },
            })
          : '{}',
      }),
    );
    expect(await make({ web: wiki }).check('gpt-7-nova')).toMatchObject({
      verdict: 'released',
      source: 'Wikipedia',
    });
    http.mockClear();
    await make({ web: { provider: 'brave', braveApiKey: 'test', results: 4 } }).check('gpt-7-comet');
    expect(http.mock.calls.some(([u]) => u.includes('brave'))).toBe(false);
  });

  it('says when nothing answered and retries later', async () => {
    http.mockRejectedValue(new Error('offline'));
    const checker = make();
    expect((await checker.check('gpt-7-nova')).verdict).toBe('failed');
    expect(checker.due('gpt-7-nova')).toBe(false);
    clock += 61 * 60_000;
    expect(checker.due('gpt-7-nova')).toBe(true);
  });
});
