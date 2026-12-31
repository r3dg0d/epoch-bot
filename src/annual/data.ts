import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { findAssetsDir } from '../emojis/generator.js';

/**
 * Annual founder forecasts, read from `forecasts/<year>/`. `baseline.json` is the founders' exact submission and
 * never changes: its SHA-256 is stored beside it, in edition.json and, on first use, in the database.
 */
export interface Prediction {
  id: string;
  number: number;
  author: string;
  statement: string;
  probability: number;
  confidence: string;
  title: string;
  explanation: string;
  category: string;
  tags: string[];
  deadline: string;
  lateData: boolean;
  criteria: string;
  criteriaVersion: number;
  sources: string[];
  related: { id: string; type: string; note?: string }[];
}
interface Founder {
  key: string;
  name: string;
  count: number;
  focus: string;
  premise?: string;
}
interface Comparison {
  theme: string;
  ids: string[];
  kind: 'agree' | 'differ';
  note: string;
}
interface EditionFile {
  year: number;
  title: string;
  tagline: string;
  timezone: string;
  site: string;
  baselineSha256: string;
  founders: Founder[];
  categories: { key: string; name: string }[];
  highlights: string[];
  comparisons: Comparison[];
}
export interface Edition extends EditionFile {
  predictions: Prediction[];
  byId: Map<string, Prediction>;
  categoryNames: Map<string, string>;
}

const root = () => join(findAssetsDir(), '..', '..', 'forecasts');
const BASE_FIELDS = ['number', 'author', 'statement', 'probability', 'confidence'] as const;

/** Load and verify one edition. Any drift from the recorded baseline is an error, never a silent correction. */
export function loadEdition(year: number, dir = join(root(), String(year))): Edition {
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  const file = JSON.parse(read('edition.json')) as EditionFile;
  const baseline = read('baseline.json');
  const sha = createHash('sha256').update(baseline).digest('hex');
  if (sha !== file.baselineSha256 || sha !== read('baseline.sha256').split(/\s/)[0])
    throw new Error(`The ${year} forecast baseline does not match its recorded SHA-256.`);
  const base = (JSON.parse(baseline) as { predictions: Prediction[] }).predictions;
  const predictions = JSON.parse(read('predictions.json')) as Prediction[];
  const byId = new Map(predictions.map((p) => [p.id, p]));
  if (byId.size !== base.length || predictions.length !== base.length)
    throw new Error(`The ${year} forecast dataset and baseline have different predictions.`);
  for (const b of base) {
    const p = byId.get(b.id);
    if (!p || BASE_FIELDS.some((k) => p[k] !== b[k]))
      throw new Error(`Forecast ${b.id} differs from the founders’ submission.`);
  }
  return { ...file, predictions, byId, categoryNames: new Map(file.categories.map((c) => [c.key, c.name])) };
}

const cache = new Map<number, Edition>();
export function edition(year: number): Edition {
  let e = cache.get(year);
  if (!e) cache.set(year, (e = loadEdition(year)));
  return e;
}

/** Packaged editions, newest first. */
export function editionYears(): number[] {
  if (!existsSync(root())) return [];
  return readdirSync(root())
    .filter((d) => /^\d{4}$/.test(d))
    .map(Number)
    .sort((a, b) => b - a);
}
export const currentEdition = (): Edition => edition(editionYears()[0] ?? 2027);

export const founderKey = (p: Prediction) => p.id.slice(0, 3);

/** Every word must appear somewhere in the prediction. */
export function search(e: Edition, query: string): Prediction[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 12);
  if (!words.length) return [];
  return e.predictions
    .map((p) => {
      const title = `${p.id} ${p.title}`.toLowerCase();
      const all = `${title} ${p.statement} ${p.explanation} ${p.tags.join(' ')} ${p.author} ${
        e.categoryNames.get(p.category) ?? ''
      }`.toLowerCase();
      return {
        p,
        score: words.every((w) => all.includes(w)) ? 1 + words.filter((w) => title.includes(w)).length : 0,
      };
    })
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score || a.p.id.localeCompare(b.p.id))
    .map((r) => r.p);
}

/** Midnight that ends a calendar day in a time zone. */
export function endOfDay(date: string, tz: string): number {
  const utc = Date.parse(`${date}T00:00:00Z`) + 864e5;
  const offset = (at: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      })
        .formatToParts(at)
        .map((p) => [p.type, Number(p.value)]),
    ) as Record<string, number>;
    return Date.UTC(parts.year!, parts.month! - 1, parts.day, parts.hour, parts.minute, parts.second) - at;
  };
  return utc - offset(utc - offset(utc));
}
export const localDate = (at: number, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(at);
