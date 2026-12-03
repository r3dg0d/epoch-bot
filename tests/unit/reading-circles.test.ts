import { describe, expect, it } from 'vitest';
import { parseDuration } from '../../src/moderation/cases.js';
import { parseMeetingTime, ReadingClubs } from '../../src/research/readingClub.js';
import { testEnv } from '../helpers/env.js';

const NOW = Date.UTC(2026, 11, 2, 12, 0);

describe('reading club meetings', () => {
  it('parses UTC times and delays within 10 minutes to 60 days', () => {
    expect(parseMeetingTime('2026-12-10 18:00', NOW, parseDuration)).toBe(Date.UTC(2026, 11, 10, 18, 0));
    expect(parseMeetingTime('2026-12-10T18:00Z', NOW, parseDuration)).toBe(Date.UTC(2026, 11, 10, 18, 0));
    expect(parseMeetingTime('3d', NOW, parseDuration)).toBe(NOW + 3 * 864e5);
    expect(parseMeetingTime('2026-02-30 10:00', NOW, parseDuration)).toContain('does not exist');
    expect(parseMeetingTime('5m', NOW, parseDuration)).toContain('10 minutes');
    expect(parseMeetingTime('2027-06-01 10:00', NOW, parseDuration)).toContain('60 days');
    expect(parseMeetingTime('next tuesday', NOW, parseDuration)).toContain('UTC time');
  });
});

describe('reading club members', () => {
  function club() {
    const env = testEnv();
    env.db.run(
      `INSERT INTO ein_items (id, guild_id, source_name, dedup_key, title, title_norm, url, status, evidence, created_at, updated_at)
       VALUES (1, 'G', 'test', 'k1', 'A paper', 'a paper', 'https://example.org/p', 'published', 'peer-reviewed', 1, 1)`,
    );
    const clubs = new ReadingClubs(env.db, () => NOW);
    const c = clubs.nominate('G', 'NOMINATOR', 1);
    return { env, clubs, id: c.id };
  }

  it('joins once, counts members and leaves', () => {
    const { clubs, id } = club();
    expect(clubs.join('G', id, 'U1')).toBe(true);
    expect(clubs.join('G', id, 'U1')).toBe(false);
    clubs.join('G', id, 'U2');
    expect(clubs.get('G', id)?.members).toBe(2);
    expect(clubs.members('G', id)).toEqual(['U1', 'U2']);
    expect(clubs.leave('G', id, 'U1')).toBe(true);
    expect(clubs.leave('G', id, 'U1')).toBe(false);
    expect(() => clubs.join('G', 999, 'U1')).toThrow('Unknown');
  });

  it('remembers the meeting and forgets members on /my-data clear', () => {
    const { clubs, id } = club();
    clubs.join('G', id, 'U1');
    clubs.rememberMeeting('G', id, 'EVENT', NOW + 864e5);
    expect(clubs.get('G', id)).toMatchObject({ event_id: 'EVENT', meets_at: NOW + 864e5 });
    expect(clubs.forget('G', 'U1')).toBeGreaterThan(0);
    expect(clubs.members('G', id)).toEqual([]);
  });
});
