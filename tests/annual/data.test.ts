import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { edition, editionYears, endOfDay, founderKey, loadEdition, search } from '../../src/annual/data.js';

const e = edition(2027);
const dir = join(import.meta.dirname, '../../forecasts/2027');
/** The founders' submission as recorded on 30 December 2026. This value must never be edited. */
const BASELINE = '2d986b00dd10b0de63fd9174453b4c762bcf24387e00f7a75dd3844a4d998305';

describe('2027 forecast dataset', () => {
  it('holds exactly 300 Palantir and 50 Vincent predictions with contiguous IDs', () => {
    const ids = (k: string, n: number) =>
      Array.from({ length: n }, (_, i) => `${k}-${String(i + 1).padStart(3, '0')}`);
    expect(e.predictions.map((p) => p.id)).toEqual([...ids('PAL', 300), ...ids('VIN', 50)]);
    expect(e.predictions.every((p) => (founderKey(p) === 'PAL' ? 'Palantir' : 'Vincent') === p.author)).toBe(
      true,
    );
    expect(new Set(e.predictions.map((p) => p.statement)).size).toBe(350);
    expect(editionYears()).toContain(2027);
  });

  it('matches the immutable baseline', () => {
    const raw = readFileSync(join(dir, 'baseline.json'));
    expect(createHash('sha256').update(raw).digest('hex')).toBe(BASELINE);
    expect(e.baselineSha256).toBe(BASELINE);
  });

  it('refuses a changed baseline and a prediction that drifts from it', () => {
    const copy = mkdtempSync(join(tmpdir(), 'annual-'));
    cpSync(dir, copy, { recursive: true });
    const p = join(copy, 'predictions.json');
    const original = readFileSync(p, 'utf8');
    writeFileSync(p, original.replace('"probability": 0.11', '"probability": 0.12'));
    expect(() => loadEdition(2027, copy)).toThrow(/PAL-001 differs/);
    writeFileSync(p, original);
    writeFileSync(join(copy, 'baseline.json'), readFileSync(join(copy, 'baseline.json'), 'utf8') + ' ');
    expect(() => loadEdition(2027, copy)).toThrow(/SHA-256/);
  });

  it('keeps the headline numbers used in the film and announcement', () => {
    const p = (id: string) => e.byId.get(id)!.probability;
    expect(
      [
        'VIN-001',
        'VIN-002',
        'VIN-005',
        'VIN-007',
        'PAL-022',
        'PAL-026',
        'PAL-196',
        'PAL-072',
        'PAL-198',
        'PAL-258',
      ].map(p),
    ).toEqual([0.89, 0.72, 0.67, 0.34, 0.43, 0.26, 0.78, 0.48, 0.27, 0.29]);
  });

  it('has complete, consistent metadata', () => {
    const cats = new Set(e.categories.map((c) => c.key));
    for (const p of e.predictions) {
      expect(p.probability, p.id).toBeGreaterThan(0);
      expect(p.probability, p.id).toBeLessThan(1);
      expect(cats.has(p.category), p.id).toBe(true);
      expect(p.deadline, p.id).toMatch(/^2027-\d\d-\d\d$/);
      expect(p.title.length, p.id).toBeLessThanOrEqual(60);
      expect(p.explanation && p.criteria, p.id).toBeTruthy();
      for (const r of p.related) expect(e.byId.has(r.id) && r.id !== p.id, `${p.id} → ${r.id}`).toBe(true);
    }
    const listed = [...e.highlights, ...e.comparisons.flatMap((c) => c.ids)];
    expect(listed.every((id) => e.byId.has(id))).toBe(true);
    expect(new Set(e.highlights.map((h) => h.slice(0, 3)))).toEqual(new Set(['PAL', 'VIN']));
    expect(e.highlights.length).toBeGreaterThanOrEqual(12);
    expect(e.highlights.length).toBeLessThanOrEqual(20);
  });

  it('searches titles, wording and authors', () => {
    expect(search(e, 'vin-005')[0]!.id).toBe('VIN-005');
    expect(search(e, 'taiwan').length).toBeGreaterThan(2);
    expect(search(e, 'zzzz nothing')).toEqual([]);
  });

  it('ends days in the edition’s time zone, across daylight saving', () => {
    expect(new Date(endOfDay('2027-12-31', e.timezone)).toISOString()).toBe('2028-01-01T08:00:00.000Z');
    expect(new Date(endOfDay('2027-05-31', e.timezone)).toISOString()).toBe('2027-06-01T07:00:00.000Z');
    expect(new Date(endOfDay('2027-03-14', e.timezone)).toISOString()).toBe('2027-03-15T07:00:00.000Z');
  });
});
