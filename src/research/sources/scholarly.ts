import type { AdapterContext, RawItem, SourceAdapter, SourceRow } from './types.js';
import { clip, normalizeDoi, parseDate, stripHtml } from './text.js';

type J = Record<string, unknown>;
const obj = (v: unknown): J => (v && typeof v === 'object' && !Array.isArray(v) ? (v as J) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

async function getJson(ctx: AdapterContext, url: string, headers: Record<string, string> = {}): Promise<J> {
  const res = await ctx.http(url, { headers: { accept: 'application/json', ...headers } });
  if (res.status < 200 || res.status >= 300)
    throw Object.assign(new Error(`HTTP ${res.status}`), {
      status: res.status,
      retryAfter: res.headers['retry-after'],
    });
  try {
    return obj(JSON.parse(res.body));
  } catch {
    throw new Error('invalid JSON from source');
  }
}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** PubMed via NCBI E-utilities (esearch → esummary). Peer-reviewed journal literature, metadata only. */
export const pubmedAdapter: SourceAdapter = {
  kind: 'pubmed',
  description: 'PubMed (NCBI E-utilities) — query uses PubMed syntax',
  needs: 'query',
  async fetch(src: SourceRow, ctx: AdapterContext) {
    const base = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
    const common = new URLSearchParams({ db: 'pubmed', retmode: 'json', tool: 'epoch-bot' });
    if (ctx.apiKeys.ncbi) common.set('api_key', ctx.apiKeys.ncbi);
    if (ctx.contactEmail) common.set('email', ctx.contactEmail);
    const search = new URLSearchParams(common);
    search.set('term', src.query ?? '');
    search.set('sort', 'pub_date');
    search.set('retmax', String(Math.min(ctx.maxItems, 100)));
    search.set('datetype', 'edat');
    search.set('mindate', ymd(ctx.since).replace(/-/g, '/'));
    search.set('maxdate', ymd(ctx.now).replace(/-/g, '/'));
    const s = await getJson(ctx, `${base}/esearch.fcgi?${search.toString()}`);
    const ids = arr(obj(s.esearchresult).idlist)
      .map(str)
      .filter((x) => /^\d+$/.test(x));
    if (!ids.length) return { items: [] };
    const sum = new URLSearchParams(common);
    sum.set('id', ids.join(','));
    const r = obj((await getJson(ctx, `${base}/esummary.fcgi?${sum.toString()}`)).result);
    const items: RawItem[] = [];
    for (const id of ids) {
      const d = obj(r[id]);
      const title = stripHtml(str(d.title));
      if (!title) continue;
      const doi = arr(d.articleids)
        .map(obj)
        .find((a) => a.idtype === 'doi');
      const pubtypes = arr(d.pubtype).map(str);
      items.push({
        title,
        url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
        doi: normalizeDoi(str(doi?.value)),
        authors: arr(d.authors)
          .map((a) => str(obj(a).name))
          .filter(Boolean)
          .slice(0, 25),
        institutions: [],
        publishedAt: parseDate(str(d.sortpubdate) || str(d.pubdate)),
        abstract: undefined,
        sourceType: 'journal',
        extra: {
          journal: str(d.fulljournalname) || str(d.source),
          pubTypes: pubtypes,
          retracted: pubtypes.some((p) => /retract/i.test(p)),
        },
      });
    }
    return { items };
  },
};

/** Europe PMC REST search — journals and preprints (source PPR), with abstracts. */
export const europePmcAdapter: SourceAdapter = {
  kind: 'europepmc',
  description: 'Europe PMC REST search — query uses Europe PMC syntax',
  needs: 'query',
  async fetch(src, ctx) {
    const q = `(${src.query ?? ''}) AND FIRST_PDATE:[${ymd(ctx.since)} TO ${ymd(ctx.now)}]`;
    const u = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    u.searchParams.set('query', q);
    u.searchParams.set('format', 'json');
    u.searchParams.set('resultType', 'core');
    u.searchParams.set('pageSize', String(Math.min(ctx.maxItems, 100)));
    u.searchParams.set('sort', 'P_PDATE_D desc');
    const j = await getJson(ctx, u.toString());
    const results = arr(obj(j.resultList).result).map(obj);
    return {
      items: results
        .map((r): RawItem => {
          const preprint = str(r.source) === 'PPR';
          const id = str(r.id);
          const doi = normalizeDoi(str(r.doi));
          const pubTypes = arr(obj(r.pubTypeList).pubType).map(str);
          return {
            title: stripHtml(str(r.title)),
            url: doi ? `https://doi.org/${doi}` : `https://europepmc.org/article/${str(r.source)}/${id}`,
            doi,
            authors: arr(obj(r.authorList).author)
              .map((a) => str(obj(a).fullName))
              .filter(Boolean)
              .slice(0, 25),
            institutions: [
              ...new Set(
                arr(obj(r.authorList).author)
                  .flatMap((a) =>
                    arr(obj(obj(a).authorAffiliationDetailsList).authorAffiliation).map((x) =>
                      str(obj(x).affiliation),
                    ),
                  )
                  .filter(Boolean),
              ),
            ].slice(0, 8),
            publishedAt: parseDate(str(r.firstPublicationDate)),
            abstract: clip(stripHtml(str(r.abstractText)), 3000),
            sourceType: preprint ? 'preprint' : 'journal',
            extra: {
              journal: str(obj(obj(r.journalInfo).journal).title),
              pubTypes,
              retracted: pubTypes.some((p) => /retract/i.test(p)),
            },
          };
        })
        .filter((i) => i.title),
    };
  },
};

/** Crossref works search (polite pool with mailto). */
export const crossrefAdapter: SourceAdapter = {
  kind: 'crossref',
  description: 'Crossref works search — free-text query',
  needs: 'query',
  async fetch(src, ctx) {
    const u = new URL('https://api.crossref.org/works');
    u.searchParams.set('query', src.query ?? '');
    u.searchParams.set('filter', `from-pub-date:${ymd(ctx.since)},type:journal-article`);
    u.searchParams.set('sort', 'published');
    u.searchParams.set('order', 'desc');
    u.searchParams.set('rows', String(Math.min(ctx.maxItems, 100)));
    if (ctx.contactEmail) u.searchParams.set('mailto', ctx.contactEmail);
    const j = await getJson(ctx, u.toString());
    const items = arr(obj(j.message).items).map(obj);
    return {
      items: items
        .map((w): RawItem => {
          const doi = normalizeDoi(str(w.DOI));
          const parts = arr(obj(w.published)['date-parts'] ?? obj(w.issued)['date-parts']);
          const dp = arr(parts[0]).map(Number);
          const date = dp.length ? Date.UTC(dp[0]!, (dp[1] ?? 1) - 1, dp[2] ?? 1) : undefined;
          return {
            title: stripHtml(str(arr(w.title)[0])),
            url: doi ? `https://doi.org/${doi}` : str(w.URL),
            doi,
            authors: arr(w.author)
              .map((a) => [str(obj(a).given), str(obj(a).family)].filter(Boolean).join(' '))
              .filter(Boolean)
              .slice(0, 25),
            institutions: [
              ...new Set(
                arr(w.author)
                  .flatMap((a) => arr(obj(a).affiliation).map((x) => str(obj(x).name)))
                  .filter(Boolean),
              ),
            ].slice(0, 8),
            publishedAt: date,
            abstract: clip(stripHtml(str(w.abstract)), 3000),
            sourceType: 'journal',
            extra: {
              journal: str(arr(w['container-title'])[0]),
              retracted: arr(w['update-to']).some((u2) => /retract/i.test(str(obj(u2).type))),
            },
          };
        })
        .filter((i) => i.title && i.url),
    };
  },
};

function invertedToText(inv: unknown): string | undefined {
  const o = obj(inv);
  const words: string[] = [];
  for (const [w, positions] of Object.entries(o))
    for (const p of arr(positions)) if (typeof p === 'number' && p < 2000) words[p] = w;
  const text = words.filter(Boolean).join(' ');
  return text || undefined;
}

/** OpenAlex works search. */
export const openAlexAdapter: SourceAdapter = {
  kind: 'openalex',
  description: 'OpenAlex works search — free-text query',
  needs: 'query',
  async fetch(src, ctx) {
    const u = new URL('https://api.openalex.org/works');
    u.searchParams.set('search', src.query ?? '');
    u.searchParams.set('filter', `from_publication_date:${ymd(ctx.since)}`);
    u.searchParams.set('sort', 'publication_date:desc');
    u.searchParams.set('per-page', String(Math.min(ctx.maxItems, 100)));
    if (ctx.contactEmail) u.searchParams.set('mailto', ctx.contactEmail);
    const j = await getJson(ctx, u.toString());
    return {
      items: arr(j.results)
        .map(obj)
        .map((w): RawItem => {
          const doi = normalizeDoi(str(w.doi));
          const loc = obj(w.primary_location);
          const type = str(w.type);
          const version = str(loc.version);
          return {
            title: stripHtml(str(w.display_name) || str(w.title)),
            url: doi ? `https://doi.org/${doi}` : str(loc.landing_page_url) || str(w.id),
            doi,
            authors: arr(w.authorships)
              .map((a) => str(obj(obj(a).author).display_name))
              .filter(Boolean)
              .slice(0, 25),
            institutions: [
              ...new Set(
                arr(w.authorships)
                  .flatMap((a) => arr(obj(a).institutions).map((i) => str(obj(i).display_name)))
                  .filter(Boolean),
              ),
            ].slice(0, 8),
            publishedAt: parseDate(str(w.publication_date)),
            abstract: clip(invertedToText(w.abstract_inverted_index), 3000),
            sourceType: type === 'preprint' || version === 'submittedVersion' ? 'preprint' : 'journal',
            extra: {
              journal: str(obj(loc.source).display_name),
              retracted: w.is_retracted === true,
              citedBy: w.cited_by_count,
            },
          };
        })
        .filter((i) => i.title && /^https?:/.test(i.url)),
    };
  },
};

/** Semantic Scholar bulk paper search (API key optional; heavily rate-limited without one). */
export const semanticScholarAdapter: SourceAdapter = {
  kind: 'semanticscholar',
  description: 'Semantic Scholar paper search — free-text query',
  needs: 'query',
  async fetch(src, ctx) {
    const u = new URL('https://api.semanticscholar.org/graph/v1/paper/search/bulk');
    u.searchParams.set('query', src.query ?? '');
    u.searchParams.set(
      'fields',
      'title,url,abstract,authors,publicationDate,externalIds,venue,publicationTypes',
    );
    u.searchParams.set('sort', 'publicationDate:desc');
    u.searchParams.set('publicationDateOrYear', `${ymd(ctx.since)}:`);
    const j = await getJson(
      ctx,
      u.toString(),
      ctx.apiKeys.semanticScholar ? { 'x-api-key': ctx.apiKeys.semanticScholar } : {},
    );
    return {
      items: arr(j.data)
        .slice(0, ctx.maxItems)
        .map(obj)
        .map((p): RawItem => {
          const ext = obj(p.externalIds);
          const doi = normalizeDoi(str(ext.DOI));
          const types = arr(p.publicationTypes).map(str);
          return {
            title: stripHtml(str(p.title)),
            url: doi ? `https://doi.org/${doi}` : str(p.url),
            doi,
            authors: arr(p.authors)
              .map((a) => str(obj(a).name))
              .filter(Boolean)
              .slice(0, 25),
            institutions: [],
            publishedAt: parseDate(str(p.publicationDate)),
            abstract: clip(stripHtml(str(p.abstract)), 3000),
            sourceType: ext.ArXiv && !types.includes('JournalArticle') ? 'preprint' : 'journal',
            extra: { journal: str(p.venue), pubTypes: types },
          };
        })
        .filter((i) => i.title && /^https?:/.test(i.url)),
    };
  },
};

/** ClinicalTrials.gov API v2 — newly updated registered trials. */
export const clinicalTrialsAdapter: SourceAdapter = {
  kind: 'clinicaltrials',
  description: 'ClinicalTrials.gov v2 study search — query.term syntax',
  needs: 'query',
  async fetch(src, ctx) {
    const u = new URL('https://clinicaltrials.gov/api/v2/studies');
    u.searchParams.set('query.term', src.query ?? '');
    u.searchParams.set('filter.advanced', `AREA[LastUpdatePostDate]RANGE[${ymd(ctx.since)},MAX]`);
    u.searchParams.set('sort', 'LastUpdatePostDate:desc');
    u.searchParams.set('pageSize', String(Math.min(ctx.maxItems, 100)));
    const j = await getJson(ctx, u.toString());
    return {
      items: arr(j.studies)
        .map(obj)
        .map((s): RawItem => {
          const p = obj(s.protocolSection);
          const id = obj(p.identificationModule);
          const status = obj(p.statusModule);
          const design = obj(p.designModule);
          const sponsor = str(obj(obj(p.sponsorCollaboratorsModule).leadSponsor).name);
          const nct = str(id.nctId);
          return {
            title: stripHtml(str(id.briefTitle) || str(id.officialTitle)),
            url: `https://clinicaltrials.gov/study/${nct}`,
            authors: [],
            institutions: sponsor ? [sponsor] : [],
            publishedAt: parseDate(
              str(obj(status.lastUpdatePostDateStruct).date) ||
                str(obj(status.studyFirstPostDateStruct).date),
            ),
            abstract: clip(stripHtml(str(obj(p.descriptionModule).briefSummary)), 3000),
            sourceType: 'clinical-trial',
            extra: {
              nctId: nct,
              phases: arr(design.phases).map(str),
              overallStatus: str(status.overallStatus),
              completionDate: parseDate(
                str(obj(status.primaryCompletionDateStruct).date) ||
                  str(obj(status.completionDateStruct).date),
              ),
              hasResults: s.hasResults === true,
            },
          };
        })
        .filter((i) => i.title && /NCT\d+/.test(i.url)),
    };
  },
};

/** bioRxiv / medRxiv details API (date window; filtered locally by category, then by topic keywords downstream). */
export const biorxivAdapter: SourceAdapter = {
  kind: 'biorxiv',
  description:
    'bioRxiv/medRxiv preprints by date (config.server = biorxiv|medrxiv, config.categories = [...])',
  needs: 'config',
  async fetch(_src, ctx) {
    const server = ctx.config.server === 'medrxiv' ? 'medrxiv' : 'biorxiv';
    const cats = arr(ctx.config.categories).map((c) => str(c).toLowerCase());
    const from = ymd(Math.max(ctx.since, ctx.now - 3 * 864e5));
    const j = await getJson(ctx, `https://api.biorxiv.org/details/${server}/${from}/${ymd(ctx.now)}/0`);
    return {
      items: arr(j.collection)
        .map(obj)
        .filter((p) => !cats.length || cats.includes(str(p.category).toLowerCase()))
        .slice(0, ctx.maxItems * 3)
        .map((p): RawItem => {
          const doi = normalizeDoi(str(p.doi));
          return {
            title: stripHtml(str(p.title)),
            url: doi ? `https://doi.org/${doi}` : `https://www.${server}.org/`,
            doi,
            authors: str(p.authors)
              .split(';')
              .map((a) => a.trim())
              .filter(Boolean)
              .slice(0, 25),
            institutions: str(p.author_corresponding_institution)
              ? [str(p.author_corresponding_institution)]
              : [],
            publishedAt: parseDate(str(p.date)),
            abstract: clip(stripHtml(str(p.abstract)), 3000),
            sourceType: 'preprint',
            extra: {
              category: str(p.category),
              server,
              published: str(p.published) !== 'NA' ? str(p.published) : undefined,
            },
          };
        })
        .filter((i) => i.title && i.doi),
    };
  },
};
