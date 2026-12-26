import {
  ChannelType,
  Collection,
  OverwriteType,
  PermissionFlagsBits as P,
  PermissionsBitField,
  type EmbedBuilder,
  type Guild,
} from 'discord.js';
import type { AppContext } from '../../src/context.js';
import type { HorizonOverwrite } from '../../src/horizon/infrastructure.js';
import type { Draft } from '../../src/horizon/model.js';
import { RateLimiter } from '../../src/security/rateLimit.js';
import { KeyedMutex } from '../../src/services/retry.js';
import { testEnv } from './env.js';

export const guildId = '123456789012345678';
export const botId = '123456789012345679';
export const verified = '123456789012345680';
export const restricted = '123456789012345681';
export const listingBot = '123456789012345682';
export const botPerms =
  P.ViewChannel |
  P.SendMessages |
  P.ReadMessageHistory |
  P.EmbedLinks |
  P.AttachFiles |
  P.AddReactions |
  P.SendMessagesInThreads |
  P.CreatePublicThreads |
  P.CreatePrivateThreads |
  P.MentionEveryone |
  P.ManageChannels |
  P.ManageRoles |
  P.ManageEvents;
export const template: HorizonOverwrite[] = [
  { id: guildId, type: OverwriteType.Role, allow: 0n, deny: P.ViewChannel },
  {
    id: verified,
    type: OverwriteType.Role,
    allow: P.ViewChannel | P.SendMessages | P.SendMessagesInThreads,
    deny: 0n,
  },
  { id: restricted, type: OverwriteType.Role, allow: 0n, deny: P.SendMessages | P.SendMessagesInThreads },
  { id: listingBot, type: OverwriteType.Member, allow: P.ViewChannel | P.SendMessages, deny: 0n },
];

