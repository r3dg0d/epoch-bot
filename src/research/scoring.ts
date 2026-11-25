import { EVIDENCE_STRENGTH, type Evidence, type MedicalStage } from './evidence.js';

export interface ScoreInput {
  relevance: number; // 0–100 from topic matching
  credibility: number; // 0–1 source credibility
  evidence: Evidence;
  medicalStage: MedicalStage | null;
  medical: boolean;
  ageHours: number;
  duplicates: number; // other outlets/versions reporting the same thing
  si?:
    | { novelty: number; evidenceQuality: number; impact: number; maturity: number; relevance: number }
    | undefined;
}

export interface ScoreResult {
  score: number;
  label: string;
  components: Record<string, number>;
  caps: string[];
  /** ≥ exceptional threshold: must not be published without staff review. */
  needsReview: boolean;
}

export const CLASSIFICATIONS: Array<[number, string]> = [
  [95, 'Exceptional development (requires strong evidence)'],
  [80, 'Potential major breakthrough'],
  [60, 'Significant advancement'],
  [40, 'Noteworthy development'],
  [0, 'Routine development'],
];

export const labelFor = (score: number) => CLASSIFICATIONS.find(([min]) => score >= min)![1];

/**
 * Editorial significance score (0–100). Weighted blend of novelty, evidence quality, significance,
 * impact, replication, relevance, maturity and source credibility — with hard caps so that weak
 * evidence can never produce a "breakthrough" no matter what a model says.
 * This is an editorial assessment, not a scientifically validated measurement.
 */
export function scoreItem(i: ScoreInput, thresholds: { exceptionalReview: number }): ScoreResult {
  const evidence = EVIDENCE_STRENGTH[i.evidence] * 10; // 10–100
  const recency = Math.max(0, 100 - Math.max(0, i.ageHours - 24) * 0.6);
  const novelty = i.si ? i.si.novelty * 10 : Math.max(40, recency);
  const impact = i.si ? i.si.impact * 10 : 40;
  const maturity = i.si ? i.si.maturity * 10 : evidence * 0.8;
  const evidenceQuality = i.si ? Math.min(i.si.evidenceQuality * 10, evidence + 20) : evidence;
  const relevance = i.si ? (i.relevance + i.si.relevance) / 2 : i.relevance;
  const replication = i.evidence === 'replicated' ? 100 : Math.min(60, i.duplicates * 15);
  const credibility = i.credibility * 100;

  const components = {
    novelty: novelty * 0.15,
    evidence: evidenceQuality * 0.2,
    impact: impact * 0.2,
    replication: replication * 0.1,
    relevance: relevance * 0.15,
    maturity: maturity * 0.08,
    credibility: credibility * 0.12,
  };
  let score = Object.values(components).reduce((a, b) => a + b, 0);
  const caps: string[] = [];
  const cap = (max: number, why: string) => {
    if (score > max) {
      score = max;
      caps.push(why);
    }
  };
  if (!i.si) cap(70, 'no detailed analysis available');
  if (i.evidence === 'unverified') cap(45, 'unverified claim');
  if (i.evidence === 'theoretical' || i.evidence === 'expert-commentary') cap(60, 'not primary evidence');
  if (i.evidence === 'preprint') cap(85, 'preprint — not peer-reviewed');
  if (
    i.medical &&
    (i.medicalStage === 'animal' ||
      i.medicalStage === 'cell-culture' ||
      i.evidence === 'animal-study' ||
      i.evidence === 'preclinical')
  ) {
    cap(75, 'preclinical result — not demonstrated in humans');
  }
  if (i.credibility < 0.5) cap(60, 'low source credibility');
  if (i.evidence !== 'replicated' && i.evidence !== 'peer-reviewed' && i.evidence !== 'clinical-trial')
    cap(90, 'exceptional scores need peer review or replication');
  score = Math.round(Math.max(0, Math.min(100, score)));
  return {
    score,
    label: labelFor(score),
    components: Object.fromEntries(Object.entries(components).map(([k, v]) => [k, Math.round(v * 10) / 10])),
    caps,
    needsReview: score >= thresholds.exceptionalReview,
  };
}

const STRONG: Evidence[] = ['peer-reviewed', 'replicated', 'clinical-trial', 'official-announcement'];

/** `major-breakthroughs` gate: high score AND strong evidence AND credible source. */
export function qualifiesAsBreakthrough(
  score: number,
  evidence: Evidence,
  credibility: number,
  threshold: number,
): boolean {
  return score >= threshold && STRONG.includes(evidence) && credibility >= 0.8;
}
