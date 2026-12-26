/**
 * Decides whether a model is already public, so Radar and Radar Intel never present an old model as a
 * discovery. OpenRouter alone cannot answer this: it drops retired models, and repositories keep adding
 * mentions of them (a new test for gpt-3.5-turbo is not news).
 *
 * A model is known when any of these holds:
 * - it is, or is an alias or dated snapshot of, an entry in a model list Radar has read;
 * - it is in the checked-in catalogue of models public on CATALOGUE_DATE;
 * - its own date suffix is more than 60 days old;
 * - it is a bare version ("gpt-6.3") of which a variant is listed;
 * - a newer version of the same line has been listed for more than 60 days.
 */
import { parseJson, type Database } from '../database/db.js';
import { canonicalId, codenameSegment } from './intel/extract.js';
import { CATALOGUE_DATE, PUBLIC_MODELS } from './knownModels.js';

/** Accounts that speak for a lab: a post there is the announcement, not a finding. */
export const OFFICIAL_ACCOUNTS = new Set(
  'openai openaidevs chatgptapp anthropicai claudeai claudedevs googledeepmind googleai googleaistudio geminiapp googleaidevs xai grok aiatmeta deepseek_ai mistralai alibaba_qwen kimi_moonshot zai_org minimax_ai'.split(
    ' ',
  ),
);

const DAY = 86_400_000;
export const OLD_AFTER_MS = 60 * DAY;

/** A leak known publicly for longer than this is not a discovery. */
export const OLD_LEAK_MS = 14 * DAY;
const PREFIX = 'radar:release:';

/** Answer of the web double-check (`releaseCheck.ts`) for one name. */
export interface ReleaseCheck {
  at: number;
  /** released: a lab's own page or account names it. none: no release found. failed: nothing answered. */
  verdict: 'released' | 'none' | 'failed';
  /** When the release was published, if the source is dated. */
  releasedAt: number | null;
  /** Earliest public post found that names it. */
  firstPublic: number | null;
  source: string | null;
  url: string | null;
  checked: string[];
  failed: string[];
}

export function readCheck(db: Database, name: string): ReleaseCheck | null {
  const row = db.get<{ value: string }>('SELECT value FROM runtime_state WHERE key = ?', [
    PREFIX + canonicalId(name),
  ]);
  return row ? parseJson<ReleaseCheck | null>(row.value, null) : null;
}

export function storeCheck(db: Database, id: string, check: ReleaseCheck) {
  db.run('INSERT OR REPLACE INTO runtime_state (key, value) VALUES (?, ?)', [
    PREFIX + id,
    JSON.stringify(check),
  ]);
}

/** Tiers are compared like for like: a new Haiku is not old because a newer Opus exists. */
const TIERS = new Set('opus sonnet haiku fable mythos pro flash lite ultra nano mini'.split(' '));
/** Products with their own version numbers ("gpt-image-1.5" is not older than "gpt-5"). */
const PRODUCTS = new Set(
  'image images imagine video audio realtime live tts transcribe embedding oss codex chat search omni agent build banana'.split(
    ' ',
  ),
);

interface Version {
  family: string;
  version: string;
  tiers: string[];
  products: string;
  /** Names a version and nothing else, like "gpt-6.3". */
  bare: boolean;
  /** Has a word that is neither a tier nor a plain descriptor, so it may be a new variant. */
  novelWord: boolean;
}

export function parseVersion(id: string): Version | null {
  const [family, ...segments] = id.split('-');
  if (!family || !/^(?:gpt|claude|gemini|grok|glm)$/.test(family)) return null;
  // Only a leading number is the version: in "claude-onigiri-eap-2" the 2 counts builds of a codename.
  const at = segments.findIndex((s) => !TIERS.has(s) && !PRODUCTS.has(s));
  const version = /^(\d{1,2}(?:\.\d{1,2})?)o?$/.exec(segments[at] ?? '')?.[1];
  if (!version) return null;
  const words = segments.filter((s) => /^[a-z]+$/.test(s));
  return {
    family,
    version,
    tiers: words.filter((w) => TIERS.has(w)).sort(),
    products: words
      .filter((w) => PRODUCTS.has(w))
      .sort()
      .join(' '),
    bare: segments.length === 1,
    novelWord: words.some((w) => !TIERS.has(w) && !PRODUCTS.has(w) && codenameSegment(w)),
  };
}

