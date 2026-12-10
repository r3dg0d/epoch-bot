import {
  computeOverwrites,
  grantablePermissions,
  missingPermissions,
  overwritesEqual,
  type RoleIds,
} from './permissions.js';
import { LIMITED_STAFF_ROLE_KEYS } from '../templates/architecture.js';
import type { DesiredState } from './desired.js';
import { liveRoleOrder } from './roleOrder.js';
import { automodKey, categoryKey, channelKey, messageKey, roleKey } from './store.js';
import type { GuildSnapshot, ManagedRecord, Plan, PlanStep, SnapChannel, SnapChannelKind } from './types.js';

export interface PlanInput {
  snapshot: GuildSnapshot;
  managed: Map<string, ManagedRecord>;
  desired: DesiredState;
  mode: Plan['mode'];
  preset: string;
  /** Whether stored message IDs still resolve to a message (checked by the caller via the gateway). */
  messageAlive: (record: ManagedRecord) => boolean;
}

const limitedStaff = new Set<string>(LIMITED_STAFF_ROLE_KEYS);

const norm = (s: string) => s.trim().toLowerCase();
const compatibleKind = (a: SnapChannelKind, b: SnapChannelKind) => {
  const textish = new Set<SnapChannelKind>(['text', 'announcement', 'forum']);
  return a === b || (textish.has(a) && textish.has(b));
};

export function permsToBits(perms: bigint[]): bigint {
  return perms.reduce((a, b) => a | b, 0n);
}

/** Resolve the role IDs used in permission overwrites from managed records + planned adoptions. */
/** Template roles referenced by computeOverwrites (via resolveRoleIds). */
export const OVERWRITE_ROLE_KEYS = new Set([
  'founder',
  'administrator',
  'moderator',
  ...LIMITED_STAFF_ROLE_KEYS,
  'verified',
  'restricted',
  'research-curator',
]);

export function resolveRoleIds(
  snapshot: GuildSnapshot,
  lookup: (roleTemplateKey: string) => string | undefined,
): RoleIds {
  const staff = ['founder', 'administrator', 'moderator'].map(lookup).filter((x): x is string => !!x);
  return {
    everyone: snapshot.everyoneRoleId,
    bot: snapshot.botRoleId ?? snapshot.botUserId,
    botType: snapshot.botRoleId ? 'role' : 'member',
    ...(lookup('verified') ? { verified: lookup('verified')! } : {}),
    ...(lookup('restricted') ? { restricted: lookup('restricted')! } : {}),
    ...(lookup('research-curator') ? { curator: lookup('research-curator')! } : {}),
    staff,
    limitedStaff: LIMITED_STAFF_ROLE_KEYS.map(lookup).filter((x): x is string => !!x),
    ...(snapshot.listingBotIds?.length ? { listing: [...snapshot.listingBotIds].sort() } : {}),
  };
}

/**
 * Diff the desired architecture against the live guild and the persistent registry.
 *
 * Properties relied upon by the executor and tests:
 *  - Idempotent: planning against a fully provisioned guild yields zero steps.
 *  - Never destructive: nothing is deleted; resources that left the template are reported as orphaned.
 *  - Duplicate-safe: unmanaged objects with matching names are adopted instead of re-created, which also
 *    recovers from a crash between a Discord create call and the database write.
 */
