import {
  ChannelType,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  OverwriteType,
  PermissionFlagsBits as P,
} from 'discord.js';
import type {
  CategoryChannel,
  ForumChannel,
  Guild,
  GuildBasedChannel,
  GuildMember,
  NonThreadGuildBasedChannel,
  TextChannel,
} from 'discord.js';
import { horizonArt } from './assets.js';
import { awardNames } from './messages.js';
import { HORIZON_CATEGORY, dates, isRevealed } from './model.js';

const REASON = 'EPOCH: annual Horizon Challenge (founder-authorized, Palantír concept)';
const MARK = 'THE HORIZON CHALLENGE • EPOCH-managed';
const HOUR = 3_600_000;

export const HORIZON_TAGS = [
  'AI & computing',
  'Robotics',
  'Biotech & longevity',
  'BCI & neurotechnology',
  'Human augmentation',
  'Quantum',
  'Materials & nano',
  'Energy & fusion',
  'Space & physics',
  'Synthetic biology',
  'Climate & environment',
  'Transportation',
  'Other emerging science',
] as const;
export const HORIZON_CHANNELS = [
  {
    name: 'horizon-challenge',
    lane: 'protected',
    topic: 'Annual event overview, dates and official announcements. Original concept: Palantír.',
  },
  {
    name: 'challenge-rules',
    lane: 'protected',
    topic: 'Competition rules, submission template, judging methodology and guidelines.',
  },
  {
    name: 'research-submissions',
    lane: 'forum',
    topic:
      'Accepted research entries. Submit or revise with /horizon submit. EPOCH publishes entries; constructive critique belongs in their threads.',
  },
  {
    name: 'horizon-discussion',
    lane: 'discussion',
    topic: 'Research ideas, scientific debate and collaboration. One primary submission per participant.',
  },
  {
    name: 'community-voting',
    lane: 'protected',
    topic:
      'Private weighted scoring during voting. Use /horizon vote; live scores and individual ballots are not public.',
  },
  {
    name: 'hall-of-fame',
    lane: 'protected',
    topic: 'Annual laureates and archive-based awards. No paid prizes.',
  },
  {
    name: 'prediction-archive',
    lane: 'protected',
    topic: 'Permanent historical predictions and later evidence assessments; originals remain unchanged.',
  },
] as const;
export type HorizonLane = (typeof HORIZON_CHANNELS)[number]['lane'];
type Spec = (typeof HORIZON_CHANNELS)[number];
export type HorizonOverwrite = { id: string; type: OverwriteType; allow: bigint; deny: bigint };
type ManagedChannel = TextChannel | ForumChannel;

const AWARD_COLORS = [0xffd166, 0xd5d9ec, 0xcd946a];
export const winnerRoles = (year: number) =>
  awardNames(year).map((name, i) => ({ name, color: AWARD_COLORS[i]! }));

const botUsable =
  P.ViewChannel |
  P.ReadMessageHistory |
  P.SendMessages |
  P.EmbedLinks |
  P.AttachFiles |
  P.CreatePublicThreads |
  P.SendMessagesInThreads |
  P.AddReactions;
/** Denying Send Messages also blocks polls, voice messages, uploads and mass mentions. */
const protectedWrite =
  P.SendMessages | P.CreatePublicThreads | P.CreatePrivateThreads | P.SendMessagesInThreads | P.AddReactions;

