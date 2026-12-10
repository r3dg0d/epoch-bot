import type { Collection, Message } from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';
import { archiveLookup } from '../community/assistantChannel.js';
import type { AppContext } from '../context.js';
import { xHandle, xStatusId } from '../integrations/xearch.js';
import { stripHtml } from '../research/sources/text.js';
import { searxngSearchUrl } from '../research/sources/web.js';
import { safeFetch } from '../security/net.js';
import { truncate } from '../services/embeds.js';
import type { KnowledgeBase } from './knowledge.js';

/**
 * Retrieval for EPOCH Intelligence. Before answering, EPOCH gathers (each optional and per-server
 * switchable): recent messages in the channel, matching passages from the community knowledge base,
 * public research-archive records, and web search results. Every source gets a tag ([SX1], [KB-2],
 * [EIN-12]); the model is told to cite tags, and EPOCH lists only the sources the answer actually cites,
 * with their real links, so citations cannot be invented. All retrieved text is untrusted data.
 */
export interface Source {
  tag: string;
  title: string;
  url: string | null;
  kind: 'web' | 'x' | 'knowledge' | 'archive';
}

export interface Retrieved {
  blocks: { label: string; text: string }[];
  sources: Source[];
  /** Which kinds of context were used, for the footer. */
  used: ('chat' | 'web' | 'x' | 'knowledge' | 'archive')[];
}

export const EMPTY_RETRIEVAL: Retrieved = { blocks: [], sources: [], used: [] };

const STOP = new Set(
  'a an and are as at be by can could does do explain for from how i in into is it its me of on or please recent summarize tell that the their there these this to what when where which who why will with would you your about between should we us our my think thoughts current currently landscape state latest overview status today recently new news update updates best describe opinion compare comparison versus vs difference differences give know anything much many some any is are was were has have had'.split(
    ' ',
  ),
);

