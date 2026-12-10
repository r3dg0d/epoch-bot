import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  InteractionContextType,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  escapeMarkdown,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { CID, intArg, type ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { queryWeb, searchHttp, searchTerms } from '../intelligence/retrieval.js';
import { splitMessage } from '../intelligence/split.js';
import { robotsAllows } from '../research/sources/web.js';
import { research, schemaLlm, type ResearchResult } from '../search/research.js';
import type { RawHit, Stage } from '../search/types.js';
import { safeFetch, validateUrl } from '../security/net.js';
import { absTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';

/**
 * /search — an evidence-grounded research assistant. Simple lookups search Wikipedia, the web
 * (SearXNG/Brave) and X directly. Complex requests are planned by a model into targeted subqueries,
 * searched in parallel, filtered for relevance, read, and synthesised into a cited answer. The
 * provider tabs from the original /search stay available for browsing the underlying results.
 */
const PROVIDERS = ['wikipedia', 'searxng', 'x'] as const;
type Provider = (typeof PROVIDERS)[number];
type View = 'answer' | 'sources' | 'plan' | Provider;
const LABELS: Record<Provider, string> = { wikipedia: 'Wikipedia', searxng: 'SearXNG', x: 'X' };
const PAGE_SIZE = 4;
const SOURCES_PAGE = 6;
const ANSWER_PAGE = 3900;
const MAX_RESULTS = 16;
const SESSION_TTL_MS = 15 * 60_000;
const MAX_SESSIONS = 100;
const MODES = ['quick', 'smart', 'deep'] as const;
type Mode = (typeof MODES)[number];

interface Hit {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: number;
}

type Results = { hits: Hit[]; status: 'ready' | 'unconfigured' | 'unavailable' };

interface Session {
  owner: string;
  guild: string;
  query: string;
  mode: Mode;
  searchedAt: number;
  view: View;
  results: Record<Provider, Results>;
  pages: Record<View, number>;
  research: ResearchResult | null;
  answerPages: string[];
  revision: number;
  updating: boolean;
  timer: NodeJS.Timeout;
}

const sessions = new Map<string, Session>();
const cache = new Map<string, { at: number; result: ResearchResult; results: Record<Provider, Results> }>();

function forget(id: string) {
  const session = sessions.get(id);
  if (session) clearTimeout(session.timer);
  sessions.delete(id);
}

/** Validate result URLs (https only, sane length) and drop duplicates. */
function safeHits(rows: readonly Hit[]): Hit[] {
  const seen = new Set<string>();
  const out: Hit[] = [];
  for (const hit of rows) {
    try {
      const url = validateUrl(hit.url, { allowHttp: false });
      if (url.href.length > 450 || seen.has(url.href)) continue;
      seen.add(url.href);
      out.push({ ...hit, url: url.href });
    } catch {
      continue;
    }
  }
  return out;
}

function display(text: string, max: number): string {
  // Result text must never form a masked link: square brackets become parentheses, then Discord
  // markdown (backslashes included) is escaped.
  const plain = sanitizeInline(text.replace(/\s+/g, ' ').trim()).replace(/\[/g, '(').replace(/\]/g, ')');
  const escaped = escapeMarkdown(plain);
  return truncate(escaped, max).replace(/\\+…$/, '…');
}

const fmtMs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function viewTabs(id: string, session: Session) {
  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  const r = session.research;
  if (r && (r.answer || r.stats.route === 'research')) {
    const row = new ActionRowBuilder<ButtonBuilder>();
    const views: [View, string][] = [
      ['answer', 'Answer'],
      ['sources', `Sources · ${r.hits.length}`],
      ['plan', 'Search plan'],
    ];
    for (const [v, label] of views)
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(CID.searchView(v, id, session.pages[v], session.revision))
          .setLabel(label)
          .setStyle(session.view === v ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(session.view === v || (v === 'answer' && !r.answer)),
      );
    if (session.mode !== 'deep')
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(CID.searchDeeper(id, session.revision))
          .setLabel('Research deeper')
          .setStyle(ButtonStyle.Success),
      );
    rows.push(row);
  }
  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      PROVIDERS.map((source) => {
        const result = session.results[source];
        const label =
          result.status === 'ready' ? `${LABELS[source]} · ${result.hits.length}` : LABELS[source];
        return new ButtonBuilder()
          .setCustomId(CID.searchView(source, id, session.pages[source], session.revision))
          .setLabel(label)
          .setStyle(source === session.view ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(source === session.view);
      }),
    ),
  );
  return rows;
}

