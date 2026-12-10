import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database/db.js';
import { RateLimitTracker, uploadKind, waitLine } from '../../src/discord/rateLimits.js';
import { EmojiRegistry, EmojiResolver } from '../../src/emojis/registry.js';
import { ExpressionRegistry } from '../../src/expressions/deploy.js';

const info = (
  route: string,
  timeToReset: number,
  extra: Partial<{ retryAfter: number; sublimitTimeout: number; global: boolean }> = {},
) => ({
  route,
  method: 'POST',
  majorParameter: '111111111111111111',
  global: false,
  timeToReset,
  ...extra,
});

describe('upload rate limits', () => {
  it('recognises upload routes and ignores the rest', () => {
    expect(uploadKind('/guilds/:id/emojis')).toBe('emoji');
    expect(uploadKind('/guilds/:id/emojis/:id')).toBe('emoji');
    expect(uploadKind('/applications/:id/emojis')).toBe('emoji');
    expect(uploadKind('/guilds/:id/stickers')).toBe('sticker');
    expect(uploadKind('/guilds/:id/soundboard-sounds')).toBe('sound');
    expect(uploadKind('/channels/:id/messages')).toBeNull();
    expect(uploadKind('/guilds/:id/members/:id')).toBeNull();
  });

  it('keeps the longest wait, using the largest of the reported delays', () => {
    let now = 1_000_000;
    const t = new RateLimitTracker(() => now);
    expect(t.note(info('/channels/:id/messages', 60_000))).toBeNull();
    t.note(info('/guilds/:id/emojis', 5_000, { retryAfter: 40_000 }));
    expect(t.current('111111111111111111', 'emoji')?.until).toBe(now + 40_000);
    // A shorter wait reported later does not shorten the known one.
    t.note(info('/guilds/:id/emojis', 1_000));
    expect(t.current('111111111111111111', 'emoji')?.until).toBe(now + 40_000);
    t.note(info('/guilds/:id/emojis', 2_000, { sublimitTimeout: 3_000_000 }));
    expect(t.current('111111111111111111', 'emoji')?.until).toBe(now + 3_000_000);
    expect(t.current('111111111111111111', 'sticker')).toBeUndefined();
    expect(t.current('222222222222222222', 'emoji')).toBeUndefined();
    now += 3_000_001;
    expect(t.current('111111111111111111', 'emoji')).toBeUndefined();
  });

  it('formats a wait with Discord timestamps', () => {
    const t = new RateLimitTracker(() => 1_000_000);
    const w = t.note(info('/guilds/:id/stickers', 60_000))!;
    expect(waitLine(w)).toContain('<t:1060:t>');
    expect(waitLine(w)).toContain('<t:1060:R>');
  });
});

describe('live run progress', () => {
  it('updates emoji runs only while they are running', () => {
    const db = openDatabase(':memory:');
    const reg = new EmojiRegistry(db, new EmojiResolver());
    const id = reg.startRun('G', 'u', 'install', 'complete', 10);
    reg.progressRun(id, 4, 1);
    expect(reg.lastRun('G')).toMatchObject({ status: 'running', completed: 4, failed: 1, planned: 10 });
    reg.finishRun(id, 'partial', 6, 2, {});
    reg.progressRun(id, 9, 0);
    expect(reg.lastRun('G')).toMatchObject({ status: 'partial', completed: 6, failed: 2 });
  });

  it('updates sticker and sound runs only while they are running', () => {
    const db = openDatabase(':memory:');
    const reg = new ExpressionRegistry(db);
    const id = reg.startRun('G', 'sticker', 'u', 'install', 'complete', 8);
    reg.progressRun(id, 3, 0, 2);
    expect(reg.lastRun('G', 'sticker')).toMatchObject({
      status: 'running',
      completed: 3,
      failed: 0,
      deferred: 2,
    });
    reg.finishRun(id, {
      status: 'completed',
      done: [],
      failed: [],
      deferred: [],
      skipped: [],
      verified: [],
    } as never);
    reg.progressRun(id, 7, 0, 0);
    expect(reg.lastRun('G', 'sticker')).toMatchObject({ status: 'completed', completed: 0 });
    expect(reg.lastRun('G', 'sound')).toBeUndefined();
  });
});