type Json = ReturnType<EmbedBuilder['toJSON']>;
export interface FakeMessage {
  id: string;
  content: string;
  author: { id: string };
  embeds: Json[];
  files: string[];
  mentions: { everyone: boolean };
  edit(p: { embeds: EmbedBuilder[] }): Promise<FakeMessage>;
}
interface SendPayload {
  content?: string;
  embeds: EmbedBuilder[];
  files?: { name: string | null }[];
  allowedMentions: { parse: string[] };
}
/** What Discord does to one send: accept it, refuse it, or accept it and lose the response. */
export type SendFault = 'refuse' | 'lose-response' | 'refuse-files' | undefined;

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call */
/** An in-memory Discord server covering exactly what the Horizon Challenge uses. */
export function fakeServer() {
  let next = 200000000000000000n;
  const id = () => String(next++);
  const apiError = (code: number, message: string) => Object.assign(new Error(message), { code });
  const channels = new Collection<string, any>();
  const roles = new Collection<string, any>();
  const events = new Collection<string, any>();
  const members = new Collection<string, any>();
  const s = {
    guildPerms: botPerms,
    fault: undefined as ((channel: string, p: SendPayload) => SendFault) | undefined,
    createFault: undefined as ((name: string) => boolean) | undefined,
    eventFault: false,
    threadFault: false,
    coverStored: true,
    counts: { channels: 0, roles: 0, events: 0, overwriteEdits: 0 },
  };
  const me: any = {
    id: botId,
    roles: { highest: { position: 99 } },
    get permissions() {
      return new PermissionsBitField(s.guildPerms);
    },
  };
  const overwrites = (spec: HorizonOverwrite[]) =>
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
  const message = (ch: any, p: SendPayload): FakeMessage => {
    const m: FakeMessage = {
      id: id(),
      content: p.content ?? '',
      author: { id: botId },
      files: (p.files ?? []).map((f) => String(f.name)),
      embeds: [],
      mentions: {
        everyone: !!p.content?.includes('@everyone') && p.allowedMentions.parse.includes('everyone'),
      },
      edit: (e) => {
        m.embeds = render(e.embeds, ['any']);
        return Promise.resolve(m);
      },
    };
    const render = (embeds: EmbedBuilder[], files: string[]) =>
      embeds.map((b) => {
        const j = structuredClone(b.toJSON());
        if (j.image && files.length) j.image.url = 'https://cdn.discordapp.com/attachments/x.png';
        return j;
      });
    m.embeds = render(p.embeds, m.files);
    ch.sent.push(m);
    return m;
  };
  const channel = (o: any): any => {
    const ch: any = {
      id: id(),
      name: o.name,
      type: o.type,
      parentId: o.parent ?? null,
      topic: o.topic ?? null,
      availableTags: (o.availableTags ?? []).map((t: any) => ({ ...t, id: id() })),
      flags: { has: () => false },
      guild,
      sent: [] as FakeMessage[],
      get parent() {
        return channels.get(ch.parentId) ?? null;
      },
      isThread: () => false,
      permissionsFor: (m: any) => {
        if (m.id === botId || m === me) return new PermissionsBitField(s.guildPerms);
        const allowed = [...ch.permissionOverwrites.cache.values()].some(
          (w: any) => (w.id === m.id || m.roleIds?.includes(w.id)) && w.allow.has(P.ViewChannel),
        );
        return new PermissionsBitField(allowed ? P.ViewChannel : 0n);
      },
      permissionOverwrites: {
        cache: overwrites(o.permissionOverwrites ?? []),
        set: (spec: HorizonOverwrite[]) => {
          s.counts.overwriteEdits++;
          ch.permissionOverwrites.cache = overwrites(spec);
          return Promise.resolve();
        },
      },
      messages: {
        fetch: () => Promise.resolve(new Collection(ch.sent.map((m: FakeMessage) => [m.id, m]))),
      },
      send: (p: SendPayload) => {
        const fault = s.fault?.(ch.name, p);
        if (fault === 'refuse' || (fault === 'refuse-files' && p.files?.length))
          return Promise.reject(apiError(50013, 'Missing Permissions'));
        const m = message(ch, p);
        if (fault === 'lose-response') return Promise.reject(new Error('socket hang up'));
        return Promise.resolve(m);
      },
      threads: {
        fetchActive: () =>
          Promise.resolve({ threads: channels.filter((c) => c.parentId === ch.id && c.isThread()) }),
        fetchArchived: () => Promise.resolve({ threads: new Collection() }),
        create: (p: any) => {
          const t = channel({ name: p.name, type: ChannelType.PublicThread, parent: ch.id });
          t.isThread = () => true;
          t.ownerId = botId;
          t.archived = false;
          t.appliedTags = p.appliedTags ?? [];
          t.url = `https://discord.com/channels/${guildId}/${t.id}`;
          const starter = message(t, p.message);
          t.fetchStarterMessage = () => Promise.resolve(starter);
          t.setName = (n: string) => Promise.resolve((t.name = n));
          t.setLocked = (v: boolean) => Promise.resolve((t.locked = v));
          channels.set(t.id, t);
          if (s.threadFault) {
            s.threadFault = false;
            return Promise.reject(new Error('socket hang up'));
          }
          return Promise.resolve(t);
        },
      },
    };
    return ch;
  };
  const guild: any = {
    id: guildId,
    client: { user: { id: botId } },
    channels: {
      cache: channels,
      fetch: (key?: string) => Promise.resolve(key ? (channels.get(key) ?? null) : channels),
      create: (o: any) => {
        if (s.createFault?.(o.name)) return Promise.reject(new Error('Discord is unavailable'));
        const c = channel(o);
        s.counts.channels++;
        channels.set(c.id, c);
        return Promise.resolve(c);
      },
    },
    roles: {
      fetch: (key?: string) => Promise.resolve(key ? (roles.get(key) ?? null) : roles),
      create: (o: any) => {
        s.counts.roles++;
        const r = {
          id: id(),
          name: o.name,
          permissions: new PermissionsBitField(o.permissions),
          color: o.colors.primaryColor,
          position: 1,
          mentionable: o.mentionable,
          hoist: o.hoist,
          managed: false,
          editable: true,
        };
        roles.set(r.id, r);
        return Promise.resolve(r);
      },
    },
    scheduledEvents: {
      fetch: () => Promise.resolve(events),
      create: (o: any) => {
        if (s.eventFault) return Promise.reject(apiError(50013, 'Missing Permissions'));
        s.counts.events++;
        const e: any = {
          id: id(),
          name: o.name,
          description: o.description,
          scheduledStartTimestamp: o.scheduledStartTime,
          scheduledEndTimestamp: o.scheduledEndTime,
          status: 1,
          image: o.image && s.coverStored ? 'cover' : null,
          edit: () => Promise.resolve(e),
        };
        events.set(e.id, e);
        return Promise.resolve(e);
      },
    },
    members: {
      me,
      fetchMe: () => Promise.resolve(me),
      fetch: ({ user }: { user: string }) => {
        const m = members.get(user);
        return m ? Promise.resolve(m) : Promise.reject(apiError(10007, 'Unknown Member'));
      },
    },
  };
  const add = (o: any) => {
    const c = channel(o);
    channels.set(c.id, c);
    return c;
  };
  const general = add({ name: 'general', type: ChannelType.GuildText, permissionOverwrites: template });
  const announcements = add({ name: 'announcements', type: ChannelType.GuildAnnouncement });
  const member = (user: string, joined = 1, created = 1) => {
    const own = new Set<string>();
    const m = {
      id: user,
      roleIds: [verified],
      joinedTimestamp: joined,
      user: { id: user, bot: false, createdTimestamp: created },
      roles: { cache: own, add: (r: { id: string }) => Promise.resolve(own.add(r.id)) },
    };
    members.set(user, m);
    return m;
  };
  return {
    guild: guild as Guild,
    state: s,
    channels,
    roles,
    events,
    members,
    general,
    announcements,
    add,
    member,
    /** Every message EPOCH sent in a channel, by name. */
    sent: (name: string): FakeMessage[] => channels.find((c) => c.name === name && !c.isThread())?.sent ?? [],
    threads: () => [...channels.filter((c) => c.isThread()).values()],
    allSent: (): FakeMessage[] => [...channels.values()].flatMap((c: any) => (c.isThread() ? [] : c.sent)),
  };
}
export type FakeServer = ReturnType<typeof fakeServer>;

