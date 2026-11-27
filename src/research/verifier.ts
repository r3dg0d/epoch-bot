/**
 * Bounded, source-grounded verification: resolves persistent identifiers against public registries.
 *
 *   DOI   → Crossref (bibliographic record, publication date, and `updated-by` notices: retractions,
 *           corrections, expressions of concern — including Retraction Watch data)
 *   PMID  → PubMed E-utilities (publication types, incl. "Retracted Publication")
 *   NCT   → ClinicalTrials.gov API v2 (status, phase, enrolment, whether results are posted)
 *   arXiv → arXiv API (title, first-version date)
 *
 * Every lookup goes through the SSRF-guarded HTTP client with size/time caps and a per-call request
 * budget. Registry facts are recorded as data; nothing here asks a model to browse.
 */
import type { FetchOptions, FetchResult } from '../security/net.js';
import type { Identifiers } from './events.js';

export interface RegistryRecord {
  registry: 'crossref' | 'pubmed' | 'clinicaltrials' | 'arxiv';
  id: string;
  found: boolean;
  title?: string;
  date?: string;
  type?: string;
  venue?: string;
  /** Post-publication notices (Crossref `updated-by`, PubMed publication types). */
  notices: Array<{
    kind: 'retraction' | 'correction' | 'expression-of-concern' | 'withdrawal';
    ref?: string;
    source?: string;
  }>;
  trial?: { status?: string; phases?: string[]; enrollment?: number; hasResults?: boolean };
  error?: string;
}

export interface Verification {
  records: RegistryRecord[];
  /** At least one identifier resolved to a real registry record. */
  primaryLocated: boolean;
  retracted: boolean;
  corrected: boolean;
  concern: boolean;
  requests: number;
}

type Http = (url: string, opts?: FetchOptions) => Promise<FetchResult>;

const NOTICE: Record<string, RegistryRecord['notices'][number]['kind']> = {
  retraction: 'retraction',
  correction: 'correction',
  erratum: 'correction',
  corrigendum: 'correction',
  'expression-of-concern': 'expression-of-concern',
  expression_of_concern: 'expression-of-concern',
  withdrawal: 'withdrawal',
  removal: 'withdrawal',
};

export class Verifier {
  constructor(
    private readonly http: Http,
    private readonly opts: {
      userAgent: string;
      maxRequests?: number;
      timeoutMs?: number;
      contactEmail?: string;
    },
  ) {}

  private async json<T>(url: string): Promise<T | null> {
    const r = await this.http(url, {
      userAgent: this.opts.userAgent,
      timeoutMs: this.opts.timeoutMs ?? 15_000,
      maxBytes: 2_000_000,
      headers: { accept: 'application/json' },
    });
    if (r.status === 404) return null;
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    return JSON.parse(r.body) as T;
  }

  async crossref(doi: string): Promise<RegistryRecord> {
    const rec: RegistryRecord = { registry: 'crossref', id: doi, found: false, notices: [] };
    const mail = this.opts.contactEmail ? `?mailto=${encodeURIComponent(this.opts.contactEmail)}` : '';
    const j = await this.json<{
      message: {
        title?: string[];
        type?: string;
        'container-title'?: string[];
        published?: { 'date-parts'?: number[][] };
        'updated-by'?: Array<{ type?: string; DOI?: string; source?: string }>;
      };
    }>(`https://api.crossref.org/works/${encodeURIComponent(doi)}${mail}`);
    if (!j) return rec;
    const m = j.message;
    rec.found = true;
    if (m.title?.[0]) rec.title = m.title[0];
    if (m.type) rec.type = m.type;
    if (m['container-title']?.[0]) rec.venue = m['container-title'][0];
    const dp = m.published?.['date-parts']?.[0];
    if (dp?.length) rec.date = dp.map((n) => String(n).padStart(2, '0')).join('-');
    for (const u of m['updated-by'] ?? []) {
      const kind = NOTICE[(u.type ?? '').toLowerCase()];
      if (kind)
        rec.notices.push({
          kind,
          ...(u.DOI ? { ref: u.DOI } : {}),
          ...(u.source ? { source: u.source } : {}),
        });
    }
    if (/^retracted[:\s]/i.test(rec.title ?? '') && !rec.notices.some((n) => n.kind === 'retraction'))
      rec.notices.push({ kind: 'retraction' });
    return rec;
  }

