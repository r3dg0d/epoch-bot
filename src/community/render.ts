/**
 * Message rendering for the community system, in The Next Epoch's house style (restrained accents,
 * the emblem as footer icon, semantic emojis with plain fallbacks). Pure functions: no Discord I/O.
 */
import { createHash } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type APIActionRowComponent,
  type APIComponentInMessageActionRow,
  type APIEmbed,
} from 'discord.js';
import { CID } from '../components/ids.js';
import { emoji as semantic, type Concept, type SemanticEmoji } from '../emojis/semantic.js';
import { ACCENT, EIN_MOTTO, FOOTER, MOTTO } from '../initialization/compose.js';
import { absTime, field, relTime, sanitizeInline, truncate } from '../services/embeds.js';
import type { PeriodSummary } from './growth.js';
import type { ApplicationRow, PartnershipRow } from './partnerships.js';
import type { Stats } from './promotion.js';
import type { ListingRow, ProviderRow } from './providers.js';
import type { SourceStats } from './recruitment.js';
import type { Period } from './time.js';

export interface Payload {
  content?: string;
  embeds: APIEmbed[];
  components: APIActionRowComponent<APIComponentInMessageActionRow>[];
  allowedMentions: { parse: []; roles?: string[] };
}

export class Look {
  constructor(
    readonly guildId: string,
    private readonly sem: SemanticEmoji = semantic,
  ) {}
  /** Inline markup + space, or '' when not installed. */
  p(c: Concept, fallback?: string): string {
    return this.sem.prefix(c, this.guildId, fallback);
  }
  t(c: Concept, fallback?: string): string {
    return this.sem.resolve(c, this.guildId, fallback);
  }
  component(c: Concept) {
    return this.sem.component(c, this.guildId);
  }
  embed(family: keyof typeof ACCENT, title: string): EmbedBuilder {
    const icon = this.sem.image('epoch', this.guildId, 64);
    return new EmbedBuilder()
      .setColor(ACCENT[family])
      .setTitle(title)
      .setFooter({ text: FOOTER, ...(icon ? { iconURL: icon } : {}) });
  }
  image(c: Concept, size = 128): string | null {
    return this.sem.image(c, this.guildId, size) ?? null;
  }
  thumb(e: EmbedBuilder, c: Concept): EmbedBuilder {
    const url = this.sem.image(c, this.guildId, 128);
    return url ? e.setThumbnail(url) : e;
  }
}

export const hashPayload = (p: Payload) =>
  createHash('sha256')
    .update(JSON.stringify([p.content ?? '', p.embeds, p.components]))
    .digest('hex')
    .slice(0, 24);

const btn = (id: string, label: string, style: ButtonStyle, emoji?: ReturnType<Look['component']>) => {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  if (emoji) b.setEmoji(emoji);
  return b;
};

const rows = (...r: ActionRowBuilder<ButtonBuilder>[]) => r.map((x) => x.toJSON());

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ── Promotion ────────────────────────────────────────────────────────────────

export interface DashboardModel {
  provider: ProviderRow | undefined;
  availability: 'available' | 'cooldown' | 'unknown';
  lastAt: number | null;
  lastBy: string | null;
  nextAt: number | null;
  stats: Stats;
  top: Array<{ user_id: string; bumps: number }>;
  listings: Array<{ provider: ProviderRow; listing: ListingRow | undefined }>;
  subscribers: number;
}