function pager(id: string, session: Session, view: View, page: number, count: number) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CID.searchView(view, id, page - 1, session.revision))
      .setLabel('Previous')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page === 1),
    new ButtonBuilder()
      .setCustomId(CID.searchView(view, id, page + 1, session.revision))
      .setLabel('Next')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page === count),
  );
}

const STAT_PROVIDER = { wikipedia: 'Wikipedia', web: 'Web', x: 'X' } as const;

function statsLine(r: ResearchResult): string {
  const s = r.stats;
  const providers = Object.entries(s.providerCalls)
    .filter(([, n]) => n > 0)
    .map(([p, n]) => `${STAT_PROVIDER[p as keyof typeof STAT_PROVIDER]} ${n}`)
    .join(' · ');
  return `${s.subqueries} search${s.subqueries === 1 ? '' : 'es'}${s.followUps ? ` (${s.followUps} follow-up)` : ''} · ${providers || 'no providers'} · ${s.resultsKept} relevant results${s.pagesRead ? ` · ${s.pagesRead} pages read` : ''} · ${fmtMs(s.ms)}`;
}

function answerView(ctx: AppContext, id: string, session: Session) {
  const r = session.research!;
  const page = Math.min(session.pages.answer, session.answerPages.length);
  const count = session.answerPages.length;
  const e = ok(
    ctx,
    `Research · ${display(session.query, 200)}`,
    session.answerPages[page - 1] ?? 'No answer.',
  );
  if (page === count && r.cited.length)
    e.addFields({
      name: 'Sources',
      value: truncate(
        r.cited
          .map(
            (c) =>
              `[S${c.n}] [${display(c.hit.title, 70)}](<${c.hit.url}>)${c.hit.provider === 'x' ? ' · X' : ''}`,
          )
          .join('\n'),
        1024,
      ),
    });
  e.setFooter({
    text: truncate(
      `${count > 1 ? `Page ${page} of ${count} · ` : ''}${statsLine(r)} · ${session.mode} mode · SI can be wrong: check the sources`,
      2000,
    ),
  });
  const components = viewTabs(id, session);
  if (count > 1) components.push(pager(id, session, 'answer', page, count));
  return { e, components };
}

const TYPE_LABEL: Record<string, string> = {
  official: 'official',
  code: 'code',
  paper: 'paper',
  reference: 'reference',
  news: 'news',
  forum: 'forum',
  social: 'X post',
  web: 'web',
};

function sourcesView(ctx: AppContext, id: string, session: Session) {
  const r = session.research!;
  const count = Math.max(1, Math.ceil(r.hits.length / SOURCES_PAGE));
  const page = Math.min(session.pages.sources, count);
  const citedN = new Map(r.cited.map((c) => [c.hit.url, c.n]));
  const rows = r.hits.slice((page - 1) * SOURCES_PAGE, page * SOURCES_PAGE).map((h) => {
    const tag = citedN.has(h.url) ? `**[S${citedN.get(h.url)}]** ` : '';
    const meta = [
      TYPE_LABEL[h.sourceType] ?? h.sourceType,
      h.publishedAt ? absTime(h.publishedAt) : new URL(h.url).hostname,
    ]
      .filter(Boolean)
      .join(' · ');
    return `${tag}[**${display(h.title, 100)}**](<${h.url}>)\n${meta}${h.evidence ? ' · read' : ''}\n${display(h.snippet, 140)}`;
  });
  const e = ok(
    ctx,
    `Sources · ${display(session.query, 180)}`,
    rows.join('\n\n') ||
      'No relevant results. Irrelevant results were filtered out; try the provider tabs or Research deeper.',
  );
  e.setFooter({
    text: `Page ${page} of ${count} · ${r.hits.length} relevant · ${r.stats.resultsDropped} filtered out as irrelevant or duplicate`,
  });
  const components = viewTabs(id, session);
  if (count > 1) components.push(pager(id, session, 'sources', page, count));
  return { e, components };
}

