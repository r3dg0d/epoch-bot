/**
 * EPOCH 2.0 editorial model.
 *
 * Three independent evidence axes — never merged into one "certainty" claim:
 *   1. Source class        — what kind of document this is.
 *   2. Verification status — what EPOCH has been able to establish about the claim.
 *   3. Research maturity   — field-specific (medicine · engineering · science).
 *
 * Editorial priority: five 0–10 dimensions (impact, evidence, novelty, relevance, maturity) weighted to a
 * 0–100 score, then evidence *gates* that override the number (an unverified claim can never become a
 * breakthrough, however exciting). Every score carries its breakdown and a short rationale.
 */
import { isMedical, type Evidence, type MedicalStage } from './evidence.js';

export const SOURCE_CLASSES = [
  'official-announcement',
  'peer-reviewed',
  'preprint',
  'trial-registry',
  'regulatory',
  'technical-report',
  'journalism',
  'expert-commentary',
  'social',
] as const;
export type SourceClass = (typeof SOURCE_CLASSES)[number];

export const VERIFICATION = [
  'unverified',
  'primary-located',
  'source-grounded',
  'corroborated',
  'replicated',
  'disputed',
  'corrected',
  'retracted',
] as const;
export type Verification = (typeof VERIFICATION)[number];

export const MATURITY = {
  medicine: [
    'computational',
    'in-vitro',
    'animal',
    'human-observational',
    'early-clinical',
    'controlled-clinical',
    'regulatory-approval',
    'established-use',
  ],
  engineering: [
    'concept',
    'simulation',
    'lab-prototype',
    'integrated-prototype',
    'field-demonstration',
    'pilot-deployment',
    'commercial-deployment',
  ],
  science: ['theoretical', 'preliminary-finding', 'peer-reviewed-finding', 'replicated-finding'],
} as const;
export type MaturityField = keyof typeof MATURITY;

export const LABELS: Record<string, string> = {
  'official-announcement': 'Official announcement',
  'peer-reviewed': 'Peer-reviewed publication',
  preprint: 'Preprint',
  'trial-registry': 'Clinical trial registry',
  regulatory: 'Regulatory decision',
  'technical-report': 'Technical report / release',
  journalism: 'Independent journalism',
  'expert-commentary': 'Expert commentary',
  social: 'Social discussion',
  unverified: 'Unverified',
  'primary-located': 'Primary source located',
  'source-grounded': 'Source-grounded',
  corroborated: 'Independently corroborated',
  replicated: 'Independently replicated',
  disputed: 'Disputed',
  corrected: 'Corrected',
  retracted: 'Retracted',
  computational: 'Computational hypothesis',
  'in-vitro': 'In vitro research',
  animal: 'Animal research',
  'human-observational': 'Human observational research',
  'early-clinical': 'Early clinical trial',
  'controlled-clinical': 'Controlled clinical trial',
  'regulatory-approval': 'Regulatory approval',
  'established-use': 'Established clinical use',
  concept: 'Concept',
  simulation: 'Simulation',
  'lab-prototype': 'Laboratory prototype',
  'integrated-prototype': 'Integrated prototype',
  'field-demonstration': 'Field demonstration',
  'pilot-deployment': 'Pilot deployment',
  'commercial-deployment': 'Commercial deployment',
  theoretical: 'Theoretical',
  'preliminary-finding': 'Preliminary finding',
  'peer-reviewed-finding': 'Peer-reviewed finding',
  'replicated-finding': 'Replicated finding',
};
export const label = (k: string | null | undefined) => (k ? (LABELS[k] ?? k) : 'Unknown');

// ── Classification ────────────────────────────────────────────────────────────

const PRIMARY: SourceClass[] = [
  'official-announcement',
  'peer-reviewed',
  'preprint',
  'trial-registry',
  'regulatory',
  'technical-report',
];

/** Source class from the adapter's source type, an explicit registry override, and evidence. */
export function sourceClassOf(sourceType: string, evidence: string | null, override?: unknown): SourceClass {
  if (typeof override === 'string' && (SOURCE_CLASSES as readonly string[]).includes(override))
    return override as SourceClass;
  if (evidence === 'expert-commentary') return 'expert-commentary';
  switch (sourceType) {
    case 'journal':
      return evidence === 'preprint' ? 'preprint' : 'peer-reviewed';
    case 'preprint':
      return 'preprint';
    case 'clinical-trial':
      return 'trial-registry';
    case 'official':
      return 'official-announcement';
    case 'release':
      return 'technical-report';
    case 'blog':
      return 'expert-commentary';
    case 'social':
      return 'social';
    default:
      return 'journalism';
  }
}

