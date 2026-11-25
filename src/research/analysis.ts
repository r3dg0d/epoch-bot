import { z } from 'zod';
import type { SiGateway } from '../intelligence/gateway.js';
import { ANALYST_SYSTEM, wrapUntrusted } from '../intelligence/prompts.js';
import { EVIDENCE, MEDICAL_STAGES, type Evidence, type MedicalStage } from './evidence.js';

const tenScale = z.number().min(0).max(10);

/** Structured output contract for SI analysis. Anything that fails validation is discarded. */
export const analysisSchema = z.object({
  summary: z.string().min(20).max(900),
  whyItMatters: z.string().max(600),
  keyFindings: z.array(z.string().max(300)).max(5),
  limitations: z.array(z.string().max(300)).max(5),
  claims: z.array(z.string().max(300)).max(5),
  methodology: z.string().max(400).nullable(),
  implications: z.string().max(500).nullable(),
  developmentStage: z.string().max(120),
  evidence: z.enum(EVIDENCE),
  medicalStage: z.enum(MEDICAL_STAGES).nullable(),
  institutions: z.array(z.string().max(200)).max(8),
  corroboration: z.enum(['none-in-record', 'mentioned-in-record']),
  significance: z.object({
    novelty: tenScale,
    evidenceQuality: tenScale,
    impact: tenScale,
    maturity: tenScale,
    relevance: z.number().min(0).max(100),
  }),
});
export type SiAnalysis = z.infer<typeof analysisSchema>;

export interface AnalysisRecord {
  method: 'si' | 'deterministic';
  model?: string;
  summary: string;
  whyItMatters: string | null;
  keyFindings: string[];
  limitations: string[];
  claims: string[];
  methodology: string | null;
  implications: string | null;
  developmentStage: string;
  evidence?: Evidence;
  medicalStage?: MedicalStage | null;
  institutions: string[];
  corroboration?: string;
  significance?: SiAnalysis['significance'];
}

export interface AnalysisInput {
  title: string;
  abstract?: string | null;
  authors: string[];
  institutions: string[];
  sourceName: string;
  sourceType: string;
  publishedAt?: number | null;
  doi?: string | null;
  url: string;
  topics: string[];
  evidence: Evidence;
}

function firstSentences(text: string, max: number): string {
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [text];
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > max) break;
    out += s;
  }
  return (out || text.slice(0, max)).trim();
}

const STAGE_BY_EVIDENCE: Record<Evidence, string> = {
  'peer-reviewed': 'Published research',
  preprint: 'Early research (preprint)',
  replicated: 'Replicated research',
  'clinical-trial': 'Clinical testing',
  preclinical: 'Preclinical research',
  'animal-study': 'Preclinical research (animal)',
  'laboratory-demonstration': 'Laboratory demonstration',
  'engineering-prototype': 'Prototype / software release',
  'commercial-release': 'Commercial availability',
  'official-announcement': 'Announcement',
  'expert-commentary': 'Commentary',
  theoretical: 'Theoretical',
  unverified: 'Unverified report',
};

/** Model-free analysis: only restates what the record itself contains. */
export function deterministicAnalysis(input: AnalysisInput): AnalysisRecord {
  const abstract = input.abstract?.trim();
  return {
    method: 'deterministic',
    summary: abstract
      ? firstSentences(abstract, 600)
      : 'No abstract or summary was provided by the source. See the original for details.',
    whyItMatters: null,
    keyFindings: [],
    limitations: abstract
      ? []
      : ['Only the title and metadata were available; claims could not be assessed.'],
    claims: [],
    methodology: null,
    implications: null,
    developmentStage: STAGE_BY_EVIDENCE[input.evidence],
    institutions: input.institutions,
  };
}

/**
 * Anti-fabrication check: institutions named by the model must appear in the supplied metadata or
 * abstract. Ungrounded ones are dropped rather than trusted.
 */
export function groundInstitutions(model: string[], input: AnalysisInput): string[] {
  const hay = `${input.institutions.join(' ')} ${input.abstract ?? ''} ${input.title}`.toLowerCase();
  return model.filter((i) => i.length > 2 && hay.includes(i.toLowerCase().slice(0, Math.min(i.length, 24))));
}

export async function siAnalysis(
  gateway: SiGateway,
  guildId: string,
  input: AnalysisInput,
  purpose: 'classification' | 'analysis',
): Promise<AnalysisRecord> {
  const record = {
    title: input.title,
    source: input.sourceName,
    source_type: input.sourceType,
    deterministic_evidence: input.evidence,
    published: input.publishedAt ? new Date(input.publishedAt).toISOString().slice(0, 10) : null,
    doi: input.doi ?? null,
    authors: input.authors.slice(0, 12),
    institutions: input.institutions,
    matched_topics: input.topics,
    abstract: input.abstract ?? null,
  };
  const { block } = wrapUntrusted(input.sourceName, JSON.stringify(record, null, 1), 9000);
  const res = await gateway.complete(
    purpose,
    guildId,
    null,
    {
      system: ANALYST_SYSTEM,
      messages: [
        {
          role: 'user',
          content:
            `Assess this record for The Next Epoch community. Return JSON with keys: summary, whyItMatters, keyFindings, limitations, claims, methodology, implications, developmentStage, evidence (${EVIDENCE.join('|')}), medicalStage (${MEDICAL_STAGES.join('|')}|null), institutions, corroboration (none-in-record|mentioned-in-record), significance {novelty, evidenceQuality, impact, maturity (0-10), relevance (0-100)}.\n` +
            'If the abstract is missing, say so in limitations and keep findings empty.\n\n' +
            block,
        },
      ],
      maxTokens: 1200,
      schema: analysisSchema,
      effort: purpose === 'analysis' ? 'medium' : 'low',
    },
    { cache: true },
  );
  const a = res.parsed!;
  return {
    method: 'si',
    model: res.model,
    summary: a.summary,
    whyItMatters: a.whyItMatters || null,
    keyFindings: input.abstract ? a.keyFindings : [],
    limitations: a.limitations,
    claims: input.abstract ? a.claims : [],
    methodology: a.methodology,
    implications: a.implications,
    developmentStage: a.developmentStage,
    evidence: a.evidence,
    medicalStage: a.medicalStage,
    institutions: [...new Set([...input.institutions, ...groundInstitutions(a.institutions, input)])].slice(
      0,
      8,
    ),
    corroboration: a.corroboration,
    significance: a.significance,
  };
}
