/** Discord rendering for Reddit content. All Reddit text is untrusted and escaped; only link buttons. */
import { ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown } from 'discord.js';
import type { Payload } from '../community/render.js';
import { BRAND, EPOCH_FOOTER, linkRows } from '../community/socialRender.js';
import { relTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { CachedPost } from './service.js';

const clean = (s: string, n: number) =>
  truncate(escapeMarkdown(sanitizeInline(s)).replace(/\s+/g, ' ').trim(), n);

/** Thumbnails only from Reddit's own image hosts. */
export function safeThumbnail(url: unknown): string | null {
  return typeof url === 'string' &&
    /^https:\/\/(b\.thumbs\.redditmedia\.com|i\.redd\.it|preview\.redd\.it|external-preview\.redd\.it)\/[^\s]+$/.test(
      url,
    )
    ? url
    : null;
}

export function postNotification(p: {
  subreddit: string;
  title: string;
  author: string | null;
  flair: string | null;
  preview: string | null;
  url: string;
  createdAt: number;
  thumbnail: string | null;
  spoiler: boolean;
  nsfw: boolean;
}): Payload {
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setAuthor({ name: `r/${p.subreddit} · new discussion` })
    .setTitle(clean(p.title, 256))
    .setURL(p.url)
    .setFooter({ text: `${EPOCH_FOOTER} · EPOCH Bridge` })
    .setTimestamp(p.createdAt);
  const preview = p.spoiler || p.nsfw ? null : p.preview ? clean(p.preview, 300) : null;
  const description = [
    p.author ? `by **u/${clean(p.author, 32)}**` : null,
    p.flair ? `\`${clean(p.flair, 64)}\`` : null,
    p.spoiler ? '*Spoiler — open the discussion to read it.*' : null,
    preview,
  ]
    .filter(Boolean)
    .join('\n');
  // Discord rejects an empty description: posts with no author/flair/text still get a notification.
  if (description) e.setDescription(description);
  const thumb = p.spoiler || p.nsfw ? null : safeThumbnail(p.thumbnail);
  if (thumb) e.setThumbnail(thumb);
  return {
    embeds: [e.toJSON()],
    components: [
      {
        type: 1,
        components: [
          new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(p.url).setLabel('View Discussion').toJSON(),
        ],
      },
    ],
    allowedMentions: { parse: [] },
  };
}

export interface RedditInfo {
  subreddit: string;
  subredditUrl: string | null;
  wikiUrl: string | null;
  description: string | null;
  schedule: Array<{ day: string; title: string }>;
  scheduleTime: string;
  subscribers: { value: number; observed_at: number } | null;
  state: string;
}

const scheduleText = (i: RedditInfo) =>
  `${i.schedule.map((s) => `**${s.day}** — ${clean(s.title, 60)}`).join('\n')}\n*Posted automatically by Reddit's scheduled posts at ${i.scheduleTime}.*`;

const statsText = (i: RedditInfo) =>
  i.subscribers
    ? `**${i.subscribers.value.toLocaleString('en-US')}** members · reported by EPOCH Bridge ${relTime(i.subscribers.observed_at)}`
    : 'Not available yet — statistics arrive once EPOCH Bridge is installed in the subreddit.';

export function redditInfo(i: RedditInfo): Payload {
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setTitle(`◈ r/${i.subreddit}`)
    .setDescription(
      [
        i.description ?? 'The official public discussion hub of The Next Epoch.',
        `**Weekly discussions**\n${scheduleText(i)}`,
        `**Community**\n${statsText(i)}`,
      ].join('\n\n'),
    )
    .setFooter({ text: EPOCH_FOOTER });
  const buttons = [
    ...(i.subredditUrl ? [{ label: 'Join Reddit', url: i.subredditUrl, emoji: '🔴' }] : []),
    ...(i.wikiUrl ? [{ label: 'Community Wiki', url: i.wikiUrl, emoji: '📖' }] : []),
  ];
  return { embeds: [e.toJSON()], components: linkRows(buttons, 5), allowedMentions: { parse: [] } };
}

export function redditSchedule(i: RedditInfo): Payload {
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setTitle(`◈ r/${i.subreddit} · WEEKLY SCHEDULE`)
    .setDescription(scheduleText(i))
    .setFooter({ text: EPOCH_FOOTER });
  return { embeds: [e.toJSON()], components: [], allowedMentions: { parse: [] } };
}

export function redditStats(
  i: RedditInfo,
  extra: { weekAgo: number | null; posts7d: number; lastHeartbeat: number | null },
): Payload {
  const lines = [statsText(i)];
  if (i.subscribers && extra.weekAgo !== null) {
    const d = i.subscribers.value - extra.weekAgo;
    lines.push(`Change over 7 days: **${d >= 0 ? '+' : ''}${d}**`);
  } else if (i.subscribers) lines.push('Change over 7 days: not enough history yet.');
  lines.push(
    extra.lastHeartbeat
      ? `New posts seen in the last 7 days: **${extra.posts7d}** (since the Bridge was connected)`
      : 'Post activity: unavailable until EPOCH Bridge is connected.',
  );
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setTitle(`◈ r/${i.subreddit} · STATISTICS`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `${EPOCH_FOOTER} · integration: ${i.state}` });
  return { embeds: [e.toJSON()], components: [], allowedMentions: { parse: [] } };
}

export function redditLatest(subreddit: string, posts: CachedPost[], connected: boolean): Payload {
  const e = new EmbedBuilder()
    .setColor(BRAND.champagne)
    .setTitle(`◈ r/${subreddit} · LATEST`)
    .setDescription(
      posts.length
        ? posts
            .map(
              (p) =>
                `**[${clean(p.title, 120)}](https://www.reddit.com${p.permalink})**\n${p.author ? `u/${clean(p.author, 32)} · ` : ''}${p.flair ? `\`${clean(p.flair, 40)}\` · ` : ''}${relTime(p.created_at)}`,
            )
            .join('\n\n')
        : connected
          ? 'No new posts have been received since EPOCH Bridge was connected.'
          : 'Recent posts appear here once EPOCH Bridge is installed in the subreddit.',
    )
    .setFooter({ text: EPOCH_FOOTER });
  return { embeds: [e.toJSON()], components: [], allowedMentions: { parse: [] } };
}