function normalize(entries: HorizonOverwrite[]): HorizonOverwrite[] {
  return entries
    .filter((o) => (o.allow | o.deny) !== 0n)
    .map((o) => ({ ...o }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function horizonPermissions(
  template: HorizonOverwrite[],
  guildId: string,
  botId: string,
  botExistingPermissions: bigint,
  lane: HorizonLane | 'category',
  staged: boolean,
  /** The bot's server permissions: Discord refuses overwrites that allow anything the bot lacks. */
  grantable = ~0n,
): HorizonOverwrite[] {
  const out = new Map(template.map((o) => [o.id, { ...o, allow: o.allow & grantable }]));
  if (!out.has(guildId)) out.set(guildId, { id: guildId, type: OverwriteType.Role, allow: 0n, deny: 0n });
  // Never manufacture public grants. Staging suppresses existing grants of ViewChannel,
  // and protected lanes suppress posting grants even on explicit member overwrites.
  const restrict = staged
    ? P.ViewChannel
    : lane === 'protected'
      ? protectedWrite
      : lane === 'forum'
        ? protectedWrite & ~(P.SendMessagesInThreads | P.AddReactions)
        : 0n;
  if (restrict !== 0n) {
    for (const e of out.values()) {
      if (e.id === botId) continue;
      e.allow &= ~restrict;
      e.deny |= restrict;
    }
    const old = out.get(botId) ?? { id: botId, type: OverwriteType.Member, allow: 0n, deny: 0n };
    // Explicit bot grant is limited to permissions already possessed in the verified
    // source channel. Does not grant moderator, administrator, role or event privileges.
    const permitted = botExistingPermissions & botUsable & restrict;
    old.allow |= permitted;
    old.deny &= ~permitted;
    out.set(botId, old);
  }
  return normalize([...out.values()]);
}

function overwriteEntries(c: NonThreadGuildBasedChannel): HorizonOverwrite[] {
  return normalize(
    c.permissionOverwrites.cache.map((o) => ({
      id: o.id,
      type: o.type,
      allow: o.allow.bitfield,
      deny: o.deny.bitfield,
    })),
  );
}

function sameOverwrites(a: HorizonOverwrite[], b: HorizonOverwrite[]): boolean {
  const aa = normalize(a),
    bb = normalize(b);
  return (
    aa.length === bb.length &&
    aa.every((o, i) => {
      const n = bb[i];
      return n && o.id === n.id && o.type === n.type && o.allow === n.allow && o.deny === n.deny;
    })
  );
}

/** True when nobody but EPOCH (and administrators) can see the channel. */
export function hidden(c: NonThreadGuildBasedChannel, guildId: string, botId: string): boolean {
  const ow = overwriteEntries(c);
  return (
    ow.some((o) => o.id === guildId && (o.deny & P.ViewChannel) !== 0n) &&
    ow.every((o) => o.id === botId || (o.allow & P.ViewChannel) === 0n)
  );
}

function topic(s: Spec): string {
  return `${MARK} | ${s.topic}`;
}

async function readGuild(guild: Guild, templateId?: string) {
  // Fetch fresh state; only structural metadata, never messages or ballots.
  const [all, roles, me, events] = await Promise.all([
    guild.channels.fetch(),
    guild.roles.fetch(),
    guild.members.fetchMe(),
    guild.scheduledEvents.fetch(),
  ]);
  const channels = [...all.values()].filter((c): c is NonThreadGuildBasedChannel => c !== null);
  // Prefer EPOCH's own record of #general, which survives a rename.
  const recorded = channels.find(
    (c): c is TextChannel => c.id === templateId && c.type === ChannelType.GuildText,
  );
  const named = channels.filter(
    (c): c is TextChannel => c.type === ChannelType.GuildText && c.name === 'general',
  );
  const general = recorded ?? (named.length === 1 ? named[0] : undefined);
  if (!general) throw new Error('Could not uniquely identify #general access boundary; no mutation made');
  const botPermissions = general.permissionsFor(me);
  if (
    !botPermissions ||
    !botPermissions.has([P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles])
  ) {
    throw new Error('EPOCH lacks the necessary existing permissions in #general');
  }
  if (!me.permissions.has([P.ManageChannels, P.ManageRoles])) {
    throw new Error('EPOCH lacks Manage Channels or Manage Roles; no expansion requested');
  }
  const categoryMatches = channels.filter((c) => c.name === HORIZON_CATEGORY);
  if (
    categoryMatches.length > 1 ||
    (categoryMatches[0] && categoryMatches[0].type !== ChannelType.GuildCategory)
  ) {
    throw new Error('Ambiguous or conflicting Horizon category; review manually');
  }
  const category = categoryMatches[0];
  const claimed = new Map<string, ManagedChannel>();
  for (const spec of HORIZON_CHANNELS) {
    const matches = channels.filter((c) => c.name === spec.name);
    if (matches.length > 1) throw new Error(`Ambiguous #${spec.name}; no mutation made`);
    const c = matches[0];
    if (!c) continue;
    if (
      !category ||
      c.parentId !== category.id ||
      c.type !== (spec.lane === 'forum' ? ChannelType.GuildForum : ChannelType.GuildText) ||
      !c.topic?.startsWith(MARK)
    ) {
      throw new Error(
        `Existing #${spec.name} is not a managed Horizon channel; refusing to replace or reparent it`,
      );
    }
    claimed.set(spec.name, c);
  }
  // Once the category is public, staff may add their own channels to it; EPOCH no longer edits it then.
  if (
    category &&
    hidden(category, guild.id, me.id) &&
    channels.some((c) => c.parentId === category.id && !claimed.has(c.name))
  ) {
    throw new Error('Horizon category contains unrelated channels; refusing to modify its permissions');
  }
  if (category && claimed.size === 0 && !hidden(category, guild.id, me.id)) {
    throw new Error('Unclaimed visible Horizon category; refusing to adopt it automatically');
  }
  return { channels, general, roles, events, me, botPerms: botPermissions.bitfield, category, claimed };
}

type State = Awaited<ReturnType<typeof readGuild>>;

function plan(state: State, guild: Guild, lane: HorizonLane | 'category', staged: boolean) {
  return horizonPermissions(
    overwriteEntries(state.general),
    guild.id,
    state.me.id,
    state.botPerms,
    lane,
    staged,
    state.me.permissions.has(P.Administrator) ? undefined : state.me.permissions.bitfield,
  );
}

function verifyManagedChannel(
  c: GuildBasedChannel | null,
  spec: Spec,
  category: CategoryChannel,
  wanted?: HorizonOverwrite[],
): asserts c is ManagedChannel {
  if (
    !c ||
    c.name !== spec.name ||
    c.parentId !== category.id ||
    c.type !== (spec.lane === 'forum' ? ChannelType.GuildForum : ChannelType.GuildText) ||
    !c.topic?.startsWith(MARK)
  ) {
    throw new Error(`Unverified Horizon channel #${spec.name}`);
  }
  if (wanted && !sameOverwrites(overwriteEntries(c), wanted)) {
    throw new Error(`Permission overwrite readback mismatch for #${spec.name}`);
  }
  if (
    c.type === ChannelType.GuildForum &&
    !HORIZON_TAGS.every((tag) => c.availableTags.some((t) => t.name === tag))
  ) {
    throw new Error('Research forum scientific field tags were not verified');
  }
}

function verifyBot(c: NonThreadGuildBasedChannel, me: GuildMember, lane: HorizonLane) {
  const permissions = c.permissionsFor(me);
  const needed = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.AttachFiles];
  if (lane === 'forum' && c.type === ChannelType.GuildForum) needed.push(P.SendMessagesInThreads);
  if (!permissions?.has(needed))
    throw new Error(`EPOCH cannot use #${c.name}; no permission escalation attempted`);
}

async function ensureRoles(guild: Guild, state: State, year: number) {
  const specs = winnerRoles(year);
  for (const spec of specs) {
    const matches = state.roles.filter((role) => role.name === spec.name);
    if (matches.size > 1) throw new Error(`Ambiguous role ${spec.name}`);
    const role = matches.first();
    if (
      role &&
      (role.permissions.bitfield !== 0n ||
        role.mentionable ||
        role.hoist ||
        role.managed ||
        role.position >= state.me.roles.highest.position)
    ) {
      throw new Error(`Existing role ${spec.name} is not safely assignable and cosmetic; refusing changes`);
    }
  }
  for (const spec of specs) {
    const existing = state.roles.find((r) => r.name === spec.name);
    const role =
      existing ??
      (await guild.roles.create({
        name: spec.name,
        permissions: 0n,
        colors: { primaryColor: spec.color },
        mentionable: false,
        hoist: false,
        reason: REASON,
      }));
    const actual = await guild.roles.fetch(role.id, { force: true });
    if (
      !actual ||
      actual.name !== spec.name ||
      actual.permissions.bitfield !== 0n ||
      actual.mentionable ||
      actual.hoist ||
      actual.managed ||
      actual.position >= state.me.roles.highest.position
    ) {
      throw new Error(`Could not verify cosmetic role ${spec.name}`);
    }
  }
}

/** Stage only hidden infrastructure. No announcements, message sends or Scheduled Event writes. */
export async function stageHorizon(
  guild: Guild,
  year: number,
  now = Date.now(),
  templateId?: string,
): Promise<void> {
  const state = await readGuild(guild, templateId);
  // Preflight all winner role conflicts before creating any channels.
  await ensureRoles(guild, state, year);
  const stagedCategory = plan(state, guild, 'category', true);
  let category = state.category;
  if (!category) {
    category = await guild.channels.create({
      name: HORIZON_CATEGORY,
      type: ChannelType.GuildCategory,
      permissionOverwrites: stagedCategory,
      reason: REASON,
    });
    const actual = await guild.channels.fetch(category.id, { force: true });
    if (
      !actual ||
      actual.type !== ChannelType.GuildCategory ||
      actual.name !== HORIZON_CATEGORY ||
      !sameOverwrites(overwriteEntries(actual), stagedCategory)
    )
      throw new Error('Stage category readback mismatch');
    category = actual;
  }
  for (const spec of HORIZON_CHANNELS) {
    const old = state.claimed.get(spec.name);
    if (old) {
      verifyManagedChannel(old, spec, category);
      verifyBot(old, state.me, spec.lane);
      if (!isRevealed(now) && !hidden(old, guild.id, state.me.id))
        throw new Error(`#${spec.name} is visible before the teaser; hide it before continuing`);
      continue;
    }
    // New channels always start with no public ViewChannel, even after a partial failed run.
    const wanted = plan(state, guild, spec.lane, true);
    const common = {
      name: spec.name,
      parent: category.id,
      topic: topic(spec),
      permissionOverwrites: wanted,
      reason: REASON,
    };
    let c: ManagedChannel;
    if (spec.lane === 'forum') {
      // Current Discord supports forum channels on every guild type. Fail closed on
      // unsupported creation instead of creating a text channel the bot cannot use.
      c = await guild.channels.create({
        ...common,
        type: ChannelType.GuildForum,
        availableTags: HORIZON_TAGS.map((name) => ({ name, moderated: false })),
      });
    } else {
      c = await guild.channels.create({ ...common, type: ChannelType.GuildText });
    }
    const actual = await guild.channels.fetch(c.id, { force: true });
    verifyManagedChannel(actual, spec, category, wanted);
    if (!hidden(actual, guild.id, state.me.id)) throw new Error(`Pre-teaser #${spec.name} was not hidden`);
    verifyBot(actual, state.me, spec.lane);
  }
}

export function horizonEventName(year: number): string {
  return `The Horizon Challenge ${year} — The World of ${year + 30}`;
}

/**
 * Create the native event for the official launch, or return the existing one. The cover is optional to
 * Discord and to us: `cover` reports whether it is really there, and a problem with it never throws.
 */
export async function ensureLaunchEvent(
  guild: Guild,
  year: number,
  now = Date.now(),
): Promise<{ id: string; cover: boolean }> {
  const { teaser, launch } = dates(year);
  if (now < teaser) throw new Error('The launch event may not be published before the teaser.');
  if (now >= launch) throw new Error('The launch has passed; Discord does not accept past events.');
  const [channels, events, me] = await Promise.all([
    guild.channels.fetch(),
    guild.scheduledEvents.fetch(),
    guild.members.fetchMe(),
  ]);
  const hub = channels.find(
    (c) => c?.name === 'horizon-challenge' && 'topic' in c && !!c.topic?.startsWith(MARK),
  );
  if (!hub) throw new Error('Missing Horizon overview channel');
  const name = horizonEventName(year);
  const location = `https://discord.com/channels/${guild.id}/${hub.id}`;
  const matches = events.filter((e) => e.name === name);
  if (matches.size > 1) throw new Error('Duplicate Horizon Scheduled Events; refusing to add another');
  let event = matches.first();
  if (event && (!event.description?.startsWith(MARK) || event.scheduledStartTimestamp !== launch))
    throw new Error('An unrelated Scheduled Event already uses the Horizon launch name');
  const art = await horizonArt(year, 'scheduled-event-cover').catch(() => null);
  if (!event) {
    if (!me.permissions.any([P.ManageEvents, P.CreateEvents]))
      throw new Error('EPOCH lacks Scheduled Event permission');
    const create = (image?: Buffer) =>
      guild.scheduledEvents.create({
        name,
        description: `${MARK}\nFind one overlooked discovery that could transform civilization by ${year + 30}, and make the case for it. Conceived by Palantír. Submissions open at launch: read #challenge-rules, then run /horizon submit.`,
        entityType: GuildScheduledEventEntityType.External,
        privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
        scheduledStartTime: launch,
        scheduledEndTime: launch + HOUR,
        entityMetadata: { location },
        ...(image ? { image } : {}),
        reason: REASON,
      });
    event = await create(art?.data);
  }
  if (event.scheduledStartTimestamp !== launch) throw new Error('Discord stored the wrong launch time');
  if (!event.image && art) event = await event.edit({ image: art.data }).catch(() => event!);
  return { id: event.id, cover: !!event.image };
}

/**
 * Open hidden lanes on or after the teaser. Lanes that are already visible belong to the server's staff:
 * they are never rewritten, so later permission changes cannot block or be undone by a new edition.
 */
export async function revealHorizon(
  guild: Guild,
  year: number,
  now = Date.now(),
  templateId?: string,
): Promise<void> {
  if (now < dates(year).teaser) throw new Error('Horizon reveal blocked before authorized teaser time');
  // Recovery-safe: missing channels and this year's roles are staged first, still hidden.
  await stageHorizon(guild, year, now, templateId);
  const state = await readGuild(guild, templateId);
  const { category } = state;
  if (!category || state.claimed.size !== HORIZON_CHANNELS.length)
    throw new Error('Incomplete staged Horizon infrastructure');
  // Children first, category last: protected lanes never transiently inherit discussion permissions.
  for (const spec of HORIZON_CHANNELS) {
    const c = state.claimed.get(spec.name)!;
    if (!hidden(c, guild.id, state.me.id)) continue;
    const wanted = plan(state, guild, spec.lane, false);
    await c.permissionOverwrites.set(wanted, REASON);
    const actual = await guild.channels.fetch(c.id, { force: true });
    verifyManagedChannel(actual, spec, category, wanted);
    verifyBot(actual, state.me, spec.lane);
  }
  if (hidden(category, guild.id, state.me.id))
    await category.permissionOverwrites.set(plan(state, guild, 'category', false), REASON);
}

export async function horizonSnapshot(guild: Guild, templateId?: string) {
  const state = await readGuild(guild, templateId);
  const serialize = (o: HorizonOverwrite) => ({
    id: o.id,
    type: o.type,
    allow: o.allow.toString(),
    deny: o.deny.toString(),
  });
  return {
    capturedAt: new Date().toISOString(),
    guildId: guild.id,
    templateChannel: {
      id: state.general.id,
      name: state.general.name,
      permissionOverwrites: overwriteEntries(state.general).map(serialize),
    },
    channels: state.channels.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      parentId: c.parentId,
      permissionOverwrites: overwriteEntries(c).map(serialize),
    })),
    roles: state.roles.map((r) => ({
      id: r.id,
      name: r.name,
      permissions: r.permissions.bitfield.toString(),
      position: r.position,
      color: r.color,
      mentionable: r.mentionable,
      hoist: r.hoist,
      managed: r.managed,
    })),
    events: state.events.map((e) => ({
      id: e.id,
      name: e.name,
      status: e.status,
      url: `https://discord.com/events/${guild.id}/${e.id}`,
      coverPresent: Boolean(e.image),
      start: e.scheduledStartTimestamp,
      end: e.scheduledEndTimestamp,
    })),
    horizon: {
      categoryId: state.category?.id ?? null,
      channels: [...state.claimed.entries()].map(([name, c]) => ({
        name,
        id: c.id,
        type: c.type,
        url: `https://discord.com/channels/${guild.id}/${c.id}`,
        stagedHidden: hidden(c, guild.id, state.me.id),
        permissions: overwriteEntries(c).map(serialize),
      })),
    },
  };
}
