/**
 * Researcher reliability and codename lifecycle.
 *
 * Reliability is the mean of a Beta posterior: (prior_confirmed + confirmed) / (all pseudo-counts).
 * A researcher's finding is confirmed when the model it named is announced or released, and refuted
 * when the finding goes stale or staff mark it debunked. Only original findings are credited.
 *
 * Lifecycle stages, from first sighting to release:
 *   rumored       one independent original report
 *   sighted       backed by concrete evidence: a Radar package-string detection, a screenshot whose
 *                 text names it, a feature flag/endpoint, an arena listing or a code commit
 *   corroborated  two or more independent original researchers, or a researcher plus a primary source
 *   announced     the provider's own blog, docs or trademark filing names it
 *   released      it appears in a provider or aggregator model list
 *   stale         nothing new for 120 days before announcement
 *   debunked      staff decision (sticky)
 */
import type { Signal } from './types.js';

export type Stage = 'rumored' | 'sighted' | 'corroborated' | 'announced' | 'released' | 'debunked' | 'stale';
export const STAGE_ORDER: readonly Stage[] = ['rumored', 'sighted', 'corroborated', 'announced', 'released'];

export interface ReliabilityCounts {
  prior_confirmed: number;
  prior_refuted: number;
  confirmed: number;
  refuted: number;
}

export function reliability(r: ReliabilityCounts): number {
  const a = r.prior_confirmed + r.confirmed;
  const b = r.prior_refuted + r.refuted;
  return a + b > 0 ? a / (a + b) : 0.5;
}

export interface Evidence {
  /** Independent original reports: one entry per researcher (their best). */
  originals: Array<{ researcher: string; reliability: number; at: number; concrete: boolean }>;
  /** Reports that repeat an earlier finding (shown, never counted). */
  reposts: number;
  /** Primary-source appearances. */
  primary: Array<{ signal: Signal; at: number; source: string }>;
  /** Radar package-string detections of the same identifier. */
  radar: Array<{ id: number; lab: string; category: string; at: number }>;
  lastSeen: number;
}

export const STALE_AFTER_MS = 120 * 86_400_000;

export interface Assessment {
  stage: Stage;
  score: number;
  reasons: string[];
}

const has = (e: Evidence, ...signals: Signal[]) => e.primary.some((p) => signals.includes(p.signal));

export function assess(e: Evidence, now: number, current?: Stage): Assessment {
  const reasons: string[] = [];
  if (current === 'debunked') return { stage: 'debunked', score: 0, reasons: ['Marked debunked by staff.'] };
  // Independent researchers: each contributes by reliability, never more than once.
  let doubt = 1;
  for (const o of e.originals) doubt *= 1 - Math.min(0.95, o.reliability * 0.8);
  let score = (1 - doubt) * 70;
  const concrete = e.originals.some((o) => o.concrete);
  if (e.originals.length)
    reasons.push(
      `${e.originals.length} independent original report${e.originals.length === 1 ? '' : 's'}${e.reposts ? ` (${e.reposts} repost${e.reposts === 1 ? '' : 's'} not counted)` : ''}`,
    );
  if (concrete) {
    score += 10;
    reasons.push('concrete evidence (screenshot text, flag or endpoint)');
  }
  if (e.radar.length) {
    score += 35;
    reasons.push(`Radar package-string detection (RADAR-${e.radar[0]!.id})`);
  }
  if (has(e, 'code')) {
    score += 25;
    reasons.push('added to a public repository');
  }
  if (has(e, 'arena')) {
    score += 25;
    reasons.push('listed on an evaluation arena');
  }
  if (has(e, 'app-release')) {
    score += 20;
    reasons.push('named in app release notes');
  }
  if (has(e, 'trademark')) {
    score += 15;
    reasons.push('trademark filing');
  }
  let stage: Stage;
  if (has(e, 'listed')) {
    stage = 'released';
    score = 100;
    reasons.push('listed by a provider or aggregator model API');
  } else if (has(e, 'announced')) {
    stage = 'announced';
    score = Math.max(score, 90);
    reasons.push('named by the provider');
  } else {
    const primary = e.radar.length > 0 || has(e, 'code', 'arena', 'app-release', 'trademark');
    if (e.originals.length >= 2 || (e.originals.length >= 1 && primary)) stage = 'corroborated';
    else if (primary || concrete) stage = 'sighted';
    else stage = 'rumored';
    if (now - e.lastSeen > STALE_AFTER_MS) {
      stage = 'stale';
      reasons.push('no new evidence for 120 days');
    }
  }
  return { stage, score: Math.max(0, Math.min(100, Math.round(score))), reasons };
}

/** Below this confidence a finding stays visible in /radar-intel but does not ask staff for a decision. */
export const MIN_REPORT_SCORE = 35;

/**
 * Whether a stage change deserves staff attention. Announcements always do; other stages need
 * MIN_REPORT_SCORE, which a single report only reaches from a researcher with a good record.
 */
export function reportable(stage: Stage, score: number): boolean {
  if (stage === 'announced') return true;
  return (
    (stage === 'rumored' || stage === 'sighted' || stage === 'corroborated') && score >= MIN_REPORT_SCORE
  );
}

export function confidenceLabel(score: number): string {
  return score >= 85
    ? 'very high'
    : score >= 70
      ? 'high'
      : score >= 50
        ? 'moderate'
        : score >= 30
          ? 'low'
          : 'very low';
}
