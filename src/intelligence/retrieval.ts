import type { Collection, Message } from 'discord.js';
import type { AppConfig } from '../configuration/schema.js';
import { archiveLookup } from '../community/assistantChannel.js';
import type { AppContext } from '../context.js';
import { stripHtml } from '../research/sources/text.js';
import { safeFetch } from '../security/net.js';
import { truncate } from '../services/embeds.js';
import type { KnowledgeBase } from './knowledge.js';

/**
 * Retrieval for EPOCH Intelligence. Before answering, EPOCH gathers (each optional and per-server
 * switchable): recent messages in the channel, matching passages from the community knowledge base,
 * public research-archive records, and web search results. Every source gets a tag ([W1], [KB-2],
 * [EIN-12]); the model is told to cite tags, and EPOCH lists only the sources the answer actually cites,
 * with their real links, so citations cannot be invented. All retrieved text is untrusted data.
 */
export interface Source {
  tag: string;
  title: string;
  url: string | null;
  kind: 'web' | 'knowledge' | 'archive';
}

export interface Retrieved {
  blocks: { label: string; text: string }[];
  sources: Source[];
  /** Which kinds of context were used, for the footer. */
  used: ('chat' | 'web' | 'knowledge' | 'archive')[];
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

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

type Http = (url: string, headers?: Record<string, string>) => Promise<{ status: number; body: string }>;

const defaultHttp =
  (userAgent: string): Http =>
  (url, headers) =>
    safeFetch(url, {
      headers: { accept: 'application/json', ...headers },
      timeoutMs: 8000,
      maxBytes: 1_500_000,
      userAgent,
    });

/** Web search through the configured provider. Never throws: a failed search just means no results. */
export async function webSearch(
  cfg: AppConfig['si']['webSearch'],
  query: string,
  http: Http,
): Promise<WebResult[]> {
  const q = query.trim();
  if (!q || cfg.provider === 'none') return [];
  const n = cfg.results;
  try {
    if (cfg.provider === 'brave' && cfg.braveApiKey) {
      const u = new URL('https://api.search.brave.com/res/v1/web/search');
      u.searchParams.set('q', q);
      u.searchParams.set('count', String(n));
      const r = await http(u.toString(), { 'x-subscription-token': cfg.braveApiKey });
      if (r.status !== 200) return [];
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
      );
    }
    if (cfg.provider === 'searxng' && cfg.searxngUrl) {
      const u = new URL('/search', cfg.searxngUrl);
      u.searchParams.set('q', q);
      u.searchParams.set('format', 'json');
      const r = await http(u.toString());
      if (r.status !== 200) return [];
      const j = JSON.parse(r.body) as { results?: { title?: string; url?: string; content?: string }[] };
      return clean(
        (j.results ?? []).map((x) => ({ title: x.title ?? '', url: x.url ?? '', snippet: x.content ?? '' })),
        n,
      );
    }
    return await wikipedia(q, n, http);
  } catch {
    return [];
  }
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
    if (r.status !== 200) return [];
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
  );
}

function clean(results: WebResult[], n: number): WebResult[] {
  return results
    .map((r) => ({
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
  for (const m of text.matchAll(/\[(W\d+|KB-\d+|EIN-\d+)\]/g)) {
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
  ctx: Pick<AppContext, 'cfg' | 'settings' | 'db' | 'research' | 'client'> & { knowledge: KnowledgeBase },
  input: GatherInput,
  http: Http = defaultHttp(ctx.cfg.http.userAgent),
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
    const results = await webSearch(ctx.cfg.si.webSearch, searchTerms(input.question), http);
    results.forEach((r, n) => {
      const tag = `W${n + 1}`;
      out.sources.push({ tag, title: r.title, url: r.url, kind: 'web' });
      out.blocks.push({ label: `web-result ${tag}`, text: `[${tag}] ${r.title} — ${r.url}\n${r.snippet}` });
    });
    if (results.length) out.used.push('web');
  }
  return out;
}
