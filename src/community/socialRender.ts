/**
 * Rendering for official platforms, server listings and the community-expansion announcement.
 * Pure functions over registry data: every URL comes from the social registry or the listing registry,
 * never from this file. Link buttons only — nothing here can be pressed to make EPOCH act.
 */
import { ButtonBuilder, ButtonStyle, EmbedBuilder, type APIEmbed } from 'discord.js';
import { BUILD_MOTTO, MOTTO } from '../initialization/compose.js';
import { LIMITS, sanitizeInline, truncate } from '../services/embeds.js';
import type { ListingRow, ProviderRow } from './providers.js';
import type { DraftRow } from './blueskyDrafts.js';
import { CID } from '../components/ids.js';
import { graphemes, BSKY_LIMIT } from '../integrations/bluesky.js';
import type { Look, Payload } from './render.js';
import { buttonEmoji, type SocialPlatform } from './socials.js';

/** Brand palette (The Next Epoch identity). */
export const BRAND = {
  obsidian: 0x0a0a0a,
  ivory: 0xf0eee6,
  champagne: 0xb89a60,
  highlight: 0xd6b77c,
} as const;

export const EXPANSION_KIND = 'community-expansion';
/** Bump when the announcement copy or layout changes, so /socials-admin refresh knows to edit it. */
export const EXPANSION_VERSION = 1;

export const EPOCH_FOOTER = 'EPOCH  ◈  THE NEXT EPOCH';

export interface ListingView {
  provider: ProviderRow;
  listing: ListingRow | undefined;
}

export interface SocialModel {
  guildId: string;
  /** Enabled platforms in display order. */
  platforms: SocialPlatform[];
  /** Listings marked public, in display order. */
  listings: ListingView[];
  /** Official server icon (the logo), if set. */
  logoUrl: string | null;
  /** Official banner, if the server has one. */
  bannerUrl: string | null;
  /** #bump channel, the consolidated "server listings" destination inside Discord. */
  bumpChannelId: string | null;
}

export const channelUrl = (guildId: string, channelId: string) =>
  `https://discord.com/channels/${guildId}/${channelId}`;

// ── Building blocks ──────────────────────────────────────────────────────────

const embed = (title: string, color: number = BRAND.champagne) =>
  new EmbedBuilder().setColor(color).setTitle(title);

function footer(look: Look, e: EmbedBuilder, timestamp?: number): EmbedBuilder {
  const icon = look.image('epoch', 64);
  e.setFooter({ text: EPOCH_FOOTER, ...(icon ? { iconURL: icon } : {}) });
  if (timestamp) e.setTimestamp(timestamp);
  return e;
}

export interface LinkButton {
  label: string;
  url: string;
  emoji?: string | null;
}

/** Link buttons in rows (Discord: ≤5 per row, ≤5 rows). */
export function linkRows(buttons: LinkButton[], perRow = 4): Payload['components'] {
  const out: Payload['components'] = [];
  const valid = buttons.filter((b) => b.url && b.label).slice(0, 25);
  for (let i = 0; i < valid.length && out.length < 5; i += perRow) {
    out.push({
      type: 1,
      components: valid.slice(i, i + perRow).map((b) => {
        const btn = new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setURL(b.url)
          .setLabel(truncate(b.label, 80));
        const em = buttonEmoji(b.emoji ?? null);
        if (em) btn.setEmoji(em);
        return btn.toJSON();
      }),
    });
  }
  return out;
}

const platformLabel = (p: SocialPlatform) => p.buttonLabel ?? p.name;
const mark = (p: SocialPlatform) => (p.emoji ? `${p.emoji} ` : '');

/** Platform buttons, then (when available) a "Server Listings" button to #bump. */
function platformButtons(m: SocialModel, opts: { listings: boolean }): LinkButton[] {
  const b: LinkButton[] = m.platforms.map((p) => ({ label: platformLabel(p), url: p.url, emoji: p.emoji }));
  if (opts.listings && m.bumpChannelId)
    b.push({ label: 'Server Listings', url: channelUrl(m.guildId, m.bumpChannelId), emoji: '📈' });
  return b;
}

/** Rows that follow the announcement's layout: the first four platforms, then the rest. */
function announcementRows(m: SocialModel): Payload['components'] {
  const b = platformButtons(m, { listings: true });
  return [...linkRows(b.slice(0, 4), 4), ...linkRows(b.slice(4), 5)].slice(0, 5);
}

