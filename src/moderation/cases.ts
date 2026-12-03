import type { AppConfig } from '../configuration/schema.js';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';

export type CaseAction =
  | 'warn'
  | 'timeout'
  | 'untimeout'
  | 'kick'
  | 'ban'
  | 'unban'
  | 'purge'
  | 'note'
  | 'automod'
  | 'lock'
  | 'unlock'
  | 'lockdown'
  | 'restrict'
  | 'detain';

export interface ModCase {
  caseNumber: number;
  action: CaseAction;
  targetId: string;
  moderatorId: string;
  reason: string | null;
  durationMs: number | null;
  automated: boolean;
  revertedAt: number | null;
  revertedBy: string | null;
  meta: Record<string, unknown>;
  createdAt: number;
}

interface CaseRow {
  case_number: number;
  action: CaseAction;
  target_id: string;
  moderator_id: string;
  reason: string | null;
  duration_ms: number | null;
  automated: number;
  reverted_at: number | null;
  reverted_by: string | null;
  meta: string;
  created_at: number;
}

const toCase = (r: CaseRow): ModCase => ({
  caseNumber: r.case_number,
  action: r.action,
  targetId: r.target_id,
  moderatorId: r.moderator_id,
  reason: r.reason,
  durationMs: r.duration_ms,
  automated: r.automated === 1,
  revertedAt: r.reverted_at,
  revertedBy: r.reverted_by,
  meta: parseJson(r.meta, {}),
  createdAt: r.created_at,
});

export type EscalationDecision =
  | { action: 'none' }
  | { action: 'timeout'; durationMinutes: number; warnings: number }
  | { action: 'review'; warnings: number }
  /** A heavier step EPOCH never applies on its own: staff confirm it from the review queue. */
  | { action: 'propose'; proposed: ProposedAction; warnings: number };

export type ProposedAction = 'detain' | 'kick' | 'ban';
export type EscalationStep = AppConfig['moderation']['escalation'][number];

/** Persistent, per-guild numbered moderation cases. */
export class CaseStore {
  constructor(private readonly db: Database) {}