export function plan(input: PlanInput): Plan {
  const { snapshot, managed, desired, mode } = input;
  const steps: PlanStep[] = [];
  const warnings: string[] = [];
  const blockers: string[] = [];
  let unchanged = 0;

  const missing = missingPermissions(snapshot.botPermissions);
  if (missing.length) blockers.push(`EPOCH is missing permissions: ${missing.join(', ')}`);

  const rolesById = new Map(snapshot.roles.map((r) => [r.id, r]));
  const channelsById = new Map(snapshot.channels.map((c) => [c.id, c]));
  const managedIds = new Set([...managed.values()].map((m) => m.discordId));
  const claimed = new Set<string>();
  const planned = new Map<string, string>(); // template key → adopted/managed discord id (for overwrite resolution)

  const liveManaged = (key: string, exists: (id: string) => boolean): string | undefined => {
    const rec = managed.get(key);
    return rec && exists(rec.discordId) ? rec.discordId : undefined;
  };

  // ── Roles ────────────────────────────────────────────────────────────────
  for (const spec of desired.roles) {
    const key = roleKey(spec.key);
    const id = liveManaged(key, (i) => rolesById.has(i));
    const wantPerms = grantablePermissions(permsToBits(spec.permissions), snapshot.botPermissions);
    if (wantPerms.dropped !== 0n) {
      warnings.push(
        `Role ${spec.name}: some permissions were withheld because EPOCH does not hold them itself.`,
      );
    }
    if (id) {
      planned.set(spec.key, id);
      const live = rolesById.get(id)!;
      if (live.position >= snapshot.botHighestPosition) {
        (limitedStaff.has(spec.key) ? blockers : warnings).push(
          `Role ${live.name} sits above EPOCH's role and cannot be managed; move EPOCH's role higher.`,
        );
        unchanged++;
        continue;
      }
      const changes: string[] = [];
      if (live.name !== spec.name) changes.push('name');
      if (live.color !== spec.color) changes.push('colour');
      if (live.hoist !== (spec.hoist ?? false)) changes.push('hoist');
      if (live.mentionable !== (spec.mentionable ?? false)) changes.push('mentionable');
      if (live.permissions !== wantPerms.grant) changes.push('permissions');
      if (changes.length) {
        steps.push({
          id: `${key}:update`,
          kind: 'role',
          action: 'update',
          key: spec.key,
          description: `Update role ${spec.name}`,
          changes,
        });
      } else unchanged++;
      continue;
    }
    const adopt = snapshot.roles.find(
      (r) =>
        [spec.name, ...(spec.aliases ?? [])].some((name) => norm(r.name) === norm(name)) &&
        !r.managed &&
        r.id !== snapshot.everyoneRoleId &&
        !managedIds.has(r.id) &&
        !claimed.has(r.id),
    );
    if (adopt) {
      claimed.add(adopt.id);
      planned.set(spec.key, adopt.id);
      if (adopt.position >= snapshot.botHighestPosition) {
        (limitedStaff.has(spec.key) ? blockers : warnings).push(
          `Existing role ${adopt.name} is above EPOCH's role and cannot be safely updated.`,
        );
      }
      steps.push({
        id: `${key}:adopt`,
        kind: 'role',
        action: 'adopt',
        key: spec.key,
        adoptId: adopt.id,
        description: `Adopt existing role ${adopt.name}`,
      });
    } else {
      const action = managed.has(key) ? 'recreate' : 'create';
      steps.push({
        id: `${key}:${action}`,
        kind: 'role',
        action,
        key: spec.key,
        description: `${action === 'create' ? 'Create' : 'Re-create missing'} role ${spec.name}`,
      });
    }
  }
  const roleChanges = steps.some((s) => s.kind === 'role' && s.action !== 'update');
  const order = desired.roles.map((r) => planned.get(r.key)).filter((x): x is string => !!x);
  // Compare by live hierarchy rank (ties broken the way Discord breaks them), not raw position numbers:
  // other bots' roles often share position 1, which would otherwise look permanently unsorted.
  const rank = new Map(liveRoleOrder(snapshot.roles).map((r, i) => [r.id, i]));
  const ranks = order.map((id) => rank.get(id) ?? Infinity);
  const sorted = ranks.every((p, i) => i === 0 || p > ranks[i - 1]!);
  if (roleChanges || !sorted) {
    steps.push({
      id: 'roles:reorder',
      kind: 'role-positions',
      action: 'reorder',
      key: 'roles',
      description: 'Arrange role hierarchy beneath EPOCH',
    });
  }

  // Role IDs for overwrite comparison (roles about to be created are unknown → forces an update later).
  const ids = resolveRoleIds(snapshot, (k) => planned.get(k));
  // Only roles that appear in permission overwrites matter here: a new notification role (e.g. Bump
  // Reminder) must not force a permission rewrite of every channel.
  const rolesComplete = desired.roles
    .filter((r) => OVERWRITE_ROLE_KEYS.has(r.key))
    .every((r) => planned.has(r.key));

  const diffChannel = (
    live: SnapChannel,
    want: {
      name: string;
      topic?: string;
      rateLimit?: number;
      parentId?: string | null;
      overwrites: ReturnType<typeof computeOverwrites>;
    },
  ) => {
    const changes: string[] = [];
    if (live.name !== want.name) changes.push('name');
    if (want.topic !== undefined && (live.topic ?? '') !== want.topic) changes.push('topic');
    if (want.rateLimit !== undefined && live.rateLimit !== want.rateLimit) changes.push('slowmode');
    if (want.parentId !== undefined && want.parentId !== null && live.parentId !== want.parentId)
      changes.push('category');
    if (!rolesComplete || !overwritesEqual(live.overwrites, want.overwrites)) changes.push('permissions');
    return changes;
  };

  // ── Categories and channels ─────────────────────────────────────────────
  for (const cat of desired.categories) {
    const ckey = categoryKey(cat.key);
    let catId = liveManaged(ckey, (i) => channelsById.get(i)?.kind === 'category');
    const catOverwrites = computeOverwrites(cat.access, 'category', ids);
    if (catId) {
      const changes = diffChannel(channelsById.get(catId)!, { name: cat.name, overwrites: catOverwrites });
      if (changes.length)
        steps.push({
          id: `${ckey}:update`,
          kind: 'category',
          action: 'update',
          key: cat.key,
          description: `Update category ${cat.name}`,
          changes,
        });
      else unchanged++;
    } else {
      const adopt = snapshot.channels.find(
        (c) =>
          c.kind === 'category' &&
          norm(c.name) === norm(cat.name) &&
          !managedIds.has(c.id) &&
          !claimed.has(c.id),
      );
      if (adopt) {
        claimed.add(adopt.id);
        catId = adopt.id;
        steps.push({
          id: `${ckey}:adopt`,
          kind: 'category',
          action: 'adopt',
          key: cat.key,
          adoptId: adopt.id,
          description: `Adopt existing category ${adopt.name}`,
        });
      } else {
        const action = managed.has(ckey) ? 'recreate' : 'create';
        steps.push({
          id: `${ckey}:${action}`,
          kind: 'category',
          action,
          key: cat.key,
          description: `${action === 'create' ? 'Create' : 'Re-create missing'} category ${cat.name}`,
        });
      }
    }

    for (const ch of cat.channels) {
      const key = channelKey(ch.key);
      const overwrites = computeOverwrites(ch.access, ch.kind, ids);
      const want = {
        name: ch.name,
        ...(ch.topic !== undefined && ch.kind !== 'voice' ? { topic: ch.topic } : {}),
        rateLimit: ch.kind === 'voice' ? undefined : ch.rateLimit,
        parentId: catId ?? null,
        overwrites,
      };
      const id = liveManaged(key, (i) => channelsById.has(i));
      if (id) {
        const live = channelsById.get(id)!;
        if (!compatibleKind(live.kind, ch.kind)) {
          warnings.push(
            `#${live.name} is a ${live.kind} channel but the template wants ${ch.kind}; left unchanged (recreating would lose history).`,
          );
        }
        const changes = diffChannel(live, want);
        if (changes.length)
          steps.push({
            id: `${key}:update`,
            kind: 'channel',
            action: 'update',
            key: ch.key,
            description: `Update #${ch.name}`,
            changes,
          });
        else unchanged++;
        continue;
      }
      const candidates = snapshot.channels.filter(
        (c) =>
          c.kind !== 'category' &&
          norm(c.name) === norm(ch.name) &&
          compatibleKind(c.kind, ch.kind) &&
          !managedIds.has(c.id) &&
          !claimed.has(c.id),
      );
      const adopt = candidates.find((c) => catId && c.parentId === catId) ?? candidates[0];
      if (adopt) {
        claimed.add(adopt.id);
        steps.push({
          id: `${key}:adopt`,
          kind: 'channel',
          action: 'adopt',
          key: ch.key,
          adoptId: adopt.id,
          description: `Adopt existing #${adopt.name}`,
        });
      } else {
        const action = managed.has(key) ? 'recreate' : 'create';
        steps.push({
          id: `${key}:${action}`,
          kind: 'channel',
          action,
          key: ch.key,
          description: `${action === 'create' ? 'Create' : 'Re-create missing'} ${ch.kind} channel ${ch.kind === 'voice' ? ch.name : '#' + ch.name}`,
        });
      }
    }
  }

  // ── Messages ─────────────────────────────────────────────────────────────
  for (const msg of desired.messages) {
    const key = messageKey(msg.key);
    const rec = managed.get(key);
    if (rec && input.messageAlive(rec)) {
      if (rec.specHash !== msg.hash) {
        steps.push({
          id: `${key}:republish`,
          kind: 'message',
          action: 'republish',
          key: msg.key,
          description: `Refresh ${msg.key} message`,
        });
      } else unchanged++;
    } else {
      steps.push({
        id: `${key}:publish`,
        kind: 'message',
        action: 'publish',
        key: msg.key,
        description: `Publish ${msg.key} message in #${msg.channelKey}`,
      });
    }
  }

  // ── AutoMod ──────────────────────────────────────────────────────────────
  for (const rule of desired.automod) {
    const key = automodKey(rule.key);
    const id = liveManaged(key, (i) => snapshot.automodRules.some((r) => r.id === i));
    if (id) {
      unchanged++;
      continue;
    }
    const existing = rule.singleton
      ? snapshot.automodRules.find((r) => r.triggerType === Number(rule.triggerType) && !managedIds.has(r.id))
      : snapshot.automodRules.find((r) => r.name === rule.name && !managedIds.has(r.id));
    if (existing) {
      steps.push({
        id: `${key}:adopt`,
        kind: 'automod',
        action: 'adopt',
        key: rule.key,
        adoptId: existing.id,
        description: `Adopt existing AutoMod rule "${existing.name}" (left as configured)`,
      });
    } else {
      steps.push({
        id: `${key}:create`,
        kind: 'automod',
        action: 'create',
        key: rule.key,
        description: `Create AutoMod rule "${rule.name}"`,
      });
    }
  }

  // ── Identity ─────────────────────────────────────────────────────────────
  if (desired.identity) {
    const community = snapshot.features.includes('COMMUNITY');
    const nameDiff = snapshot.name !== desired.identity.name;
    const descDiff = community && (snapshot.description ?? '') !== desired.identity.description;
    if (nameDiff || descDiff) {
      steps.push({
        id: 'identity:set',
        kind: 'identity',
        action: 'set',
        key: 'identity',
        description: `Set server identity${nameDiff ? ` (rename "${snapshot.name}" → "${desired.identity.name}")` : ''}`,
      });
    }
  }

  // ── Orphans (reported, never deleted) ──────────────────────────────────
  const desiredKeys = new Set<string>([
    ...desired.roles.map((r) => roleKey(r.key)),
    ...desired.categories.flatMap((c) => [categoryKey(c.key), ...c.channels.map((ch) => channelKey(ch.key))]),
    ...desired.messages.map((m) => messageKey(m.key)),
    ...desired.automod.map((a) => automodKey(a.key)),
  ]);
  const orphaned = [...managed.values()]
    .filter(
      (m) =>
        !desiredKeys.has(m.key) &&
        m.key !== 'role:epoch' &&
        !m.key.startsWith('moderation:') &&
        // Explore badge roles are created on demand, outside the server template.
        !m.key.startsWith('role:explore-badge:'),
    )
    .map((m) => ({ key: m.key, kind: m.kind, discordId: m.discordId }));

  if (snapshot.botRoleId === null) {
    warnings.push(
      'EPOCH has no integration role; re-invite it with the generated invite URL so permissions apply.',
    );
  }

  return { guildId: snapshot.id, preset: input.preset, mode, steps, blockers, warnings, orphaned, unchanged };
}

export function summarizePlan(p: Plan): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of p.steps) out[`${s.action} ${s.kind}`] = (out[`${s.action} ${s.kind}`] ?? 0) + 1;
  return out;
}
