/* The fake server is deliberately untyped. */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
import { ChannelType, PermissionFlagsBits as P, PermissionsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  HORIZON_CHANNELS,
  HORIZON_TAGS,
  ensureLaunchEvent,
  hidden,
  horizonEventName,
  horizonPermissions,
  horizonSnapshot,
  revealHorizon,
  stageHorizon,
  winnerRoles,
} from '../../src/horizon/infrastructure.js';
import type { HorizonOverwrite } from '../../src/horizon/infrastructure.js';
import { CHANNELS, HORIZON_CATEGORY, dates } from '../../src/horizon/model.js';
import { horizonArt } from '../../src/horizon/assets.js';
import { lockableChannels } from '../../src/moderation/actions.js';
import { discover, type LiveChannel } from '../../src/initialization/discovery.js';
import {
  botId,
  botPerms,
  fakeServer,
  guildId,
  horizonContext,
  listingBot as ordinary,
  restricted as restrictive,
  template,
  verified as member,
} from '../helpers/horizon.js';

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
  it('never tries to allow something EPOCH itself lacks', () => {
    const rich = template.map((o) => (o.id === member ? { ...o, allow: o.allow | P.UseExternalEmojis } : o));
    const out = horizonPermissions(rich, guildId, botId, botPerms, 'discussion', false, botPerms);
    expect(find(out, member).allow).toBe(find(template, member).allow);
  });
});

const before = Date.UTC(2026, 11, 26, 20);
const { teaser, launch } = dates(2027);
const lane = (s: ReturnType<typeof fakeServer>, name: string) => s.channels.find((c) => c.name === name)!;
const visible = (s: ReturnType<typeof fakeServer>) =>
  s.channels
    .filter((c) => c.name === HORIZON_CATEGORY || (CHANNELS as readonly string[]).includes(c.name))
    .filter((c) => !hidden(c, guildId, botId)).size;

describe('Horizon provisioning', () => {
  it('stages everything hidden, once, and publishes nothing', async () => {
    const s = fakeServer();
    await stageHorizon(s.guild, 2027, before);
    await stageHorizon(s.guild, 2027, before);
    expect(s.state.counts).toEqual({ channels: 8, roles: 3, events: 0, overwriteEdits: 0 });
    expect(visible(s)).toBe(0);
    expect(s.allSent()).toEqual([]);
    expect(s.roles.map((r) => r.name).sort()).toEqual(
      winnerRoles(2027)
        .map((r) => r.name)
        .sort(),
    );
    expect(s.roles.every((r) => r.permissions.bitfield === 0n && !r.mentionable && !r.hoist)).toBe(true);
    const snap = await horizonSnapshot(s.guild);
    expect(snap.horizon.channels).toHaveLength(7);
    expect(snap.horizon.channels.every((c) => c.stagedHidden)).toBe(true);
    await expect(revealHorizon(s.guild, 2027, teaser - 1)).rejects.toThrow('before authorized teaser');
    await expect(ensureLaunchEvent(s.guild, 2027, teaser - 1)).rejects.toThrow('before the teaser');
    expect(visible(s)).toBe(0);
  });

  it('resumes after partial staging without duplicates, still hidden', async () => {
    const s = fakeServer();
    s.state.createFault = (name) => name === 'community-voting';
    await expect(stageHorizon(s.guild, 2027, before)).rejects.toThrow('unavailable');
    expect(visible(s)).toBe(0);
    s.state.createFault = undefined;
    await stageHorizon(s.guild, 2027, before);
    expect(s.state.counts).toMatchObject({ channels: 8, roles: 3 });
    expect(visible(s)).toBe(0);
  });

  it('opens the lanes at the teaser with #general’s access and nothing wider', async () => {
    const s = fakeServer();
    await stageHorizon(s.guild, 2027, before);
    await revealHorizon(s.guild, 2027, teaser);
    expect(visible(s)).toBe(8);
    const can = (name: string, id: string) => lane(s, name).permissionOverwrites.cache.get(id);
    for (const { name } of HORIZON_CHANNELS)
      expect(can(name, guildId).deny.has(P.ViewChannel), name).toBe(true);
    for (const name of [
      'horizon-challenge',
      'challenge-rules',
      'community-voting',
      'hall-of-fame',
      'prediction-archive',
    ])
      for (const id of [guildId, member, ordinary]) {
        expect(can(name, id).deny.has(P.SendMessages), name).toBe(true);
        expect(can(name, id).deny.has(P.CreatePublicThreads), name).toBe(true);
      }
    const forum = lane(s, 'research-submissions');
    expect(forum.type).toBe(ChannelType.GuildForum);
    expect(forum.availableTags.map((t: { name: string }) => t.name)).toEqual([...HORIZON_TAGS]);
    expect(can('research-submissions', member).deny.has(P.SendMessages)).toBe(true);
    expect(can('research-submissions', member).allow.has(P.SendMessagesInThreads)).toBe(true);
    expect(can('horizon-discussion', member).allow.has(P.SendMessages)).toBe(true);
    expect(can('horizon-discussion', restrictive).deny.has(P.SendMessages)).toBe(true);
    // #general itself is only read.
    expect(s.general.permissionOverwrites.cache.get(member).allow.bitfield).toBe(
      find(template, member).allow,
    );
  });

  it('leaves staff’s own changes alone when the next edition starts', async () => {
    const s = fakeServer();
    await revealHorizon(s.guild, 2027, teaser);
    const edits = s.state.counts.overwriteEdits;
    const own: HorizonOverwrite[] = [{ id: member, type: 0, allow: P.ViewChannel, deny: P.SendMessages }];
    await lane(s, 'horizon-discussion').permissionOverwrites.set(own);
    s.add({
      name: 'horizon-reading-room',
      type: ChannelType.GuildText,
      parent: lane(s, HORIZON_CATEGORY).id,
      permissionOverwrites: template,
    });
    await s.general.permissionOverwrites.set([]);
    await revealHorizon(s.guild, 2028, dates(2028).teaser);
    expect(s.state.counts).toMatchObject({ channels: 8, roles: 6, overwriteEdits: edits + 2 });
    expect(
      lane(s, 'horizon-discussion').permissionOverwrites.cache.get(member).deny.has(P.SendMessages),
    ).toBe(true);
  });

  it('refuses conflicting channels, categories and unsafe roles before changing anything', async () => {
    const s = fakeServer();
    const stray = s.add({ name: 'horizon-challenge', type: ChannelType.GuildText });
    await expect(stageHorizon(s.guild, 2027, before)).rejects.toThrow('not a managed Horizon');
    stray.name = HORIZON_CATEGORY;
    await expect(stageHorizon(s.guild, 2027, before)).rejects.toThrow('conflicting Horizon category');
    stray.name = 'unrelated';
    s.roles.set('1', {
      id: '1',
      name: winnerRoles(2027)[0]!.name,
      permissions: new PermissionsBitField(P.Administrator),
      position: 1,
    });
    await expect(stageHorizon(s.guild, 2027, before)).rejects.toThrow('not safely assignable');
    expect(s.state.counts).toEqual({ channels: 0, roles: 0, events: 0, overwriteEdits: 0 });
  });

  it('stops before the teaser if a staged lane has become visible', async () => {
    const s = fakeServer();
    await stageHorizon(s.guild, 2027, before);
    await lane(s, 'challenge-rules').permissionOverwrites.set(template);
    await expect(stageHorizon(s.guild, 2027, before)).rejects.toThrow('visible before the teaser');
  });

  it('refuses to start without the permissions it needs, and never asks for more', async () => {
    const s = fakeServer();
    s.state.guildPerms = botPerms & ~P.ManageRoles;
    await expect(stageHorizon(s.guild, 2027, before)).rejects.toThrow(
      'lacks Manage Channels or Manage Roles',
    );
    expect(s.state.counts.channels).toBe(0);
  });

  it('creates one launch event at the right time, with the cover, and tolerates a lost cover', async () => {
    const s = fakeServer();
    await revealHorizon(s.guild, 2027, teaser);
    const first = await ensureLaunchEvent(s.guild, 2027, teaser);
    expect(first.cover).toBe(true);
    expect(await ensureLaunchEvent(s.guild, 2027, teaser + 1)).toEqual(first);
    expect(s.events.size).toBe(1);
    expect(s.events.first()).toMatchObject({ name: horizonEventName(2027), scheduledStartTimestamp: launch });
    await expect(ensureLaunchEvent(s.guild, 2027, launch)).rejects.toThrow('has passed');

    const t = fakeServer();
    t.state.coverStored = false;
    await revealHorizon(t.guild, 2027, teaser);
    expect((await ensureLaunchEvent(t.guild, 2027, teaser)).cover).toBe(false);
    expect(t.events.size).toBe(1);
  });
});

