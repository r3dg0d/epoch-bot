import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  InteractionContextType,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  escapeMarkdown,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { CID, intArg, type ParsedId } from '../components/ids.js';
import type { AppContext } from '../context.js';
import { queryWeb, searchHttp } from '../intelligence/retrieval.js';
import { validateUrl } from '../security/net.js';
import { absTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';

const PROVIDERS = ['wikipedia', 'searxng', 'x'] as const;
type Provider = (typeof PROVIDERS)[number];
const LABELS: Record<Provider, string> = { wikipedia: 'Wikipedia', searxng: 'SearXNG', x: 'X' };
const PAGE_SIZE = 4;
const MAX_RESULTS = 16;
const SESSION_TTL_MS = 10 * 60_000;
const MAX_SESSIONS = 100;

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
  searchedAt: number;
  provider: Provider;
  results: Record<Provider, Results>;
  pages: Record<Provider, number>;
  revision: number;
  updating: boolean;
  timer: NodeJS.Timeout;
}

const sessions = new Map<string, Session>();

function forget(id: string) {
  const session = sessions.get(id);
  if (session) clearTimeout(session.timer);
  sessions.delete(id);
}

async function resultsFrom(request?: Promise<Hit[]>): Promise<Results> {
  if (!request) return { hits: [], status: 'unconfigured' };
  try {
    const seen = new Set<string>();
    const hits: Hit[] = [];
    for (const hit of await request) {
      try {
        const url = validateUrl(hit.url, { allowHttp: false });
        if (url.href.length > 450 || seen.has(url.href)) continue;
        seen.add(url.href);
        hits.push({ ...hit, url: url.href });
      } catch {
        continue;
      }
    }
    return { hits, status: 'ready' };
  } catch {
    return { hits: [], status: 'unavailable' };
  }
}

function display(text: string, max: number): string {
  const escaped = escapeMarkdown(sanitizeInline(text.replace(/\s+/g, ' ').trim())).replace(/\[|\]/g, '\\$&');
  return truncate(escaped, max).replace(/\\+…$/, '…');
}

function pageView(ctx: AppContext, id: string, session: Session) {
  const { provider } = session;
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
  const tabs = new ActionRowBuilder<ButtonBuilder>().addComponents(
    PROVIDERS.map((source) => {
      const result = session.results[source];
      const label = result.status === 'ready' ? `${LABELS[source]} · ${result.hits.length}` : LABELS[source];
      return new ButtonBuilder()
        .setCustomId(CID.searchView(source, id, session.pages[source], session.revision))
        .setLabel(label)
        .setStyle(source === provider ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(source === provider);
    }),
  );
  const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [tabs];
  if (count > 1) {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CID.searchView(provider, id, page - 1, session.revision))
          .setLabel('Previous')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page === 1),
        new ButtonBuilder()
          .setCustomId(CID.searchView(provider, id, page + 1, session.revision))
          .setLabel('Next')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(page === count),
      ),
    );
  }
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

export const searchCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('search')
    .setDescription('Search Wikipedia, SearXNG, and X in parallel')
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) =>
      o.setName('query').setDescription('Topic or keywords to look up').setRequired(true).setMaxLength(180),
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
    if (!ctx.limiter.hit(`search:${i.guildId}:${i.user.id}`, 5, 60_000).ok)
      return replyError(ctx, i, 'Wait a moment before searching again.');
    await defer(i);

    const http = searchHttp(ctx.cfg.http.userAgent);
    const web = ctx.cfg.si.webSearch;
    const [wikipedia, searxng, x] = await Promise.all([
      resultsFrom(queryWeb({ provider: 'wikipedia', results: MAX_RESULTS }, query, http)),
      resultsFrom(
        web.searxngUrl
          ? queryWeb({ ...web, provider: 'searxng', results: MAX_RESULTS }, query, http)
          : undefined,
      ),
      resultsFrom(
        ctx.xearch?.search(query, { limit: MAX_RESULTS, timeoutMs: 12_000 }).then((posts) =>
          posts.map((post) => ({
            title: `@${post.handle}`,
            url: post.url,
            snippet: post.text,
            publishedAt: post.publishedAt,
          })),
        ),
      ),
    ]);
    const results = { wikipedia, searxng, x };
    const source =
      PROVIDERS.find((provider) => results[provider].hits.length > 0) ??
      PROVIDERS.find((provider) => results[provider].status === 'ready') ??
      'wikipedia';
    const { id } = i;
    const session: Session = {
      owner: i.user.id,
      guild: i.guildId,
      query,
      searchedAt: Date.now(),
      provider: source,
      results,
      pages: { wikipedia: 1, searxng: 1, x: 1 },
      revision: 0,
      updating: false,
      timer: setTimeout(() => forget(id), SESSION_TTL_MS).unref(),
    };
    if (sessions.size >= MAX_SESSIONS) forget(sessions.keys().next().value!);
    sessions.set(id, session);
    try {
      const { e, components } = pageView(ctx, id, session);
      return await reply(i, e, { components });
    } catch (err) {
      forget(id);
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

export async function handleSearchButton(ctx: AppContext, i: ButtonInteraction<'cached'>, p: ParsedId) {
  const provider = PROVIDERS.find((candidate) => candidate === p.action);
  const id = p.args[0] ?? '';
  const session = currentSearch(i, id, intArg(p, 2));
  if (typeof session === 'string') return replyError(ctx, i, session);
  const page = intArg(p, 1);
  if (!provider || !page || page > Math.max(1, Math.ceil(session.results[provider].hits.length / PAGE_SIZE)))
    return replyError(ctx, i, 'That search page is unavailable.');
  const next = {
    ...session,
    provider,
    revision: session.revision + 1,
    pages: { ...session.pages, [provider]: page },
  };
  const { e, components } = pageView(ctx, id, next);
  session.updating = true;
  try {
    const updated = await i.update({ embeds: [e], components, allowedMentions: { parse: [] } });
    session.provider = provider;
    session.pages[provider] = page;
    session.revision = next.revision;
    return updated;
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
  const { provider } = session;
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