export function verificationOf(i: {
  sourceClass: SourceClass;
  evidence: string | null;
  flagged: string | null;
  independentSources: number;
  primaryLocated: boolean;
}): Verification {
  if (i.flagged === 'retraction') return 'retracted';
  if (i.flagged === 'correction') return 'corrected';
  if (i.flagged === 'contradiction') return 'disputed';
  if (i.evidence === 'replicated') return 'replicated';
  if (!PRIMARY.includes(i.sourceClass)) return i.primaryLocated ? 'primary-located' : 'unverified';
  return i.independentSources >= 2 ? 'corroborated' : 'source-grounded';
}

const ENGINEERING_TOPICS =
  /robot|space|fusion|energy|quantum|semiconductor|comput|material|nanotech|manufactur|transport|launch|bci|brain-computer|virtual|augmented|local-models|si-development|automation/;

export function maturityFieldOf(topics: string[]): MaturityField {
  if (isMedical(topics)) return 'medicine';
  if (topics.some((t) => ENGINEERING_TOPICS.test(t))) return 'engineering';
  return 'science';
}

const MED_STAGE: Partial<Record<MedicalStage, string>> = {
  'cell-culture': 'in-vitro',
  animal: 'animal',
  'phase-1': 'early-clinical',
  'phase-2': 'early-clinical',
  'phase-3': 'controlled-clinical',
  'regulatory-approval': 'regulatory-approval',
  'commercially-available': 'established-use',
};

/** Field-specific maturity from structured stage data first, then conservative text cues. */
export function maturityOf(
  field: MaturityField,
  i: { evidence: string | null; medicalStage: MedicalStage | null; sourceClass: SourceClass; text: string },
): string | null {
  const t = i.text.toLowerCase();
  if (field === 'medicine') {
    if (i.medicalStage && MED_STAGE[i.medicalStage]) return MED_STAGE[i.medicalStage]!;
    if (i.sourceClass === 'regulatory' && /\bapprov/.test(t)) return 'regulatory-approval';
    if (/\brandomi[sz]ed|placebo-controlled|double-blind/.test(t)) return 'controlled-clinical';
    if (/\bphase (i|1|ii|2)\b|first-in-human|pilot trial/.test(t)) return 'early-clinical';
    if (/\bcohort|observational|biobank|association stud|cross-sectional|registry data/.test(t))
      return 'human-observational';
    if (/\bmice\b|\bmouse\b|\brats?\b|murine|primate|zebrafish|\bc\. elegans|drosophila/.test(t))
      return 'animal';
    if (/\bin vitro|cell line|organoid|cultured cells|fibroblasts/.test(t)) return 'in-vitro';
    if (/\bin silico|computational(ly)?|predicted|machine learning model|docking/.test(t))
      return 'computational';
    return i.evidence === 'clinical-trial' ? 'early-clinical' : null;
  }
  if (field === 'engineering') {
    if (
      /\bgenerally available|now available|commercial(ly)? (launch|available|deploy)|in production|shipping\b/.test(
        t,
      )
    )
      return 'commercial-deployment';
    if (/\bpilot (plant|program|deployment|project)/.test(t)) return 'pilot-deployment';
    if (/\bfield (test|trial)|demonstrat|in orbit|landed|test flight|maiden flight|first light/.test(t))
      return 'field-demonstration';
    if (/\bintegrated (system|prototype)|full-scale prototype/.test(t)) return 'integrated-prototype';
    if (/\bprototype|bench(top)?|laboratory demonstration/.test(t)) return 'lab-prototype';
    if (/\bsimulat|digital twin|numerical model/.test(t)) return 'simulation';
    if (/\bconcept|proposal|propose[sd]?\b|design study/.test(t)) return 'concept';
    if (i.sourceClass === 'technical-report') return 'commercial-deployment';
    return null;
  }
  if (i.evidence === 'replicated') return 'replicated-finding';
  if (i.evidence === 'theoretical') return 'theoretical';
  if (i.sourceClass === 'peer-reviewed') return 'peer-reviewed-finding';
  if (i.sourceClass === 'preprint') return 'preliminary-finding';
  return null;
}

// ── Editorial priority ───────────────────────────────────────────────────────

