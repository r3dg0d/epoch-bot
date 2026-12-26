/**
 * Double-checks on the public web whether a model Radar is about to report is already released, or is a
 * leak the community has known for weeks. Model lists alone miss names a lab never exposes in an API.
 *
 * Sources, all public and free: the labs' own changelogs, Hacker News stories that link to a lab's
 * announcement (dated), X through Xearch when configured, and the bot's web search when it is Wikipedia
 * or SearXNG. Brave is skipped because it can be metered. Only the model name leaves the bot.
 */
import type { AppConfig } from '../configuration/schema.js';
import { queryWeb, type WebResult } from '../intelligence/retrieval.js';
import type { XPost } from '../integrations/xearch.js';
import { stripHtml } from '../research/sources/text.js';
import type { FetchResult } from '../security/net.js';
import type { Database } from '../database/db.js';
import { canonicalId, labOf } from './intel/extract.js';
import { OFFICIAL_ACCOUNTS, readCheck, storeCheck, type ReleaseCheck } from './known.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const CHANGELOGS: Record<string, { name: string; url: string }> = {
  OpenAI: { name: 'OpenAI changelog', url: 'https://developers.openai.com/api/docs/changelog' },
  Anthropic: {
    name: 'Claude release notes',
    url: 'https://platform.claude.com/docs/en/release-notes/overview.md',
  },
  'Google DeepMind': {
    name: 'Gemini API changelog',
    url: 'https://ai.google.dev/gemini-api/docs/changelog.md.txt',
  },
  xAI: { name: 'xAI release notes', url: 'https://docs.x.ai/developers/release-notes' },
};
const LAB_HOSTS =
  /(?:^|\.)(?:openai\.com|anthropic\.com|claude\.com|blog\.google|deepmind\.google|ai\.google\.dev|googleblog\.com|x\.ai|z\.ai|deepseek\.com|mistral\.ai|qwen\.ai|moonshot\.ai|ai\.meta\.com|minimax\.io)$/;

/** Matches a model name however it is written: "gpt-6.3-astra", "GPT-6.3 Astra", "GPT 6 3 Astra". */
export function nameRx(id: string, exact = false): RegExp {
  const parts = id
    .split(/[-.]/)
    .filter(Boolean)
    .map((p) => p.replace(/[^a-z0-9]/gi, ''));
  // "GPT-6" must not match "GPT-6.3"; in documents an identifier must not continue with "-mini".
  const end = exact ? '(?![a-z0-9]|[._-][a-z0-9])' : '(?![a-z0-9]|[.-]\\d)';
  return new RegExp(`(?<![a-z0-9]|[a-z0-9][.-])${parts.join('[\\s._-]{0,2}')}${end}`, 'i');
}

/** Lab of a model id, including names whose version comes last ("gemini-live-1"). */
function labFor(id: string): string | null {
  if (!/\d|-/.test(id)) return null;
  const family = /^(gpt|claude|gemini|grok)-/.exec(id)?.[1];
  return labOf(id) ?? (family ? labOf(`${family}-9`) : null);
}

function official(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'x.com' || host === 'twitter.com')
      return OFFICIAL_ACCOUNTS.has(u.pathname.split('/')[1]?.toLowerCase() ?? '');
    // Shared chats, forums and status pages sit on lab domains but are not announcements.
    if (/^(?:chat|community|forum|discuss|status)\./.test(host)) return false;
    return u.protocol === 'https:' && LAB_HOSTS.test(host);
  } catch {
    return false;
  }
}

export interface ReleaseCheckDeps {
  http: (url: string, opts?: { maxBytes?: number }) => Promise<Pick<FetchResult, 'status' | 'body'>>;
  robots: (url: string) => Promise<boolean>;
  x?: (query: string) => Promise<XPost[]>;
  web?: AppConfig['si']['webSearch'];
}

export class ReleaseChecker {
  private readonly pages = new Map<string, { at: number; text: string }>();