export function horizonContext(server: FakeServer) {
  const { cfg, db } = testEnv();
  const logs: string[] = [];
  const log = (o: unknown, m: string) => logs.push(`${m} ${JSON.stringify(o)}`);
  const ctx = {
    cfg,
    db,
    log: { info: log, warn: log, error: log, debug: log },
    client: { user: { id: botId }, guilds: { cache: new Collection([[guildId, server.guild]]) } },
    store: {
      channelId: (_: string, k: string) => (k === 'announcements' ? server.announcements.id : undefined),
    },
    limiter: new RateLimiter(),
    mutex: new KeyedMutex(),
  } as unknown as AppContext;
  return { ctx, db, logs };
}

export const goodDraft = (over: Draft = {}): Draft => ({
  title: 'Room-temperature ionocaloric cooling',
  field: 'Advanced materials',
  current: 'Lab prototypes have shown solid-state cooling cycles with salts.',
  breakthrough: 'It removes refrigerant gases and is largely unknown outside the field.',
  future: 'Cooling is cheap, silent and emission-free in every climate.',
  impact: 'Hot regions gain productivity and vaccines stay cold everywhere.',
  limitations: 'Cycle life and power density.',
  confidence: '35%',
  m0: 'Pilot refrigerators.',
  m1: 'Commercial units on sale.',
  m2: 'A third of new air conditioning.',
  m3: 'The dominant cooling method.',
  sources: 'https://www.science.org/doi/10.1126/science.ade1696\nhttps://newscenter.lbl.gov/ionocaloric',
  aiDisclosure: 'None',
  ...over,
});
