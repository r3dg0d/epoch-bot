import {
  ChannelType,
  Collection,
  OverwriteType,
  PermissionFlagsBits as P,
  PermissionsBitField,
} from 'discord.js';
import type { Guild } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HORIZON_CATEGORY,
  HORIZON_CHANNELS,
  HORIZON_TAGS,
  horizonDates,
  horizonEventName,
  horizonPermissions,
  horizonSnapshot,
  revealHorizon,
  stageHorizon,
  winnerRoles,
} from '../../src/horizon/infrastructure.js';
import type { HorizonOverwrite } from '../../src/horizon/infrastructure.js';

const guildId = '123456789012345678';
const botId = '123456789012345679';
const member = '123456789012345680';
const restrictive = '123456789012345681';
const ordinary = '123456789012345682';
const template: HorizonOverwrite[] = [
  { id: guildId, type: OverwriteType.Role, allow: 0n, deny: P.ViewChannel },
  {
    id: member,
    type: OverwriteType.Role,
    allow: P.ViewChannel | P.SendMessages | P.SendMessagesInThreads,
    deny: 0n,
  },
  { id: restrictive, type: OverwriteType.Role, allow: 0n, deny: P.SendMessages | P.SendMessagesInThreads },
  { id: ordinary, type: OverwriteType.Member, allow: P.ViewChannel | P.SendMessages, deny: 0n },
];
const botPerms =
  P.ViewChannel |
  P.SendMessages |
  P.ReadMessageHistory |
  P.EmbedLinks |
  P.AttachFiles |
  P.SendMessagesInThreads |
  P.CreatePublicThreads |
  P.ManageChannels |
  P.ManageRoles |
  P.ManageEvents;

function find(ow: HorizonOverwrite[], id: string): HorizonOverwrite {
  const r = ow.find((o) => o.id === id);
  if (!r) throw new Error('Test overwrite missing');
  return r;
}

describe('Horizon permission transformations', () => {
  it('keeps verification boundaries and denies ordinary writes in protected lanes', () => {
    const out = horizonPermissions(template, guildId, botId, botPerms, 'protected', false);
    expect(find(out, guildId).deny & P.ViewChannel).toBe(P.ViewChannel);
    for (const id of [guildId, member, restrictive, ordinary]) {
      expect(find(out, id).allow & P.SendMessages).toBe(0n);
      expect(find(out, id).deny & P.SendMessages).toBe(P.SendMessages);
      expect(find(out, id).deny & P.CreatePublicThreads).toBe(P.CreatePublicThreads);
    }
    expect(find(out, member).allow & P.ViewChannel).toBe(P.ViewChannel);
    expect(find(out, botId).allow & P.SendMessages).toBe(P.SendMessages);
    expect(find(out, botId).allow & (P.ManageChannels | P.ManageRoles | P.ManageEvents)).toBe(0n);
  });

  it('blocks direct forum posts but preserves existing members’ thread access', () => {
    const out = horizonPermissions(template, guildId, botId, botPerms, 'forum', false);
    expect(find(out, member).deny & P.SendMessages).toBe(P.SendMessages);
    expect(find(out, member).deny & P.CreatePublicThreads).toBe(P.CreatePublicThreads);
    expect(find(out, member).allow & P.SendMessagesInThreads).toBe(P.SendMessagesInThreads);
    expect(find(out, restrictive).deny & P.SendMessagesInThreads).toBe(P.SendMessagesInThreads);
  });

  it('stages hidden for all ordinary overwrite types without mutating source template', () => {
    const out = horizonPermissions(template, guildId, botId, botPerms, 'discussion', true);
    for (const id of [guildId, member, restrictive, ordinary]) {
      expect(find(out, id).allow & P.ViewChannel).toBe(0n);
      expect(find(out, id).deny & P.ViewChannel).toBe(P.ViewChannel);
    }
    expect(find(out, botId).allow).toBe(P.ViewChannel);
    expect(find(template, member).allow & P.ViewChannel).toBe(P.ViewChannel);
  });
  it('maps 2027 and future edition dates to exact PST timestamps', () => {
    expect(new Date(horizonDates(2027).teaser).toISOString()).toBe('2026-12-31T20:00:00.000Z');
    expect(new Date(horizonDates(2027).launch).toISOString()).toBe('2027-01-01T20:00:00.000Z');
    expect(new Date(horizonDates(2028).teaser).toISOString()).toBe('2027-12-31T20:00:00.000Z');
    expect(horizonEventName(2028)).toContain('2058');
  });
});

