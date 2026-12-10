import { describe, expect, it, vi } from 'vitest';
import type { EmbedBuilder, Guild } from 'discord.js';
import {
  ASTRA_SOURCE,
  ASTRA_TITLE,
  astraReportPayload,
  postAstraReport,
} from '../../src/radar/manualReport.js';

describe('#ai-radar GPT-6.3 Astra community report', () => {
  it('is clearly unverified, credits the source and mentions nobody', () => {
    const p = astraReportPayload();
    expect(p.allowedMentions).toEqual({ parse: [] });
    const e = (p.embeds![0] as EmbedBuilder).toJSON();
    expect(e.title).toBe(ASTRA_TITLE);
    expect(e.url).toBe(ASTRA_SOURCE);
    expect(e.description).toContain('Status: unverified');
    expect(e.description).toContain('not a Radar detection');
  });

  it('posts once and returns the existing message on a repeat run', async () => {
    const sent = { id: 'm1', author: { id: 'bot' }, embeds: [{ title: ASTRA_TITLE }] };
    const history: (typeof sent)[] = [];
    const channel = {
      name: 'ai-radar',
      isSendable: () => true,
      isThread: () => false,
      permissionsFor: () => ({ has: () => true }),
      send: vi.fn(() => {
        history.push(sent);
        return Promise.resolve(sent);
      }),
      messages: { fetch: vi.fn(() => Promise.resolve(history)) },
    };
    const guild = {
      channels: { fetch: vi.fn().mockResolvedValue(channel) },
      members: { fetchMe: vi.fn().mockResolvedValue({ id: 'bot' }) },
    } as unknown as Guild;
    expect(await postAstraReport(guild, 'c')).toBe('m1');
    expect(await postAstraReport(guild, 'c')).toBe('m1');
    expect(channel.send).toHaveBeenCalledTimes(1);
  });
});