export interface Weights {
  impact: number;
  evidence: number;
  novelty: number;
  relevance: number;
  maturity: number;
}
export const DEFAULT_WEIGHTS: Weights = {
  impact: 0.3,
  evidence: 0.25,
  novelty: 0.2,
  relevance: 0.15,
  maturity: 0.1,
};

export interface Bands {
  archive: number;
  topic: number;
  daily: number;
  major: number;
  flash: number;
}
export const DEFAULT_BANDS: Bands = { archive: 40, topic: 60, daily: 75, major: 85, flash: 92 };

export type Band = 'reject' | 'archive' | 'topic' | 'daily' | 'major' | 'flash';

export interface EditorialInput {
  sourceClass: SourceClass;
  verification: Verification;
  field: MaturityField;
  maturity: string | null;
  /** 0–100 topic relevance from the deterministic classifier. */
  relevance: number;
  topics: string[];
  title: string;
  text: string;
  /** First report of its event (false for coverage/follow-ups of an already-known development). */
  firstReport: boolean;
  /** Model assessment (0–10 scales; relevance 0–100), when a free model analysed the item. */
  si?:
    | { novelty: number; evidenceQuality: number; impact: number; maturity: number; relevance: number }
    | undefined;
}

export interface Editorial {
  dimensions: Weights;
  total: number;
  band: Band;
  gates: string[];
  rationale: string[];
  routine: boolean;
  setback: boolean;
  needsReview: boolean;
}

const EVIDENCE_BASE: Record<SourceClass, number> = {
  regulatory: 9,
  'peer-reviewed': 7,
  'trial-registry': 6,
  'official-announcement': 6,
  'technical-report': 5,
  preprint: 4,
  journalism: 3,
  'expert-commentary': 3,
  social: 1,
};

const ROUTINE =
  /\b(weekly|monthly) (roundup|digest|update|newsletter)|\bthis week in\b|\bpatch release\b|\bstable (kernel|release)\b|^linux \d|\bv?\d+\.\d+\.\d+(-rc\d+)?\b|\bmaintenance release\b|\bcall for (papers|proposals|applications)\b|\bwebinar\b|\bjob opening/i;
const SETBACK =
  /\b(fail(ed|s|ure)?|halt(ed|s)?|terminated|discontinued|delay(ed|s)?|scrub(bed)?|anomal(y|ies)|retract(ed|ion)|withdrawn|did not meet|missed (its )?primary endpoint|no significant|adverse events?|recall(ed)?|setback|cancel(l)?ed)\b/i;
const HIGH_IMPACT =
  /\b(approv(al|ed)|phase (3|iii)|first[- ](ever|time|in[- ]human)|record|milestone|breakthrough|landed|landing|net energy|ignition|error[- ]correct(ed|ion)|launch(ed)?|vaccine|cure)\b/i;

const FAMILY_IMPACT: Array<[RegExp, number]> = [
  [/longevity|aging|ageing|rejuvenation|senolytic|reprogramming|gene|clinical/, 6],
  [/^si$|synthetic-intelligence|agi|asi|alignment|singularity|recursive/, 6],
  [/fusion|energy/, 6],
  [/space|mars|lunar|astronomy|astrobiology/, 5],
  [/quantum/, 5],
  [/robot|automation/, 5],
  [/bci|brain-computer|neuro|connectomics/, 5],
  [/security|cyber/, 5],
];

const clamp = (n: number) => Math.max(0, Math.min(10, n));
const maturityScore = (field: MaturityField, m: string | null) => {
  if (!m) return 3;
  const list = MATURITY[field] as readonly string[];
  const i = list.indexOf(m);
  return i < 0 ? 3 : Math.round(((i + 1) / list.length) * 10);
};