export function bumpDashboard(look: Look, m: DashboardModel): Payload {
  const e = look.thumb(look.embed('identity', '◈ COMMUNITY PROMOTION'), 'promotion');
  const name = m.provider?.name ?? 'DISBOARD';
  const status =
    m.availability === 'available'
      ? `${look.p('bump_success')}**Ready.** The Next Epoch can be bumped on ${name} now — use **/bump**.`
      : m.availability === 'cooldown'
        ? `${look.p('reminder')}**Cooling down.** The next ${name} bump opens ${relTime(m.nextAt!)} (${absTime(m.nextAt!)}).`
        : `${look.p('reminder')}**Unknown.** No bump has been recorded yet — the first manual **/bump** starts the timer.`;
  e.setDescription(
    [
      status,
      'Bumping lifts The Next Epoch to the top of the directory so new minds can find us. It is always done by a member, by hand.',
    ].join('\n\n'),
  );
  field(
    e,
    'Last successful bump',
    m.lastAt ? `${relTime(m.lastAt)}${m.lastBy ? ` · by <@${m.lastBy}>` : ' · member not identified'}` : '—',
    true,
  );
  field(e, 'Next eligible', m.nextAt ? relTime(m.nextAt) : '—', true);
  field(
    e,
    'Community bumps',
    `**${m.stats.total}** all-time · **${m.stats.week}** this week · **${m.stats.month}** this month`,
    false,
  );
  field(
    e,
    `${look.p('leaderboard')}Top contributors`,
    m.top.length
      ? m.top
          .slice(0, 5)
          .map((r, i) => `${i + 1}. <@${r.user_id}> — ${plural(r.bumps, 'bump')}`)
          .join('\n')
      : 'No attributed bumps yet. Be the first.',
  );
  const live = m.listings.filter((l) => l.listing?.status === 'approved' && l.listing.listing_url);
  field(
    e,
    `${look.p('directory')}Directory listings`,
    live.length ? live.map((l) => `[${l.provider.name}](${l.listing!.listing_url})`).join(' · ') : null,
  );
  field(e, 'Reminders', `${plural(m.subscribers, 'member')} subscribed · opt in with the button below.`);
  return {
    embeds: [e.toJSON()],
    components: rows(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        btn(CID.promoSub, 'Remind me', ButtonStyle.Success, look.component('reminder')),
        btn(CID.promoUnsub, 'Stop reminders', ButtonStyle.Secondary),
        btn(CID.promoHowTo, 'How to bump', ButtonStyle.Primary),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        btn(CID.promoBoard('weekly'), 'Leaderboard', ButtonStyle.Secondary, look.component('leaderboard')),
        btn(CID.promoMine, 'My statistics', ButtonStyle.Secondary),
        btn(CID.promoListings, 'Server listings', ButtonStyle.Secondary),
      ),
    ),
    allowedMentions: { parse: [] },
  };
}

export const DEFAULT_REMINDER = 'Help us reach new minds by manually using **/bump**.';

export function reminder(
  look: Look,
  provider: ProviderRow,
  opts: { roleId: string | null; followUp: boolean; text?: string | undefined },
): Payload {
  const e = look.embed('identity', opts.followUp ? '◈ STILL AVAILABLE' : '◈ COMMUNITY PROMOTION AVAILABLE');
  e.setDescription(
    [
      `${look.p('promotion')}The Next Epoch is ready for another ${provider.name} ${provider.method === 'website-vote' ? 'vote' : 'bump'}.`,
      sanitizeInline(opts.text ?? DEFAULT_REMINDER),
      `*${MOTTO}*`,
    ].join('\n\n'),
  );
  return {
    ...(opts.roleId ? { content: `<@&${opts.roleId}>` } : {}),
    embeds: [e.toJSON()],
    components: rows(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        btn(CID.promoHowTo, 'How to bump', ButtonStyle.Primary),
        btn(CID.promoUnsub, 'Stop reminders', ButtonStyle.Secondary),
      ),
    ),
    // Only the opt-in reminder role can ever be pinged — never @everyone/@here or members.
    allowedMentions: { parse: [], ...(opts.roleId ? { roles: [opts.roleId] } : {}) },
  };
}