function planView(ctx: AppContext, id: string, session: Session) {
  const r = session.research!;
  const p = r.plan;
  const status = new Map<string, string>();
  for (const o of r.outcomes) {
    const mark = o.status === 'ok' ? `${o.count}` : o.status;
    status.set(
      o.queryId,
      [status.get(o.queryId), `${STAT_PROVIDER[o.provider]} ${mark}`].filter(Boolean).join(', '),
    );
  }
  const lines = p.queries.map(
    (q) =>
      `${q.round ? '↳ ' : ''}**${display(q.q, 120)}**\n${display(q.purpose, 100)} · ${status.get(q.id) ?? 'not run'}`,
  );
  const head = [
    `**Understood as:** ${display(p.summary, 300)}`,
    `**Intent:** ${p.intent} · **Plan:** ${p.source === 'llm' ? 'model-planned' : 'heuristic'} · **Answer:** ${p.answerShape}`,
    p.entities.length
      ? `**Subjects:** ${p.entities.map((e) => `${display(e.name, 60)}${e.relation ? ` (${display(e.relation, 120)})` : ''}`).join('; ')}`
      : '',
    p.criteria.length ? `**Criteria:** ${p.criteria.map((c) => display(c, 60)).join(', ')}` : '',
  ].filter(Boolean);
  const e = ok(ctx, 'Search plan', truncate([...head, '', ...lines].join('\n'), 4000));
  e.setFooter({ text: statsLine(r) });
  return { e, components: viewTabs(id, session) };
}

function providerView(ctx: AppContext, id: string, session: Session, provider: Provider) {
  const page = session.pages[provider];
  const { hits, status } = session.results[provider];
  const count = Math.max(1, Math.ceil(hits.length / PAGE_SIZE));
  const rows = hits.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const entries = rows.map((hit) => {
    const link = `[**${display(hit.title, 110)}**](<${hit.url}>)`;
    const meta = hit.publishedAt ? absTime(hit.publishedAt) : display(new URL(hit.url).hostname, 75);
    const snippet = display(hit.snippet, 165);
    return [link, meta, snippet].filter(Boolean).join('\n');
  });
  const message =
    status === 'unconfigured'
      ? `${LABELS[provider]} is not configured on this bot.`
      : status === 'unavailable'
        ? `${LABELS[provider]} could not return results. You can still browse the other sources.`
        : 'No results found for this query.';
  const e = ok(
    ctx,
    `${LABELS[provider]} search`,
    [`**${display(session.query, 180)}**`, entries.join('\n\n') || message].join('\n\n'),
  );
  if (hits.length) e.setFooter({ text: `Page ${page} of ${count} · ${hits.length} results` });
  const components = viewTabs(id, session);
  if (count > 1) components.push(pager(id, session, provider, page, count));
  const saveOptions = rows.flatMap((hit, index) =>
    hit.snippet.trim()
      ? [
          {
            label: truncate(
              `${(page - 1) * PAGE_SIZE + index + 1}. ${hit.title.replace(/\s+/g, ' ').trim()}`,
              100,
            ),
            description: truncate(hit.snippet.replace(/\s+/g, ' ').trim(), 100),
            value: String(index),
          },
        ]
      : [],
  );
  if (saveOptions.length) {
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(CID.searchSave(id, session.revision))
          .setPlaceholder('Save a result to server knowledge')
          .addOptions(saveOptions),
      ),
    );
  }
  return { e, components };
}

function pageView(ctx: AppContext, id: string, session: Session) {
  if (session.view === 'answer' && session.research?.answer) return answerView(ctx, id, session);
  if (session.view === 'sources' && session.research) return sourcesView(ctx, id, session);
  if (session.view === 'plan' && session.research) return planView(ctx, id, session);
  const provider = (PROVIDERS as readonly string[]).includes(session.view)
    ? (session.view as Provider)
    : 'wikipedia';
  return providerView(ctx, id, session, provider);
}