/** One listing as a member-facing line. Only facts from the registry: no invented commands or cooldowns. */
export function listingLine(v: ListingView, bump: string): string {
  const p = v.provider;
  const l = v.listing;
  const name = l?.listing_url
    ? `**[${sanitizeInline(p.name)}](${l.listing_url})**`
    : `**${sanitizeInline(p.name)}**`;
  const how: string[] = [];
  if (p.policyStatus === 'verified' && p.method === 'slash-command' && p.command)
    how.push(
      `**/${p.command}** in ${bump}${p.cooldownSeconds ? ` · every ${fmtCooldown(p.cooldownSeconds)}` : ''}`,
    );
  else if (p.policyStatus === 'verified' && p.method === 'website-vote')
    how.push(`vote on the website${p.cooldownSeconds ? ` · every ${fmtCooldown(p.cooldownSeconds)}` : ''}`);
  else if (p.policyStatus === 'verified' && p.method === 'website-bump')
    how.push('bumped by the listing team');
  if (l?.vote_url) how.push(`[vote](${l.vote_url})`);
  if (!how.length && p.botId) how.push(`listed with <@${p.botId}>`);
  const desc = l?.description ? `\n${truncate(sanitizeInline(l.description), 160)}` : '';
  return `${name}${how.length ? ` — ${how.join(' · ')}` : ''}${desc}`;
}

export function fmtCooldown(s: number): string {
  return s % 3600 === 0 ? `${s / 3600} hours` : `${Math.round(s / 60)} minutes`;
}

const bumpRef = (m: SocialModel) => (m.bumpChannelId ? `<#${m.bumpChannelId}>` : '#bump');

/** Split blocks across embeds so no description exceeds Discord's limit. */
function pack(blocks: string[], max = 3900): string[] {
  const out: string[] = [];
  let cur = '';
  for (const b of blocks) {
    if (cur && (cur + '\n\n' + b).length > max) {
      out.push(cur);
      cur = b;
    } else cur = cur ? `${cur}\n\n${b}` : b;
  }
  if (cur) out.push(cur);
  return out;
}

/** Total characters Discord counts toward the 6000-per-message embed budget. */
export function embedChars(embeds: APIEmbed[]): number {
  return embeds.reduce(
    (a, e) =>
      a +
      (e.title?.length ?? 0) +
      (e.description?.length ?? 0) +
      (e.footer?.text.length ?? 0) +
      (e.author?.name.length ?? 0) +
      (e.fields ?? []).reduce((x, f) => x + f.name.length + f.value.length, 0),
    0,
  );
}

// ── The community-expansion announcement ─────────────────────────────────────

export function expansionAnnouncement(look: Look, m: SocialModel, publishedAt: number): Payload {
  const head = embed('THE NEXT EPOCH — A NEW CHAPTER BEGINS');
  if (m.logoUrl) head.setThumbnail(m.logoUrl);
  head.setDescription(
    [
      `${look.p('growth')}**Our horizons are expanding.**`,
      'The Next Epoch is growing beyond Discord. We’re establishing a broader presence across the internet to bring together people who share our curiosity, optimism, and passion for humanity’s future.',
      'Over the past several days, we’ve been working behind the scenes to build the foundations of a larger, more connected community.',
      'Today, we’re excited to share what we’ve been working on.',
    ].join('\n\n'),
  );

  const platformBlocks = m.platforms.map(
    (p) =>
      `${mark(p)}**[${sanitizeInline(p.name)}](${p.url})**${p.description ? `\n${sanitizeInline(p.description)}` : ''}`,
  );
  const platformEmbeds = pack(platformBlocks).map((d, i) =>
    embed(i === 0 ? 'OUR OFFICIAL PLATFORMS' : 'OUR OFFICIAL PLATFORMS (CONTINUED)').setDescription(d),
  );

  const discovery = embed('NEW BOTS & COMMUNITY DISCOVERY', BRAND.highlight).setDescription(
    [
      `${look.p('directory')}You may have also noticed that we’ve recently added some new bots to the Discord server.`,
      'This is because we’ve listed The Next Epoch on additional Discord server discovery platforms to help more like-minded individuals find and join our community.',
      'Some of these platforms require their own Discord bots to verify the server, maintain its listing, or provide community discovery features.',
      'These additions are part of our ongoing effort to grow The Next Epoch and establish a welcoming community for futurists, transhumanists, researchers, developers, philosophers, and anyone interested in humanity’s next chapter.',
      ...(m.listings.length
        ? [`**Where to find us**\n${m.listings.map((v) => listingLine(v, bumpRef(m))).join('\n')}`]
        : []),
      `Where supported, members can help our community gain visibility by voting for the server or using the listing platform’s bump features — always by hand, with your own account, in ${bumpRef(m)}.`,
      'Every little contribution helps!',
    ].join('\n\n'),
  );

  const closing = embed('HELP SHAPE OUR GROWING COMMUNITY').setDescription(
    [
      'We’re still in the early stages of building The Next Epoch, which means every member has an opportunity to help shape its future.',
      `You can support the community by:\n${[
        'Joining our official subreddit.',
        'Following our social media accounts.',
        'Participating in community discussions.',
        'Sharing interesting scientific and technological discoveries.',
        'Inviting like-minded friends.',
        'Supporting our Discord server listings.',
        'Sharing your projects, ideas, and predictions.',
        'Providing suggestions for improving the community.',
      ]
        .map((x) => `• ${x}`)
        .join('\n')}`,
      'Our goal isn’t simply to accumulate members. It’s to build a meaningful community of people who genuinely care about the future.',
      `${look.p('milestone')}**Looking ahead**`,
      'The Next Epoch is more than a Discord server.',
      'Our long-term vision is to establish a thriving, interconnected community dedicated to exploring the possibilities of synthetic intelligence (SI), scientific advancement, human enhancement, and the evolution of civilization.',
      'We’re building the foundations today for something that could become much greater tomorrow.',
      'Thank you to everyone who has joined us during these early stages. Your participation, curiosity, and enthusiasm are what make this community possible.',
      'This is only the beginning.',
      `**${BUILD_MOTTO}**\n**${MOTTO}**`,
      '— The Next Epoch Administration & EPOCH',
    ].join('\n\n'),
  );
  if (m.bannerUrl) closing.setImage(m.bannerUrl);
  footer(look, closing, publishedAt);

  return {
    embeds: [head, ...platformEmbeds, discovery, closing].map((e) => e.toJSON()),
    components: announcementRows(m),
    allowedMentions: { parse: [] },
  };
}

