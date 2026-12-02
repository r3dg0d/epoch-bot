import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits as P,
  ThreadAutoArchiveDuration,
  type Guild,
  type GuildMember,
  type OverwriteResolvable,
  type TextChannel,
} from 'discord.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { BOT_CHANNEL, VIEW } from '../provisioning/permissions.js';
import { STAFF_ROLE_KEYS } from '../templates/architecture.js';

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

/** Overwrites for #detention: staff read and write, detainees read only their own private thread. */
export function detentionOverwrites(
  everyoneId: string,
  detainedRoleId: string,
  staffRoleIds: readonly string[],
  botId: string,
): OverwriteResolvable[] {
  return [
    { id: everyoneId, type: OverwriteType.Role, deny: [P.ViewChannel] },
    {
      id: detainedRoleId,
      type: OverwriteType.Role,
      allow: [P.ViewChannel, P.ReadMessageHistory, P.SendMessagesInThreads, P.AttachFiles],
      // Private threads hide every other detainee's conversation; the channel itself stays silent.
      deny: [
        P.SendMessages,
        P.CreatePublicThreads,
        P.CreatePrivateThreads,
        P.AddReactions,
        P.MentionEveryone,
      ],
    },
    ...staffRoleIds.map((id) => ({
      id,
      type: OverwriteType.Role,
      allow: [VIEW, P.SendMessages, P.SendMessagesInThreads, P.ManageThreads],
    })),
    {
      id: botId,
      type: OverwriteType.Member,
      allow: [BOT_CHANNEL, P.CreatePrivateThreads, P.ManageThreads],
    },
  ];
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
  const staff = STAFF_ROLE_KEYS.map((k) => ctx.store.roleId(guild.id, k)).filter((x): x is string => !!x);
  const me = await guild.members.fetchMe();
  const overwrites = detentionOverwrites(guild.roles.everyone.id, roleId, staff, me.id);
  const existingId = ctx.store.id(guild.id, DETENTION_CHANNEL_KEY);
  const existing = existingId ? await guild.channels.fetch(existingId).catch(() => null) : null;
  if (existing?.type === ChannelType.GuildText) return { role: roleId, channel: existing };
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

export async function detainMember(
  ctx: AppContext,
  guild: Guild,
  member: GuildMember,
  opts: { caseNumber: number; moderatorId: string; reason: string | null },
): Promise<Detention> {
  const space = await ensureDetentionSpace(ctx, guild);
  const saved = removableRoles(member, [space.role]);
  const why = `EPOCH: detained (case #${opts.caseNumber})`;
  // Add the detention role first so the member is never left with full access if a later step fails.
  await member.roles.add(space.role, why);
  if (saved.length) await member.roles.remove(saved, why);
  const thread = await space.channel.threads.create({
    name: `detention-${member.user.username}`.slice(0, 90),
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    reason: why,
  });
  await thread.members.add(member.id);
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
  return activeDetention(ctx.db, guild.id, member.id)!;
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
      await thread.setLocked(true, why).catch(() => undefined);
      await thread.setArchived(true, why).catch(() => undefined);
    }
  }
  return member
    ? `Released. ${restored} role${restored === 1 ? '' : 's'} restored.`
    : 'Released. The member has left, so their roles will be restored if they come back and verify.';
}
