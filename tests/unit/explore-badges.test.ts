import { describe, expect, it } from 'vitest';
import {
  awardBadges,
  BADGES,
  badgeSummary,
  earnedBadges,
  qualifyingBadges,
} from '../../src/explore/badges.js';
import type { Progress } from '../../src/explore/progress.js';
import { testEnv } from '../helpers/env.js';

const progress = (pages: string[]): Progress => ({ done: new Set(pages), recent: [], solved: 0 });

describe('explore badges', () => {
  it('covers every skill, gallery, collection and experience with real pages', () => {
    expect(BADGES.filter((b) => b.roleName)).toHaveLength(4);
    expect(new Set(BADGES.map((b) => b.key)).size).toBe(BADGES.length);
    for (const b of BADGES) expect(b.pages.length).toBeGreaterThan(0);
  });

  it('awards a track only when every page in it is done', () => {
    const skill = BADGES.find((b) => b.key.startsWith('skill:'))!;
    expect(qualifyingBadges(progress(skill.pages.slice(1))).map((b) => b.key)).not.toContain(skill.key);
    expect(qualifyingBadges(progress([...skill.pages])).map((b) => b.key)).toContain(skill.key);
  });

  it('stores badges once and reports only new ones', () => {
    const env = testEnv();
    const fork = BADGES.find((b) => b.key === 'all:fork')!;
    const p = progress([...fork.pages]);
    expect(awardBadges(env.db, 'G', 'U', p, 1).map((b) => b.key)).toEqual(['all:fork']);
    expect(awardBadges(env.db, 'G', 'U', p, 2)).toEqual([]);
    expect(earnedBadges(env.db, 'G', 'U').map((b) => b.key)).toEqual(['all:fork']);
    expect(earnedBadges(env.db, 'G', 'OTHER')).toEqual([]);
    expect(badgeSummary(earnedBadges(env.db, 'G', 'U'))).toContain('Future Fork navigator');
    expect(badgeSummary([])).toContain('None yet');
  });
});
