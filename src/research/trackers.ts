/**
 * Longitudinal intelligence trackers: persistent, versioned records of important research programmes.
 *
 * Status text is derived from recorded, sourced milestones — trackers start empty rather than with an
 * invented status, and never carry percentage-completion estimates for open-ended goals (AGI,
 * immortality…). Every change creates a new version so EPOCH can explain what changed over time.
 */
import { z } from 'zod';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import type { SiGateway } from '../intelligence/gateway.js';
import { BOUNDARY_RULES, wrapUntrusted } from '../intelligence/prompts.js';
import { label } from './editorial.js';
import type { ItemRow } from './repository.js';

export interface TrackerDef {
  slug: string;
  name: string;
  /** Lowercase phrases; any match in title/abstract links an item. */
  keywords: string[];
  /** Standing, factual caveats about how progress in this area can (not) be measured. */
  limitations: string[];
}

export const DEFAULT_TRACKERS: TrackerDef[] = [
  {
    slug: 'agi',
    name: 'Artificial general intelligence',
    keywords: ['artificial general intelligence', ' agi '],
    limitations: [
      'There is no agreed definition or test of AGI; capability claims are benchmark-specific.',
      'Vendor-reported benchmarks are not independent evaluations.',
    ],
  },
  {
    slug: 'asi',
    name: 'Artificial superintelligence',
    keywords: ['superintelligence', ' asi '],
    limitations: [
      'Superintelligence is a hypothetical capability level; no system has been shown to exceed human performance across domains.',
    ],
  },
  {
    slug: 'recursive-self-improvement',
    name: 'Recursive self-improvement',
    keywords: ['self-improv', 'recursive improvement', 'automated ai research', 'ai scientist'],
    limitations: ['Automation of parts of research is not evidence of open-ended self-improvement.'],
  },
  {
    slug: 'cellular-reprogramming',
    name: 'Cellular reprogramming',
    keywords: ['reprogramming', 'yamanaka', 'osk', 'oskm', 'partial reprogramming'],
    limitations: [
      'Most evidence is from cells and animals; human safety (e.g. tumour risk) is unestablished.',
    ],
  },
  {
    slug: 'human-longevity-trials',
    name: 'Human longevity trials',
    keywords: ['lifespan', 'healthspan', 'aging', 'ageing', 'geroscience', 'longevity'],
    limitations: [
      'Changes in biomarkers or biological-age clocks do not establish human lifespan extension.',
    ],
  },
  {
    slug: 'senolytics',
    name: 'Senolytics',
    keywords: ['senolytic', 'senescent cell', 'senescence', 'dasatinib', 'quercetin', 'fisetin'],
    limitations: ['Human trials are small and mostly early-phase; long-term effects are unknown.'],
  },
  {
    slug: 'brain-computer-interfaces',
    name: 'Brain–computer interfaces',
    keywords: [
      'brain-computer interface',
      'brain–computer interface',
      'neural implant',
      ' bci',
      'neuroprosthe',
    ],
    limitations: [
      'Current implants serve small clinical populations; durability and scalability are open questions.',
    ],
  },
  {
    slug: 'humanoid-robotics',
    name: 'Humanoid robotics',
    keywords: ['humanoid'],
    limitations: [
      'Demonstration videos are not field deployments; reliability metrics are rarely published.',
    ],
  },
  {
    slug: 'lunar-infrastructure',
    name: 'Lunar infrastructure',
    keywords: ['artemis', 'lunar', 'moon base', 'gateway station', 'lunar lander'],
    limitations: ['Mission schedules frequently change; proposed missions are not funded or flown missions.'],
  },
  {
    slug: 'mars-exploration',
    name: 'Mars exploration',
    keywords: ['mars', 'martian', 'perseverance', 'jezero'],
    limitations: [
      'Crewed Mars missions remain proposals; distinguish proposed, funded, scheduled and completed missions.',
    ],
  },
  {
    slug: 'fusion-power',
    name: 'Fusion power',
    // Plain "fusion"/"plasma" also match sensor/data/gene fusion and blood plasma: use specific phrases.
    keywords: [
      'fusion energy',
      'fusion power',
      'fusion reactor',
      'nuclear fusion',
      'fusion ignition',
      'fusion plant',
      'tokamak',
      'stellarator',
      'inertial confinement',
      'iter',
      'plasma confinement',
    ],
    limitations: [
      'Scientific gain records are not net electricity to the grid; plant-level gain has not been demonstrated.',
    ],
  },
  {
    slug: 'quantum-error-correction',
    name: 'Quantum error correction',
    keywords: ['error correction', 'logical qubit', 'surface code', 'fault-tolerant', 'fault tolerant'],
    limitations: [
      'Logical-qubit demonstrations at small scale do not yet imply useful fault-tolerant computation.',
    ],
  },
];

