/**
 * Rendering for server listings and ways to support the community.
 * Pure functions over registry data: every URL comes from the social registry or the listing registry,
 * never from this file. Link buttons only — nothing here can be pressed to make EPOCH act.
 */
import { ButtonBuilder, ButtonStyle, EmbedBuilder, type APIEmbed } from 'discord.js';
import { LIMITS, sanitizeInline, truncate } from '../services/embeds.js';
import type { ListingRow, ProviderRow } from './providers.js';
import type { Look, Payload } from './render.js';
import { buttonEmoji, type SocialPlatform } from './socials.js';

/** Brand palette (The Next Epoch identity). */
export const BRAND = {
  obsidian: 0x0a0a0a,
  ivory: 0xf0eee6,
  champagne: 0xb89a60,
  highlight: 0xd6b77c,
} as const;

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

// ── Public commands ─────────────────────────────────────────────────────────

export function listingsPayload(look: Look, m: SocialModel): Payload {
  const e = embed('◈ THE NEXT EPOCH · SERVER LISTINGS');
  const thumb = look.image('directory', 128);
  if (thumb) e.setThumbnail(thumb);
  e.setDescription(
    truncate(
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
      LIMITS.description,
    ),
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
  const invite = m.platforms.find((p) => p.key === 'discord');
  const sections = [
    `${look.p('growth')}The Next Epoch grows through its members. Here is how you can help.`,
    invite ? `**Invite a friend**\n${invite.url}` : null,
    m.listings.length
      ? `**Server listings**\n${m.listings.map((v) => listingLine(v, bumpRef(m))).join('\n')}`
      : null,
    `**Ways to contribute**\n${[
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
  if (invite) buttons.push({ label: 'Invite a Friend', url: invite.url, emoji: invite.emoji });
  if (m.bumpChannelId)
    buttons.push({ label: 'Server Listings', url: channelUrl(m.guildId, m.bumpChannelId), emoji: '📈' });
  return { embeds: [e.toJSON()], components: linkRows(buttons, 5), allowedMentions: { parse: [] } };
}