// ── Public commands ─────────────────────────────────────────────────────────

const INTRO =
  'The Next Epoch is a community exploring synthetic intelligence (SI), AGI and ASI, transhumanism, radical longevity, digital immortality, space exploration, philosophy, and the advancement of civilization.';

export function socialsPayload(look: Look, m: SocialModel): Payload {
  const e = embed('◈ THE NEXT EPOCH · OFFICIAL PLATFORMS');
  if (m.logoUrl) e.setThumbnail(m.logoUrl);
  e.setDescription(
    [
      `${look.p('epoch')}${INTRO}`,
      m.platforms.length
        ? m.platforms
            .map(
              (p) =>
                `${mark(p)}**[${sanitizeInline(p.name)}](${p.url})**${p.description ? `\n${truncate(sanitizeInline(firstSentence(p.description)), 200)}` : ''}`,
            )
            .join('\n\n')
        : 'No official platforms have been registered yet.',
      `*${BUILD_MOTTO}*`,
    ].join('\n\n'),
  );
  footer(look, e);
  return {
    embeds: [e.toJSON()],
    components: linkRows(platformButtons(m, { listings: false }), 4),
    allowedMentions: { parse: [] },
  };
}

export function listingsPayload(look: Look, m: SocialModel): Payload {
  const e = embed('◈ THE NEXT EPOCH · SERVER LISTINGS');
  const thumb = look.image('directory', 128);
  if (thumb) e.setThumbnail(thumb);
  e.setDescription(
    [
      `${look.p('directory')}The Next Epoch is listed on these Discord server discovery platforms. Visibility there helps like-minded people find us.`,
      m.listings.length
        ? m.listings.map((v) => listingLine(v, bumpRef(m))).join('\n')
        : 'No public listings have been registered yet.',
      `**How to help**\n${[
        `Bump or vote **by hand, with your own account** — in ${bumpRef(m)} for bot commands, or on the listing’s website.`,
        'Respect each platform’s cooldown; if a bot asks you to wait, the server was bumped recently.',
        'Never use scripts, self-bots, alt accounts or rewards — they break the platforms’ rules and can get the server delisted.',
        ...(m.bumpChannelId
          ? [`Press **Remind me** in ${bumpRef(m)} for the optional Bump Reminder role.`]
          : []),
      ]
        .map((x) => `• ${x}`)
        .join('\n')}`,
    ].join('\n\n'),
  );
  footer(look, e);
  const buttons: LinkButton[] = [];
  for (const v of m.listings) {
    if (v.listing?.listing_url) buttons.push({ label: v.provider.name, url: v.listing.listing_url });
    if (v.listing?.vote_url) buttons.push({ label: `Vote · ${v.provider.name}`, url: v.listing.vote_url });
  }
  if (m.bumpChannelId) buttons.push({ label: 'Go to #bump', url: channelUrl(m.guildId, m.bumpChannelId) });
  return { embeds: [e.toJSON()], components: linkRows(buttons, 5), allowedMentions: { parse: [] } };
}

