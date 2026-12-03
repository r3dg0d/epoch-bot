import { describe, expect, it } from 'vitest';
import { buildStaffSummary } from '../../src/moderation/staffSummary.js';
import { testEnv } from '../helpers/env.js';

const NOW = 1_800_000_000_000;
const DAY = 864e5;

describe('weekly staff summary', () => {
  it('counts this week’s cases per moderator and lists open work', () => {
    const env = testEnv();
    const kase = (
      n: number,
      action: string,
      mod: string,
      ago: number,
      automated = 0,
      reverted: number | null = null,
    ) =>
      env.db.run(
        `INSERT INTO mod_cases (guild_id, case_number, action, target_id, moderator_id, automated, reverted_at, created_at)
         VALUES ('G', ?, ?, 'T', ?, ?, ?, ?)`,
        [n, action, mod, automated, reverted, NOW - ago],
      );
    kase(1, 'warn', 'A', DAY);
    kase(2, 'warn', 'A', 2 * DAY);
    kase(3, 'timeout', 'B', 3 * DAY, 0, NOW);
    kase(4, 'timeout', 'BOT', DAY, 1);
    kase(5, 'ban', 'A', 10 * DAY); // older than a week
    env.db.run(
      `INSERT INTO moderation_detentions (guild_id, user_id, case_number, detained_by, detained_at)
       VALUES ('G', 'D1', 6, 'A', ?)`,
      [NOW - 2 * DAY],
    );
    env.db.run(
      "INSERT INTO appeals (guild_id, case_number, user_id, statement, created_at) VALUES ('G', 1, 'T', 'sorry', ?)",
      [NOW],
    );
    env.db.run(
      "INSERT INTO review_queue (guild_id, kind, subject_id, summary, payload, created_at) VALUES ('G', 'report', '1', 'x', '{}', ?)",
      [NOW],
    );
    const s = buildStaffSummary(env.db, 'G', NOW);
    expect(s.byModerator).toEqual([
      { moderatorId: 'A', cases: 2 },
      { moderatorId: 'B', cases: 1 },
    ]);
    expect(s.byAction).toEqual({ warn: 2, timeout: 2 });
    expect(s.automated).toBe(1);
    expect(s.reverted).toBe(1);
    expect(s.openDetentions).toEqual([{ userId: 'D1', caseNumber: 6, since: NOW - 2 * DAY }]);
    expect(s.openAppeals).toBe(1);
    expect(s.openReviews).toEqual({ report: 1 });
    expect(buildStaffSummary(env.db, 'OTHER', NOW).byModerator).toEqual([]);
  });
});