/** Search terms from a question: drop filler words and mentions. */
export function searchTerms(question: string, max = 10): string {
  return question
    .replace(/<[@#&!:a-z0-9_]+>/gi, ' ')
    .replace(/[^\p{L}\p{N}\s.+-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w.toLowerCase()))
    .slice(0, max)
    .join(' ');
}

const WEB_TAGS = { wikipedia: 'WIKI', searxng: 'SX', brave: 'BR' } as const;
type WebProvider = keyof typeof WEB_TAGS;

export interface WebResult {
  provider: WebProvider;
  title: string;
  url: string;
  snippet: string;
}

type Http = (
  url: string,
  headers?: Record<string, string>,
  allowPrivate?: boolean,
) => Promise<{ status: number; body: string }>;

export const searchHttp =
  (userAgent: string): Http =>
  (url, headers, allowPrivate) =>
    safeFetch(url, {
      ...(allowPrivate ? { allowPrivate: true, maxRedirects: 0 } : {}),
      headers: { accept: 'application/json', ...headers },
      timeoutMs: 8000,
      maxBytes: 1_500_000,
      userAgent,
    });

/** Query the configured web provider. Propagates provider failure so search views can distinguish it from no hits. */
export async function queryWeb(
  cfg: AppConfig['si']['webSearch'],
  query: string,
  http: Http,
): Promise<WebResult[]> {
  const q = query.trim();
  if (!q || cfg.provider === 'none') return [];
  const n = cfg.results;
  if (cfg.provider === 'brave' && cfg.braveApiKey) {
    const u = new URL('https://api.search.brave.com/res/v1/web/search');
    u.searchParams.set('q', q);
    u.searchParams.set('count', String(n));
    const r = await http(u.toString(), { 'x-subscription-token': cfg.braveApiKey });
    if (r.status !== 200) throw new Error('Brave Search is unavailable.');
    const j = JSON.parse(r.body) as {
      web?: { results?: { title?: string; url?: string; description?: string }[] };
    };
    return clean(
      (j.web?.results ?? []).map((x) => ({
        title: x.title ?? '',
        url: x.url ?? '',
        snippet: x.description ?? '',
      })),
      n,
      'brave',
    );
  }
  if (cfg.provider === 'searxng' && cfg.searxngUrl) {
    const u = searxngSearchUrl(cfg.searxngUrl);
    u.searchParams.set('q', q);
    u.searchParams.set('format', 'json');
    const r = await http(u.toString(), undefined, cfg.searxngAllowPrivate);
    if (r.status !== 200) throw new Error('SearXNG is unavailable.');
    const j = JSON.parse(r.body) as { results?: { title?: string; url?: string; content?: string }[] };
    return clean(
      (j.results ?? []).map((x) => ({ title: x.title ?? '', url: x.url ?? '', snippet: x.content ?? '' })),
      n,
      'searxng',
    );
  }
  return await wikipedia(q, n, http);
}

/** Assistant retrieval continues when its web provider fails. */
export async function webSearch(
  cfg: AppConfig['si']['webSearch'],
  query: string,
  http: Http,
): Promise<WebResult[]> {
  return queryWeb(cfg, query, http).catch(() => []);
}

/** Wikipedia: search, then fetch plain-text introductions for the top hits. No API key needed. */
async function wikipedia(q: string, n: number, http: Http): Promise<WebResult[]> {
  const api = 'https://en.wikipedia.org/w/api.php';
  const s = new URL(api);
  for (const [k, v] of Object.entries({
    action: 'query',
    list: 'search',
    srsearch: q,
    srlimit: String(n),
    format: 'json',
    utf8: '1',
  }))
    s.searchParams.set(k, v);
  const find = async (query: string) => {
    s.searchParams.set('srsearch', query);
    const r = await http(s.toString());
    if (r.status !== 200) throw new Error('Wikipedia search is unavailable.');
    return (
      (JSON.parse(r.body) as { query?: { search?: { title: string; snippet?: string }[] } }).query?.search ??
      []
    );
  };
  let hits = await find(q);
  // Wikipedia matches every word; when a long query finds nothing, retry with its first three terms.
  const words = q.split(/\s+/);
  if (!hits.length && words.length > 3) hits = await find(words.slice(0, 3).join(' '));
  if (!hits.length) return [];
  const e = new URL(api);
  for (const [k, v] of Object.entries({
    action: 'query',
    prop: 'extracts',
    exintro: '1',
    explaintext: '1',
    exlimit: String(hits.length),
    titles: hits.map((h) => h.title).join('|'),
    format: 'json',
    utf8: '1',
  }))
    e.searchParams.set(k, v);
  const er = await http(e.toString()).catch(() => null);
  const pages =
    er?.status === 200
      ? Object.values(
          (JSON.parse(er.body) as { query?: { pages?: Record<string, { title: string; extract?: string }> } })
            .query?.pages ?? {},
        )
      : [];
  const extract = new Map(pages.map((p) => [p.title, p.extract ?? '']));
  return clean(
    hits.map((h) => ({
      title: `${h.title} (Wikipedia)`,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`,
      snippet: extract.get(h.title) || h.snippet || '',
    })),
    n,
    'wikipedia',
  );
}

function clean(results: Omit<WebResult, 'provider'>[], n: number, provider: WebProvider): WebResult[] {
  return results
    .map((r) => ({
      provider,
      title: stripHtml(r.title).trim(),
      url: r.url,
      snippet: truncate(stripHtml(r.snippet).trim(), 900),
    }))
    .filter((r) => r.title && /^https:\/\//.test(r.url))
    .slice(0, n);
}

/** Recent channel messages, oldest first, as "name: text" lines. Skips opted-out members and other bots. */
export function formatChat(
  messages: Collection<string, Message> | readonly Message[],
  opts: { botId: string; excludeUsers: ReadonlySet<string>; since: number; maxChars: number },
): string {
  const all: Message[] = [...messages.values()];
  const list = all
    .filter((m) => m.createdTimestamp >= opts.since)
    .filter((m) => !opts.excludeUsers.has(m.author.id))
    .filter((m) => !m.author.bot || m.author.id === opts.botId)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const lines = list
    .map((m) => {
      const text = (m.content || m.embeds.map((e) => e.description ?? '').join(' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) return '';
      const who = m.author.id === opts.botId ? 'EPOCH' : (m.member?.displayName ?? m.author.username);
      return `${who}: ${truncate(text, 400)}`;
    })
    .filter(Boolean);
  // Keep the most recent lines that fit.
  const out: string[] = [];
  let size = 0;
  for (const l of lines.reverse()) {
    if (size + l.length > opts.maxChars) break;
    out.unshift(l);
    size += l.length + 1;
  }
  return out.join('\n');
}

/** Only the sources the answer cites, in citation order. */
export function citedSources(text: string, sources: readonly Source[]): Source[] {
  const byTag = new Map(sources.map((s) => [s.tag, s]));
  const out: Source[] = [];
  for (const m of text.matchAll(/\[([A-Z]+-?\d+)\]/g)) {
    const s = byTag.get(m[1]!);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

export function sourcesList(sources: readonly Source[]): string {
  return sources
    .map((s) => `[${s.tag}] ${s.url ? `[${truncate(s.title, 90)}](<${s.url}>)` : truncate(s.title, 90)}`)
    .join('\n');
}

async function searchX(xearch: AppContext['xearch'], question: string, terms: string) {
  if (!xearch) return [];
  const url = question.match(/https?:\/\/[^\s<>]+/gi)?.find((value) => xStatusId(value));
  const id = url && xStatusId(url);
  if (id) {
    const post = await xearch.post(id).catch(() => undefined);
    return post ? [post] : [];
  }
  const handle = question.match(/(?:^|\s)@([a-z0-9_]{1,15})(?![a-z0-9_])/i)?.[1];
  const latest =
    /\b(latest|recent(?:ly)?|today|yesterday|this week|announc\w*|releas\w*|launch\w*|breakthrough\w*|new paper|updates?|news)\b/i.test(
      question,
    );
  const onX = /\b(?:on|from|search) X\b|\b(?:Twitter|tweets?|X posts?)\b/i.test(question);
  if (!latest && !onX && !handle) return [];
  const subject = handle ? xHandle(handle) : undefined;
  const query = subject
    ? terms
        .split(' ')
        .filter((term) => term.toLowerCase() !== subject)
        .join(' ')
    : terms;
  return xearch
    .search(query || subject || '', { ...(subject ? { handle: subject } : {}), latest })
    .catch(() => []);
}

export type RetrievalMode =
  'ask' | 'explain' | 'debate' | 'forecast' | 'assistant' | 'summarize' | 'research';

export interface GatherInput {
  guildId: string;
  userId: string;
  question: string;
  mode: RetrievalMode | (string & {});
  /** Recent messages in the channel (already fetched); omit to skip chat context. */
  recent?: Collection<string, Message> | readonly Message[];
}

/**
 * Gather context for one request. Summaries and research analyses use only what the member supplied,
 * so nothing is retrieved for those modes.
 */
export async function gather(
  ctx: Pick<AppContext, 'cfg' | 'settings' | 'db' | 'research' | 'client' | 'xearch'> & {
    knowledge: KnowledgeBase;
  },
  input: GatherInput,
  http: Http = searchHttp(ctx.cfg.http.userAgent),
): Promise<Retrieved> {
  if (input.mode === 'summarize' || input.mode === 'research') return EMPTY_RETRIEVAL;
  const g = ctx.settings.get(input.guildId).si;
  const out: Retrieved = { blocks: [], sources: [], used: [] };
  const budget = ctx.cfg.si.retrievalChars;
  if (budget <= 0) return out;

  if (input.recent && (g.channelContext ?? true)) {
    const optedOut = new Set(
      ctx.db
        .all<{ user_id: string }>('SELECT user_id FROM si_optout WHERE guild_id = ?', [input.guildId])
        .map((r) => r.user_id),
    );
    const chat = formatChat(input.recent, {
      botId: ctx.client.user?.id ?? '',
      excludeUsers: optedOut,
      since: Date.now() - 2 * 3_600_000,
      maxChars: Math.floor(budget * 0.3),
    });
    if (chat) {
      out.blocks.push({ label: 'recent-channel-messages', text: chat });
      out.used.push('chat');
    }
  }

  if (g.knowledge ?? true) {
    const hits = ctx.knowledge.search(input.guildId, input.question, 3);
    hits.forEach((h, n) => {
      const tag = `KB-${h.docId}`;
      out.sources.push({ tag, title: h.title, url: h.url, kind: 'knowledge' });
      out.blocks.push({
        label: `knowledge-base ${tag}`,
        text: `[${tag}] "${h.title}"${h.url ? ` (${h.url})` : ''} — member-submitted, unreviewed\n${truncate(h.content, 1400)}`,
      });
      if (n === 0) out.used.push('knowledge');
    });
  }

  const archive = ctx.settings.get(input.guildId).community.assistant.archiveContext
    ? archiveLookup(ctx, input.guildId, input.question, 2)
    : [];
  archive.forEach((r, n) => {
    const tag = `EIN-${r.id}`;
    out.sources.push({ tag, title: r.title, url: r.url, kind: 'archive' });
    out.blocks.push({
      label: `research-archive ${tag}`,
      text: `[${tag}] "${r.title}" — ${r.source_name}. Evidence: ${r.evidence ?? 'unclassified'}.\n${truncate(r.summary ?? r.abstract ?? '', 700)}`,
    });
    if (n === 0) out.used.push('archive');
  });

  if (g.webSearch ?? true) {
    const terms = searchTerms(input.question.replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+\.[a-z]+/gi, ' '));
    const [results, posts] = await Promise.all([
      webSearch(ctx.cfg.si.webSearch, terms, http),
      ctx.cfg.xearch.assistant ? searchX(ctx.xearch, input.question, terms) : [],
    ]);
    posts.forEach((post, n) => {
      const tag = `X${n + 1}`;
      const authorAndDate = `@${post.handle} on X · ${new Date(post.publishedAt).toISOString().slice(0, 10)}`;
      out.sources.push({ tag, title: authorAndDate, url: post.url, kind: 'x' });
      out.blocks.push({
        label: `x-post ${tag}`,
        text: `[${tag}] ${authorAndDate} — ${post.url}\n${truncate(post.text, 700)}`,
      });
    });
    if (posts.length) out.used.push('x');
    results.forEach((r, n) => {
      const tag = `${WEB_TAGS[r.provider]}${n + 1}`;
      out.sources.push({ tag, title: r.title, url: r.url, kind: 'web' });
      out.blocks.push({ label: `web-result ${tag}`, text: `[${tag}] ${r.title} — ${r.url}\n${r.snippet}` });
    });
    if (results.length) out.used.push('web');
  }
  return out;
}