const STAGES: Record<Stage, string> = {
  understanding: 'Understanding your request',
  planning: 'Planning targeted searches',
  searching: 'Searching',
  evaluating: 'Evaluating results',
  reading: 'Reading the most relevant pages',
  'following-up': 'Following up on gaps',
  synthesizing: 'Synthesizing findings',
};

/** Robots-respecting, SSRF-safe page fetch for evidence (HTML or plain text only). */
function pageFetcher(ctx: AppContext) {
  const ua = ctx.cfg.http.userAgent;
  const robots = new Map<string, string | null>();
  return async (raw: string): Promise<string | null> => {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (!robots.has(url.origin)) {
      const r = await safeFetch(`${url.origin}/robots.txt`, {
        timeoutMs: 5000,
        maxBytes: 200_000,
        userAgent: ua,
      }).catch(() => null);
      robots.set(url.origin, r?.status === 200 ? r.body : null);
    }
    const rules = robots.get(url.origin);
    if (rules && !robotsAllows(rules, url.pathname + url.search)) return null;
    const res = await safeFetch(url.toString(), {
      headers: { accept: 'text/html,text/plain;q=0.9' },
      timeoutMs: 8000,
      maxBytes: 2_000_000,
      userAgent: ua,
    });
    const type = String(res.headers['content-type'] ?? '');
    if (res.status !== 200 || !/html|text\/plain/.test(type)) return null;
    return res.body;
  };
}

function providerFns(ctx: AppContext, limitOverride?: number) {
  const http = searchHttp(ctx.cfg.http.userAgent);
  const web = ctx.cfg.si.webSearch;
  const fns: Parameters<typeof research>[2]['providers'] = {
    // Wikipedia matches every word, so it gets the request without filler words.
    wikipedia: (q, n) =>
      queryWeb({ provider: 'wikipedia', results: limitOverride ?? n }, searchTerms(q) || q, http).then(
        safeHits,
      ),
  };
  if (web.searxngUrl || (web.provider === 'brave' && web.braveApiKey))
    fns.web = (q, n) =>
      queryWeb(
        web.searxngUrl
          ? { ...web, provider: 'searxng', results: limitOverride ?? n }
          : { ...web, results: Math.min(8, n) },
        q,
        http,
      ).then(safeHits);
  if (ctx.xearch)
    fns.x = (q, n) =>
      ctx.xearch!.search(q, { limit: limitOverride ?? n, timeoutMs: 12_000 }).then((posts) =>
        safeHits(
          posts.map((post) => ({
            title: `@${post.handle}`,
            url: post.url,
            snippet: post.text,
            publishedAt: post.publishedAt,
          })),
        ),
      );
  return fns;
}

function modelDeps(ctx: AppContext, i: { guildId: string; user: { id: string } }) {
  if (!ctx.gateway?.available || ctx.settings.siEnabled?.(i.guildId) === false) return {};
  const llm = schemaLlm(async (req) => {
    const res = await ctx.gateway.complete(
      'assistant',
      i.guildId,
      i.user.id,
      {
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
        maxTokens: req.maxTokens,
        schema: req.schema,
        effort: 'low',
        reasoning: 'off',
      },
      { cache: true, requireZeroCost: true },
    );
    return res.parsed;
  });
  const write = async (system: string, prompt: string, maxTokens: number) => {
    const res = await ctx.gateway.complete(
      'assistant',
      i.guildId,
      i.user.id,
      { system, messages: [{ role: 'user', content: prompt }], maxTokens, effort: 'medium' },
      { requireZeroCost: true },
    );
    return res.text;
  };
  return { llm, write };
}

