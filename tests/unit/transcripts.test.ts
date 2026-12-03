import { Collection } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  formatTranscript,
  MAX_TRANSCRIPT_MESSAGES,
  readThread,
  saveTranscript,
  transcriptFile,
  transcriptForCase,
} from '../../src/moderation/transcripts.js';
import { testEnv } from '../helpers/env.js';

type FakeMsg = {
  id: string;
  createdTimestamp: number;
  author: { id: string; username: string; bot: boolean };
  content: string;
  attachments: Collection<string, { url: string }>;
  embeds: { title: string | null; description: string | null }[];
};

const msg = (n: number, extra: Partial<FakeMsg> = {}): FakeMsg => ({
  id: String(n).padStart(6, '0'),
  createdTimestamp: 1_700_000_000_000 + n * 1000,
  author: { id: n % 2 ? 'U1' : 'MOD', username: n % 2 ? 'member' : 'mod', bot: false },
  content: `message ${n}`,
  attachments: new Collection(),
  embeds: [],
  ...extra,
});

/** A thread whose messages.fetch pages newest-first like Discord does. */
function fakeThread(total: number) {
  const all = Array.from({ length: total }, (_, k) => msg(k + 1)).reverse();
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    thread: {
      messages: {
        fetch: ({ limit, before }: { limit: number; before?: string }) => {
          calls++;
          const start = before ? all.findIndex((m) => m.id === before) + 1 : 0;
          return Promise.resolve(new Collection(all.slice(start, start + limit).map((m) => [m.id, m])));
        },
      },
    },
  };
}

describe('detention transcripts', () => {
  it('formats messages oldest first with attachments and embeds', () => {
    const text = formatTranscript(
      { caseNumber: 7, userId: 'U1', threadName: 'detention-member', savedAt: 0, truncated: false },
      [
        {
          at: 2000,
          authorId: 'MOD',
          authorName: 'mod',
          bot: false,
          content: 'second',
          attachments: [],
          embeds: [],
        },
        {
          at: 1000,
          authorId: 'U1',
          authorName: 'member',
          bot: false,
          content: 'first\nline two',
          attachments: ['https://cdn.example/a.png'],
          embeds: [],
        },
        {
          at: 3000,
          authorId: 'BOT',
          authorName: 'EPOCH',
          bot: true,
          content: '',
          attachments: [],
          embeds: ['Detention ended'],
        },
      ],
    );
    expect(text).toContain('case #7');
    expect(text.indexOf('first')).toBeLessThan(text.indexOf('second'));
    expect(text).toContain('  line two');
    expect(text).toContain('[attachment] https://cdn.example/a.png');
    expect(text).toContain('EPOCH [bot] (BOT)');
    expect(text).toContain('[embed] Detention ended');
  });

  it('pages through the whole thread', async () => {
    const f = fakeThread(250);
    const { messages, truncated } = await readThread(f.thread as never);
    expect(messages).toHaveLength(250);
    expect(truncated).toBe(false);
    expect(new Set(messages.map((m) => m.content)).size).toBe(250);
    expect(f.calls).toBe(3);
  });

  it('keeps only the latest messages from very long threads', async () => {
    const { messages, truncated } = await readThread(
      fakeThread(MAX_TRANSCRIPT_MESSAGES + 50).thread as never,
    );
    expect(messages).toHaveLength(MAX_TRANSCRIPT_MESSAGES);
    expect(truncated).toBe(true);
  });

  it('stores one transcript per case and builds a text file', () => {
    const env = testEnv();
    const t = {
      guildId: 'G',
      caseNumber: 3,
      userId: 'U1',
      threadId: 'T1',
      messageCount: 2,
      truncated: false,
      content: 'hello',
      createdAt: 1,
    };
    saveTranscript(env.db, t);
    expect(transcriptForCase(env.db, 'G', 3)).toEqual(t);
    expect(transcriptForCase(env.db, 'G', 4)).toBeUndefined();
    expect(transcriptFile(t).name).toBe('case-3-detention-transcript.txt');
  });
});