export function supportPayload(look: Look, m: SocialModel): Payload {
  const e = embed('◈ SUPPORT THE NEXT EPOCH');
  if (m.logoUrl) e.setThumbnail(m.logoUrl);
  const reddit = m.platforms.find((p) => p.key === 'reddit');
  const invite = m.platforms.find((p) => p.key === 'discord');
  const others = m.platforms.filter((p) => p.key !== 'reddit' && p.key !== 'discord');
  const sections = [
    `${look.p('growth')}The Next Epoch grows through its members. Here is how you can help.`,
    reddit ? `**Reddit community**\n${mark(reddit)}[${sanitizeInline(reddit.name)}](${reddit.url})` : null,
    others.length
      ? `**Official platforms**\n${others.map((p) => `${mark(p)}[${sanitizeInline(p.name)}](${p.url})`).join('\n')}`
      : null,
    invite ? `**Invite a friend**\n${invite.url}` : null,
    m.listings.length
      ? `**Server listings**\n${m.listings.map((v) => listingLine(v, bumpRef(m))).join('\n')}`
      : null,
    `**Ways to contribute**\n${[
      'Join the subreddit and take part in its discussions.',
      'Follow our accounts and share posts you find valuable.',
      'Share discoveries, projects, ideas and predictions in the community channels.',
      'Invite friends who would enjoy the conversation.',
      `Bump or vote for our listings by hand in ${bumpRef(m)}.`,
      'Send suggestions to help improve the community.',
    ]
      .map((x) => `• ${x}`)
      .join('\n')}`,
  ].filter((x): x is string => !!x);
  e.setDescription(truncate(sections.join('\n\n'), LIMITS.description));
  footer(look, e);
  const buttons: LinkButton[] = [];
  if (reddit)
    buttons.push({ label: reddit.buttonLabel ?? 'Join Reddit', url: reddit.url, emoji: reddit.emoji });
  if (invite) buttons.push({ label: 'Invite a Friend', url: invite.url, emoji: invite.emoji });
  if (m.bumpChannelId)
    buttons.push({ label: 'Server Listings', url: channelUrl(m.guildId, m.bumpChannelId), emoji: '📈' });
  return { embeds: [e.toJSON()], components: linkRows(buttons, 5), allowedMentions: { parse: [] } };
}

/** The first paragraph of a description (the summary line /socials shows). */
const firstSentence = (s: string) => s.split('\n')[0] ?? s;

// ── Bluesky draft review (private staff channel) ─────────────────────────────

const DRAFT_LABEL: Record<DraftRow['kind'], string> = {
  announcement: 'Community announcement',
  milestone: 'Member milestone',
  breakthrough: 'Intelligence Network breakthrough',
  manual: 'Staff draft',
};

export function blueskyReview(look: Look, d: DraftRow): Payload {
  const state =
    d.status === 'posted'
      ? `Posted${d.decided_by ? ` by <@${d.decided_by}>` : ''}${d.post_url ? ` — ${d.post_url}` : ''}`
      : d.status === 'discarded'
        ? `Discarded${d.decided_by ? ` by <@${d.decided_by}>` : ''}`
        : d.status === 'posting'
          ? 'Posting…'
          : d.status === 'failed'
            ? `Posting failed: ${sanitizeInline(d.error ?? 'unknown error')} — you can retry.`
            : 'Waiting for an administrator. Nothing is posted until someone approves it.';
  const e = embed(
    `BLUESKY DRAFT #${d.id} · ${DRAFT_LABEL[d.kind].toUpperCase()}`,
    BRAND.highlight,
  ).setDescription([`>>> ${sanitizeInline(d.text)}`].join('\n'));
  e.addFields(
    { name: 'Length', value: `${graphemes(d.text)}/${BSKY_LIMIT}`, inline: true },
    { name: 'Status', value: state.slice(0, 1024), inline: false },
  );
  footer(look, e);
  const open = d.status === 'pending' || d.status === 'failed';
  return {
    embeds: [e.toJSON()],
    components: open
      ? [
          {
            type: 1,
            components: [
              new ButtonBuilder()
                .setCustomId(CID.bluesky('approve', d.id))
                .setLabel(d.status === 'failed' ? 'Retry post' : 'Approve & post')
                .setStyle(ButtonStyle.Success)
                .toJSON(),
              new ButtonBuilder()
                .setCustomId(CID.bluesky('discard', d.id))
                .setLabel('Discard')
                .setStyle(ButtonStyle.Secondary)
                .toJSON(),
            ],
          },
        ]
      : [],
    allowedMentions: { parse: [] },
  };
}