export interface TrackerRow {
  id: number;
  guild_id: string;
  slug: string;
  name: string;
  keywords: string;
  status: string;
  limitations: string;
  next_milestone: string | null;
  last_update: number | null;
  last_verified: number | null;
  version: number;
}

export interface MilestoneRow {
  tracker_id: number;
  item_id: number;
  event_id: number | null;
  headline: string;
  evidence: string | null;
  maturity: string | null;
  occurred_at: number;
  kind: 'milestone' | 'supporting' | 'contradicting' | 'setback';
  url?: string;
}

const assessmentSchema = z.object({
  assessment: z.string().min(30).max(1200),
  uncertainties: z.array(z.string().max(240)).max(4),
});

const EMPTY_STATUS = 'No milestones recorded by EPOCH yet.';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether a tracker keyword occurs in text as a word, not inside another word: it must start at a word
 * boundary ("fusion" ≠ "diffusion", "aging" ≠ "imaging"), and short keywords (< 5 characters) must also end
 * at one ("osk" ≠ "kiosk", "iter" ≠ "iteration"). Longer keywords may continue, so stems such as
 * "self-improv" or "senolytic" still match "self-improving" and "senolytics".
 */
export function keywordMatches(text: string, keyword: string): boolean {
  const k = keyword.trim().toLowerCase();
  if (!k) return false;
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRe(k)}${k.length < 5 ? '(?![\\p{L}\\p{N}])' : ''}`,
    'iu',
  ).test(text);
}

export class Trackers {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  ensure(guildId: string): number {
    let n = 0;
    for (const t of DEFAULT_TRACKERS) {
      n += this.db.run(
        `INSERT OR IGNORE INTO ein_trackers (guild_id, slug, name, keywords, status, limitations, version) VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [guildId, t.slug, t.name, JSON.stringify(t.keywords), EMPTY_STATUS, JSON.stringify(t.limitations)],
      ).changes;
      // Built-in definitions are authoritative: improved keywords and caveats reach existing trackers.
      this.db.run('UPDATE ein_trackers SET keywords = ?, limitations = ? WHERE guild_id = ? AND slug = ?', [
        JSON.stringify(t.keywords),
        JSON.stringify(t.limitations),
        guildId,
        t.slug,
      ]);
    }
    return n;
  }

  /**
   * Remove milestones whose item no longer matches the tracker's keywords (e.g. recorded before the
   * word-boundary fix), recording a correction version and recomputing the status. Idempotent.
   */
  reconcile(guildId: string): Array<{ slug: string; removed: number }> {
    const out: Array<{ slug: string; removed: number }> = [];
    for (const t of this.list(guildId)) {
      const kws = parseJson<string[]>(t.keywords, []);
      const rows = this.db.all<{ item_id: number; title: string; abstract: string | null }>(
        `SELECT m.item_id, i.title, i.abstract FROM ein_tracker_milestones m JOIN ein_items i ON i.id = m.item_id
         WHERE m.tracker_id = ?`,
        [t.id],
      );
      const bad = rows.filter((r) => !kws.some((k) => keywordMatches(` ${r.title} ${r.abstract ?? ''} `, k)));
      if (!bad.length) continue;
      const now = this.clock();
      this.db.tx(() => {
        for (const b of bad)
          this.db.run('DELETE FROM ein_tracker_milestones WHERE tracker_id = ? AND item_id = ?', [
            t.id,
            b.item_id,
          ]);
        const latest = this.db.get<{ headline: string; occurred_at: number; evidence: string | null }>(
          'SELECT headline, occurred_at, evidence FROM ein_tracker_milestones WHERE tracker_id = ? ORDER BY occurred_at DESC LIMIT 1',
          [t.id],
        );
        const status = latest
          ? `Most recent documented development (${new Date(latest.occurred_at).toISOString().slice(0, 10)}): ${latest.headline.slice(0, 200)} — ${label(latest.evidence)}.`
          : EMPTY_STATUS;
        const version = t.version + 1;
        this.db.run(
          'UPDATE ein_trackers SET status = ?, version = ?, last_update = ?, last_verified = ? WHERE id = ?',
          [status, version, latest?.occurred_at ?? null, now, t.id],
        );
        this.db.run(
          'INSERT INTO ein_tracker_versions (tracker_id, version, status, change, item_id, created_at) VALUES (?, ?, ?, ?, NULL, ?)',
          [
            t.id,
            version,
            status,
            `correction: removed ${bad.length} milestone(s) that did not actually match this tracker`,
            now,
          ],
        );
      });
      out.push({ slug: t.slug, removed: bad.length });
    }
    return out;
  }

  list(guildId: string): TrackerRow[] {
    return this.db.all<TrackerRow>('SELECT * FROM ein_trackers WHERE guild_id = ? ORDER BY name', [guildId]);
  }

  get(guildId: string, slug: string): TrackerRow | undefined {
    return this.db.get<TrackerRow>('SELECT * FROM ein_trackers WHERE guild_id = ? AND slug = ?', [
      guildId,
      slug,
    ]);
  }

  milestones(trackerId: number, limit = 10): MilestoneRow[] {
    return this.db.all<MilestoneRow>(
      `SELECT m.*, i.url FROM ein_tracker_milestones m JOIN ein_items i ON i.id = m.item_id
       WHERE m.tracker_id = ? ORDER BY m.occurred_at DESC LIMIT ?`,
      [trackerId, limit],
    );
  }

  versions(trackerId: number, limit = 10) {
    return this.db.all<{ version: number; status: string; change: string; created_at: number }>(
      'SELECT version, status, change, created_at FROM ein_tracker_versions WHERE tracker_id = ? ORDER BY version DESC LIMIT ?',
      [trackerId, limit],
    );
  }

  /** A published development: link it to matching trackers and version their status. */
  onPublished(item: ItemRow, setback: boolean): string[] {
    const hay = ` ${item.title} ${item.abstract ?? ''} `;
    const touched: string[] = [];
    for (const t of this.list(item.guild_id)) {
      const kws = parseJson<string[]>(t.keywords, []);
      if (!kws.some((k) => keywordMatches(hay, k))) continue;
      const kind: MilestoneRow['kind'] = setback
        ? 'setback'
        : item.verification === 'disputed'
          ? 'contradicting'
          : (item.score ?? 0) >= 75
            ? 'milestone'
            : 'supporting';
      const at = item.published_at ?? item.created_at;
      const inserted = this.db.run(
        `INSERT OR IGNORE INTO ein_tracker_milestones (tracker_id, item_id, event_id, headline, evidence, maturity, occurred_at, kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          t.id,
          item.id,
          item.event_id ?? null,
          item.title.slice(0, 240),
          item.source_class ?? null,
          item.maturity ?? null,
          at,
          kind,
        ],
      ).changes;
      if (!inserted) continue;
      const date = new Date(at).toISOString().slice(0, 10);
      const status = `Most recent documented development (${date}): ${item.title.slice(0, 200)} — ${label(item.source_class)}, ${label(item.verification).toLowerCase()}${item.maturity ? `, ${label(item.maturity).toLowerCase()}` : ''}.`;
      const version = t.version + 1;
      const now = this.clock();
      this.db.run(
        'UPDATE ein_trackers SET status = ?, version = ?, last_update = ?, last_verified = ? WHERE id = ?',
        [status, version, at, now, t.id],
      );
      this.db.run(
        'INSERT INTO ein_tracker_versions (tracker_id, version, status, change, item_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [t.id, version, status, `${kind}: ${item.title.slice(0, 200)}`, item.id, now],
      );
      touched.push(t.slug);
    }
    return touched;
  }

  /**
   * Concise current assessment, grounded only in recorded milestones. Percentages are rejected unless
   * they appear verbatim in the milestone record (no invented completion estimates).
   */
  async assess(gateway: SiGateway | null, guildId: string, slug: string) {
    const t = this.get(guildId, slug);
    if (!t) return null;
    const ms = this.milestones(t.id, 12);
    const base = {
      tracker: t,
      milestones: ms,
      versions: this.versions(t.id, 5),
      assessment: null as string | null,
      uncertainties: [] as string[],
      method: 'records' as 'records' | 'model',
    };
    if (!gateway?.available || !ms.length) return base;
    try {
      const res = await gateway.complete(
        'briefing',
        guildId,
        null,
        {
          system:
            `Summarise the current documented status of "${t.name}" in three to five sentences, using ONLY the recorded milestones. ` +
            'Distinguish demonstrated results from claims and forecasts; label evidence levels; never give a percentage-completion or probability for the overall goal; say plainly what is unknown. ' +
            BOUNDARY_RULES,
          messages: [
            {
              role: 'user',
              content: wrapUntrusted(
                'tracker-milestones',
                JSON.stringify(
                  ms.map((m) => ({
                    date: new Date(m.occurred_at).toISOString().slice(0, 10),
                    headline: m.headline,
                    evidence: label(m.evidence),
                    kind: m.kind,
                  })),
                ),
              ).block,
            },
          ],
          maxTokens: 500,
          schema: assessmentSchema,
        },
        { cache: true },
      );
      const out = res.parsed as z.infer<typeof assessmentSchema>;
      const recordText = ms.map((m) => m.headline).join(' ');
      const pcts = [...out.assessment.matchAll(/\d+(?:\.\d+)?\s?%/g)].map((m) => m[0]);
      if (pcts.some((p) => !recordText.includes(p))) return base; // invented quantity → discard
      return {
        ...base,
        assessment: out.assessment,
        uncertainties: out.uncertainties,
        method: 'model' as const,
      };
    } catch {
      return base;
    }
  }
}