/** Group results for the provider tabs: relevance-filtered for researched queries, provider order otherwise. */
function tabResults(r: ResearchResult, fns: ReturnType<typeof providerFns>, raw: Map<string, RawHit[]>) {
  const status = (p: 'wikipedia' | 'web' | 'x'): Results['status'] => {
    if (!fns[p]) return 'unconfigured';
    const runs = r.outcomes.filter((o) => o.provider === p);
    return runs.length && runs.every((o) => o.status === 'error' || o.status === 'timeout')
      ? 'unavailable'
      : 'ready';
  };
  const pick = (p: 'wikipedia' | 'web' | 'x'): Hit[] =>
    r.stats.route === 'research'
      ? r.hits
          .filter((h) => h.provider === p)
          .map(({ title, url, snippet, publishedAt }) => ({
            title,
            url,
            snippet,
            ...(publishedAt ? { publishedAt } : {}),
          }))
      : safeHits(raw.get(p) ?? []);
  return {
    wikipedia: { hits: pick('wikipedia').slice(0, MAX_RESULTS * 2), status: status('wikipedia') },
    searxng: { hits: pick('web').slice(0, MAX_RESULTS * 2), status: status('web') },
    x: { hits: pick('x').slice(0, MAX_RESULTS * 2), status: status('x') },
  } satisfies Record<Provider, Results>;
}

async function runSearch(
  ctx: AppContext,
  i: { guildId: string; user: { id: string }; editReply: ChatInputCommandInteraction['editReply'] },
  query: string,
  mode: Mode,
) {
  const key = `${i.guildId}|${mode}|${query.toLowerCase()}`;
  const ttl = ctx.cfg.si.search.cacheMinutes * 60_000;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit;
  const fns = providerFns(ctx);
  // Keep raw provider order for direct searches (the tabs browse what each provider returned).
  const raw = new Map<string, RawHit[]>();
  const tracked = Object.fromEntries(
    Object.entries(fns).map(([p, fn]) => [
      p,
      async (q: string, n: number) => {
        const rows = await fn(q, n);
        raw.set(p, [...(raw.get(p) ?? []), ...rows]);
        return rows;
      },
    ]),
  ) as typeof fns;
  let lastEdit = 0;
  const done: string[] = [];
  let current = '';
  let researching = false;
  const onProgress = (p: { stage: Stage; detail?: string }) => {
    // Direct lookups are fast: only planned research shows progress.
    if (p.stage === 'planning') researching = true;
    const label = STAGES[p.stage];
    if (label !== current) {
      if (current) done.push(current);
      current = label;
    }
    const nowMs = Date.now();
    if (!researching || nowMs - lastEdit < 1500) return;
    lastEdit = nowMs;
    const lines = [
      ...done.map((d) => `✓ ${d}`),
      `◌ ${current}${p.detail ? ` · ${display(p.detail, 140)}` : ''}…`,
    ];
    void i
      .editReply({
        embeds: [ok(ctx, `Researching · ${display(query, 200)}`, lines.join('\n'))],
        components: [],
        allowedMentions: { parse: [] },
      })
      .catch(() => undefined);
  };
  const s = ctx.cfg.si.search;
  const result = await research(
    query,
    mode,
    { providers: tracked, ...modelDeps(ctx, i), fetchPage: pageFetcher(ctx), onProgress },
    { ...s },
  );
  const entry = { at: Date.now(), result, results: tabResults(result, fns, raw) };
  // Results with provider failures are not cached, so a retry can do better.
  if (ttl > 0 && !result.stats.providerFailures) {
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    cache.set(key, entry);
  }
  return entry;
}

function newSession(
  i: { id: string; guildId: string; user: { id: string } },
  query: string,
  mode: Mode,
  entry: Awaited<ReturnType<typeof runSearch>>,
): Session {
  const { result, results } = entry;
  const answerPages = result.answer ? splitMessage(result.answer, ANSWER_PAGE) : [];
  const firstProvider =
    PROVIDERS.find((provider) => results[provider].hits.length > 0) ??
    PROVIDERS.find((provider) => results[provider].status === 'ready') ??
    'wikipedia';
  const { id } = i;
  return {
    owner: i.user.id,
    guild: i.guildId,
    query,
    mode,
    searchedAt: Date.now(),
    view: result.answer ? 'answer' : result.stats.route === 'research' ? 'sources' : firstProvider,
    results,
    pages: { answer: 1, sources: 1, plan: 1, wikipedia: 1, searxng: 1, x: 1 },
    research: result,
    answerPages,
    revision: 0,
    updating: false,
    timer: setTimeout(() => forget(id), SESSION_TTL_MS).unref(),
  };
}

