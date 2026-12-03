import { describe, expect, it } from 'vitest';
import { describeLadder, escalationFor, parseLadder } from '../../src/moderation/cases.js';
import { testEnv } from '../helpers/env.js';

describe('escalation ladder', () => {
  it('parses a ladder and sorts it', () => {
    expect(parseLadder('8:ban, 3:timeout:30, 5:detain')).toEqual([
      { warnings: 3, action: 'timeout', durationMinutes: 30 },
      { warnings: 5, action: 'detain' },
      { warnings: 8, action: 'ban' },
    ]);
    expect(parseLadder('2:timeout')).toEqual([{ warnings: 2, action: 'timeout', durationMinutes: 60 }]);
  });

  it('rejects bad input with a readable message', () => {
    expect(parseLadder('')).toContain('at least one step');
    expect(parseLadder('x:ban')).toContain('whole number');
    expect(parseLadder('3:mute')).toContain('must be one of');
    expect(parseLadder('3:ban:10')).toContain('only timeouts');
    expect(parseLadder('3:ban, 3:kick')).toContain('Two steps');
    expect(parseLadder('3:timeout:99999')).toContain('28 days');
  });

  it('proposes heavier steps instead of applying them', () => {
    const steps = parseLadder('3:timeout:60, 5:detain, 7:review') as Exclude<
      ReturnType<typeof parseLadder>,
      string
    >;
    expect(escalationFor(5, steps)).toEqual({ action: 'propose', proposed: 'detain', warnings: 5 });
    expect(escalationFor(7, steps)).toEqual({ action: 'review', warnings: 7 });
    expect(escalationFor(6, steps)).toEqual({ action: 'none' });
    expect(describeLadder(steps)).toContain('5 → detain (staff confirm)');
  });

  it('uses the server ladder and window when set, else the operator default', () => {
    const env = testEnv();
    const def = env.settings.escalation('G');
    expect(def.windowDays).toBe(90);
    expect(def.steps.length).toBeGreaterThan(0);
    env.settings.update('G', (s) => {
      s.moderation.escalation = [{ warnings: 2, action: 'kick' }];
      s.moderation.escalationWindowDays = 30;
    });
    expect(env.settings.escalation('G')).toEqual({
      steps: [{ warnings: 2, action: 'kick' }],
      windowDays: 30,
    });
    expect(env.settings.escalation('OTHER').windowDays).toBe(90);
  });
});