  constructor(
    private readonly db: Database,
    private readonly deps: ReleaseCheckDeps,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Whether a name needs (another) look: releases are final, misses are retried daily, failures hourly. */
  due(name: string): boolean {
    const c = readCheck(this.db, name);
    if (!c) return true;
    if (c.verdict === 'released') return false;
    return this.clock() - c.at > (c.verdict === 'none' ? DAY : HOUR);
  }

  /** Look a name up now and store the answer. Never throws: a failing source is listed in `failed`. */
  async check(name: string): Promise<ReleaseCheck> {
    const id = canonicalId(name.trim());
    const out: ReleaseCheck = {
      at: this.clock(),
      verdict: 'none',
      releasedAt: null,
      firstPublic: null,
      source: null,
      url: null,
      checked: [],
      failed: [],
    };
    const released = (source: string, url: string, at: number | null) => {
      // Prefer a dated source, then the earliest date.
      if (out.verdict === 'released' && (!at || (out.releasedAt && out.releasedAt <= at))) return;
      Object.assign(out, { verdict: 'released', source, url, releasedAt: at });
    };
    const seen = (at: number) => (out.firstPublic = Math.min(out.firstPublic ?? Infinity, at));
    const run = async (source: string, look: () => Promise<void>) => {
      try {
        await look();
        out.checked.push(source);
      } catch {
        out.failed.push(source);
      }
    };
    // A bare codename ("onigiri") is an ordinary word elsewhere: only X posts about AI models count.
    const lab = labFor(id);
    const model = lab !== null;
    const rx = nameRx(id);
    const jobs: Promise<void>[] = [];
    const log = CHANGELOGS[lab ?? ''];
    if (model && log)
      jobs.push(
        run(log.name, async () => {
          if (nameRx(id, true).test(await this.page(log.url))) released(log.name, log.url, null);
        }),
      );
    if (model) {
      jobs.push(run('Hacker News', () => this.hackerNews(id, rx, released, seen)));
      const web = this.deps.web;
      if (web && (web.provider === 'wikipedia' || web.provider === 'searxng'))
        jobs.push(
          run(web.provider === 'wikipedia' ? 'Wikipedia' : 'web search', () =>
            this.web(web, id, rx, released),
          ),
        );
    }
    if (this.deps.x)
      jobs.push(
        run('X', async () => {
          const posts = await this.deps.x!(model ? `"${id}"` : `"${id}" (Claude OR GPT OR Gemini OR Grok)`);
          for (const p of posts) {
            if (!rx.test(p.text) || p.publishedAt > this.clock()) continue;
            if (!model && !/\b(?:claude|anthropic|gpt|openai|gemini|google|grok|xai)\b/i.test(p.text))
              continue;
            seen(p.publishedAt);
            if (OFFICIAL_ACCOUNTS.has(p.handle)) released(`@${p.handle}`, p.url, p.publishedAt);
          }
        }),
      );
    await Promise.all(jobs);
    out.checked.sort();
    out.failed.sort();
    if (out.verdict === 'none' && !out.checked.length) out.verdict = 'failed';
    storeCheck(this.db, id, out);
    return out;
  }

  private async page(url: string): Promise<string> {
    const cached = this.pages.get(url);
    if (cached && this.clock() - cached.at < 6 * HOUR) return cached.text;
    if (!(await this.deps.robots(url))) throw new Error('robots.txt disallows this page');
    const r = await this.deps.http(url, { maxBytes: 6_000_000 });
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    const text = /<html/i.test(r.body.slice(0, 2000)) ? stripHtml(r.body) : r.body;
    this.pages.set(url, { at: this.clock(), text });
    return text;
  }

  private async hackerNews(
    id: string,
    rx: RegExp,
    released: (source: string, url: string, at: number) => void,
    seen: (at: number) => void,
  ) {
    const u = new URL('https://hn.algolia.com/api/v1/search');
    u.searchParams.set('tags', 'story');
    u.searchParams.set('hitsPerPage', '50');
    u.searchParams.set('advancedSyntax', 'true');
    u.searchParams.set('query', `"${id.replace(/-/g, ' ')}"`);
    const r = await this.deps.http(u.toString(), { maxBytes: 2_000_000 });
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    const j = JSON.parse(r.body) as {
      hits?: Array<{ title?: string | null; url?: string | null; created_at_i?: number }>;
    };
    if (!Array.isArray(j.hits)) throw new Error('unexpected answer');
    for (const h of j.hits) {
      if (!h.title || !h.created_at_i || !rx.test(h.title)) continue;
      seen(h.created_at_i * 1000);
      if (h.url && official(h.url)) released('the lab’s announcement', h.url, h.created_at_i * 1000);
    }
  }

  private async web(
    cfg: AppConfig['si']['webSearch'],
    id: string,
    rx: RegExp,
    released: (source: string, url: string, at: null) => void,
  ) {
    const results: WebResult[] = await queryWeb(cfg, `"${id.replace(/-/g, ' ')}"`, (url) =>
      this.deps.http(url, { maxBytes: 1_500_000 }),
    );
    const said = new RegExp(
      `${rx.source}[^.]{0,12} (?:was|were) (?:publicly |officially )?(?:released|launched)`,
      'i',
    );
    for (const r of results) {
      if (official(r.url) && rx.test(r.title)) released('the lab’s own page', r.url, null);
      else if (r.provider === 'wikipedia' && said.test(r.snippet)) released('Wikipedia', r.url, null);
    }
  }
}