export function editorialScore(
  i: EditorialInput,
  weights: Weights = DEFAULT_WEIGHTS,
  bands: Bands = DEFAULT_BANDS,
): Editorial {
  const text = `${i.title} ${i.text}`;
  const routine = ROUTINE.test(i.title);
  const setback = SETBACK.test(text);
  const rationale: string[] = [];

  // Evidence: source class adjusted by verification; a model may only lower it.
  let evidence = EVIDENCE_BASE[i.sourceClass];
  if (i.verification === 'primary-located') evidence = Math.max(evidence, 4);
  if (i.verification === 'corroborated') evidence += 1;
  if (i.verification === 'replicated') evidence += 2;
  if (i.verification === 'disputed') evidence -= 3;
  if (i.verification === 'corrected') evidence -= 1;
  if (i.verification === 'retracted') evidence = 0;
  if (i.si) evidence = Math.min(evidence, i.si.evidenceQuality + 1);
  evidence = clamp(evidence);
  rationale.push(`evidence ${evidence}/10 — ${label(i.sourceClass)}, ${label(i.verification).toLowerCase()}`);

  // Impact: model estimate when available, else topic-family prior with conservative cues.
  const prior = FAMILY_IMPACT.find(([re]) => i.topics.some((t) => re.test(t)))?.[1] ?? 4;
  let impact = i.si ? i.si.impact : Math.min(7, prior + (HIGH_IMPACT.test(text) ? 1 : 0));
  if (routine) impact = Math.min(impact, 3);
  impact = clamp(impact);
  rationale.push(`impact ${impact}/10${i.si ? ' (model assessment)' : ' (topic prior)'}`);

  // Novelty: recency alone never counts. Coverage of a known event and routine releases score low.
  let novelty = i.si ? i.si.novelty : 5;
  if (!i.firstReport) novelty = Math.min(novelty, 4);
  if (routine) novelty = Math.min(novelty, 2);
  novelty = clamp(novelty);
  rationale.push(
    `novelty ${novelty}/10${i.firstReport ? '' : ' (already-known event)'}${routine ? ' (routine)' : ''}`,
  );

  const relevance = clamp(Math.round((i.si ? (i.relevance + i.si.relevance) / 2 : i.relevance) / 10));
  rationale.push(`relevance ${relevance}/10`);
  const maturity = clamp(maturityScore(i.field, i.maturity));
  rationale.push(`maturity ${maturity}/10 — ${label(i.maturity)}`);

  const dimensions = { impact, evidence, novelty, relevance, maturity };
  let total = Math.round(
    (Object.keys(weights) as Array<keyof Weights>).reduce((a, k) => a + weights[k] * dimensions[k] * 10, 0),
  );

  // Evidence gates — these override the number.
  const gates: string[] = [];
  const cap = (max: number, why: string) => {
    if (total > max) {
      total = max;
      gates.push(why);
    }
  };
  if (i.verification === 'retracted') cap(0, 'retracted');
  if (i.sourceClass === 'social')
    cap(bands.topic - 1, 'social post — discovery lead only, never published as evidence');
  if (i.verification === 'unverified') cap(bands.topic - 1, 'unverified claim — archived, not published');
  if (i.verification === 'disputed') cap(bands.topic - 1, 'disputed claim');
  if (!i.si) cap(bands.topic - 1, 'no model analysis — archived, never auto-published');
  if (i.sourceClass === 'preprint') cap(bands.major - 1, 'preprint — not eligible for major/FLASH');
  if (i.field === 'medicine' && ['computational', 'in-vitro', 'animal'].includes(i.maturity ?? ''))
    cap(bands.major - 1, 'preclinical — not demonstrated in humans');
  const strong: SourceClass[] = [
    'peer-reviewed',
    'regulatory',
    'trial-registry',
    'official-announcement',
    'technical-report',
  ];
  if (
    !strong.includes(i.sourceClass) ||
    !['source-grounded', 'corroborated', 'replicated'].includes(i.verification)
  )
    cap(bands.major - 1, 'major developments need a primary source');
  if (!['corroborated', 'replicated'].includes(i.verification) && i.sourceClass !== 'regulatory')
    cap(bands.flash - 1, 'FLASH requires independent corroboration or a regulatory decision');

  const band: Band =
    total >= bands.flash
      ? 'flash'
      : total >= bands.major
        ? 'major'
        : total >= bands.daily
          ? 'daily'
          : total >= bands.topic
            ? 'topic'
            : total >= bands.archive
              ? 'archive'
              : 'reject';
  // Consequential medical claims and every FLASH not backed by a regulator or replication get human review.
  const needsReview = band === 'flash' && (i.field === 'medicine' || i.verification !== 'replicated');
  return { dimensions, total, band, gates, rationale, routine, setback, needsReview };
}

export const BAND_LABEL: Record<Band, string> = {
  reject: 'Rejected',
  archive: 'Archived',
  topic: 'Topic channel',
  daily: 'Daily briefing candidate',
  major: 'Major development',
  flash: 'EPOCH FLASH',
};

/** Convert legacy evidence to the parts the new model needs (for items analysed before EPOCH 2.0). */
export function legacyEvidence(e: string | null): Evidence {
  return (e as Evidence) ?? 'unverified';
}