type FakeChannel = {
  id: string;
  name: string;
  type: number;
  parentId: string | null;
  topic: string | null;
  availableTags: { name: string }[];
  permissionOverwrites: {
    cache: Collection<
      string,
      { id: string; type: OverwriteType; allow: PermissionsBitField; deny: PermissionsBitField }
    >;
    set: ReturnType<typeof vi.fn>;
  };
  permissionsFor: () => PermissionsBitField;
};
type FakeRole = {
  id: string;
  name: string;
  permissions: PermissionsBitField;
  position: number;
  color: number;
  mentionable: boolean;
  hoist: boolean;
  managed: boolean;
};
type FakeEvent = {
  id: string;
  name: string;
  description: string;
  scheduledStartTimestamp: number;
  scheduledEndTimestamp: number;
  entityMetadata: { location: string };
  entityType: number;
  privacyLevel: number;
  status: number;
  image: string | null;
};
type CreateOptions = {
  name: string;
  type: number;
  parent?: string;
  topic?: string;
  permissionOverwrites?: HorizonOverwrite[];
  availableTags?: { name: string }[];
};

function mockedGuild() {
  let next = 123456789012345700n;
  const id = () => String(next++);
  const channels = new Collection<string, FakeChannel>();
  const roles = new Collection<string, FakeRole>();
  const events = new Collection<string, FakeEvent>();
  const me = {
    id: botId,
    permissions: new PermissionsBitField(botPerms),
    roles: { highest: { position: 99 } },
  };
  const overCache = (spec: HorizonOverwrite[]) =>
    new Collection(
      spec.map((o) => [
        o.id,
        {
          id: o.id,
          type: o.type,
          allow: new PermissionsBitField(o.allow),
          deny: new PermissionsBitField(o.deny),
        },
      ]),
    );
  const channel = (opt: CreateOptions): FakeChannel => {
    const p = {
      cache: overCache(opt.permissionOverwrites ?? []),
      set: vi.fn((spec: HorizonOverwrite[]) => {
        p.cache = overCache(spec);
        return Promise.resolve();
      }),
    };
    return {
      id: id(),
      name: opt.name,
      type: opt.type,
      parentId: opt.parent ?? null,
      topic: opt.topic ?? null,
      availableTags: opt.availableTags ?? [],
      permissionOverwrites: p,
      permissionsFor: () => new PermissionsBitField(botPerms),
    };
  };
  const general = channel({ name: 'general', type: ChannelType.GuildText, permissionOverwrites: template });
  channels.set(general.id, general);
  const unrelated = channel({ name: 'unrelated', type: ChannelType.GuildText });
  channels.set(unrelated.id, unrelated);
  const createChannel = vi.fn((opt: CreateOptions) => {
    const c = channel(opt);
    channels.set(c.id, c);
    return Promise.resolve(c);
  });
  const createRole = vi.fn(
    (opt: {
      name: string;
      permissions: bigint;
      colors: { primaryColor: number };
      mentionable: boolean;
      hoist: boolean;
    }) => {
      const r = {
        id: id(),
        name: opt.name,
        permissions: new PermissionsBitField(opt.permissions),
        color: opt.colors.primaryColor,
        position: 1,
        mentionable: opt.mentionable,
        hoist: opt.hoist,
        managed: false,
      };
      roles.set(r.id, r);
      return Promise.resolve(r);
    },
  );
  const createEvent = vi.fn(
    (opt: {
      name: string;
      description: string;
      scheduledStartTime: number;
      scheduledEndTime: number;
      entityType: number;
      privacyLevel: number;
      entityMetadata: { location: string };
      image?: Buffer;
    }) => {
      const e = {
        id: id(),
        name: opt.name,
        description: opt.description,
        scheduledStartTimestamp: opt.scheduledStartTime,
        scheduledEndTimestamp: opt.scheduledEndTime,
        entityType: opt.entityType,
        privacyLevel: opt.privacyLevel,
        entityMetadata: opt.entityMetadata,
        status: 1,
        image: opt.image ? 'mock-cover-hash' : null,
      };
      events.set(e.id, e);
      return Promise.resolve(e);
    },
  );
  const guild = {
    id: guildId,
    channels: {
      fetch: vi.fn((key?: string) => Promise.resolve(key ? (channels.get(key) ?? null) : channels)),
      create: createChannel,
    },
    roles: {
      fetch: vi.fn((key?: string) => Promise.resolve(key ? (roles.get(key) ?? null) : roles)),
      create: createRole,
    },
    scheduledEvents: {
      fetch: vi.fn((opts?: { guildScheduledEvent: string }) =>
        Promise.resolve(opts?.guildScheduledEvent ? events.get(opts.guildScheduledEvent) : events),
      ),
      create: createEvent,
    },
    members: { fetchMe: vi.fn(() => Promise.resolve(me)) },
  } as unknown as Guild;
  return { guild, general, unrelated, channels, roles, events, createChannel, createRole, createEvent };
}

