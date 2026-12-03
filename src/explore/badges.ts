import type { Guild } from 'discord.js';
import type { AppContext } from '../context.js';
import type { Database } from '../database/db.js';
import { CASES } from './evidence/cases.js';
import { SKILLS } from './evidence/types.js';
import { scenarios } from './futureFork.js';
import { TREES } from './lineage/trees.js';
import { COLLECTIONS } from './lineage/types.js';
import { EXHIBITS } from './museum/exhibits.js';
import { GALLERIES } from './museum/types.js';
import type { Progress } from './progress.js';

/**
 * Completion badges for the explore experiences. Earned by finishing a whole skill track, gallery,
 * collection or experience: no streaks, no timers, nothing that punishes a break. Badges are private
 * (shown on the member's own pages and /profile); finishing a whole experience also gives an
 * optional cosmetic role.
 */
export interface Badge {
  key: string;
  title: string;
  /** Pages that must all be in Progress.done. */
  pages: readonly string[];
  /** Set for the four "finished everything" badges, which also come with a role. */
  roleName?: string;
}

const caseIds = (filter: (c: (typeof CASES)[number]) => boolean) =>
  CASES.filter(filter).map((c) => `e1-${c.key}`);
const exhibitIds = (filter: (e: (typeof EXHIBITS)[number]) => boolean) =>
  EXHIBITS.filter(filter).map((e) => `m1-${e.key}`);
const treeIds = (filter: (t: (typeof TREES)[number]) => boolean) =>
  TREES.filter(filter).map((t) => `l1-${t.key}`);

export const BADGES: readonly Badge[] = [
  ...Object.entries(SKILLS).map(([k, s]) => ({
    key: `skill:${k}`,
    title: `Evidence · ${s.title}`,
    pages: caseIds((c) => c.skill === k),
  })),
  ...Object.entries(GALLERIES).map(([k, g]) => ({
    key: `gallery:${k}`,
    title: `Museum · ${g.title}`,
    pages: exhibitIds((e) => e.gallery === k),
  })),
  ...Object.entries(COLLECTIONS).map(([k, c]) => ({
    key: `collection:${k}`,
    title: `Lineage · ${c.title}`,
    pages: treeIds((t) => t.collection === k),
  })),
  {
    key: 'all:evidence',
    title: 'Evidence Detective',
    pages: caseIds(() => true),
    roleName: 'Evidence Detective',
  },
  {
    key: 'all:museum',
    title: 'Futures Museum curator',
    pages: exhibitIds(() => true),
    roleName: 'Futures Curator',
  },
  { key: 'all:lineage', title: 'Lineage tracer', pages: treeIds(() => true), roleName: 'Lineage Tracer' },
  {
    key: 'all:fork',
    title: 'Future Fork navigator',
    pages: scenarios.map((s) => s.id),
    roleName: 'Fork Navigator',
  },
].filter((b) => b.pages.length > 0);

const byKey = new Map(BADGES.map((b) => [b.key, b]));
export const badge = (key: string) => byKey.get(key);

/** Badges this progress qualifies for (pure). */
export function qualifyingBadges(progress: Progress): Badge[] {
  return BADGES.filter((b) => b.pages.every((p) => progress.done.has(p)));
}

export function earnedBadges(db: Database, guildId: string, userId: string): Badge[] {
  return db
    .all<{ badge: string }>(
      'SELECT badge FROM explore_badges WHERE guild_id = ? AND user_id = ? ORDER BY earned_at',
      [guildId, userId],
    )
    .map((r) => byKey.get(r.badge))
    .filter((b): b is Badge => !!b);
}

/** Store any badges the member now qualifies for; returns only the newly earned ones. */
export function awardBadges(
  db: Database,
  guildId: string,
  userId: string,
  progress: Progress,
  at = Date.now(),
) {
  const fresh: Badge[] = [];
  for (const b of qualifyingBadges(progress)) {
    const res = db.run(
      'INSERT OR IGNORE INTO explore_badges (guild_id, user_id, badge, earned_at) VALUES (?, ?, ?, ?)',
      [guildId, userId, b.key, at],
    );
    if (res.changes) fresh.push(b);
  }
  return fresh;
}

/** "3 of 20 badges" line plus the earned titles, for /profile. */
export function badgeSummary(earned: readonly Badge[]): string {
  if (!earned.length)
    return `None yet · ${BADGES.length} to earn by finishing tracks in the explore commands.`;
  return `${earned.length} of ${BADGES.length}\n${earned.map((b) => `🏅 ${b.title}`).join('\n')}`;
}

/**
 * Give the cosmetic role for a finished experience. Roles are created on first use with no permissions,
 * below EPOCH's own role. Failures (missing Manage Roles, role limit) are logged and ignored.
 */
export async function grantBadgeRole(ctx: AppContext, guild: Guild, userId: string, b: Badge): Promise<void> {
  if (!b.roleName) return;
  try {
    const key = `explore-badge:${b.key}`;
    let roleId = ctx.store.roleId(guild.id, key);
    let role = roleId ? await guild.roles.fetch(roleId).catch(() => null) : null;
    if (!role) {
      role = await guild.roles.create({
        name: b.roleName,
        permissions: [],
        mentionable: false,
        reason: 'EPOCH: explore completion badge',
      });
      ctx.store.set(guild.id, `role:${key}`, 'role', role.id);
      roleId = role.id;
    }
    const member = await guild.members.fetch(userId);
    if (!member.roles.cache.has(role.id)) await member.roles.add(role, `EPOCH: earned ${b.title}`);
  } catch (err) {
    ctx.log?.warn({ err: (err as Error).message, guildId: guild.id, badge: b.key }, 'badge role not granted');
  }
}
