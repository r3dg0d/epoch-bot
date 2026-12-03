import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import type { AppContext } from '../context.js';
import { htmlToText } from '../intelligence/extract.js';
import { MAX_ADDS_PER_DAY, MAX_DOCS_PER_GUILD } from '../intelligence/knowledge.js';
import { robotsAllows } from '../research/sources/web.js';
import { atLeast } from '../security/authz.js';
import { safeFetch } from '../security/net.js';
import { field, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { Command } from './types.js';
import { audit, defer, ok, reply, replyError } from './util.js';

const MAX_FILE_BYTES = 300_000;

/** Fetch a public page (SSRF-safe, robots.txt respected) and return its readable text. */
async function fetchPage(
  ctx: AppContext,
  raw: string,
): Promise<{ title: string; text: string; url: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('That is not a valid link.');
  }
  if (url.protocol !== 'https:') throw new Error('Only https:// links can be added.');
  const ua = ctx.cfg.http.userAgent;
  const robots = await safeFetch(new URL('/robots.txt', url).toString(), {
    timeoutMs: 8000,
    maxBytes: 200_000,
    userAgent: ua,
  }).catch(() => null);
  if (robots?.status === 200 && !robotsAllows(robots.body, url.pathname + url.search))
    throw new Error('That site’s robots.txt does not allow EPOCH to read this page. Paste the text instead.');
  const res = await safeFetch(url.toString(), {
    headers: { accept: 'text/html,text/plain;q=0.9' },
    timeoutMs: 15_000,
    maxBytes: 3_000_000,
    userAgent: ua,
  });
  if (res.status !== 200) throw new Error(`The page returned HTTP ${res.status}.`);
  const type = String(res.headers['content-type'] ?? '');
  if (type.includes('pdf'))
    throw new Error('PDFs are not supported yet. Link the paper’s abstract page, or paste the text.');
  if (type.includes('text/plain'))
    return { title: url.hostname + url.pathname, text: res.body, url: res.url };
  if (!type.includes('html')) throw new Error('EPOCH can only read web pages and plain text.');
  const page = htmlToText(res.body);
  return { title: page.title || url.hostname, text: page.text, url: res.url };
}

