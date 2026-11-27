import { PermissionFlagsBits as P } from 'discord.js';
import type {
  AutoModInput,
  ChannelInput,
  GuildGateway,
  GuildSnapshot,
  MessagePayload,
  RoleInput,
  SnapChannel,
  SnapRole,
} from '../../src/provisioning/types.js';
import { REQUIRED_PERMISSION_BITS } from '../../src/provisioning/permissions.js';

let seq = 100_000_000_000_000_000n;
export const nextId = () => (seq++).toString();

export interface FakeCall {
  op: string;
  arg?: unknown;
}

/**
 * In-memory Discord guild implementing the provisioning gateway (MOCK — no network).
 * Supports failure injection to exercise retry and resume logic.
 */
export class FakeGuild implements GuildGateway {
  id = nextId();
  name = 'Fresh Server';
  ownerId = nextId();
  description: string | null = null;
  features: string[] = [];
  everyone: SnapRole;
  botUserId = nextId();
  listingBots: string[] = [];
  botRole: SnapRole;
  roles: SnapRole[] = [];
  channels: SnapChannel[] = [];
  messages = new Map<string, MessagePayload>();
  automod: Array<{ id: string; name: string; triggerType: number }> = [];
  calls: FakeCall[] = [];
  /** Throw from the Nth matching op (1-based); `after` = perform the side effect then throw. */
  failures: Array<{
    op: string;
    nth: number;
    error: Error & { status?: number };
    after?: boolean;
    seen?: number;
  }> = [];

  constructor(botPerms: bigint = REQUIRED_PERMISSION_BITS) {
    this.everyone = {
      id: this.id,
      name: '@everyone',
      position: 0,
      color: 0,
      hoist: false,
      mentionable: false,
      permissions: 0n,
      managed: false,
    };
    this.botRole = {
      id: nextId(),
      name: 'EPOCH',
      position: 1,
      color: 0,
      hoist: false,
      mentionable: false,
      permissions: botPerms,
      managed: true,
    };
    this.roles = [this.everyone, this.botRole];
  }

  private maybeFail(op: string, phase: 'before' | 'after') {
    for (const f of this.failures) {
      if (f.op !== op || (f.after ? 'after' : 'before') !== phase) continue;
      f.seen = (f.seen ?? 0) + (phase === 'before' || f.after ? 1 : 0);
      if (f.seen === f.nth) throw f.error;
    }
  }

  private async op<T>(op: string, arg: unknown, fn: () => T): Promise<T> {
    this.calls.push({ op, arg });
    this.maybeFail(op, 'before');
    const out = fn();
    this.maybeFail(op, 'after');
    return Promise.resolve(out);
  }

  count(op: string) {
    return this.calls.filter((c) => c.op === op).length;
  }

  snapshot(): Promise<GuildSnapshot> {
    const top = Math.max(...this.roles.filter((r) => r.id === this.botRole.id).map((r) => r.position));
    return Promise.resolve(
      structuredClone({
        id: this.id,
        name: this.name,
        ownerId: this.ownerId,
        description: this.description,
        features: this.features,
        everyoneRoleId: this.everyone.id,
        botUserId: this.botUserId,
        botRoleId: this.botRole.id,
        botHighestPosition: top,
        botPermissions: this.botRole.permissions,
        listingBotIds: [...this.listingBots],
        roles: this.roles,
        channels: this.channels,
        automodRules: this.automod,
      }),
    );
  }

  createRole(input: RoleInput): Promise<string> {
    return this.op('createRole', input, () => {
      const id = nextId();
      // New roles appear at position 1, pushing everything else up (Discord behaviour).
      for (const r of this.roles) if (r.position >= 1) r.position++;
      this.roles.push({ id, ...input, position: 1, managed: false });
      return id;
    });
  }

  editRole(id: string, input: RoleInput): Promise<void> {
    return this.op('editRole', { id, ...input }, () => {
      const r = this.roles.find((x) => x.id === id);
      if (!r) throw Object.assign(new Error('Unknown Role'), { status: 404 });
      Object.assign(r, input);
    });
  }

  setRolePositions(order: Array<{ id: string; position: number }>): Promise<void> {
    return this.op('setRolePositions', order, () => {
      for (const { id, position } of order) {
        const r = this.roles.find((x) => x.id === id);
        if (r) r.position = position;
      }
      // Normalise: unique positions, keep bot on top of managed ones.
      const sorted = [...this.roles].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      sorted.forEach((r, i) => (r.position = i));
    });
  }

  createChannel(input: ChannelInput): Promise<string> {
    return this.op('createChannel', input, () => {
      const id = nextId();
      // Discord inserts at the requested position and shifts same-kind siblings down.
      if (input.position !== undefined)
        for (const c of this.channels)
          if (c.kind === input.kind && c.position >= input.position) c.position++;
      this.channels.push({
        id,
        name: input.name,
        kind: input.kind,
        parentId: input.parentId ?? null,
        position: input.position ?? this.channels.length,
        topic: input.topic ?? null,
        rateLimit: input.rateLimit ?? 0,
        overwrites: structuredClone(input.overwrites),
      });
      return id;
    });
  }

  editChannel(id: string, input: ChannelInput): Promise<void> {
    return this.op('editChannel', { id, ...input }, () => {
      const c = this.channels.find((x) => x.id === id);
      if (!c) throw Object.assign(new Error('Unknown Channel'), { status: 404 });
      c.name = input.name;
      if (input.parentId !== undefined) c.parentId = input.parentId;
      if (input.topic !== undefined) c.topic = input.topic;
      if (input.rateLimit !== undefined) c.rateLimit = input.rateLimit;
      c.overwrites = structuredClone(input.overwrites);
    });
  }

  messageExists(channelId: string, messageId: string): Promise<boolean> {
    return Promise.resolve(this.messages.has(`${channelId}/${messageId}`));
  }

  sendMessage(channelId: string, payload: MessagePayload): Promise<string> {
    return this.op('sendMessage', { channelId, payload }, () => {
      const id = nextId();
      this.messages.set(`${channelId}/${id}`, payload);
      return id;
    });
  }

  editMessage(channelId: string, messageId: string, payload: MessagePayload): Promise<void> {
    return this.op('editMessage', { channelId, messageId }, () => {
      this.messages.set(`${channelId}/${messageId}`, payload);
    });
  }

  createAutoModRule(input: AutoModInput): Promise<string> {
    return this.op('createAutoModRule', input, () => {
      const id = nextId();
      this.automod.push({ id, name: input.name, triggerType: input.triggerType });
      return id;
    });
  }

  editAutoModRule(): Promise<void> {
    return this.op('editAutoModRule', null, () => undefined);
  }

  setIdentity(name: string, description: string | null): Promise<void> {
    return this.op('setIdentity', { name, description }, () => {
      this.name = name;
      if (description !== null) this.description = description;
    });
  }

  deleteChannel(id: string) {
    this.channels = this.channels.filter((c) => c.id !== id);
  }
}

export const ADMIN = P.Administrator;