export function bumpThanks(
  look: Look,
  userId: string | null,
  nextAt: number | null,
  memberTotal?: number,
): APIEmbed {
  const e = look.embed('identity', '◈ BUMP RECORDED');
  e.setDescription(
    [
      `${look.p('bump_success')}${userId ? `Thank you, <@${userId}>.` : 'Thank you.'} The Next Epoch is back at the top of the directory.`,
      nextAt ? `Next bump opens ${relTime(nextAt)}.` : null,
      userId && memberTotal ? `That is your **${ordinal(memberTotal)}** bump.` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return e.toJSON();
}

const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

export const PERIOD_LABEL: Record<Period, string> = {
  daily: 'Today',
  weekly: 'This week',
  monthly: 'This month',
  all: 'All time',
};

export function leaderboard(
  look: Look,
  period: Period,
  rowsIn: Array<{ user_id: string; bumps: number }>,
  totals: { attributed: number; contributors: number; unattributed: number },
): Payload {
  const e = look.thumb(
    look.embed('identity', `◈ COMMUNITY CONTRIBUTORS · ${PERIOD_LABEL[period].toUpperCase()}`),
    'leaderboard',
  );
  const medal = (i: number) => (i === 0 ? look.p('leaderboard') : i === 1 ? look.p('platinum') : '');
  e.setDescription(
    rowsIn.length
      ? rowsIn
          .map((r, i) => `${medal(i)}**${i + 1}.** <@${r.user_id}> — ${plural(r.bumps, 'bump')}`)
          .join('\n')
      : 'No attributed bumps in this period yet.',
  );
  field(
    e,
    'Community totals (all time)',
    `${plural(totals.attributed, 'attributed bump')} · ${plural(totals.contributors, 'contributor')}${
      totals.unattributed ? ` · ${totals.unattributed} not attributable to a member` : ''
    }`,
  );
  e.setFooter({ text: `Only manual bumps reliably attributed by Discord are counted · ${FOOTER}` });
  return {
    embeds: [e.toJSON()],
    components: rows(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...(['daily', 'weekly', 'monthly', 'all'] as const).map((p) =>
          btn(CID.promoBoard(p), PERIOD_LABEL[p], p === period ? ButtonStyle.Primary : ButtonStyle.Secondary),
        ),
      ),
    ),
    allowedMentions: { parse: [] },
  };
}

export function memberStatsEmbed(
  look: Look,
  userId: string,
  s: {
    all: number;
    today: number;
    week: number;
    month: number;
    rank: number | null;
    history: Array<{ provider_key: string; created_at: number }>;
  },
): APIEmbed {
  const e = look.embed('identity', '◈ YOUR CONTRIBUTIONS');
  e.setDescription(
    s.all
      ? `${look.p('leaderboard')}<@${userId}> — **${plural(s.all, 'bump')}** all-time${s.rank ? ` · rank **#${s.rank}**` : ''}`
      : 'No attributed bumps yet. Use **/bump** in #bump when the server is ready.',
  );
  field(e, 'Today', String(s.today), true);
  field(e, 'This week', String(s.week), true);
  field(e, 'This month', String(s.month), true);
  field(e, 'Recent', s.history.map((h) => `• ${h.provider_key} · ${relTime(h.created_at)}`).join('\n'));
  return e.toJSON();
}

export function listingsEmbed(
  look: Look,
  items: Array<{ provider: ProviderRow; listing: ListingRow | undefined }>,
  staff: boolean,
): APIEmbed {
  const e = look.thumb(
    look.embed('identity', staff ? '◈ DIRECTORY LISTINGS · STAFF' : '◈ WHERE TO FIND US'),
    'directory',
  );
  const visible = staff ? items : items.filter((i) => !!i.listing?.public);
  e.setDescription(
    visible.length
      ? visible
          .map(({ provider: p, listing: l }) => {
            const link = l?.listing_url ? `[${p.name}](${l.listing_url})` : `**${p.name}**`;
            if (!staff)
              return `${link} — ${p.method === 'slash-command' ? `\`/${p.command}\` in #bump` : p.method === 'website-vote' ? 'vote on the website' : p.method === 'website-bump' ? 'bumped by the listing team' : 'listed'}`;
            const flags = [
              l?.status ?? 'no listing',
              p.enabled ? 'enabled' : 'disabled',
              p.policyStatus === 'verified' ? 'policy verified' : '⚠ policy unverified',
              p.cooldownSeconds ? `cooldown ${Math.round(p.cooldownSeconds / 60)} min` : 'cooldown unknown',
              p.reminders ? 'reminders' : null,
              p.verification === 'bot-message' ? 'auto-detected' : 'manual recording',
            ].filter(Boolean);
            return `${link} · \`${p.key}\`\n${flags.join(' · ')}${l?.last_promotion_at ? ` · last ${relTime(l.last_promotion_at)}` : ''}`;
          })
          .join('\n\n')
      : 'No approved listings have been published yet.',
  );
  return e.toJSON();
}