  async pubmed(pmid: string): Promise<RegistryRecord> {
    const rec: RegistryRecord = { registry: 'pubmed', id: pmid, found: false, notices: [] };
    const j = await this.json<{
      result?: Record<
        string,
        { title?: string; pubtype?: string[]; pubdate?: string; source?: string; error?: string }
      >;
    }>(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(pmid)}&retmode=json`,
    );
    const r = j?.result?.[pmid];
    if (!r || r.error) return rec;
    rec.found = true;
    if (r.title) rec.title = r.title;
    if (r.pubdate) rec.date = r.pubdate;
    if (r.source) rec.venue = r.source;
    const types = r.pubtype ?? [];
    rec.type = types.join(', ');
    if (types.includes('Retracted Publication')) rec.notices.push({ kind: 'retraction', source: 'pubmed' });
    if (types.includes('Expression of Concern'))
      rec.notices.push({ kind: 'expression-of-concern', source: 'pubmed' });
    if (types.includes('Published Erratum')) rec.notices.push({ kind: 'correction', source: 'pubmed' });
    return rec;
  }

  async trial(nct: string): Promise<RegistryRecord> {
    const rec: RegistryRecord = { registry: 'clinicaltrials', id: nct, found: false, notices: [] };
    const j = await this.json<{
      protocolSection?: {
        identificationModule?: { briefTitle?: string };
        statusModule?: { overallStatus?: string; lastUpdatePostDateStruct?: { date?: string } };
        designModule?: { phases?: string[]; enrollmentInfo?: { count?: number } };
      };
      hasResults?: boolean;
    }>(
      `https://clinicaltrials.gov/api/v2/studies/${encodeURIComponent(nct)}?fields=protocolSection.identificationModule.briefTitle,protocolSection.statusModule.overallStatus,protocolSection.statusModule.lastUpdatePostDateStruct,protocolSection.designModule.phases,protocolSection.designModule.enrollmentInfo,hasResults`,
    );
    const p = j?.protocolSection;
    if (!p) return rec;
    rec.found = true;
    if (p.identificationModule?.briefTitle) rec.title = p.identificationModule.briefTitle;
    if (p.statusModule?.lastUpdatePostDateStruct?.date)
      rec.date = p.statusModule.lastUpdatePostDateStruct.date;
    rec.trial = {
      ...(p.statusModule?.overallStatus ? { status: p.statusModule.overallStatus } : {}),
      ...(p.designModule?.phases ? { phases: p.designModule.phases } : {}),
      ...(p.designModule?.enrollmentInfo?.count !== undefined
        ? { enrollment: p.designModule.enrollmentInfo.count }
        : {}),
      hasResults: !!j?.hasResults,
    };
    if (p.statusModule?.overallStatus === 'WITHDRAWN')
      rec.notices.push({ kind: 'withdrawal', source: 'clinicaltrials.gov' });
    return rec;
  }

  async arxiv(id: string): Promise<RegistryRecord> {
    const rec: RegistryRecord = { registry: 'arxiv', id, found: false, notices: [] };
    const r = await this.http(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`, {
      userAgent: this.opts.userAgent,
      timeoutMs: this.opts.timeoutMs ?? 15_000,
      maxBytes: 1_000_000,
    });
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    const entry = /<entry>([\s\S]*?)<\/entry>/.exec(r.body)?.[1];
    const title = entry && /<title>([\s\S]*?)<\/title>/.exec(entry)?.[1]?.replace(/\s+/g, ' ').trim();
    if (!entry || !title || /^Error$/i.test(title)) return rec;
    rec.found = true;
    rec.title = title;
    const pub = /<published>([^<]+)<\/published>/.exec(entry)?.[1];
    if (pub) rec.date = pub.slice(0, 10);
    rec.type = 'preprint';
    if (/withdrawn/i.test(/<arxiv:comment[^>]*>([\s\S]*?)<\/arxiv:comment>/.exec(entry)?.[1] ?? ''))
      rec.notices.push({ kind: 'withdrawal', source: 'arxiv' });
    return rec;
  }

  /** Resolve every available identifier (bounded by maxRequests). Errors are recorded, never thrown. */
  async verify(ids: Identifiers): Promise<Verification> {
    const max = this.opts.maxRequests ?? 4;
    const jobs: Array<[string, () => Promise<RegistryRecord>]> = [];
    if (ids.doi) jobs.push(['crossref', () => this.crossref(ids.doi!)]);
    if (ids.pmid) jobs.push(['pubmed', () => this.pubmed(ids.pmid!)]);
    if (ids.nct) jobs.push(['clinicaltrials', () => this.trial(ids.nct!)]);
    if (ids.arxiv) jobs.push(['arxiv', () => this.arxiv(ids.arxiv!)]);
    const records: RegistryRecord[] = [];
    for (const [registry, run] of jobs.slice(0, max)) {
      try {
        records.push(await run());
      } catch (err) {
        records.push({
          registry: registry as RegistryRecord['registry'],
          id: '',
          found: false,
          notices: [],
          error: (err as Error).message.slice(0, 120),
        });
      }
    }
    const notices = records.flatMap((r) => r.notices);
    return {
      records,
      primaryLocated: records.some((r) => r.found),
      retracted: notices.some((n) => n.kind === 'retraction' || n.kind === 'withdrawal'),
      corrected: notices.some((n) => n.kind === 'correction'),
      concern: notices.some((n) => n.kind === 'expression-of-concern'),
      requests: Math.min(jobs.length, max),
    };
  }
}
