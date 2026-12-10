import {
  MessageFlags,
  type ActionRowBuilder,
  type MessageActionRowComponentBuilder,
  type EmbedBuilder,
} from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_MAP } from '../../src/commands/index.js';
import { clearSearchCache } from '../../src/commands/search.js';
import { handleButton, handleSelect } from '../../src/components/router.js';
import type { AppContext } from '../../src/context.js';
import { KnowledgeBase } from '../../src/intelligence/knowledge.js';
import * as retrieval from '../../src/intelligence/retrieval.js';
import { RateLimiter } from '../../src/security/rateLimit.js';
import { testConfig, testEnv } from '../helpers/env.js';

type View = { embeds: EmbedBuilder[]; components: ActionRowBuilder<MessageActionRowComponentBuilder>[] };
const command = COMMAND_MAP.get('search')!;
const GUILD = '111111111111111111';
const OWNER = '222222222222222222';

function context(search: unknown) {
  return {
    cfg: testConfig({ SEARXNG_URL: 'https://search.example' }),
    settings: { get: () => ({ si: {} }) },
    limiter: new RateLimiter(),
    xearch: { search },
  } as unknown as AppContext;
}

function slash(id: string, query = 'neural interfaces <@555555555555555555>') {
  const data = {
    id,
    guildId: GUILD,
    user: { id: OWNER },
    options: { getString: () => query },
    deferred: false,
    deferReply: vi.fn(async () => {
      data.deferred = true;
      await Promise.resolve();
    }),
    editReply: vi.fn(async (_view: View) => Promise.resolve()),
  };
  return { data, interaction: data as unknown as Parameters<typeof command.execute>[1] };
}

function button(id: string, user = OWNER) {
  const update = vi.fn(async (_view: View) => Promise.resolve());
  const reply = vi.fn(async (_view: View) => Promise.resolve());
  const interaction = { customId: id, update, reply, guildId: GUILD, user: { id: user } };
  return { update, reply, interaction: interaction as unknown as Parameters<typeof handleButton>[1] };
}

function customId(view: View, row: number, buttonIndex: number) {
  const b = view.components[row]!.components[buttonIndex]!.toJSON();
  if (!('custom_id' in b)) throw new Error('Expected a pagination button.');
  return b.custom_id;
}