export function howToEmbed(look: Look, providers: ProviderRow[]): APIEmbed {
  const e = look.embed('identity', '◈ HOW TO BUMP');
  const active = providers.filter((p) => p.enabled);
  e.setDescription(
    [
      `${look.p('promotion')}Bumping is always done **by you, by hand**. EPOCH never bumps, votes or runs commands for anyone — automated bumping breaks the directories’ rules and could get The Next Epoch delisted.`,
      ...active.map(
        (p) =>
          `**${p.name}**\n${p.instructions}${p.cooldownSeconds ? `\nCooldown: ${Math.round(p.cooldownSeconds / 60)} minutes.` : ''}`,
      ),
      '**Rules**\n• One account per person; no alt accounts.\n• Do not ask others to bump for rewards.\n• If the directory asks you to wait, just wait — EPOCH will remind subscribers when it is ready.',
    ].join('\n\n'),
  );
  return e.toJSON();
}

// ── Partnerships ─────────────────────────────────────────────────────────────

export function partnershipAnnouncement(look: Look, p: PartnershipRow): Payload {
  const e = look.thumb(look.embed('identity', '◈ OFFICIAL COMMUNITY PARTNERSHIP'), 'partnership');
  e.setDescription(
    [
      `${look.p('partnership')}The Next Epoch welcomes **${sanitizeInline(p.name)}** as an official community partner.`,
      truncate(sanitizeInline(p.description), 900),
      'Together, we aim to encourage intellectual exploration, collaboration, and meaningful discussions about the future.',
    ].join('\n\n'),
  );
  field(e, 'Shared interests', truncate(sanitizeInline(p.topics), 600));
  field(e, 'Collaboration', p.collaboration ? truncate(sanitizeInline(p.collaboration), 600) : null);
  field(e, 'Join our partner', p.invite_url, true);
  field(e, 'Partners since', absTime(p.partnered_at).replace(':f>', ':D>'), true);
  e.setFooter({ text: `Partnership #${p.id} · ${FOOTER}` });
  return { embeds: [e.toJSON()], components: [], allowedMentions: { parse: [] } };
}

export const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  'under-review': 'Under review',
  approved: 'Approved',
  rejected: 'Rejected',
  active: 'Active',
  suspended: 'Suspended',
  terminated: 'Terminated',
};

export function applicationEmbed(look: Look, a: ApplicationRow, staff: boolean): APIEmbed {
  const e = look.embed('staff', `Partnership application #${a.id} · ${STATUS_LABEL[a.status]}`);
  e.setDescription(
    `**${sanitizeInline(a.community_name)}**\n${truncate(sanitizeInline(a.description), 1200)}`,
  );
  field(e, 'Topics', truncate(sanitizeInline(a.topics), 500));
  field(
    e,
    'Invite',
    `https://discord.gg/${a.invite_code}${a.invite_guild_name ? ` → ${sanitizeInline(a.invite_guild_name)}` : ''}`,
    true,
  );
  field(
    e,
    'Members',
    `${a.member_count ?? '—'} stated${a.live_member_count !== null ? ` · ~${a.live_member_count} per Discord` : ''}`,
    true,
  );
  if (staff) {
    field(e, 'Applicant', `<@${a.applicant_id}>`, true);
    field(e, 'Contact', sanitizeInline(a.contact), true);
    field(e, 'Why partner', truncate(sanitizeInline(a.reason), 1000));
    field(
      e,
      'Proposed collaboration',
      a.collaboration ? truncate(sanitizeInline(a.collaboration), 1000) : null,
    );
    field(e, 'Additional', a.additional ? truncate(sanitizeInline(a.additional), 800) : null);
    field(e, 'Decision note', a.decision_note ? sanitizeInline(a.decision_note) : null);
  }
  field(e, 'Submitted', relTime(a.created_at), true);
  return e.toJSON();
}

