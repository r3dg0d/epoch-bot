import { describe, expect, it } from 'vitest';
import { guildSettingsSchema } from '../../src/configuration/guildSettings.js';
import { FixReplies, MAX_FIXES_PER_MESSAGE, fixXLinks } from '../../src/services/linkFixer.js';

const fixed = (s: string, svc?: Parameters<typeof fixXLinks>[1]) => fixXLinks(s, svc).map((f) => f.fixed);

describe('X / Twitter link fixer', () => {
  it('rewrites x.com status links and strips tracking parameters', () => {
    expect(
      fixed('look https://x.com/clankrmedia/status/2125667359629377597?a=Pwdyn4ulcNPi9HpcbNg&s=20 wow'),
    ).toEqual(['https://fxtwitter.com/clankrmedia/status/2125667359629377597']);
  });

  it('handles twitter.com, www., mobile., /statuses/, media suffixes and i/web links', () => {
    expect(
      fixed(
        [
          'https://twitter.com/NASA/status/1',
          'https://mobile.twitter.com/a_b/status/2?s=46&t=abc',
          'http://www.x.com/someone/statuses/3/',
          'https://x.com/someone/status/4/photo/2?s=20',
        ].join(' '),
      ),
    ).toEqual([
      'https://fxtwitter.com/NASA/status/1',
      'https://fxtwitter.com/a_b/status/2',
      'https://fxtwitter.com/someone/status/3',
      'https://fxtwitter.com/someone/status/4/photo/2',
    ]);
    expect(fixed('https://x.com/i/web/status/5')).toEqual(['https://fxtwitter.com/i/status/5']);
  });

  it('supports alternative services', () => {
    expect(fixed('https://x.com/u/status/9', 'fixupx')).toEqual(['https://fixupx.com/u/status/9']);
    expect(fixed('https://x.com/u/status/9', 'vxtwitter')).toEqual(['https://vxtwitter.com/u/status/9']);
  });

  it('ignores profiles, other sites, look-alike domains, suppressed links, spoilers and code', () => {
    expect(
      fixed(
        [
          'https://x.com/clankrmedia',
          'https://notx.com/u/status/1',
          'https://x.com.evil.example/u/status/1',
          'https://fxtwitter.com/u/status/1',
          '<https://x.com/u/status/2>',
          '||https://x.com/u/status/3||',
          '`https://x.com/u/status/4`',
          '```\nhttps://x.com/u/status/5\n```',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('dedupes by status id and caps fixes per message', () => {
    const many = Array.from({ length: 10 }, (_, i) => `https://x.com/u/status/${i + 1}`).join(' ');
    expect(fixed(`${many} https://x.com/u/status/1?s=20`)).toHaveLength(MAX_FIXES_PER_MESSAGE);
    expect(fixed('https://x.com/a/status/7 https://twitter.com/a/status/7?s=20')).toHaveLength(1);
  });

  it('is on by default for every server, using FxTwitter', () => {
    expect(guildSettingsSchema.parse({}).links).toEqual({ fixTwitter: true, service: 'fxtwitter' });
  });

  it('remembers replies so deleting the original removes the fix (bounded memory)', () => {
    const r = new FixReplies(2);
    r.set('m1', 'c', 'r1');
    r.set('m2', 'c', 'r2');
    r.set('m3', 'c', 'r3');
    expect(r.take('m1')).toBeUndefined();
    expect(r.take('m3')).toEqual({ channelId: 'c', replyId: 'r3' });
    expect(r.take('m3')).toBeUndefined();
  });
});
