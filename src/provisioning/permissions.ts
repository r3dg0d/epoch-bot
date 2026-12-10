import { PermissionFlagsBits as P } from 'discord.js';
import type { AccessProfile, ChannelKind } from '../templates/architecture.js';
import { DIRECTORY_BOTS } from '../templates/directoryBots.js';

export interface Overwrite {
  id: string;
  type: 'role' | 'member';
  allow: bigint;
  deny: bigint;
}

export interface RoleIds {
  everyone: string;
  bot: string;
  /** 'member' when EPOCH has no integration role and the overwrite targets its user instead. */
  botType?: 'role' | 'member';
  verified?: string;
  restricted?: string;
  curator?: string;
  staff: string[];
  limitedStaff?: string[];
  /** User IDs of server-listing bots present in the guild (see LISTING_BOTS). */
  listing?: string[];
}

/**
 * Public server-listing bots. When one of them is in the guild, provisioning grants it a member overwrite on
 * every non-staff channel so `/bump` and its replies work, the listing can create invites to the server, and
 * `/setup repair` keeps those overwrites instead of treating them as drift. They never see staff channels.
 */
export const LISTING_BOTS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(DIRECTORY_BOTS).map((b) => [b.id, b.name]),
);

const or = (...flags: bigint[]): bigint => flags.reduce((a, b) => a | b, 0n);

export const VIEW = or(P.ViewChannel, P.ReadMessageHistory);
export const TALK = or(
  P.SendMessages,
  P.SendMessagesInThreads,
  P.CreatePublicThreads,
  P.AddReactions,
  P.AttachFiles,
  P.EmbedLinks,
);
/** What a listing bot gets where members can talk: read, reply to `/bump`, embed, react. */
export const LISTING_TALK = or(VIEW, P.SendMessages, P.EmbedLinks, P.AddReactions, P.UseExternalEmojis);
export const VOICE = or(P.Connect, P.Speak, P.Stream, P.UseVAD);
/** What EPOCH grants itself on every managed channel so hidden channels stay operable without Administrator. */
export const BOT_CHANNEL = or(
  VIEW,
  P.SendMessages,
  P.SendMessagesInThreads,
  P.CreatePublicThreads,
  P.EmbedLinks,
  P.AttachFiles,
  P.AddReactions,
  P.ManageMessages,
  P.ManageThreads,
  P.ManageChannels,
);

/**
 * Compute the full permission-overwrite set for a channel or category.
 * Deterministic and pure: the same inputs always yield the same (sorted) result, which is what makes
 * provisioning idempotent and drift detectable.
 */