  create(
    guildId: string,
    c: {
      action: CaseAction;
      targetId: string;
      moderatorId: string;
      reason?: string | null;
      durationMs?: number | null;
      automated?: boolean;
      meta?: Record<string, unknown>;
    },
  ): ModCase {
    return this.db.tx(() => {
      const next =
        (this.db.get<{ n: number | null }>('SELECT MAX(case_number) AS n FROM mod_cases WHERE guild_id = ?', [
          guildId,
        ])?.n ?? 0) + 1;
      const t = Date.now();
      this.db.run(
        `INSERT INTO mod_cases (guild_id, case_number, action, target_id, moderator_id, reason, duration_ms, automated, meta, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          guildId,
          next,
          c.action,
          c.targetId,
          c.moderatorId,
          c.reason ?? null,
          c.durationMs ?? null,
          c.automated ? 1 : 0,
          JSON.stringify(c.meta ?? {}),
          t,
        ],
      );
      return this.get(guildId, next)!;
    });
  }

  get(guildId: string, caseNumber: number): ModCase | undefined {
    const r = this.db.get<CaseRow>('SELECT * FROM mod_cases WHERE guild_id = ? AND case_number = ?', [
      guildId,
      caseNumber,
    ]);
    return r && toCase(r);
  }

  history(guildId: string, targetId: string, limit = 25): ModCase[] {
    return this.db
      .all<CaseRow>(
        'SELECT * FROM mod_cases WHERE guild_id = ? AND target_id = ? ORDER BY case_number DESC LIMIT ?',
        [guildId, targetId, limit],
      )
      .map(toCase);
  }

  recent(guildId: string, limit = 10): ModCase[] {
    return this.db
      .all<CaseRow>('SELECT * FROM mod_cases WHERE guild_id = ? ORDER BY case_number DESC LIMIT ?', [
        guildId,
        limit,
      ])
      .map(toCase);
  }

  activeWarnings(guildId: string, targetId: string, sinceMs = 0): number {
    return (
      this.db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM mod_cases WHERE guild_id = ? AND target_id = ? AND action = 'warn' AND reverted_at IS NULL AND created_at > ?",
        [guildId, targetId, sinceMs],
      )?.n ?? 0
    );
  }

  markReverted(guildId: string, caseNumber: number, actorId: string): boolean {
    return (
      this.db.run(
        'UPDATE mod_cases SET reverted_at = ?, reverted_by = ? WHERE guild_id = ? AND case_number = ? AND reverted_at IS NULL',
        [Date.now(), actorId, guildId, caseNumber],
      ).changes === 1
    );
  }
}

/**
 * Warning escalation. Returns the highest configured step reached by *exactly* this warning count, so
 * each threshold fires once. Only reversible actions (timeouts) are automatic; anything heavier goes
 * to the staff review queue.
 */
export function escalationFor(
  warnings: number,
  steps: AppConfig['moderation']['escalation'],
): EscalationDecision {
  const step = [...steps].sort((a, b) => b.warnings - a.warnings).find((s) => s.warnings === warnings);
  if (!step) return { action: 'none' };
  if (step.action === 'timeout')
    return { action: 'timeout', durationMinutes: step.durationMinutes ?? 60, warnings };
  if (step.action === 'review') return { action: 'review', warnings };
  return { action: 'propose', proposed: step.action, warnings };
}

const STEP_ACTIONS = ['timeout', 'review', 'detain', 'kick', 'ban'] as const;

/**
 * Parse a ladder like "3:timeout:60, 5:detain, 8:ban" (warnings:action[:minutes]).
 * Returns the steps sorted by warning count, or an error message.
 */
export function parseLadder(input: string): EscalationStep[] | string {
  const steps: EscalationStep[] = [];
  for (const raw of input
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [w, a, m] = raw.split(':').map((s) => s.trim().toLowerCase());
    const warnings = Number(w);
    if (!Number.isInteger(warnings) || warnings < 1 || warnings > 100)
      return `“${raw}”: the warning count must be a whole number from 1 to 100.`;
    const action = STEP_ACTIONS.find((x) => x === a);
    if (!action) return `“${raw}”: the action must be one of ${STEP_ACTIONS.join(', ')}.`;
    if (steps.some((s) => s.warnings === warnings)) return `Two steps use ${warnings} warnings.`;
    if (action === 'timeout') {
      const minutes = m === undefined ? 60 : Number(m);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 40_320)
        return `“${raw}”: timeout minutes must be from 1 to 40320 (28 days).`;
      steps.push({ warnings, action, durationMinutes: minutes });
    } else {
      if (m !== undefined) return `“${raw}”: only timeouts take a duration.`;
      steps.push({ warnings, action });
    }
  }
  if (!steps.length) return 'Give at least one step, e.g. `3:timeout:60, 5:detain`.';
  if (steps.length > 10) return 'At most 10 steps.';
  return steps.sort((a, b) => a.warnings - b.warnings);
}

export function describeLadder(steps: readonly EscalationStep[]): string {
  return [...steps]
    .sort((a, b) => a.warnings - b.warnings)
    .map((s) =>
      s.action === 'timeout'
        ? `${s.warnings} → ${formatDuration((s.durationMinutes ?? 60) * 60_000)} timeout (automatic)`
        : s.action === 'review'
          ? `${s.warnings} → staff review`
          : `${s.warnings} → ${s.action} (staff confirm)`,
    )
    .join('\n');
}

/** Parse "10m", "2h", "3d", "1w" (and combinations like "1h30m") into milliseconds. */
export function parseDuration(input: string): number | null {
  const re = /(\d+)\s*(s|sec|m|min|h|hr|d|day|w|wk)s?/gi;
  const unit: Record<string, number> = {
    s: 1e3,
    sec: 1e3,
    m: 6e4,
    min: 6e4,
    h: 36e5,
    hr: 36e5,
    d: 864e5,
    day: 864e5,
    w: 6048e5,
    wk: 6048e5,
  };
  let total = 0;
  let matched = '';
  for (const m of input.matchAll(re)) {
    total += Number(m[1]) * unit[m[2]!.toLowerCase()]!;
    matched += m[0];
  }
  if (!total || matched.replace(/\s/g, '').length !== input.replace(/\s/g, '').length) return null;
  return total;
}

export function formatDuration(ms: number): string {
  const parts: string[] = [];
  const units: Array<[string, number]> = [
    ['d', 864e5],
    ['h', 36e5],
    ['m', 6e4],
    ['s', 1e3],
  ];
  for (const [u, v] of units) {
    const n = Math.floor(ms / v);
    if (n) {
      parts.push(`${n}${u}`);
      ms -= n * v;
    }
  }
  return parts.join(' ') || '0s';
}

export const MAX_TIMEOUT_MS = 28 * 864e5;
