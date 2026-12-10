import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { EmbedBuilder, Guild } from 'discord.js';
import {
  KAIRO_NOTIFICATION,
  KAIRO_TITLE,
  kairoHeroPath,
  kairoLaunchPayload,
  publishKairoLaunch,
} from '../../src/community/kairoLaunch.js';
import { YOUTUBE_GUILD } from '../../src/community/youtubeLaunch.js';
import { Database } from '../../src/database/db.js';

function fixture() {
  const announcement = {
    id: 'kairo',
    author: { id: 'bot' },
    embeds: [{ title: KAIRO_TITLE }],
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

describe('Kairo mascot announcement', () => {
  it('embeds Kairo’s art, mentions nobody, and covers every requested topic', () => {
    expect(existsSync(kairoHeroPath())).toBe(true);
    const p = kairoLaunchPayload();
    expect(p.allowedMentions).toEqual({ parse: [] });
    expect(p.files).toHaveLength(1);
    const e = (p.embeds![0] as EmbedBuilder).toJSON();
    expect(e.title).toBe(KAIRO_TITLE);
    expect(e.image?.url).toBe('attachment://kairo.png');
    for (const topic of [
      'Kairo',
      'Radar',
      'before they’re officially announced',
      'boost',
      'emoji',
      'sticker',
      'soundboard',
      'EPCH',
    ])
      expect(e.description).toContain(topic);
    expect(e.description!.length).toBeLessThanOrEqual(4096);
    expect(KAIRO_NOTIFICATION.startsWith('@everyone')).toBe(true);
    expect(KAIRO_NOTIFICATION.length).toBeLessThanOrEqual(2000);
  });

  it('posts once and replies with @everyone exactly once, even on retry', async () => {
    const db = new Database(':memory:');
    try {
      db.migrate();
      const f = fixture();
      expect(await publishKairoLaunch(db, f.guild, 'channel')).toMatchObject({
        phase: 'done',
        announcement_id: 'kairo',
        notification_id: 'ping',
        mentioned_everyone: 1,
      });
      await publishKairoLaunch(db, f.guild, 'channel');
      expect(f.channel.send).toHaveBeenCalledTimes(1);
      expect(f.announcement.reply).toHaveBeenCalledTimes(1);
      expect(f.announcement.reply).toHaveBeenCalledWith(
        expect.objectContaining({ allowedMentions: { parse: ['everyone'], repliedUser: false } }),
      );
    } finally {
      db.close();
    }
  });

  it('refuses to post when the announcement already exists or a send may have landed', async () => {
    const db = new Database(':memory:');
    try {
      db.migrate();
      const f = fixture();
      f.history.push({ content: '', embeds: [{ title: KAIRO_TITLE }] });
      await expect(publishKairoLaunch(db, f.guild, 'channel')).rejects.toThrow('already appears');
      const g = fixture();
      g.announcement.reply.mockRejectedValueOnce(new Error('connection lost'));
      const db2 = new Database(':memory:');
      db2.migrate();
      await expect(publishKairoLaunch(db2, g.guild, 'channel')).rejects.toThrow('connection lost');
      await expect(publishKairoLaunch(db2, g.guild, 'channel')).rejects.toThrow('previous send');
      expect(g.announcement.reply).toHaveBeenCalledTimes(1);
      db2.close();
    } finally {
      db.close();
    }
  });
});

describe('Kairo announcement robustness', () => {
  it('creates its receipt table when a migration was skipped', async () => {
    const db = new Database(':memory:');
    try {
      db.migrate();
      db.run('DROP TABLE kairo_launch_receipt');
      const f = fixture();
      expect(await publishKairoLaunch(db, f.guild, 'channel')).toMatchObject({ phase: 'done' });
    } finally {
      db.close();
    }
  });

  it('ships the hero image in the npm package (what the Nix build installs)', async () => {
    const { readFileSync } = await import('node:fs');
    const files = (JSON.parse(readFileSync('package.json', 'utf8')) as { files: string[] }).files;
    expect(files).toContain('assets/mascot/reference/kairo-hero.png');
  });
});
