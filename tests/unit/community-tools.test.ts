import { ChannelType, PermissionsBitField } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/database/db.js';
import { reminderDelay, clearPreferences, personalExport } from '../../src/commands/personalTools.js';
import { summarizeChannel } from '../../src/features/communityTools.js';
import { forecastCheckup, practiceQuestion, submitPractice } from '../../src/features/forecastTools.js';
import { featureEnabled } from '../../src/features/permissions.js';
import {
  changedPassage,
  coverageGaps,
  pollSourceWatches,
  quietTrackers,
  replacementLinks,
  watchExcerpt,
} from '../../src/features/researchTools.js';
import { deliverReminders } from '../../src/features/communityJobs.js';
import type { AppContext } from '../../src/context.js';
import { nullLogger } from '../../src/services/logger.js';
import { observatorySnapshot } from '../../src/features/snapshots.js';

function testDatabase() {
  const db = openDatabase(':memory:');
  db.run(`INSERT INTO forecast_questions
    (id, guild_id, title, criteria, close_at, status, outcome, resolution_source, created_by, created_at)
    VALUES (1, 'a', 'Did <script>launch?</script>', 'Decide with the report.', 100, 'resolved', 1, 'https://example.com/deciding', 'staff', 0),
           (2, 'b', 'Another server', 'Criteria', 100, 'resolved', 0, 'https://example.com/other', 'staff', 0)`);
  return db;
}