export function computeOverwrites(
  profile: AccessProfile,
  kind: ChannelKind | 'category',
  ids: RoleIds,
): Overwrite[] {
  const ow = new Map<string, Overwrite>();
  const add = (id: string | undefined, allow: bigint, deny: bigint, member = false) => {
    if (!id) return;
    const type = member || (id === ids.bot && ids.botType === 'member') ? 'member' : 'role';
    const cur = ow.get(id) ?? { id, type, allow: 0n, deny: 0n };
    cur.allow |= allow;
    cur.deny |= deny;
    cur.deny &= ~cur.allow;
    ow.set(id, cur);
  };
  const listing = (allow: bigint, deny = 0n) => ids.listing?.forEach((u) => add(u, allow, deny, true));
  // Listing bots inherit @everyone's server-wide Send Messages, so read-only channels deny it explicitly.
  const READ_ONLY = or(
    P.SendMessages,
    P.SendMessagesInThreads,
    P.CreatePublicThreads,
    P.CreatePrivateThreads,
    P.AddReactions,
  );
  const botExtra = kind === 'voice' ? or(P.Connect, P.Speak, P.MoveMembers) : 0n;
  add(ids.bot, BOT_CHANNEL | botExtra, 0n);

  switch (profile) {
    case 'gate':
      add(
        ids.everyone,
        VIEW,
        // Private threads too: @everyone has Create Private Threads by default, and a read-only gate
        // that still offers "create thread" leads new members to post there instead of verifying.
        or(
          P.SendMessages,
          P.SendMessagesInThreads,
          P.CreatePublicThreads,
          P.CreatePrivateThreads,
          P.AddReactions,
        ),
      );
      ids.staff.forEach((s) => add(s, P.SendMessages, 0n));
      // Read-only, but the landing channel for invites created by listing sites.
      listing(or(VIEW, P.CreateInstantInvite), READ_ONLY);
      break;
    case 'verified-readonly':
      add(ids.everyone, 0n, P.ViewChannel);
      add(
        ids.verified,
        or(VIEW, P.AddReactions),
        or(P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads, P.SendMessagesInThreads),
      );
      ids.staff.forEach((s) => add(s, or(VIEW, P.SendMessages), 0n));
      listing(VIEW, READ_ONLY);
      break;
    case 'community':
      add(ids.everyone, 0n, P.ViewChannel);
      add(ids.verified, or(VIEW, TALK), 0n);
      add(ids.restricted, 0n, TALK);
      ids.staff.forEach((s) => add(s, or(VIEW, TALK), 0n));
      listing(LISTING_TALK);
      break;
    case 'feed':
      add(ids.everyone, 0n, P.ViewChannel);
      add(
        ids.verified,
        or(VIEW, P.AddReactions, P.SendMessagesInThreads),
        or(P.SendMessages, P.CreatePublicThreads),
      );
      add(ids.restricted, 0n, or(P.SendMessagesInThreads, P.AddReactions));
      add(ids.curator, or(VIEW, P.SendMessages), 0n);
      ids.staff.forEach((s) => add(s, or(VIEW, P.SendMessages), 0n));
      listing(VIEW, READ_ONLY);
      break;
    case 'voice':
      add(ids.everyone, 0n, or(P.ViewChannel, P.Connect));
      add(ids.verified, or(VIEW, VOICE, P.SendMessages), 0n);
      add(ids.restricted, 0n, or(P.Speak, P.Stream, P.SendMessages));
      ids.staff.forEach((s) => add(s, or(VIEW, VOICE, P.SendMessages), 0n));
      listing(P.ViewChannel, READ_ONLY);
      break;
    case 'utility':
      // Commands and short replies only: no threads, uploads or mass mentions, so the channel stays a tool.
      add(ids.everyone, 0n, P.ViewChannel);
      add(
        ids.verified,
        or(VIEW, P.SendMessages, P.AddReactions, P.UseApplicationCommands, P.UseExternalEmojis),
        or(P.CreatePublicThreads, P.CreatePrivateThreads, P.AttachFiles, P.MentionEveryone),
      );
      add(ids.restricted, 0n, or(P.SendMessages, P.AddReactions, P.UseApplicationCommands));
      ids.staff.forEach((s) => add(s, or(VIEW, TALK, P.ManageMessages), 0n));
      listing(LISTING_TALK);
      break;
    case 'staff':
      ids.limitedStaff?.forEach((s) => add(s, or(VIEW, TALK, P.UseApplicationCommands), 0n));
      add(ids.everyone, 0n, P.ViewChannel);
      ids.staff.forEach((s) => add(s, or(VIEW, TALK), 0n));
      break;
    case 'staff-log':
      ids.limitedStaff?.forEach((s) => add(s, VIEW, or(P.SendMessages, P.CreatePublicThreads)));
      add(ids.everyone, 0n, P.ViewChannel);
      ids.staff.forEach((s) => add(s, VIEW, or(P.SendMessages, P.CreatePublicThreads)));
      break;
  }
  return [...ow.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function overwritesEqual(a: Overwrite[], b: Overwrite[]): boolean {
  if (a.length !== b.length) return false;
  const key = (o: Overwrite) => `${o.id}:${o.type}:${o.allow}:${o.deny}`;
  const sa = a.map(key).sort();
  const sb = b.map(key).sort();
  return sa.every((v, i) => v === sb[i]);
}

/** Permissions EPOCH requests at invite time. Deliberately excludes Administrator. */
export const REQUIRED_BOT_PERMISSIONS: Array<[string, bigint]> = [
  ['ViewChannel', P.ViewChannel],
  ['ManageChannels', P.ManageChannels],
  ['ManageRoles', P.ManageRoles],
  ['ManageGuild', P.ManageGuild],
  ['ManageEvents', P.ManageEvents],
  ['CreateEvents', P.CreateEvents],
  ['KickMembers', P.KickMembers],
  ['BanMembers', P.BanMembers],
  ['ModerateMembers', P.ModerateMembers],
  ['ViewAuditLog', P.ViewAuditLog],
  ['SendMessages', P.SendMessages],
  ['SendMessagesInThreads', P.SendMessagesInThreads],
  ['CreatePublicThreads', P.CreatePublicThreads],
  ['ManageThreads', P.ManageThreads],
  ['ManageMessages', P.ManageMessages],
  ['EmbedLinks', P.EmbedLinks],
  ['AttachFiles', P.AttachFiles],
  ['ReadMessageHistory', P.ReadMessageHistory],
  ['AddReactions', P.AddReactions],
  ['MentionEveryone', P.MentionEveryone],
  ['Connect', P.Connect],
  ['Speak', P.Speak],
  ['Stream', P.Stream],
  ['UseVAD', P.UseVAD],
  ['MoveMembers', P.MoveMembers],
  ['MuteMembers', P.MuteMembers],
  // Upload the custom emoji collection and edit/delete only the emojis EPOCH created
  // (Discord docs: Create Guild Emoji requires CREATE_GUILD_EXPRESSIONS).
  ['CreateGuildExpressions', P.CreateGuildExpressions],
  // Pin the welcome, rules, verification and guide panels (Discord split this from Manage Messages).
  ['PinMessages', P.PinMessages],
];

export const REQUIRED_PERMISSION_BITS = REQUIRED_BOT_PERMISSIONS.reduce((a, [, b]) => a | b, 0n);

export function missingPermissions(have: bigint): string[] {
  if ((have & P.Administrator) === P.Administrator) return [];
  return REQUIRED_BOT_PERMISSIONS.filter(([, bit]) => (have & bit) !== bit).map(([name]) => name);
}

/** A role can only be granted permissions the bot itself holds. */
export function grantablePermissions(
  requested: bigint,
  botPerms: bigint,
): { grant: bigint; dropped: bigint } {
  if ((botPerms & P.Administrator) === P.Administrator) return { grant: requested, dropped: 0n };
  return { grant: requested & botPerms, dropped: requested & ~botPerms };
}
