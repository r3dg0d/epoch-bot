import type { Logger } from 'pino';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { ROLE_BY_KEY } from '../templates/architecture.js';
import { withRetry, isTransient } from '../services/retry.js';
import { computeOverwrites, grantablePermissions } from './permissions.js';
import type { DesiredState } from './desired.js';
import { permsToBits, resolveRoleIds } from './planner.js';
import { automodKey, categoryKey, channelKey, messageKey, roleKey, type ResourceStore } from './store.js';
import type { GuildGateway, GuildSnapshot, MessagePayload, Plan, PlanStep } from './types.js';

export interface MessageContext {
  guildId: string;
  channelId: (key: string) => string | undefined;
  roleId: (key: string) => string | undefined;
}

export interface ExecutorDeps {
  db: Database;
  gateway: GuildGateway;
  store: ResourceStore;
  desired: DesiredState;
  buildMessage: (key: string, ctx: MessageContext) => MessagePayload;
  log: Logger;
  reason: string;
  sleep?: (ms: number) => Promise<void>;
}

export interface ExecutionReport {
  runId: number;
  status: 'completed' | 'failed';
  completed: string[];
  skipped: string[];
  failed?: { step: string; error: string };
  counts: Record<string, number>;
}

export function createRun(db: Database, p: Plan, userId: string): number {
  const t = Date.now();
  return db.run(
    `INSERT INTO provisioning_runs (guild_id, mode, preset, status, plan, started_by, created_at, updated_at)
     VALUES (?, ?, ?, 'planned', ?, ?, ?, ?)`,
    [p.guildId, p.mode, p.preset, JSON.stringify(p), userId, t, t],
  ).lastInsertRowid;
}

export function getRun(db: Database, runId: number) {
  const r = db.get<{
    id: number;
    guild_id: string;
    status: string;
    plan: string;
    completed: string;
    report: string | null;
    started_by: string;
    created_at: number;
    updated_at: number;
    error: string | null;
    mode: string;
    preset: string;
  }>('SELECT * FROM provisioning_runs WHERE id = ?', [runId]);
  if (!r) return undefined;
  return {
    ...r,
    plan: parseJson<Plan>(r.plan, null as unknown as Plan),
    completed: parseJson<string[]>(r.completed, []),
  };
}

export function latestRun(db: Database, guildId: string) {
  const r = db.get<{ id: number }>(
    'SELECT id FROM provisioning_runs WHERE guild_id = ? ORDER BY id DESC LIMIT 1',
    [guildId],
  );
  return r ? getRun(db, r.id) : undefined;
}

/**
 * Execute a plan step by step. Every successful step is persisted immediately, so an interrupted run
 * (crash, restart, Discord outage) can be resumed: re-planning skips work that already exists, and
 * the adopt-by-name rule absorbs a create that succeeded on Discord but was not yet recorded.
 */