export const knowledgeCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('knowledge')
    .setDescription('The community knowledge base EPOCH Intelligence cites in its answers')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Add an article, paper page or notes (give a link, text or a .txt/.md file)')
        .addStringOption((o) =>
          o.setName('url').setDescription('https:// link to a web page').setMaxLength(500),
        )
        .addStringOption((o) => o.setName('text').setDescription('Or paste text').setMaxLength(6000))
        .addAttachmentOption((o) => o.setName('file').setDescription('Or a .txt or .md file (up to 300 KB)'))
        .addStringOption((o) =>
          o.setName('title').setDescription('Title (required for pasted text)').setMaxLength(200),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('search')
        .setDescription('Search the knowledge base')
        .addStringOption((o) =>
          o.setName('query').setDescription('What to look for').setRequired(true).setMaxLength(200),
        ),
    )
    .addSubcommand((s) => s.setName('list').setDescription('Recently added entries'))
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Remove an entry you added (curators can remove any)')
        .addIntegerOption((o) =>
          o.setName('id').setDescription('Entry number').setRequired(true).setMinValue(1),
        ),
    )
    .toJSON(),
  async execute(ctx, i, who) {
    const sub = i.options.getSubcommand();
    const kb = ctx.knowledge;
    if (sub === 'list') {
      const docs = kb.list(i.guildId);
      return reply(
        i,
        ok(
          ctx,
          `Knowledge base · ${kb.count(i.guildId)} entries`,
          docs
            .map(
              (d) =>
                `**#${d.id}** ${d.url ? `[${truncate(sanitizeInline(d.title), 90)}](<${d.url}>)` : truncate(sanitizeInline(d.title), 90)} · ${d.addedBy ? `<@${d.addedBy}>` : 'unknown'} · ${relTime(d.createdAt)}`,
            )
            .join('\n') || 'Empty. Add research with `/knowledge add`.',
        ),
      );
    }
    if (sub === 'search') {
      const hits = kb.search(i.guildId, i.options.getString('query', true), 5);
      const e = ok(ctx, 'Knowledge base search', hits.length ? undefined : 'No matches.');
      for (const h of hits)
        field(
          e,
          `#${h.docId} · ${truncate(sanitizeInline(h.title), 200)}`,
          `${truncate(sanitizeInline(h.content), 300)}${h.url ? `\n<${h.url}>` : ''}`,
        );
      return reply(i, e);
    }
    if (sub === 'remove') {
      const id = i.options.getInteger('id', true);
      const doc = kb.get(i.guildId, id);
      if (!doc) return replyError(ctx, i, 'No such entry.');
      if (doc.addedBy !== i.user.id && !atLeast(who.level, 'curator'))
        return replyError(ctx, i, 'Only the member who added it, or a curator, can remove it.');
      kb.remove(i.guildId, id);
      audit(ctx, i.guildId, i.user.id, 'knowledge.remove', { id });
      return reply(i, ok(ctx, 'Removed', `Entry #${id} is no longer used by EPOCH Intelligence.`));
    }
    // add
    const url = i.options.getString('url');
    const text = i.options.getString('text');
    const file = i.options.getAttachment('file');
    const given = [url, text, file].filter(Boolean).length;
    if (given !== 1) return replyError(ctx, i, 'Give exactly one of `url`, `text` or `file`.');
    const now = Date.now();
    if (kb.addsToday(i.guildId, i.user.id, now) >= MAX_ADDS_PER_DAY)
      return replyError(ctx, i, `You can add up to ${MAX_ADDS_PER_DAY} entries per day.`);
    if (kb.count(i.guildId) >= MAX_DOCS_PER_GUILD)
      return replyError(ctx, i, 'The knowledge base is full. Ask a curator to remove old entries.');
    await defer(i);
    try {
      let doc: { title: string; text: string; url: string | null };
      if (url) {
        const existing = kb.findByUrl(i.guildId, url);
        if (existing) return replyError(ctx, i, `That page is already entry #${existing.id}.`);
        doc = await fetchPage(ctx, url);
      } else if (file) {
        if (!/\.(txt|md|markdown)$/i.test(file.name)) return replyError(ctx, i, 'Attach a .txt or .md file.');
        if (file.size > MAX_FILE_BYTES) return replyError(ctx, i, 'That file is larger than 300 KB.');
        const res = await safeFetch(file.url, { timeoutMs: 15_000, maxBytes: MAX_FILE_BYTES });
        if (res.status !== 200) return replyError(ctx, i, 'Discord did not return the file. Try again.');
        doc = {
          title: i.options.getString('title') ?? file.name.replace(/\.[^.]+$/, ''),
          text: res.body,
          url: null,
        };
      } else {
        const title = i.options.getString('title');
        if (!title) return replyError(ctx, i, 'Give a `title` for pasted text.');
        doc = { title, text: text!, url: null };
      }
      if (doc.text.trim().length < 200)
        return replyError(ctx, i, 'There was too little readable text (under 200 characters) to be useful.');
      const saved = kb.add(
        i.guildId,
        {
          title: i.options.getString('title') ?? doc.title,
          url: doc.url,
          text: doc.text,
          addedBy: i.user.id,
        },
        now,
      );
      audit(ctx, i.guildId, i.user.id, 'knowledge.add', { id: saved.id, url: doc.url });
      return reply(
        i,
        ok(
          ctx,
          `Added to the knowledge base · #${saved.id}`,
          `**${sanitizeInline(saved.title)}**${saved.url ? `\n<${saved.url}>` : ''}\n${saved.chunks} passage${saved.chunks === 1 ? '' : 's'} indexed. EPOCH Intelligence can now cite it as [KB-${saved.id}].`,
        ),
        { ephemeral: false },
      );
    } catch (err) {
      return replyError(ctx, i, (err as Error).message);
    }
  },
};
