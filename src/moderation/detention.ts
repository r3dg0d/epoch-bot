import {
  ChannelType,
  EmbedBuilder,
  OverwriteType,
  PermissionFlagsBits as P,
  PermissionsBitField,
  ThreadAutoArchiveDuration,
  type Guild,
  type GuildMember,
  type OverwriteResolvable,
  type PermissionsString,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import type { ResourceStore } from '../provisioning/store.js';
import { BOT_CHANNEL, VIEW } from '../provisioning/permissions.js';
import { LIMITED_STAFF_ROLE_KEYS, STAFF_ROLE_KEYS } from '../templates/architecture.js';
import { captureTranscript, transcriptFile } from './transcripts.js';
import { logTo } from '../commands/util.js';

/** Managed-resource keys. They live outside the server template, so `/setup` never edits them. */
export const DETAINED_ROLE_KEY = 'moderation:detained-role';
export const DETENTION_CHANNEL_KEY = 'moderation:detention-channel';

export interface Detention {
  id: number;
  guildId: string;
  userId: string;
  caseNumber: number;
  threadId: string | null;
  savedRoles: string[];
  reason: string | null;
  detainedBy: string;
  detainedAt: number;
  releasedAt: number | null;
}

interface Row {
  id: number;
  guild_id: string;
  user_id: string;
  case_number: number;
  thread_id: string | null;
  saved_roles: string;
  reason: string | null;
  detained_by: string;
  detained_at: number;
  released_at: number | null;
}

const toDetention = (r: Row): Detention => ({
  id: r.id,
  guildId: r.guild_id,
  userId: r.user_id,
  caseNumber: r.case_number,
  threadId: r.thread_id,
  savedRoles: parseJson<string[]>(r.saved_roles, []),
  reason: r.reason,
  detainedBy: r.detained_by,
  detainedAt: r.detained_at,
  releasedAt: r.released_at,
});

export function activeDetention(db: Database, guildId: string, userId: string): Detention | undefined {
  const r = db.get<Row>(
    'SELECT * FROM moderation_detentions WHERE guild_id = ? AND user_id = ? AND released_at IS NULL',
    [guildId, userId],
  );
  return r ? toDetention(r) : undefined;
}

export function detentionForCase(db: Database, guildId: string, caseNumber: number): Detention | undefined {
  const r = db.get<Row>('SELECT * FROM moderation_detentions WHERE guild_id = ? AND case_number = ?', [
    guildId,
    caseNumber,
  ]);
  return r ? toDetention(r) : undefined;
}

export function activeDetentions(db: Database, guildId: string): Detention[] {
  return db
    .all<Row>(
      'SELECT * FROM moderation_detentions WHERE guild_id = ? AND released_at IS NULL ORDER BY detained_at',
      [guildId],
    )
    .map(toDetention);
}

/** What a detained member may do in #detention: read, and reply only inside their own private thread. */
export const DETAINEE_ALLOW = [P.ViewChannel, P.ReadMessageHistory, P.SendMessagesInThreads, P.AttachFiles];
export const DETAINEE_DENY = [
  P.SendMessages,
  P.CreatePublicThreads,
  P.CreatePrivateThreads,
  P.AddReactions,
  P.MentionEveryone,
  P.SendPolls,
];

/** A detention step that cannot go ahead, with a message for the moderator. */
export class DetentionError extends Error {}

/** discord.js `edit()` takes { Flag: true | false } rather than bit arrays. */
export function overwriteOptions(allow: readonly bigint[] = [], deny: readonly bigint[] = []) {
  const out: Partial<Record<PermissionsString, boolean>> = {};
  for (const name of new PermissionsBitField([...allow]).toArray()) out[name] = true;
  for (const name of new PermissionsBitField([...deny]).toArray()) out[name] = false;
  return out;
}

/** Overwrites for #detention: staff read and write, detainees read only their own private thread. */
export function detentionOverwrites(
  everyoneId: string,
  detainedRoleId: string,
  staffRoleIds: readonly string[],
  botId: string,
  limitedRoleIds: readonly string[] = [],
): OverwriteResolvable[] {
  return [
    { id: everyoneId, type: OverwriteType.Role, deny: [P.ViewChannel] },
    {
      id: detainedRoleId,
      type: OverwriteType.Role,
      allow: DETAINEE_ALLOW,
      // Private threads hide every other detainee's conversation; the channel itself stays silent.
      deny: DETAINEE_DENY,
    },
    ...staffRoleIds.map((id) => ({
      id,
      type: OverwriteType.Role,
      allow: [VIEW, P.SendMessages, P.SendMessagesInThreads, P.ManageThreads],
    })),
    ...limitedRoleIds.map((id) => ({
      id,
      type: OverwriteType.Role,
      allow: [VIEW, P.SendMessagesInThreads],
    })),
    {
      id: botId,
      type: OverwriteType.Member,
      allow: [BOT_CHANNEL, P.CreatePrivateThreads, P.ManageThreads],
    },
  ];
}

/** Grant access to an existing detention channel without changing private thread membership. */
export async function syncTrialDetentionAccess(store: ResourceStore, guild: Guild): Promise<boolean> {
  const role = store.roleId(guild.id, 'co-founder-trial');
  const channelId = store.id(guild.id, DETENTION_CHANNEL_KEY);
  if (!role || !channelId) return false;
  const channel = await guild.channels.fetch(channelId);
  if (channel?.type !== ChannelType.GuildText) return false;
  await channel.permissionOverwrites.edit(
    role,
    { ViewChannel: true, ReadMessageHistory: true, SendMessagesInThreads: true, ManageThreads: false },
    { type: OverwriteType.Role, reason: 'EPOCH: trial co-founder detention access' },
  );
  return true;
}

/** Create the Detained role and #detention channel the first time they are needed. */
export async function ensureDetentionSpace(
  ctx: AppContext,
  guild: Guild,
): Promise<{ role: string; channel: TextChannel }> {
  let roleId = ctx.store.id(guild.id, DETAINED_ROLE_KEY);
  if (!roleId || !(await guild.roles.fetch(roleId).catch(() => null))) {
    const role = await guild.roles.create({
      name: 'Detained',
      permissions: [],
      mentionable: false,
      reason: 'EPOCH: detention role',
    });
    roleId = role.id;
    ctx.store.set(guild.id, DETAINED_ROLE_KEY, 'role', roleId);
  }
  const staff = STAFF_ROLE_KEYS.map((key) => ctx.store.roleId(guild.id, key)).filter(
    (id): id is string => !!id,
  );
  const limited = LIMITED_STAFF_ROLE_KEYS.map((key) => ctx.store.roleId(guild.id, key)).filter(
    (id): id is string => !!id,
  );
  const me = await guild.members.fetchMe();
  const overwrites = detentionOverwrites(guild.roles.everyone.id, roleId, staff, me.id, limited);
  const existingId = ctx.store.id(guild.id, DETENTION_CHANNEL_KEY);
  const existing = existingId ? await guild.channels.fetch(existingId).catch(() => null) : null;
  if (existing?.type === ChannelType.GuildText) {
    // Re-apply EPOCH's overwrites every time, in case staff edited the channel or synced it to its category.
    // edit() leaves other overwrites (including each detainee's own) in place.
    for (const o of overwrites) {
      const ow = o as { id: string; type: OverwriteType; allow?: bigint[]; deny?: bigint[] };
      await existing.permissionOverwrites.edit(ow.id, overwriteOptions(ow.allow, ow.deny), {
        type: ow.type,
        reason: 'EPOCH: keep #detention locked',
      });
    }
    return { role: roleId, channel: existing };
  }
  const logs = ctx.store.channelId(guild.id, 'moderation-logs');
  const parent = logs ? ((await guild.channels.fetch(logs).catch(() => null))?.parentId ?? null) : null;
  const channel = await guild.channels.create({
    name: 'detention',
    type: ChannelType.GuildText,
    topic:
      'Private conversations between staff and detained members. Each member sees only their own thread.',
    parent,
    permissionOverwrites: overwrites,
    reason: 'EPOCH: detention channel',
  });
  ctx.store.set(guild.id, DETENTION_CHANNEL_KEY, 'text', channel.id);
  return { role: roleId, channel };
}

/** Roles EPOCH can take away and give back: not @everyone, not managed, and below its own role. */
export function removableRoles(member: GuildMember, keep: readonly string[]): string[] {
  return [...member.roles.cache.values()]
    .filter((r) => r.id !== member.guild.id && !r.managed && r.editable && !keep.includes(r.id))
    .map((r) => r.id);
}

const MAX_STAFF_IN_THREAD = 50;

/**
 * Members who should be in every detention thread: Founder, Administrator and Moderator role holders plus the
 * moderator who acted. Discord only lists a private thread in the sidebar of people who are members of it, so
 * staff with Manage Threads could otherwise reach it only through the channel's Threads list.
 */
export async function staffForThreads(
  ctx: AppContext,
  guild: Guild,
  extra: readonly string[] = [],
): Promise<string[]> {
  // Role member lists come from the cache; one fetch fills it (EPOCH has the Server Members intent).
  await guild.members.fetch().catch(() => undefined);
  const ids = new Set(extra);
  for (const key of STAFF_ROLE_KEYS) {
    const id = ctx.store.roleId(guild.id, key);
    const role = id ? guild.roles.cache.get(id) : undefined;
    role?.members.forEach((m) => {
      if (!m.user.bot) ids.add(m.id);
    });
  }
  return [...ids].slice(0, MAX_STAFF_IN_THREAD);
}

/** Add staff to a detention thread. Already-added members are skipped by Discord; failures are ignored. */
export async function addStaffToThread(thread: ThreadChannel, staff: readonly string[]): Promise<number> {
  let added = 0;
  for (const id of staff) {
    if (thread.members.cache.has(id)) continue;
    if (
      await thread.members.add(id).then(
        () => true,
        () => false,
      )
    )
      added++;
  }
  return added;
}

/** Why a member cannot be detained, or null. Checked before a case is recorded or anyone is messaged. */
export function detentionBlocker(member: GuildMember): string | null {
  const removable = new Set(removableRoles(member, []));
  const kept = [...member.roles.cache.values()].filter(
    (r) => r.id !== member.guild.id && !removable.has(r.id),
  );
  return kept.some((r) => r.permissions.has(P.Administrator))
    ? `That member keeps a role EPOCH cannot remove (${kept
        .filter((r) => r.permissions.has(P.Administrator))
        .map((r) => r.name)
        .join(
          ', ',
        )}) with Administrator, which ignores every channel permission. Remove it first or use another action.`
    : null;
}

export async function detainMember(
  ctx: AppContext,
  guild: Guild,
  member: GuildMember,
  opts: { caseNumber: number; moderatorId: string; reason: string | null },
): Promise<Detention & { canStillPost: boolean }> {
  const space = await ensureDetentionSpace(ctx, guild);
  const saved = removableRoles(member, [space.role]);
  const kept = [...member.roles.cache.values()].filter((r) => r.id !== guild.id && !saved.includes(r.id));
  // Administrator ignores every channel permission, so a detention could never hold them.
  if (kept.some((r) => r.permissions.has(P.Administrator)))
    throw new DetentionError(
      'That member keeps a role with Administrator that EPOCH cannot remove, so a detention could not hold them.',
    );
  const why = `EPOCH: detained (case #${opts.caseNumber})`;
  // Add the detention role first so the member is never left with full access if a later step fails.
  await member.roles.add(space.role, why);
  if (saved.length) await member.roles.remove(saved, why);
  // A member overwrite beats every role overwrite. Roles EPOCH cannot remove (boosts, integrations,
  // roles above its own) could otherwise allow posting, because role allows outrank role denies.
  await space.channel.permissionOverwrites.edit(member.id, overwriteOptions(DETAINEE_ALLOW, DETAINEE_DENY), {
    type: OverwriteType.Member,
    reason: why,
  });
  const thread = await space.channel.threads.create({
    name: `detention-${member.user.username}`.slice(0, 90),
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    reason: why,
  });
  await thread.members.add(member.id);
  // Staff join the new thread, and any open detention thread they are not in yet (fixes older detentions).
  const staff = await staffForThreads(ctx, guild, [opts.moderatorId]);
  await addStaffToThread(thread, staff);
  for (const open of activeDetentions(ctx.db, guild.id)) {
    if (!open.threadId) continue;
    const other = await guild.channels.fetch(open.threadId).catch(() => null);
    if (other?.isThread() && !other.archived) await addStaffToThread(other, staff);
  }
  await thread.send({
    content: `<@${member.id}>`,
    embeds: [
      {
        title: 'You have been detained',
        description: [
          'Your access to the rest of the server is paused while staff look into this.',
          opts.reason ? `**Reason:** ${opts.reason}` : null,
          'This thread is private: only you and the moderators can see it. Reply here to talk to staff.',
          `Case #${opts.caseNumber}. You can also use \`/appeal case:${opts.caseNumber}\`.`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        color: ctx.cfg.branding.colors.warning,
      },
    ],
    allowedMentions: { users: [member.id] },
  });
  ctx.db.run(
    `INSERT INTO moderation_detentions (guild_id, user_id, case_number, thread_id, saved_roles, reason, detained_by, detained_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      guild.id,
      member.id,
      opts.caseNumber,
      thread.id,
      JSON.stringify(saved),
      opts.reason,
      opts.moderatorId,
      Date.now(),
    ],
  );
  // Check the result Discord will actually enforce, from fresh member data.
  const fresh = await guild.members.fetch({ user: member.id, force: true }).catch(() => null);
  const perms = fresh ? space.channel.permissionsFor(fresh) : null;
  const canStillPost = !!perms?.has(P.SendMessages) || !!perms?.has(P.CreatePublicThreads);
  return { ...activeDetention(ctx.db, guild.id, member.id)!, canStillPost };
}

/** Give back the saved roles, close the thread and mark the detention released. */
export async function releaseMember(
  ctx: AppContext,
  guild: Guild,
  d: Detention,
  actorId: string,
  reason: string | null,
): Promise<string> {
  const why = `EPOCH: detention released by ${actorId}`;
  const member = await guild.members.fetch(d.userId).catch(() => null);
  const roleId = ctx.store.id(guild.id, DETAINED_ROLE_KEY);
  let restored = 0;
  if (member) {
    const restorable = d.savedRoles.filter((id) => {
      const role = guild.roles.cache.get(id);
      return role && role.editable && !role.managed;
    });
    if (restorable.length) await member.roles.add(restorable, why);
    restored = restorable.length;
    if (roleId && member.roles.cache.has(roleId)) await member.roles.remove(roleId, why);
  }
  const channelId = ctx.store.id(guild.id, DETENTION_CHANNEL_KEY);
  const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
  if (channel?.type === ChannelType.GuildText)
    await channel.permissionOverwrites.delete(d.userId, why).catch(() => undefined);
  ctx.db.run(
    'UPDATE moderation_detentions SET released_at = ?, released_by = ?, release_reason = ? WHERE id = ? AND released_at IS NULL',
    [Date.now(), actorId, reason, d.id],
  );
  if (d.threadId) {
    const thread = await guild.channels.fetch(d.threadId).catch(() => null);
    if (thread?.isThread()) {
      await thread
        .send({
          embeds: [
            {
              title: 'Detention ended',
              description: `Your access has been restored.${reason ? `\n**Note:** ${reason}` : ''}`,
              color: ctx.cfg.branding.colors.success,
            },
          ],
        })
        .catch(() => undefined);
      // Save the conversation before the thread is archived, and post it to the moderation log.
      const t = await captureTranscript(ctx, guild, thread, d.caseNumber, d.userId);
      if (t)
        await logTo(
          ctx,
          guild.id,
          'moderation-logs',
          new EmbedBuilder()
            .setTitle(`Detention transcript · case #${d.caseNumber}`)
            .setDescription(
              `<@${d.userId}> · ${t.messageCount} message${t.messageCount === 1 ? '' : 's'}${t.truncated ? ' (latest only)' : ''}. Also available with \`/case view\`.`,
            )
            .setColor(ctx.cfg.branding.colors.cyan),
          [],
          [transcriptFile(t)],
        );
      await thread.setLocked(true, why).catch(() => undefined);
      await thread.setArchived(true, why).catch(() => undefined);
    }
  }
  return member
    ? `Released. ${restored} role${restored === 1 ? '' : 's'} restored.`
    : 'Released. The member has left, so their roles will be restored if they come back and verify.';
}