afterEach(() => {
  clearSearchCache();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('/search', () => {
  it('defers privately, searches all providers together, and keeps each tab’s page', async () => {
    const x = vi.fn().mockResolvedValue(
      Array.from({ length: 6 }, (_, i) => ({
        handle: 'epoch',
        url: `https://x.com/epoch/status/12345678${i}`,
        text: `X result ${i + 1}`,
        publishedAt: Date.UTC(2026, 11, 4),
      })),
    );
    const network = Promise.withResolvers<void>();
    const web = vi.spyOn(retrieval, 'queryWeb').mockImplementation(async ({ provider }) => {
      await network.promise;
      return Array.from({ length: 9 }, (_, i) => ({
        provider: provider === 'searxng' ? 'searxng' : 'wikipedia',
        title: `${provider} result ${i + 1}`,
        url: `https://info.example/${provider}/${i + 1}`,
        snippet: 'Short preview.',
      }));
    });
    const ctx = context(x);
    const { data, interaction } = slash('333333333333333333');
    const responding = command.execute(ctx, interaction, {} as never);
    try {
      await vi.waitFor(() => {
        expect(web).toHaveBeenCalledTimes(2);
        expect(x).toHaveBeenCalledTimes(1);
        expect(data.editReply).not.toHaveBeenCalled();
      });
    } finally {
      network.resolve();
      await responding;
    }
    expect(data.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(web.mock.calls.map(([cfg, query]) => [cfg.provider, query])).toEqual([
      ['wikipedia', 'neural interfaces'],
      ['searxng', 'neural interfaces'],
    ]);
    expect(x).toHaveBeenCalledWith('neural interfaces', expect.objectContaining({ limit: 16 }));

    const first = data.editReply.mock.calls[0]![0];
    expect(first.embeds[0]?.data.footer?.text).toBe('Page 1 of 3 · 9 results');
    const nextId = customId(first, 1, 1);
    const next = button(nextId);
    await handleButton(ctx, next.interaction);
    const pageTwo = next.update.mock.calls[0]![0];
    expect(pageTwo.embeds[0]?.data.description).toContain('wikipedia result 5');

    const switchTab = button(customId(pageTwo, 0, 2));
    await handleButton(ctx, switchTab.interaction);
    const xPage = switchTab.update.mock.calls[0]![0];
    expect(xPage.embeds[0]?.data.title).toBe('X search');
    expect(xPage.embeds[0]?.data.footer?.text).toBe('Page 1 of 2 · 6 results');
    const toWiki = button(customId(xPage, 0, 0));
    await handleButton(ctx, toWiki.interaction);
    expect(toWiki.update.mock.calls[0]?.[0].embeds[0]?.data.footer?.text).toBe('Page 2 of 3 · 9 results');
    expect(web).toHaveBeenCalledTimes(2);
    expect(x).toHaveBeenCalledTimes(1);

    const other = button(customId(xPage, 0, 1), '777777777777777777');
    await handleButton(ctx, other.interaction);
    expect(other.reply.mock.calls[0]?.[0].embeds[0]?.data.description).toContain('Only the person');
    const stale = button(nextId);
    await handleButton(ctx, stale.interaction);
    expect(stale.reply.mock.calls[0]?.[0].embeds[0]?.data.description).toContain('latest search page');
  });

  it('indexes only the selected excerpt and supplies it to later assistant retrieval', async () => {
    const env = testEnv({ SI_WEB_SEARCH: 'none' });
    const knowledge = new KnowledgeBase(env.db);
    const ctx = { ...context(vi.fn().mockResolvedValue([])), ...env, knowledge };
    vi.spyOn(retrieval, 'queryWeb').mockResolvedValue([
      {
        provider: 'wikipedia',
        title: 'Somatosensory prosthetics',
        url: 'https://en.wikipedia.org/wiki/Prosthesis',
        snippet: 'Somatosensory prosthetics relay touch information to the nervous system.',
      },
      {
        provider: 'wikipedia',
        title: 'Unselected result',
        url: 'https://en.wikipedia.org/wiki/Sensory_system',
        snippet: 'This result was never selected.',
      },
    ]);
    try {
      const { data, interaction } = slash('888888888888888888', 'unique private query terms');
      await command.execute(ctx, interaction, {} as never);
      expect(knowledge.count(GUILD)).toBe(0);
      const view = data.editReply.mock.calls[0]![0];
      const menu = customId(view, 1, 0);
      const select = (user = OWNER, index = '0') => {
        const reply = vi.fn(async (_view: View) => Promise.resolve());
        const interaction = { customId: menu, reply, guildId: GUILD, user: { id: user }, values: [index] };
        return { reply, interaction: interaction as unknown as Parameters<typeof handleSelect>[1] };
      };
      const other = select('777777777777777777');
      await handleSelect(ctx, other.interaction);
      expect(other.reply.mock.calls[0]?.[0].embeds[0]?.data.description).toContain('Only the person');
      expect(knowledge.count(GUILD)).toBe(0);

      const chosen = select();
      await handleSelect(ctx, chosen.interaction);
      expect(chosen.reply.mock.calls[0]?.[0].embeds[0]?.data.title).toBe('Saved to server knowledge');
      expect(knowledge.count(GUILD)).toBe(1);
      await handleSelect(ctx, select().interaction);
      expect(knowledge.count(GUILD)).toBe(1);
      expect(knowledge.search(GUILD, 'unique private query terms')).toEqual([]);
      expect(knowledge.search(GUILD, 'unselected result')).toEqual([]);
      expect(knowledge.search('other guild', 'prosthetics')).toEqual([]);

      const input = {
        guildId: GUILD,
        userId: OWNER,
        question: 'How do somatosensory prosthetics work?',
        mode: 'ask',
      };
      const answerCtx = {
        ...ctx,
        client: {},
        research: { search: () => [] },
      } as unknown as Parameters<typeof retrieval.gather>[0];
      const result = await retrieval.gather(answerCtx, input);
      expect(result.sources).toMatchObject([
        { tag: 'KB-1', url: 'https://en.wikipedia.org/wiki/Prosthesis', kind: 'knowledge' },
      ]);
      expect(result.blocks[0]?.text).toContain('relay touch information');
      expect(knowledge.get(GUILD, 1)?.addedBy).toBe(OWNER);
      knowledge.remove(GUILD, 1);
      expect((await retrieval.gather(answerCtx, input)).sources).toEqual([]);
    } finally {
      env.db.close();
    }
  });

  it('shows provider failures separately and expires private controls', async () => {
    // Real time still advances so the executor's retry backoff can run.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(retrieval, 'queryWeb').mockImplementation(async ({ provider }) => {
      if (provider === 'searxng') return Promise.reject(new Error('upstream error'));
      return [
        {
          provider: 'wikipedia',
          title: 'Wikipedia hit',
          url: 'https://en.wikipedia.org/wiki/Search',
          snippet: '',
        },
      ];
    });
    const ctx = context(vi.fn().mockResolvedValue([]));
    const { data, interaction } = slash('444444444444444444');
    await command.execute(ctx, interaction, {} as never);
    const start = data.editReply.mock.calls[0]![0];
    expect(start.embeds[0]?.data.description).toContain('Wikipedia hit');
    const searx = button(customId(start, 0, 1));
    await handleButton(ctx, searx.interaction);
    const failed = searx.update.mock.calls[0]![0];
    expect(failed.embeds[0]?.data.description).toContain('SearXNG could not return results');
    vi.advanceTimersByTime(15 * 60_000);
    const expired = button(customId(failed, 0, 0));
    await handleButton(ctx, expired.interaction);
    expect(expired.reply.mock.calls[0]?.[0].embeds[0]?.data.description).toContain('expired');
  });
});

describe('/search research mode', () => {
  it('plans a complex query, shows progress, answers with cited sources, and offers plan and deeper research', async () => {
    const plan = {
      intent: 'comparison',
      summary: 'Compare NixOS and Bazzite for local LLMs.',
      entities: [
        { name: 'NixOS', kind: 'Linux distribution', aliases: [] },
        { name: 'Bazzite', kind: 'Linux distribution', aliases: [] },
      ],
      criteria: ['local LLMs'],
      constraints: [],
      freshness: 'any',
      answerShape: 'comparison',
      queries: [
        {
          q: 'NixOS CUDA local LLM',
          purpose: 'Docs',
          providers: ['web', 'wikipedia'],
          entities: ['NixOS'],
          priority: 1,
        },
        {
          q: 'Bazzite CUDA local LLM',
          purpose: 'Docs',
          providers: ['web'],
          entities: ['Bazzite'],
          priority: 1,
        },
      ],
    };
    vi.spyOn(retrieval, 'queryWeb').mockImplementation(async ({ provider }, q) => {
      await Promise.resolve();
      if (provider === 'wikipedia')
        return [
          {
            provider: 'wikipedia',
            title: 'DigitalOcean',
            url: 'https://en.wikipedia.org/wiki/DigitalOcean',
            snippet: 'Cloud hosting.',
          },
        ];
      const name = q.split(' ')[0]!;
      return [
        {
          provider: 'searxng',
          title: `${name} CUDA guide`,
          url: `https://${name.toLowerCase()}.example/docs/cuda`,
          snippet: `${name} supports CUDA for local LLM inference.`,
        },
      ];
    });
    const complete = vi.fn(
      async (_purpose: string, _g: string, _u: string, req: { system: string; schema?: unknown }) => {
        await Promise.resolve();
        if (req.schema)
          return {
            parsed: req.system.includes('You plan web research') ? plan : { sufficient: true, gaps: [] },
            text: '',
          };
        return {
          text: '**Local LLMs**\n- NixOS: CUDA documented [S1]\n- Bazzite: CUDA documented [S2]\nInvented [S9].',
        };
      },
    );
    const ctx = {
      ...context(vi.fn().mockResolvedValue([])),
      gateway: { available: true, complete },
      settings: { get: () => ({ si: {} }), siEnabled: () => true },
    } as unknown as AppContext;
    const query = 'compare nixos vs bazzite for local llms, agents and security';
    const { data, interaction } = slash('777777777777777777', query);
    vi.spyOn(Date, 'now').mockImplementation(
      () => 1_800_000_000_000 + data.editReply.mock.calls.length * 2000,
    );
    await command.execute(ctx, interaction, {} as never);
    const calls = data.editReply.mock.calls.map((c) => c[0]);
    const final = calls.at(-1)!;
    expect(calls.slice(0, -1).some((v) => v.embeds[0]?.data.title?.startsWith('Researching'))).toBe(true);
    expect(final.embeds[0]?.data.title).toContain('Research');
    expect(final.embeds[0]?.data.description).toContain('[S1]');
    expect(final.embeds[0]?.data.description).not.toContain('[S9]');
    expect(final.embeds[0]?.data.fields?.[0]?.value).toContain('https://nixos.example/docs/cuda');
    expect(final.embeds[0]?.data.footer?.text).toMatch(/2 searches .*smart mode/);
    const labels = final.components[0]!.components.map((c) => (c.toJSON() as { label?: string }).label);
    expect(labels).toEqual(['Answer', 'Sources · 2', 'Search plan', 'Research deeper']);
    // The Wikipedia tab no longer leads with an unrelated result.
    const wikiTab = final.components[1]!.components[0]!.toJSON() as { label?: string };
    expect(wikiTab.label).toBe('Wikipedia · 0');
    vi.restoreAllMocks();
    const planBtn = button(customId(final, 0, 2));
    await handleButton(ctx, planBtn.interaction);
    const planView = planBtn.update.mock.calls[0]![0];
    expect(planView.embeds[0]?.data.description).toContain('NixOS CUDA local LLM');
    expect(planView.embeds[0]?.data.description).toContain('model-planned');
    const sources = button(customId(planView, 0, 1));
    await handleButton(ctx, sources.interaction);
    expect(sources.update.mock.calls[0]![0].embeds[0]?.data.description).toContain('**[S1]**');
  });

  it('rejects unsafe result URLs from providers', async () => {
    vi.spyOn(retrieval, 'queryWeb').mockResolvedValue([
      { provider: 'wikipedia', title: 'bad', url: 'javascript:alert(1)', snippet: 'x' },
      { provider: 'wikipedia', title: 'insecure', url: 'http://plain.example/a', snippet: 'x' },
      { provider: 'wikipedia', title: 'local', url: 'https://127.0.0.1/admin', snippet: 'x' },
      {
        provider: 'wikipedia',
        title: 'good',
        url: 'https://en.wikipedia.org/wiki/Neural',
        snippet: 'neural interfaces',
      },
    ]);
    const { data, interaction } = slash('888888888888888888', 'neural interfaces');
    await command.execute(context(vi.fn().mockResolvedValue([])), interaction, {} as never);
    const view = data.editReply.mock.calls.at(-1)![0];
    expect(view.embeds[0]?.data.description).toContain('good');
    for (const bad of ['javascript:', 'http://plain', '127.0.0.1'])
      expect(view.embeds[0]?.data.description).not.toContain(bad);
  });
});

describe('/search result text', () => {
  it('never lets a result title or snippet form a masked link', async () => {
    vi.spyOn(retrieval, 'queryWeb').mockResolvedValue([
      {
        provider: 'wikipedia',
        title: 'Neural [click me](https://evil.example) \\] interfaces',
        url: 'https://en.wikipedia.org/wiki/Neural',
        snippet: 'see [here](https://evil.example/x)',
      },
    ]);
    const { data, interaction } = slash('999999999999999999', 'neural interfaces');
    await command.execute(context(vi.fn().mockResolvedValue([])), interaction, {} as never);
    const text = data.editReply.mock.calls.at(-1)![0].embeds[0]?.data.description ?? '';
    expect(text).not.toMatch(/\[click me\]\(|\[here\]\(/);
    expect(text).toContain('(click me)');
  });
});