describe('Horizon Discord infrastructure lifecycle (mock server)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stages seven hidden channels and cosmetic roles; reveal later is idempotent, verified and preserves unrelated resources', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T20:00:00Z'));
    const mock = mockedGuild();
    await stageHorizon(mock.guild, 2027);
    expect(mock.createChannel).toHaveBeenCalledTimes(8);
    expect(mock.createRole).toHaveBeenCalledTimes(3);
    expect(mock.createEvent).not.toHaveBeenCalled();
    expect(mock.roles.map((r) => r.name).sort()).toEqual(
      winnerRoles(2027)
        .map((r) => r.name)
        .sort(),
    );
    expect(mock.roles.every((r) => r.permissions.bitfield === 0n && !r.mentionable)).toBe(true);
    const old = await horizonSnapshot(mock.guild);
    expect(old.horizon.channels).toHaveLength(7);
    expect(old.horizon.channels.every((c) => c.stagedHidden)).toBe(true);
    await stageHorizon(mock.guild, 2027);
    expect(mock.createChannel).toHaveBeenCalledTimes(8);
    expect(mock.createRole).toHaveBeenCalledTimes(3);
    await expect(revealHorizon(mock.guild, 2027)).rejects.toThrow(/before authorized/);
    vi.setSystemTime(new Date('2026-12-31T20:00:00Z'));
    await revealHorizon(mock.guild, 2027);
    expect(mock.createEvent).toHaveBeenCalledTimes(1);
    const after = await horizonSnapshot(mock.guild);
    expect(after.horizon.channels.map((c) => c.name).sort()).toEqual(
      HORIZON_CHANNELS.map((c) => c.name).sort(),
    );
    expect(after.horizon.channels.every((c) => !c.stagedHidden)).toBe(true);
    expect(mock.events.first()?.scheduledStartTimestamp).toBe(horizonDates(2027).launch);
    expect(mock.events.first()?.image).toBe('mock-cover-hash');
    const f = mock.channels.find((c) => c.name === 'research-submissions');
    expect(f?.type).toBe(ChannelType.GuildForum);
    expect(f?.availableTags.map((t) => t.name)).toEqual([...HORIZON_TAGS]);
    expect(f?.permissionOverwrites.cache.get(member)?.deny.has(P.SendMessages)).toBe(true);
    expect(f?.permissionOverwrites.cache.get(member)?.allow.has(P.SendMessagesInThreads)).toBe(true);
    expect(mock.general.permissionOverwrites.set).not.toHaveBeenCalled();
    expect(mock.unrelated.permissionOverwrites.set).not.toHaveBeenCalled();
    await revealHorizon(mock.guild, 2027);
    expect(mock.createEvent).toHaveBeenCalledTimes(1);
    expect(mock.createRole).toHaveBeenCalledTimes(3);
    expect(mock.createChannel).toHaveBeenCalledTimes(8);
  });

  it('refuses conflicting unrelated Horizon channel names or category', async () => {
    const mock = mockedGuild();
    mock.unrelated.name = 'horizon-challenge';
    await expect(stageHorizon(mock.guild)).rejects.toThrow(/not a managed Horizon/);
    expect(mock.createChannel).not.toHaveBeenCalled();
    expect(mock.createRole).not.toHaveBeenCalled();
    mock.unrelated.name = HORIZON_CATEGORY;
    await expect(stageHorizon(mock.guild)).rejects.toThrow(/conflicting Horizon category/);
  });

  it('refuses unsafe preexisting winner roles without touching them', async () => {
    const mock = mockedGuild();
    mock.roles.set(member, {
      id: member,
      name: winnerRoles(2027)[0]!.name,
      permissions: new PermissionsBitField(P.Administrator),
      color: 0,
      mentionable: false,
      hoist: false,
      managed: false,
      position: 1,
    });
    await expect(stageHorizon(mock.guild)).rejects.toThrow(/not safely assignable/);
    expect(mock.createRole).not.toHaveBeenCalled();
    expect(mock.createChannel).not.toHaveBeenCalled();
  });
});