export async function execute(plan: Plan, runId: number, deps: ExecutorDeps): Promise<ExecutionReport> {
  const { db, gateway, store, desired, log } = deps;
  const guildId = plan.guildId;
  const completed: string[] = getRun(db, runId)?.completed ?? [];
  const skipped: string[] = [];
  const counts: Record<string, number> = {};
  const done = new Set(completed);
  const setStatus = (status: string, error: string | null = null) =>
    db.run('UPDATE provisioning_runs SET status = ?, error = ?, updated_at = ?, completed = ? WHERE id = ?', [
      status,
      error,
      Date.now(),
      JSON.stringify(completed),
      runId,
    ]);

  setStatus('running');
  let snapshot: GuildSnapshot = await withRetry(() => gateway.snapshot(), retryOpts(deps));
  const lookupRole = (k: string) => store.roleId(guildId, k);
  const ctx: MessageContext = { guildId, channelId: (k) => store.channelId(guildId, k), roleId: lookupRole };

  // Always record EPOCH's own integration role.
  if (snapshot.botRoleId) store.set(guildId, roleKey('epoch'), 'role', snapshot.botRoleId);

  for (const step of plan.steps) {
    if (done.has(step.id)) continue;
    try {
      const outcome = await withRetry(() => runStep(step), retryOpts(deps));
      if (outcome === 'skipped') skipped.push(step.id);
      completed.push(step.id);
      done.add(step.id);
      counts[step.action] = (counts[step.action] ?? 0) + 1;
      db.run('UPDATE provisioning_runs SET completed = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(completed),
        Date.now(),
        runId,
      ]);
    } catch (err) {
      const message = describeError(err);
      log.error({ err, step: step.id, guildId }, 'provisioning step failed');
      setStatus('failed', `${step.id}: ${message}`);
      const report: ExecutionReport = {
        runId,
        status: 'failed',
        completed,
        skipped,
        failed: { step: step.id, error: message },
        counts,
      };
      db.run('UPDATE provisioning_runs SET report = ? WHERE id = ?', [JSON.stringify(report), runId]);
      return report;
    }
  }
  setStatus('completed');
  const report: ExecutionReport = { runId, status: 'completed', completed, skipped, counts };
  db.run('UPDATE provisioning_runs SET report = ? WHERE id = ?', [JSON.stringify(report), runId]);
  return report;

  async function runStep(step: PlanStep): Promise<'ok' | 'skipped'> {
    const reason = `${deps.reason} [${step.id}]`;
    switch (step.kind) {
      case 'role': {
        const spec = ROLE_BY_KEY.get(step.key)!;
        const input = {
          name: spec.name,
          color: spec.color,
          hoist: spec.hoist ?? false,
          mentionable: spec.mentionable ?? false,
          permissions: grantablePermissions(permsToBits(spec.permissions), snapshot.botPermissions).grant,
        };
        if (step.action === 'create' || step.action === 'recreate') {
          const id = await gateway.createRole(input, reason);
          store.set(guildId, roleKey(spec.key), 'role', id);
          return 'ok';
        }
        const id = step.action === 'adopt' ? step.adoptId! : store.roleId(guildId, spec.key)!;
        if (step.action === 'adopt') store.set(guildId, roleKey(spec.key), 'role', id);
        const live = snapshot.roles.find((r) => r.id === id);
        if (live && live.position >= snapshot.botHighestPosition) return 'skipped';
        await gateway.editRole(id, input, reason);
        return 'ok';
      }
      case 'role-positions': {
        snapshot = await gateway.snapshot();
        const order = desired.roles
          .map((r) => store.roleId(guildId, r.key))
          .filter(
            (id): id is string =>
              !!id &&
              (snapshot.roles.find((x) => x.id === id)?.position ?? Infinity) < snapshot.botHighestPosition,
          );
        if (!order.length) return 'skipped';
        let pos = snapshot.botHighestPosition - 1;
        await gateway.setRolePositions(
          order.map((id) => ({ id, position: Math.max(1, pos--) })),
          reason,
        );
        return 'ok';
      }
      case 'category': {
        const cat = desired.categories.find((c) => c.key === step.key)!;
        const ids = resolveRoleIds(snapshot, lookupRole);
        const input = {
          name: cat.name,
          kind: 'category' as const,
          overwrites: computeOverwrites(cat.access, 'category', ids),
        };
        if (step.action === 'create' || step.action === 'recreate') {
          // New categories can be placed above an existing one (UTILITIES above ADMINISTRATION).
          const beforeId = cat.placeBefore ? store.id(guildId, categoryKey(cat.placeBefore)) : undefined;
          const before = beforeId ? snapshot.channels.find((c) => c.id === beforeId) : undefined;
          const placed = before ? { ...input, position: before.position } : input;
          store.set(guildId, categoryKey(cat.key), 'category', await gateway.createChannel(placed, reason));
          return 'ok';
        }
        const id = step.action === 'adopt' ? step.adoptId! : store.id(guildId, categoryKey(cat.key))!;
        if (step.action === 'adopt') store.set(guildId, categoryKey(cat.key), 'category', id);
        await gateway.editChannel(id, input, reason);
        return 'ok';
      }
      case 'channel': {
        const cat = desired.categories.find((c) => c.channels.some((ch) => ch.key === step.key))!;
        const ch = cat.channels.find((c) => c.key === step.key)!;
        const ids = resolveRoleIds(snapshot, lookupRole);
        const parentId = store.id(guildId, categoryKey(cat.key)) ?? null;
        const input = {
          name: ch.name,
          kind: ch.kind,
          parentId,
          ...(ch.topic !== undefined && ch.kind !== 'voice' ? { topic: ch.topic } : {}),
          ...(ch.kind !== 'voice' ? { rateLimit: ch.rateLimit } : {}),
          overwrites: computeOverwrites(ch.access, ch.kind, ids),
        };
        if (step.action === 'create' || step.action === 'recreate') {
          store.set(guildId, channelKey(ch.key), ch.kind, await gateway.createChannel(input, reason));
          return 'ok';
        }
        const id = step.action === 'adopt' ? step.adoptId! : store.channelId(guildId, ch.key)!;
        if (step.action === 'adopt') store.set(guildId, channelKey(ch.key), ch.kind, id);
        await gateway.editChannel(id, input, reason);
        return 'ok';
      }
      case 'message': {
        const msg = desired.messages.find((m) => m.key === step.key)!;
        const channel = store.channelId(guildId, msg.channelKey);
        if (!channel) return 'skipped';
        const payload = deps.buildMessage(msg.key, ctx);
        const rec = store.get(guildId, messageKey(msg.key));
        if (step.action === 'republish' && rec) {
          const [chId, msgId] = rec.discordId.split('/') as [string, string];
          await gateway.editMessage(chId, msgId, payload);
          store.set(guildId, messageKey(msg.key), 'message', rec.discordId, msg.hash);
          return 'ok';
        }
        const id = await gateway.sendMessage(channel, payload);
        store.set(guildId, messageKey(msg.key), 'message', `${channel}/${id}`, msg.hash);
        return 'ok';
      }
      case 'automod': {
        const rule = desired.automod.find((r) => r.key === step.key)!;
        if (step.action === 'adopt') {
          store.set(guildId, automodKey(rule.key), 'automod', step.adoptId!);
          return 'ok';
        }
        const alert = store.channelId(guildId, 'security-alerts');
        const exempt = ['founder', 'administrator', 'moderator']
          .map(lookupRole)
          .filter((x): x is string => !!x);
        const id = await gateway.createAutoModRule(
          {
            name: rule.name,
            triggerType: rule.triggerType,
            triggerMetadata: rule.triggerMetadata,
            blockMessage: rule.blockMessage,
            exemptRoles: exempt,
            ...(alert ? { alertChannelId: alert } : {}),
          },
          reason,
        );
        store.set(guildId, automodKey(rule.key), 'automod', id);
        return 'ok';
      }
      case 'identity': {
        if (!desired.identity) return 'skipped';
        const community = snapshot.features.includes('COMMUNITY');
        await gateway.setIdentity(
          desired.identity.name,
          community ? desired.identity.description : null,
          reason,
        );
        return 'ok';
      }
    }
  }
}

function retryOpts(deps: ExecutorDeps) {
  return {
    attempts: 4,
    retryable: isTransient,
    onRetry: (err: unknown, attempt: number, delay: number) =>
      deps.log.warn(
        { attempt, delay: Math.round(delay), err: describeError(err) },
        'retrying provisioning call',
      ),
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  };
}

export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' || typeof code === 'number'
      ? `${err.message} (code ${code})`
      : err.message;
  }
  return String(err);
}