/** Newer both as a decimal and as major.minor: "4.20" is ambiguous, so it never outranks "4.7". */
function newer(a: string, b: string): boolean {
  const [a1 = 0, a2 = 0] = a.split('.').map(Number);
  const [b1 = 0, b2 = 0] = b.split('.').map(Number);
  return Number(a) > Number(b) && (a1 > b1 || (a1 === b1 && a2 > b2));
}

const DATE = /-(20\d{2})-?(0[1-9]|1[0-2])-?(0[1-9]|[12]\d|3[01])(?=$|-)/;

export class KnownModels {
  private readonly listed = new Map<string, number>();
  private readonly versions: Array<Version & { id: string; at: number }> = [];

  constructor(
    listed: Iterable<{ identifier: string; at: number }>,
    private readonly db?: Database,
  ) {
    for (const { identifier, at } of listed) {
      const id = canonicalId(identifier);
      if (at < (this.listed.get(id) ?? Infinity)) this.listed.set(id, at);
    }
    for (const [id, at] of this.listed) {
      const v = parseVersion(id);
      if (v) this.versions.push({ ...v, id, at });
    }
  }

  /** Everything the model-list sources have ever listed, with the earliest date for each. */
  static load(db: Database): KnownModels {
    return new KnownModels(
      db.all<{ identifier: string; at: number }>(
        `SELECT m.identifier, MIN(COALESCE(i.published_at, i.fetched_at)) AS at
         FROM intel_mentions m JOIN intel_items i ON i.id = m.item_id JOIN intel_sources s ON s.id = i.source
         WHERE s.signal = 'listed' AND m.kind = 'model' GROUP BY m.identifier`,
      ),
      db,
    );
  }

  /** Why a detection in public code is not news, including what the web double-check found. */
  releasedReason(identifier: string, now: number): string | null {
    const why = this.reason(identifier, now);
    if (why || !this.db) return why;
    const check = readCheck(this.db, identifier);
    return check?.verdict === 'released'
      ? `already released according to ${check.source ?? 'a public source'}`
      : null;
  }

  /** Why the model is already public, or null when it may be new. */
  reason(identifier: string, now: number): string | null {
    const id = canonicalId(identifier.replace(/^.*\//, ''));
    const base = id.replace(DATE, '').replace(/-latest$/, '');
    for (const name of new Set([id, base])) {
      if (this.listed.has(name)) return `${name} is already on a public model list`;
      if (now >= CATALOGUE_DATE && PUBLIC_MODELS.has(name)) return `${name} was already public`;
    }
    const date = DATE.exec(id);
    if (date && now - Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])) > OLD_AFTER_MS)
      return `its identifier is dated ${date[1]}-${date[2]}-${date[3]}`;
    // "gpt-6-astra-daybreak" is an access programme or build of a named model that has been out for months.
    const cut = id.lastIndexOf('-');
    const parent = id.slice(0, Math.max(0, cut));
    const suffix = id.slice(cut + 1);
    const since = this.listed.get(parent);
    if (
      since !== undefined &&
      now - since > OLD_AFTER_MS &&
      parseVersion(parent)?.novelWord &&
      !TIERS.has(suffix) &&
      !PRODUCTS.has(suffix) &&
      codenameSegment(suffix)
    )
      return `${parent} has been public for months`;
    const v = parseVersion(id);
    if (!v) return null;
    if (v.bare) {
      const variant = this.versions.find(
        (o) => o.family === v.family && o.version === v.version && !o.products,
      );
      if (variant) return `${variant.id} is already on a public model list`;
    }
    const successor = this.versions.find((o) => {
      if (o.family !== v.family || o.products !== v.products || now - o.at <= OLD_AFTER_MS) return false;
      if (!newer(o.version, v.version)) return false;
      // Two major versions behind is old whatever the variant is called.
      if (Math.trunc(Number(o.version)) - Math.trunc(Number(v.version)) >= 2) return true;
      return !v.novelWord && (!v.tiers.length || v.tiers.join() === o.tiers.join());
    });
    return successor ? `${successor.id} replaced it` : null;
  }
}