export function reviewButtons(a: ApplicationRow): Payload['components'] {
  if (!['pending', 'under-review', 'approved', 'active', 'suspended'].includes(a.status)) return [];
  const b = new ActionRowBuilder<ButtonBuilder>();
  if (a.status === 'pending')
    b.addComponents(btn(CID.partner('review', a.id), 'Mark under review', ButtonStyle.Secondary));
  if (a.status === 'pending' || a.status === 'under-review')
    b.addComponents(
      btn(CID.partner('approve', a.id), 'Approve & publish', ButtonStyle.Success),
      btn(CID.partner('reject', a.id), 'Reject', ButtonStyle.Danger),
    );
  if (a.status === 'active')
    b.addComponents(btn(CID.partner('suspend', a.id), 'Suspend', ButtonStyle.Secondary));
  if (a.status === 'suspended')
    b.addComponents(btn(CID.partner('reinstate', a.id), 'Reinstate', ButtonStyle.Success));
  if (a.status === 'active' || a.status === 'suspended')
    b.addComponents(btn(CID.partner('terminate', a.id), 'Terminate', ButtonStyle.Danger));
  return b.components.length ? rows(b) : [];
}

// ── Growth ───────────────────────────────────────────────────────────────────

const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function growthReport(
  look: Look,
  s: PeriodSummary,
  sources: SourceStats[],
  current: { members: number; verified: number | null },
  platforms: string[] = [],
): APIEmbed {
  const title = {
    daily: 'DAILY GROWTH SUMMARY',
    weekly: 'WEEKLY GROWTH REPORT',
    monthly: 'MONTHLY GROWTH REPORT',
  }[s.period];
  const e = look.thumb(look.embed('staff', `◈ ${title}`), 'growth');
  e.setDescription(
    `${look.p('growth')}${absTime(s.start).replace(':f>', ':D>')} → ${absTime(s.end - 1).replace(':f>', ':D>')}\n` +
      `**${current.members}** members${current.verified !== null ? ` · **${current.verified}** verified` : ''}`,
  );
  field(e, 'Joins', String(s.joins), true);
  field(e, 'Departures', String(s.leaves), true);
  field(e, 'Net growth', signed(s.net), true);
  field(e, 'Verified (of joins)', pct(s.verificationRate), true);
  field(e, 'Manual bumps', String(s.bumps), true);
  field(e, 'Partnership referrals', String(s.partnershipJoins), true);
  field(
    e,
    'Recruitment sources',
    sources.length
      ? sources
          .slice(0, 10)
          .map((r) => `• ${r.label}: ${r.joins} joined · ${r.verified} verified · ${r.stayed} still here`)
          .join('\n')
      : 'No joins in this period.',
  );
  if (platforms.length) field(e, 'Across platforms', platforms.join('\n'));
  if (s.unknownAttribution)
    field(
      e,
      'Attribution',
      `${s.unknownAttribution} join(s) could not be attributed reliably and are counted as unknown.`,
    );
  e.setFooter({ text: `Aggregate statistics only · ${EIN_MOTTO}` });
  return e.toJSON();
}

export function milestoneEmbed(
  look: Look,
  threshold: number,
  members: number,
  publicFacing: boolean,
): APIEmbed {
  const e = look.thumb(look.embed('identity', `◈ ${threshold.toLocaleString('en-US')} MEMBERS`), 'milestone');
  e.setDescription(
    publicFacing
      ? `${look.p('milestone')}The Next Epoch has reached **${threshold.toLocaleString('en-US')} members**. Thank you to everyone exploring the future with us.\n\n*${MOTTO}*`
      : `${look.p('milestone')}Milestone reached: **${threshold.toLocaleString('en-US')}** (current count ${members.toLocaleString('en-US')}).`,
  );
  return e.toJSON();
}

export { btn, rows };
