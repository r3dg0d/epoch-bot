import type { RawItem, SourceType } from './sources/types.js';

export const EVIDENCE = [
  'peer-reviewed',
  'preprint',
  'replicated',
  'clinical-trial',
  'preclinical',
  'animal-study',
  'laboratory-demonstration',
  'engineering-prototype',
  'commercial-release',
  'official-announcement',
  'expert-commentary',
  'theoretical',
  'unverified',
] as const;
export type Evidence = (typeof EVIDENCE)[number];

export const EVIDENCE_LABELS: Record<Evidence, string> = {
  'peer-reviewed': 'Peer-reviewed research',
  preprint: 'Preprint (not peer-reviewed)',
  replicated: 'Independently replicated finding',
  'clinical-trial': 'Clinical trial',
  preclinical: 'Preclinical research',
  'animal-study': 'Animal study',
  'laboratory-demonstration': 'Laboratory demonstration',
  'engineering-prototype': 'Engineering prototype',
  'commercial-release': 'Commercial release',
  'official-announcement': 'Official announcement',
  'expert-commentary': 'Expert commentary',
  theoretical: 'Theoretical proposal',
  unverified: 'Unverified claim',
};

export const MEDICAL_STAGES = [
  'cell-culture',
  'animal',
  'phase-1',
  'phase-2',
  'phase-3',
  'regulatory-approval',
  'commercially-available',
] as const;
export type MedicalStage = (typeof MEDICAL_STAGES)[number];

export const MEDICAL_STAGE_LABELS: Record<MedicalStage, string> = {
  'cell-culture': 'Cell culture (in vitro)',
  animal: 'Animal experiments',
  'phase-1': 'Phase I clinical trial',
  'phase-2': 'Phase II clinical trial',
  'phase-3': 'Phase III clinical trial',
  'regulatory-approval': 'Regulatory approval',
  'commercially-available': 'Commercially available',
};

/** Evidence strength ordering used to keep the *more conservative* of two classifications. */
export const EVIDENCE_STRENGTH: Record<Evidence, number> = {
  replicated: 10,
  'clinical-trial': 8,
  'peer-reviewed': 8,
  'official-announcement': 6,
  'commercial-release': 6,
  'engineering-prototype': 5,
  'laboratory-demonstration': 5,
  preclinical: 4,
  'animal-study': 4,
  preprint: 3,
  'expert-commentary': 2,
  theoretical: 2,
  unverified: 1,
};

const has = (re: RegExp, s: string) => re.test(s);

export function detectMedicalStage(text: string, extra?: Record<string, unknown>): MedicalStage | null {
  const phases = Array.isArray(extra?.phases) ? (extra.phases as string[]).join(' ') : '';
  const t = `${text} ${phases}`;
  if (has(/\b(FDA|EMA|MHRA)\b.{0,40}\b(approv|authori[sz])|\bapproved by the (FDA|EMA)\b/i, t))
    return 'regulatory-approval';
  if (has(/\bPHASE3\b|\bphase\s*(3|III)\b/i, t)) return 'phase-3';
  if (has(/\bPHASE2\b|\bphase\s*(2|II)\b/i, t)) return 'phase-2';
  if (has(/\bPHASE1\b|\bEARLY_PHASE1\b|\bphase\s*(1|I)\b|first-in-human/i, t)) return 'phase-1';
  if (
    has(
      /\b(mice|mouse|murine|rats?|rodents?|primates?|macaques?|zebrafish|C\. elegans|Drosophila|nematodes?|in vivo)\b/i,
      t,
    )
  )
    return 'animal';
  if (has(/\b(in vitro|cell culture|cultured cells|cell lines?|fibroblasts|organoids?)\b/i, t))
    return 'cell-culture';
  return null;
}

/**
 * Deterministic evidence classification from source type, publication types and text cues.
 * Conservative by design: a press release is never peer review, a preprint never becomes peer-reviewed,
 * and an animal result is never labelled a human result.
 */
export function classifyEvidence(
  item: RawItem,
  sourceTier: string,
): { evidence: Evidence; medicalStage: MedicalStage | null } {
  const text = `${item.title}\n${item.abstract ?? ''}`;
  const pubTypes = Array.isArray(item.extra?.pubTypes) ? (item.extra.pubTypes as string[]).join(' ') : '';
  const medicalStage = detectMedicalStage(text, item.extra);
  const byType: Record<SourceType, Evidence> = {
    preprint: 'preprint',
    journal: 'peer-reviewed',
    'clinical-trial': 'clinical-trial',
    official: 'official-announcement',
    release: 'engineering-prototype',
    blog: 'official-announcement',
    news: 'unverified',
    web: 'unverified',
    social: 'unverified',
  };
  let evidence = byType[item.sourceType];
  if (item.sourceType === 'journal') {
    if (/\b(Comment|Editorial|Letter|News|Interview)\b/i.test(pubTypes)) evidence = 'expert-commentary';
    else if (/\bReview\b/i.test(pubTypes) && !/Systematic|Meta-Analysis/i.test(pubTypes))
      evidence = 'expert-commentary';
    else if (/Clinical Trial|Randomized Controlled Trial/i.test(pubTypes)) evidence = 'clinical-trial';
    else if (/\b(replicat\w+|reproduc\w+)\b.{0,40}\b(independent|finding|result)/i.test(text))
      evidence = 'replicated';
    else if (medicalStage === 'animal') evidence = 'animal-study';
    else if (medicalStage === 'cell-culture') evidence = 'preclinical';
  }
  if (item.sourceType === 'news' && sourceTier === 'priority') evidence = 'official-announcement';
  if (
    evidence === 'unverified' &&
    /\b(we propose|theoretical|thought experiment|conjecture|framework for)\b/i.test(text)
  )
    evidence = 'theoretical';
  return { evidence, medicalStage };
}

/** Keep whichever classification makes the weaker claim — SI analysis can never upgrade evidence. */
export function moreConservative(a: Evidence, b: Evidence | undefined): Evidence {
  if (!b) return a;
  return EVIDENCE_STRENGTH[b] < EVIDENCE_STRENGTH[a] ? b : a;
}

export function isMedical(topics: string[]): boolean {
  return topics.some((t) =>
    [
      'longevity',
      'anti-aging',
      'biological-immortality',
      'cellular-rejuvenation',
      'regenerative-medicine',
      'genetic-engineering',
      'cryonics',
    ].includes(t),
  );
}