describe('community and Observatory tools', () => {
  it('checks thresholds, mismatched deadlines and ephemeral deciding sources', () => {
    expect(
      forecastCheckup(
        'A significant increase by 2026-08-01 or before 2026-10-31.',
        Date.UTC(2026, 9, 1),
        'https://x.com/example/status/123',
      ).join(' '),
    ).toMatch(/measurable threshold.*multiple deadlines.*before the.*disappear/i);
  });

  it('shows only the practice prompt before recording an answer and prevents cross-guild or duplicate answers', () => {
    using db = disposableDatabase();
    expect(practiceQuestion(db.value, 'a', 'member', 1)).toEqual({
      id: 1,
      title: 'Did <script>launch?</script>',
      criteria: 'Decide with the report.',
      close_at: 100,
    });
    expect(submitPractice(db.value, 'a', 'member', 2, 0.8)).toBeUndefined();
    expect(submitPractice(db.value, 'a', 'member', 1, 0.8)).toMatchObject({
      outcome: 1,
      resolution_source: 'https://example.com/deciding',
    });
    expect(submitPractice(db.value, 'a', 'member', 1, 0.9)).toBeUndefined();
  });

  it('escapes HTML in a shareable snapshot and uses only records selected from this guild', () => {
    using db = disposableDatabase();
    const html = observatorySnapshot(db.value, 'a', [], [1], 0);
    expect(html).toContain('Did &lt;script&gt;launch?&lt;/script&gt;');
    expect(html).toContain('https://example.com/deciding');
    expect(html).not.toContain('https://example.com/other');
    expect(() => observatorySnapshot(db.value, 'a', [], [2], 0)).toThrow(/unavailable/);
  });

  it('reports before and after passages and ignores page navigation', () => {
    const before = watchExcerpt(
      '<nav>Old nav</nav><h2>Launch schedule</h2><p>Oct 10</p><p>Contact</p>',
      'Launch schedule',
    );
    const after = watchExcerpt(
      '<nav>New nav</nav><h2>Launch schedule</h2><p>Oct 17</p><p>Contact</p>',
      'Launch schedule',
    );
    expect(changedPassage(before, after)).toEqual(['Oct 10', 'Oct 17']);
    expect(changedPassage(before, '')).toEqual([before, '']);
  });

  it('builds durable persistent-identifier links while tolerating older metadata', () => {
    expect(
      replacementLinks({ url: 'https://example.com/broken', doi: '10.1234/test', score_detail: 'legacy' }),
    ).toEqual(['https://doi.org/10.1234/test']);
    expect(
      replacementLinks({ url: 'https://example.com/NCT01234567', doi: null, score_detail: null }),
    ).toEqual(['https://clinicaltrials.gov/study/NCT01234567']);
  });

  it('reports quiet trackers and distinguishes primary coverage and independent source counts', () => {
    using db = disposableDatabase();
    db.value.run(
      `INSERT INTO ein_topics (guild_id, slug, name, family) VALUES ('a','space','Space','science'),('a','other','Other','science'),('b','secret','Secret','science')`,
    );
    db.value
      .run(`INSERT INTO ein_items (guild_id, source_name, dedup_key, title, title_norm, url, status, topics, source_class, created_at, updated_at)
      VALUES ('a', 'Paper site', 'one', 'A result', 'a result', 'https://example.com/research', 'published', '["space"]', 'peer-reviewed', 10, 10),
             ('a', 'Paper site', 'two', 'Reporting', 'reporting', 'https://example.com/news', 'archived', '["space"]', 'journalism', 10, 10)`);
    db.value.run(
      `INSERT INTO ein_trackers (guild_id, slug, name, status, last_update) VALUES ('a','quiet','Quiet','tracked', 1),('a','active','Active','tracked', 10)`,
    );
    expect(coverageGaps(db.value, 'a', 5, '')).toEqual([
      expect.objectContaining({ slug: 'other', total: 0 }),
      expect.objectContaining({ slug: 'space', total: 2, sources: 1, without_primary: 1 }),
    ]);
    expect(quietTrackers(db.value, 'a', 5, '')).toEqual([expect.objectContaining({ slug: 'quiet' })]);
  });

  it('scopes preference clearing and export without removing submitted votes', () => {
    using db = disposableDatabase();
    db.value.run(
      "INSERT INTO promotion_subscriptions VALUES ('a','user',1,0),('a','other',1,0),('b','user',1,0)",
    );
    db.value.run(
      "INSERT INTO forecast_predictions (question_id, user_id, probability, created_at) VALUES (1,'user',0.8,1),(2,'user',0.2,1)",
    );
    expect(personalExport(db.value, 'a', 'user')).toMatchObject({
      promotionSubscriptions: [{ guild_id: 'a', user_id: 'user' }],
      forecasts: [{ question: 1 }],
    });
    expect(clearPreferences(db.value, 'a', 'user')).toBe(1);
    expect(personalExport(db.value, 'a', 'user')).toMatchObject({
      promotionSubscriptions: [],
      forecasts: [{ question: 1 }],
    });
    expect(personalExport(db.value, 'b', 'user').promotionSubscriptions).toHaveLength(1);
  });

  it('defaults existing guilds to enabled and pauses features independently', () => {
    using db = disposableDatabase();
    db.value.run("INSERT INTO feature_switches VALUES ('a','research',0)");
    expect(featureEnabled(db.value, 'a', 'research')).toBe(false);
    expect(featureEnabled(db.value, 'a', 'forecasts')).toBe(true);
    expect(featureEnabled(db.value, 'b', 'research')).toBe(true);
  });

  it('records a baseline then posts and settles a single source change', async () => {
    using database = disposableDatabase();
    const db = database.value;
    db.run(
      "INSERT INTO source_watches (guild_id, channel_id, url) VALUES ('a','channel','https://example.com/log')",
    );
    const send = vi.fn().mockResolvedValue({ id: 'message' });
    const permissionsFor = () => new PermissionsBitField(PermissionsBitField.All);
    const channel = {
      isSendable: () => true,
      isThread: () => false,
      permissionsFor,
      guild: { members: { me: {} } },
      send,
    };
    const guild = { channels: { fetch: () => Promise.resolve(channel) } };
    const ctx = {
      db,
      log: nullLogger,
      client: { guilds: { cache: new Map([['a', guild]]) } },
    } as unknown as AppContext;
    const sample = (body: string) => ({
      status: 200,
      headers: { 'content-type': 'text/html' },
      url: 'https://example.com/log',
      body,
    });
    const http = vi
      .fn()
      .mockResolvedValueOnce(sample('<p>Oct 10</p>'))
      .mockResolvedValue(sample('<p>Oct 17</p>'));
    const first = Date.UTC(2026, 9, 1);
    await pollSourceWatches(ctx, first, http);
    expect(send).not.toHaveBeenCalled();
    const second = first + 6 * 3_600_000;
    await pollSourceWatches(ctx, second, http);
    await pollSourceWatches(ctx, second, http);
    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0]?.[0] as { embeds: Array<{ fields: Array<{ value: string }> }> };
    expect(payload.embeds[0]?.fields[0]?.value).toContain('Oct 10');
    expect(payload.embeds[0]?.fields[1]?.value).toContain('Oct 17');
    expect(db.get('SELECT sent_at FROM source_changes')).toMatchObject({ sent_at: second });
  });

  it('rechecks private thread membership immediately before a scheduled reminder', async () => {
    using database = disposableDatabase();
    const db = database.value;
    db.run(`INSERT INTO followup_reminders (guild_id, user_id, channel_id, message_id, due_at, next_attempt)
      VALUES ('a', 'no-access', 'thread', 'message', 1, 1), ('a', 'member', 'thread', 'message', 1, 1)`);
    const send = vi.fn().mockResolvedValue({ id: 'sent' });
    const fetchMembership = vi.fn(({ member }: { member: string }) =>
      member === 'no-access'
        ? Promise.reject(new Error('membership removed'))
        : Promise.resolve({ id: member }),
    );
    const thread = {
      isThread: () => true,
      type: ChannelType.PrivateThread,
      isTextBased: () => true,
      permissionsFor: () =>
        new PermissionsBitField([
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.ReadMessageHistory,
        ]),
      members: { fetch: fetchMembership },
      messages: { fetch: () => Promise.resolve({ url: 'https://discord.com/channels/a/thread/message' }) },
    };
    const guild = {
      channels: { fetch: () => Promise.resolve(thread) },
      members: {
        fetch: ({ user }: { user: string }) => Promise.resolve({ id: user, send }),
      },
    };
    const ctx = {
      db,
      log: nullLogger,
      client: { guilds: { cache: new Map([['a', guild]]) } },
    } as unknown as AppContext;
    await deliverReminders(ctx, 2);
    expect(fetchMembership).toHaveBeenCalledWith({ member: 'no-access', force: true, cache: false });
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.all('SELECT user_id, status FROM followup_reminders ORDER BY id')).toEqual([
      { user_id: 'no-access', status: 'failed' },
      { user_id: 'member', status: 'sent' },
    ]);
  });

  it('selects channel highlights and bounds reminder delays', () => {
    expect(
      summarizeChannel([
        { text: 'We agreed to try the new build.', id: '1' },
        { text: 'When?', id: '2' },
        { text: 'https://example.com', id: '3' },
      ]),
    ).toMatchObject({ 'Possible decisions': [{ id: '1' }], Questions: [{ id: '2' }], Links: [{ id: '3' }] });
    expect(reminderDelay('4h')).toBe(14_400_000);
    expect(reminderDelay('91d')).toBeNull();
    expect(reminderDelay('0m')).toBeNull();
  });
});

function disposableDatabase() {
  const value = testDatabase();
  return {
    value,
    [Symbol.dispose]() {
      value.close();
    },
  };
}
