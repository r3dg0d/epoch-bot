/**
 * Brier scoring for binary forecasts. Pure functions.
 *
 * Brier score of one forecast p for outcome o ∈ {0, 1}: (p − o)². 0 is perfect; a constant 50% scores 0.25;
 * a confident wrong answer (99%) scores ≈ 0.98. It is a proper scoring rule: a forecaster minimises their
 * expected score only by reporting what they actually believe, so it rewards calibration, not bravado.
 *
 * Time weighting: a member's score on a question is the time-average of their standing forecast's Brier score
 * over the question's open period. Before their first forecast they are scored as an uninformed 50% (0.25),
 * so waiting until the last minute to copy the crowd earns nothing, and early accurate forecasts count most.
 */

export const UNINFORMED_BRIER = 0.25;
/** Members need this many resolved questions before they are ranked (one lucky call is not skill). */
export const MIN_RESOLVED_FOR_RANK = 3;

export const brier = (p: number, outcome: 0 | 1) => (p - outcome) ** 2;

export interface TimedForecast {
  p: number;
  at: number;
}

/** Time-weighted Brier score over [start, end]. Forecasts outside the window are ignored (after end) or clamped. */
export function timeWeightedBrier(
  forecasts: TimedForecast[],
  start: number,
  end: number,
  outcome: 0 | 1,
): number {
  const fs = [...forecasts].filter((f) => f.at <= end).sort((a, b) => a.at - b.at);
  if (!fs.length) return UNINFORMED_BRIER;
  if (end <= start) return brier(fs.at(-1)!.p, outcome);
  let total = 0;
  let cursor = start;
  let current: number | null = null; // null = not yet forecast → uninformed
  for (const f of fs) {
    const at = Math.max(start, f.at);
    if (at > cursor) {
      total += (at - cursor) * (current === null ? UNINFORMED_BRIER : brier(current, outcome));
      cursor = at;
    }
    current = f.p;
  }
  total += (end - cursor) * (current === null ? UNINFORMED_BRIER : brier(current, outcome));
  return total / (end - start);
}

/** Median of the latest forecasts (robust community estimate). */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Parse a member's probability: "70", "70%", "0.7" → 0.7. Must be 1–99 %. */
export function parseProbability(raw: string): number | null {
  const t = raw.trim().replace(/\s+/g, '').replace(/,/g, '.');
  const m = /^(\d{1,2}(?:\.\d+)?|0?\.\d+)(%?)$/.exec(t);
  if (!m) return null;
  let v = Number(m[1]);
  if (m[2] === '%' || v > 1) v = v / 100;
  if (!Number.isFinite(v) || v < 0.01 || v > 0.99) return null;
  return Math.round(v * 1000) / 1000;
}
