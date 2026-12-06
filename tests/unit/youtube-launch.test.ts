import { describe, expect, it, vi } from 'vitest';
import type { Guild } from 'discord.js';
import {
  publishYouTubeLaunch,
  YOUTUBE_GUILD,
  youtubeLaunchPayload,
} from '../../src/community/youtubeLaunch.js';
import { Database } from '../../src/database/db.js';

function fixture() {
  const announcement = {
    id: 'launch',
    author: { id: 'bot' },
    embeds: [{ title: 'The Next Epoch is officially on YouTube! 🎬' }],
    reply: vi.fn().mockResolvedValue({ id: 'ping', mentions: { everyone: true } }),
  };
  const history: { content: string; embeds: unknown[] }[] = [];
  const channel = {
    name: 'announcements',
    isSendable: () => true,
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    send: vi.fn().mockResolvedValue(announcement),
    messages: { fetch: vi.fn((arg: unknown) => (typeof arg === 'string' ? announcement : history)) },
  };
  const guild = {
    id: YOUTUBE_GUILD,
    channels: { fetch: vi.fn().mockResolvedValue(channel) },
    members: { fetchMe: vi.fn().mockResolvedValue({ id: 'bot' }) },
  } as unknown as Guild;
  return { guild, channel, announcement, history };
}

describe('operator YouTube launch', () => {
  it('uses a no-mention embed and replies exactly once, even on retry', async () => {
    const db = new Database(':memory:');
    try {
      db.migrate();
      const f = fixture();
      expect(youtubeLaunchPayload().allowedMentions).toEqual({ parse: [] });
      expect(await publishYouTubeLaunch(db, f.guild, 'channel')).toMatchObject({
        phase: 'done',
        announcement_id: 'launch',
        notification_id: 'ping',
        mentioned_everyone: 1,
      });
      await publishYouTubeLaunch(db, f.guild, 'channel');
      expect(f.channel.send).toHaveBeenCalledTimes(1);
      expect(f.announcement.reply).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(f.announcement.reply.mock.calls)).toContain('@everyone We officially');
      expect(f.announcement.reply).toHaveBeenCalledWith(
        expect.objectContaining({
          allowedMentions: { parse: ['everyone'], repliedUser: false },
          failIfNotExists: true,
        }),
      );
    } finally {
      db.close();
    }
  });

  it('does not automatically repeat an ambiguous notification failure', async () => {
    const db = new Database(':memory:');
    try {
      db.migrate();
      const f = fixture();
      f.announcement.reply.mockRejectedValueOnce(new Error('connection lost'));
      await expect(publishYouTubeLaunch(db, f.guild, 'channel')).rejects.toThrow('connection lost');
      await expect(publishYouTubeLaunch(db, f.guild, 'channel')).rejects.toThrow('previous send');
      expect(f.channel.send).toHaveBeenCalledTimes(1);
      expect(f.announcement.reply).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(f.announcement.reply.mock.calls)).toContain('@everyone We officially');
    } finally {
      db.close();
    }
  });

  it('refuses to duplicate a recent manual announcement', async () => {
    const db = new Database(':memory:');
    try {
      db.migrate();
      const f = fixture();
      f.history.push({ content: 'Watch https://www.youtube.com/watch?v=e91EsYQs9TU', embeds: [] });
      await expect(publishYouTubeLaunch(db, f.guild, 'channel')).rejects.toThrow('already appears');
      expect(f.channel.send).not.toHaveBeenCalled();
    } finally {
      db.close();
    }
  });
});