/** Rate limits: quick searches per minute; planned research per member, per server, and deep per member. */
function allowed(ctx: AppContext, guildId: string, userId: string, mode: Mode): string | null {
  if (!ctx.limiter.hit(`search:${guildId}:${userId}`, 5, 60_000).ok)
    return 'Wait a moment before searching again.';
  if (mode === 'quick') return null;
  const s = ctx.cfg.si.search;
  if (!ctx.limiter.hit(`search-research:${guildId}:${userId}`, s.perUserPerHour, 3_600_000).ok)
    return 'You have reached the hourly limit for research searches. Quick mode still works.';
  if (
    mode === 'deep' &&
    !ctx.limiter.hit(`search-deep:${guildId}:${userId}`, s.deepPerUserPerHour, 3_600_000).ok
  )
    return 'You have reached the hourly limit for deep research. Smart and quick modes still work.';
  if (!ctx.limiter.hit(`search-guild:${guildId}`, s.guildPerHour, 3_600_000).ok)
    return 'This server has reached its hourly research limit. Quick mode still works.';
  return null;
}

export const searchCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('search')
    .setDescription('Research a question: plans searches, reads sources and answers with citations')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) =>
      o
        .setName('query')
        .setDescription('A question, topic or comparison to research')
        .setRequired(true)
        .setMaxLength(400),
    )
    .addStringOption((o) =>
      o
        .setName('mode')
        .setDescription('Smart (default) decides how deep to go')
        .addChoices(
          { name: 'Smart: plan complex questions automatically', value: 'smart' },
          { name: 'Quick: raw results, no model', value: 'quick' },
          { name: 'Deep: more searches, pages read and follow-ups', value: 'deep' },
        ),
    )
    .toJSON(),
  async execute(ctx, i) {
    if (ctx.settings.get(i.guildId).si.webSearch === false)
      return replyError(ctx, i, 'Web search is disabled on this server.');
    const query = i.options
      .getString('query', true)
      .replace(/<[@#][!&]?\d+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!query) return replyError(ctx, i, 'Enter a topic or some keywords.');
    const modeOpt = i.options.getString('mode');
    const mode: Mode = MODES.find((m) => m === modeOpt) ?? 'smart';
    const blocked = allowed(ctx, i.guildId, i.user.id, mode);
    if (blocked) return replyError(ctx, i, blocked);
    await defer(i);
    const entry = await runSearch(ctx, i, query, mode);
    const session = newSession(i, query, mode, entry);
    if (sessions.size >= MAX_SESSIONS) forget(sessions.keys().next().value!);
    sessions.set(i.id, session);
    try {
      audit(ctx, i.guildId, i.user.id, 'search.run', {
        mode,
        route: entry.result.stats.route,
        subqueries: entry.result.stats.subqueries,
        ms: entry.result.stats.ms,
      });
    } catch {
      // The audit trail is best-effort; never fail a search over it.
    }
    try {
      const { e, components } = pageView(ctx, i.id, session);
      return await reply(i, e, { components });
    } catch (err) {
      forget(i.id);
      throw err;
    }
  },
};

function currentSearch(
  i: ButtonInteraction<'cached'> | StringSelectMenuInteraction<'cached'>,
  id: string,
  revision: number | null,
): Session | string {
  const session = sessions.get(id);
  if (!session) return 'This search has expired. Run /search again.';
  if (session.owner !== i.user.id || session.guild !== i.guildId)
    return 'Only the person who ran this search can use its controls.';
  if (session.updating || revision !== session.revision) return 'Use the controls on the latest search page.';
  return session;
}

const VIEWS: readonly View[] = ['answer', 'sources', 'plan', ...PROVIDERS];

function pageCount(session: Session, view: View): number {
  if (view === 'answer') return Math.max(1, session.answerPages.length);
  if (view === 'sources') return Math.max(1, Math.ceil((session.research?.hits.length ?? 0) / SOURCES_PAGE));
  if (view === 'plan') return 1;
  return Math.max(1, Math.ceil(session.results[view].hits.length / PAGE_SIZE));
}

export async function handleSearchButton(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  if (p.action === 'deeper') return handleDeeper(ctx, i, p);
  const view = VIEWS.find((candidate) => candidate === p.action);
  const id = p.args[0] ?? '';
  const session = currentSearch(i, id, intArg(p, 2));
  if (typeof session === 'string') return replyError(ctx, i, session);
  const page = intArg(p, 1);
  if (!view || !page || page > pageCount(session, view))
    return replyError(ctx, i, 'That search page is unavailable.');
  if ((view === 'answer' || view === 'sources' || view === 'plan') && !session.research)
    return replyError(ctx, i, 'That search page is unavailable.');
  const next: Session = {
    ...session,
    view,
    revision: session.revision + 1,
    pages: { ...session.pages, [view]: page },
  };
  const { e, components } = pageView(ctx, id, next);
  session.updating = true;
  try {
    const updated = await i.update({ embeds: [e], components, allowedMentions: { parse: [] } });
    session.view = view;
    session.pages[view] = page;
    session.revision = next.revision;
    return updated;
  } finally {
    session.updating = false;
  }
}

/** "Research deeper": rerun the same query in deep mode and replace the view in place. */
async function handleDeeper(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  const id = p.args[0] ?? '';
  const session = currentSearch(i, id, intArg(p, 1));
  if (typeof session === 'string') return replyError(ctx, i, session);
  const blocked = allowed(ctx, i.guildId, i.user.id, 'deep');
  if (blocked) return replyError(ctx, i, blocked);
  session.updating = true;
  try {
    await i.deferUpdate();
    const entry = await runSearch(ctx, i, session.query, 'deep');
    const fresh = newSession({ id, guildId: i.guildId, user: i.user }, session.query, 'deep', entry);
    clearTimeout(fresh.timer);
    Object.assign(session, {
      ...fresh,
      timer: session.timer,
      revision: session.revision + 1,
      updating: true,
    });
    const { e, components } = pageView(ctx, id, session);
    return await i.editReply({ embeds: [e], components, allowedMentions: { parse: [] } });
  } finally {
    session.updating = false;
  }
}

export async function handleSearchSave(
  ctx: AppContext,
  i: StringSelectMenuInteraction<'cached'>,
  p: ParsedId,
) {
  const session = currentSearch(i, p.args[0] ?? '', intArg(p, 1));
  if (typeof session === 'string') return replyError(ctx, i, session);
  const choice = i.values[0] ?? '';
  const index = /^\d$/.test(choice) ? Number(choice) : PAGE_SIZE;
  const provider = (PROVIDERS as readonly string[]).includes(session.view)
    ? (session.view as Provider)
    : null;
  if (!provider) return replyError(ctx, i, 'Open a provider tab to save a result.');
  const page = session.pages[provider];
  const hit = index < PAGE_SIZE ? session.results[provider].hits[(page - 1) * PAGE_SIZE + index] : undefined;
  if (!hit?.snippet.trim()) return replyError(ctx, i, 'That result has no preview to save.');

  const savedOn = new Date(session.searchedAt).toISOString().slice(0, 10);
  const source = hit.publishedAt
    ? `X post published ${new Date(hit.publishedAt).toISOString().slice(0, 10)}. Retrieved ${savedOn}.`
    : `Saved ${LABELS[provider]} search excerpt. Retrieved ${savedOn}.`;
  const title = provider === 'x' ? `${hit.title} on X · ${truncate(hit.snippet, 125)}` : hit.title;
  let saved;
  try {
    saved = ctx.db.tx(() => {
      const doc = ctx.knowledge.add(
        i.guildId,
        { title, url: hit.url, text: `${source}\n\n${hit.snippet}`, addedBy: i.user.id },
        Date.now(),
      );
      audit(ctx, i.guildId, i.user.id, 'knowledge.add', { id: doc.id, source: provider, url: doc.url });
      return doc;
    });
  } catch (err) {
    return replyError(ctx, i, (err as Error).message);
  }
  return reply(
    i,
    ok(
      ctx,
      'Saved to server knowledge',
      `[KB-${saved.id}] ${display(saved.title, 180)}\n<${hit.url}>\nEPOCH can cite this excerpt in future answers.`,
    ),
  );
}

/** Test hook: forget cached research between tests. */
export function clearSearchCache() {
  cache.clear();
}
