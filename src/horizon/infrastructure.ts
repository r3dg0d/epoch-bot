import { readFile } from 'node:fs/promises';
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

export const HORIZON_CATEGORY = '🌌 THE HORIZON CHALLENGE';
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

export function horizonDates(year: number): { teaser: number; launch: number; end: number } {
  if (!Number.isInteger(year) || year < 2027 || year > 9999) throw new Error('Invalid Horizon edition');
  // All dates are in January or December, and California is on PST (UTC−08).
  const launch = Date.UTC(year, 0, 1, 20);
  return { teaser: Date.UTC(year - 1, 11, 31, 20), launch, end: launch + HOUR };
}

export function winnerRoles(year: number): { name: string; color: number }[] {
  horizonDates(year);
  return [
    { name: `Horizon Laureate ${year}`, color: 0xffd166 },
    { name: `Distinguished Futurist ${year}`, color: 0xd5d9ec },
    { name: `Emerging Visionary ${year}`, color: 0xcd946a },
  ];
}

const botUsable =
  P.ViewChannel |
  P.ReadMessageHistory |
  P.SendMessages |
  P.EmbedLinks |
  P.AttachFiles |
  P.CreatePublicThreads |
  P.SendMessagesInThreads |
  P.AddReactions;
const protectedWrite =
  P.SendMessages |
  P.CreatePublicThreads |
  P.CreatePrivateThreads |
  P.SendMessagesInThreads |
  P.AddReactions |
  P.AttachFiles |
  P.MentionEveryone |
  P.SendPolls |
  P.SendVoiceMessages;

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
): HorizonOverwrite[] {
  const out = new Map(template.map((o) => [o.id, { ...o }]));
  if (!out.has(guildId)) out.set(guildId, { id: guildId, type: OverwriteType.Role, allow: 0n, deny: 0n });
  // Never manufacture public grants. Staging suppresses existing grants of ViewChannel,
  // and protected lanes suppress posting grants even on explicit member overwrites.
  const restrict = staged
    ? P.ViewChannel
    : lane === 'protected'
      ? protectedWrite
      : lane === 'forum'
        ? protectedWrite & ~(P.SendMessagesInThreads | P.AddReactions | P.AttachFiles)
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

function hidden(c: NonThreadGuildBasedChannel, guildId: string, botId: string): boolean {
  const ow = overwriteEntries(c);
  return (
    ow.some((o) => o.id === guildId && (o.deny & P.ViewChannel) !== 0n) &&
    ow.every((o) => o.id === botId || (o.allow & P.ViewChannel) === 0n)
  );
}

function topic(s: Spec): string {
  return `${MARK} | ${s.topic}`;
}

async function readGuild(guild: Guild) {
  // Fetch fresh state; only structural metadata, never messages or ballots.
  const [all, roles, me, events] = await Promise.all([
    guild.channels.fetch(),
    guild.roles.fetch(),
    guild.members.fetchMe(),
    guild.scheduledEvents.fetch(),
  ]);
  const channels = [...all.values()].filter((c): c is NonThreadGuildBasedChannel => c !== null);
  const generalCandidates = channels.filter(
    (c): c is TextChannel =>
      c.type === ChannelType.GuildText && ['general', 'general-chat', 'chat', 'lounge'].includes(c.name),
  );
  const exactGeneral = generalCandidates.filter((c) => c.name === 'general');
  const general =
    exactGeneral.length === 1
      ? exactGeneral[0]
      : exactGeneral.length === 0 && generalCandidates.length === 1
        ? generalCandidates[0]
        : undefined;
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
  if (category && channels.some((c) => c.parentId === category.id && !claimed.has(c.name))) {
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
export async function stageHorizon(guild: Guild, year = 2027): Promise<void> {
  horizonDates(year);
  const state = await readGuild(guild);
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
      if (
        !hidden(old, guild.id, state.me.id) &&
        !sameOverwrites(overwriteEntries(old), plan(state, guild, spec.lane, false))
      ) {
        throw new Error(`Existing managed #${spec.name} has unexpected permission changes`);
      }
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

async function eventCover(year: number): Promise<Buffer | undefined> {
  const filename = year === 2027 ? 'scheduled-event-cover.png' : `scheduled-event-cover-${year}.png`;
  // Dist build is dist/src/horizon; source/test path is src/horizon.
  for (const relative of [`../../../assets/horizon/${filename}`, `../../assets/horizon/${filename}`]) {
    try {
      const image = await readFile(new URL(relative, import.meta.url));
      if (image.length > 8 * 1024 * 1024 || image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
        throw new Error('Invalid Horizon native event cover');
      }
      return image;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
  return undefined;
}

export function horizonEventName(year: number): string {
  return `The Horizon Challenge ${year} — The World of ${year + 30}`;
}

async function ensureNativeEvent(guild: Guild, state: State, year: number): Promise<void> {
  const dates = horizonDates(year);
  const name = horizonEventName(year);
  const intro = state.claimed.get('horizon-challenge');
  if (!intro) throw new Error('Missing Horizon overview channel');
  const location = `https://discord.com/channels/${guild.id}/${intro.id}`;
  const description = `${MARK} | Original concept: Palantír\nExplore an emerging technology that could transform civilization by ${year + 30}. Official launch at noon Pacific on January 1. One original, evidence-grounded forecast per participant. See #challenge-rules and /horizon status.`;
  const matches = state.events.filter((e) => e.name === name);
  if (matches.size > 1) throw new Error('Duplicate Horizon Scheduled Events; refusing duplicates');
  let e = matches.first();
  if (
    e &&
    (!e.description?.startsWith(MARK) ||
      e.scheduledStartTimestamp !== dates.launch ||
      e.entityType !== GuildScheduledEventEntityType.External ||
      e.privacyLevel !== GuildScheduledEventPrivacyLevel.GuildOnly ||
      e.entityMetadata?.location !== location)
  ) {
    throw new Error('Existing Scheduled Event conflicts with Horizon launch; refusing edits');
  }
  const cover = await eventCover(year);
  if (year === 2027 && !cover && Date.now() < dates.launch)
    throw new Error('Packaged 2027 Horizon event cover is missing');
  if (!e) {
    // Discord disallows past event starts. The EPOCH phase scheduler catches up independently.
    if (Date.now() >= dates.launch) return;
    if (!state.me.permissions.has(P.ManageEvents) && !state.me.permissions.has(P.CreateEvents)) {
      throw new Error('EPOCH lacks Scheduled Event permission; no expansion requested');
    }
    e = await guild.scheduledEvents.create({
      name,
      description,
      entityType: GuildScheduledEventEntityType.External,
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      scheduledStartTime: dates.launch,
      scheduledEndTime: dates.end,
      entityMetadata: { location },
      ...(cover ? { image: cover } : {}),
      reason: REASON,
    });
  }
  const actual = await guild.scheduledEvents.fetch({ guildScheduledEvent: e.id, force: true });
  if (
    actual.name !== name ||
    actual.scheduledStartTimestamp !== dates.launch ||
    actual.scheduledEndTimestamp !== dates.end ||
    actual.entityMetadata?.location !== location ||
    actual.privacyLevel !== GuildScheduledEventPrivacyLevel.GuildOnly ||
    actual.entityType !== GuildScheduledEventEntityType.External ||
    (cover !== undefined && !actual.image)
  ) {
    throw new Error('Native Horizon event readback mismatch');
  }
}

/** Reveal on/after Dec 31 noon PST. Never creates a visible native event or opens lanes before teaser. */
export async function revealHorizon(guild: Guild, year: number): Promise<void> {
  const { teaser } = horizonDates(year);
  if (Date.now() < teaser) throw new Error('Horizon reveal blocked before authorized teaser time');
  // Recovery-safe: stage missing channels/roles first; no public posts are sent by this module.
  await stageHorizon(guild, year);
  const state = await readGuild(guild);
  const category = state.category;
  if (!category || state.claimed.size !== HORIZON_CHANNELS.length)
    throw new Error('Incomplete staged Horizon infrastructure');
  // Preflight conflict check on ALL lanes before changing any. Do not overwrite a manually modified visible lane.
  for (const spec of HORIZON_CHANNELS) {
    const c = state.claimed.get(spec.name);
    if (!c) throw new Error(`Missing #${spec.name}`);
    const wanted = plan(state, guild, spec.lane, false);
    if (!hidden(c, guild.id, state.me.id) && !sameOverwrites(overwriteEntries(c), wanted)) {
      throw new Error(`Visible #${spec.name} has unexpected permissions; refusing changes`);
    }
  }
  const categoryWanted = plan(state, guild, 'category', false);
  if (
    !hidden(category, guild.id, state.me.id) &&
    !sameOverwrites(overwriteEntries(category), categoryWanted)
  ) {
    throw new Error('Visible Horizon category has unexpected permissions; refusing changes');
  }
  // Children first, category last: protected lanes never transiently inherit open discussion permissions.
  for (const spec of HORIZON_CHANNELS) {
    const c = state.claimed.get(spec.name)!;
    const wanted = plan(state, guild, spec.lane, false);
    if (!sameOverwrites(overwriteEntries(c), wanted)) await c.permissionOverwrites.set(wanted, REASON);
    const actual = await guild.channels.fetch(c.id, { force: true });
    verifyManagedChannel(actual, spec, category, wanted);
    verifyBot(actual, state.me, spec.lane);
  }
  if (!sameOverwrites(overwriteEntries(category), categoryWanted))
    await category.permissionOverwrites.set(categoryWanted, REASON);
  const actualCategory = await guild.channels.fetch(category.id, { force: true });
  if (
    !actualCategory ||
    actualCategory.type !== ChannelType.GuildCategory ||
    !sameOverwrites(overwriteEntries(actualCategory), categoryWanted)
  )
    throw new Error('Horizon category reveal readback mismatch');
  await ensureNativeEvent(guild, state, year);
}

export async function horizonSnapshot(guild: Guild) {
  const state = await readGuild(guild);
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