describe('Horizon artwork and discovery', () => {
  it('packages all eight 2027 images and never reuses them for another year', async () => {
    const sizes: Record<string, [number, number]> = {
      'main-event-banner': [2560, 1440],
      'scheduled-event-cover': [1920, 1080],
      'announcement-teaser': [1920, 1080],
      'submissions-open': [1920, 1080],
      'community-voting': [1920, 1080],
      'winner-announcement': [1920, 1080],
      'annual-award-emblem': [1024, 1024],
      'visual-timeline': [1920, 1080],
    };
    for (const [name, size] of Object.entries(sizes)) {
      const { data } = (await horizonArt(2027, name))!;
      expect([data.readUInt32BE(16), data.readUInt32BE(20)], name).toEqual(size);
      expect(await horizonArt(2028, name)).toBeNull();
    }
  });
  it('keeps hidden lanes out of the public server guide, and never writes introductions into them', () => {
    const cat = (extra: object): LiveChannel[] => [
      {
        id: 'c',
        name: HORIZON_CATEGORY,
        type: 'category',
        parentId: null,
        topic: null,
        position: 1,
        ...extra,
      },
      {
        id: 'h',
        name: 'horizon-challenge',
        type: 'text',
        parentId: 'c',
        topic: 'A long topic',
        position: 1,
        ...extra,
      },
    ];
    const registry = {
      channelKeyToId: new Map<string, string>(),
      categoryKeyToId: new Map<string, string>(),
    };
    const staged = discover(cat({ hidden: true }), [], registry);
    expect(staged.structure).toEqual([]);
    expect(staged.generated).toEqual([]);
    const open = discover(cat({}), [], registry);
    expect(open.structure[0]!.channels.map((c) => c.name)).toEqual(['horizon-challenge']);
    expect(open.generated).toEqual([]);
  });
});

describe('Horizon and server safety', () => {
  const lockable = async (s: ReturnType<typeof fakeServer>) => {
    const { ctx } = horizonContext(s);
    Object.assign(ctx.store, { all: () => new Map() });
    const out = await lockableChannels(ctx, s.guild);
    return out.map((c) => s.channels.get(c.id)!.name as string).sort();
  };
  it('includes the member-writable lanes in a raid lockdown, but only once they are open', async () => {
    const s = fakeServer();
    await stageHorizon(s.guild, 2027, before);
    expect(await lockable(s)).toEqual([]);
    await revealHorizon(s.guild, 2027, teaser);
    expect(await lockable(s)).toEqual(['horizon-discussion', 'research-submissions']);
  });
});
