/**
 * Emoji installation planning and execution against an abstract gateway (Discord guild, the bot
 * application, or an in-memory fake in tests).
 *
 * Safety rules:
 *  - EPOCH never deletes, renames or replaces an emoji it did not create (registry + creator check).
 *  - A name already used by an unrelated emoji is a *conflict*: skipped and reported, never overwritten.
 *  - Re-running is idempotent: installed, up-to-date emojis produce no steps.
 *  - A `pending` registry row is written before each upload, so a crash between Discord's create and
 *    the database write is recovered by adopting the EPOCH-created emoji of that name.
 *  - Capacity is planned up front and enforced again from Discord's "maximum emojis" errors.
 */
import type { EmojiDef } from './catalog/index.js';
import type { EmojiAssets } from './generator.js';
import { capacity, presetMembers, type CapacityReport, type PresetName, type Slots } from './presets.js';
import type { EmojiRegistry, RegistryRow } from './registry.js';

export interface RemoteEmoji {
  id: string;
  name: string;
  animated: boolean;
  /** Creator user ID when Discord reports it (requires an expressions permission), else null. */
  creatorId: string | null;
  /** Integration-managed emojis (e.g. Twitch) cannot be edited by bots. */
  managed: boolean;
}

export interface EmojiGateway {
  /** Registry scope: guild ID or 'app'. */
  readonly scope: string;
  readonly botUserId: string;
  list(): Promise<RemoteEmoji[]>;
  slots(): Promise<Slots>;
  /** Whether EPOCH may create emojis (and manage its own). */
  canCreate(): Promise<boolean>;
  create(name: string, image: Buffer, reason: string): Promise<RemoteEmoji>;
  rename(id: string, name: string, reason: string): Promise<void>;
  delete(id: string, reason: string): Promise<void>;
}

export type StepKind = 'create' | 'recreate' | 'replace' | 'rename' | 'adopt' | 'remove';

export interface Step {
  kind: StepKind;
  name: string;
  animated: boolean;
  /** Existing Discord emoji involved (replace/rename/adopt/remove). */
  emojiId?: string;
  detail: string;
}

export interface Skip {
  name: string;
  reason: 'installed' | 'conflict' | 'capacity' | 'managed' | 'unknown';
  detail: string;
}

export interface EmojiPlan {
  scope: string;
  preset: PresetName | null;
  capacity: CapacityReport;
  steps: Step[];
  skipped: Skip[];
  /** Installed and current (no action). */
  upToDate: string[];
  blockers: string[];
}

export interface PlanOptions {
  preset?: PresetName;
  /** Explicit names (install/remove a selection). */
  names?: string[];
  /** Replace EPOCH-owned emojis whose artwork changed since upload. */
  replaceOutdated?: boolean;
  mode: 'install' | 'repair' | 'remove';
}

/** Is this remote emoji one EPOCH created? (Registry is authoritative; the creator field confirms.) */
function ownedBy(remote: RemoteEmoji, row: RegistryRow | undefined, botUserId: string): boolean {
  if (row?.emoji_id === remote.id) return true;
  return remote.creatorId === botUserId;
}

export async function planEmojis(
  gw: EmojiGateway,
  registry: EmojiRegistry,
  assets: EmojiAssets,
  defs: EmojiDef[],
  opts: PlanOptions,
): Promise<EmojiPlan> {
  const remote = await gw.list();
  const slots = await gw.slots();
  const cap = capacity(slots, remote);
  const blockers: string[] = [];
  if (!(await gw.canCreate()))
    blockers.push(
      'EPOCH lacks the **Create Expressions** permission (CREATE_GUILD_EXPRESSIONS), required to upload emojis and to edit or delete the ones it created.',
    );
  const rows = new Map(registry.all(gw.scope).map((r) => [r.name, r]));
  const byId = new Map(remote.map((r) => [r.id, r]));
  const byName = new Map<string, RemoteEmoji[]>();
  for (const r of remote) byName.set(r.name, [...(byName.get(r.name) ?? []), r]);
  const defByName = new Map(defs.map((d) => [d.name, d]));

  const plan: EmojiPlan = {
    scope: gw.scope,
    preset: opts.preset ?? null,
    capacity: cap,
    steps: [],
    skipped: [],
    upToDate: [],
    blockers,
  };

  if (opts.mode === 'remove') {
    for (const name of opts.names ?? [...rows.keys()]) {
      const row = rows.get(name);
      const live = row?.emoji_id ? byId.get(row.emoji_id) : undefined;
      if (!row || row.status !== 'installed' || !live) {
        plan.skipped.push({ name, reason: 'unknown', detail: 'not installed by EPOCH' });
        continue;
      }
      plan.steps.push({
        kind: 'remove',
        name,
        animated: live.animated,
        emojiId: live.id,
        detail: 'delete EPOCH-installed emoji',
      });
    }
    return plan;
  }

  // Candidate list: a preset (ranked), explicit names, or (repair) everything EPOCH has installed.
  let candidates: EmojiDef[];
  if (opts.names?.length) {
    candidates = [];
    for (const n of opts.names) {
      const d = defByName.get(n);
      if (d) candidates.push(d);
      else plan.skipped.push({ name: n, reason: 'unknown', detail: 'not part of the collection' });
    }
  } else if (opts.preset) {
    const m = presetMembers(opts.preset);
    candidates = [...m.static, ...m.animated].filter((d) => defByName.has(d.name));
  } else {
    candidates = defs.filter((d) => rows.has(d.name) && rows.get(d.name)!.status !== 'removed');
  }

  const free = { ...cap.free };
  for (const def of candidates) {
    const entry = assets.entry(def.name);
    if (!entry) {
      plan.skipped.push({ name: def.name, reason: 'unknown', detail: 'asset missing from manifest' });
      continue;
    }
    const row = rows.get(def.name);
    const live = row?.emoji_id ? byId.get(row.emoji_id) : undefined;
    const sameName = (byName.get(def.name) ?? []).filter((r) => r.id !== live?.id);
    const kind = def.animated ? 'animated' : 'static';

    if (live && row?.status === 'installed') {
      if (live.name !== def.name) {
        plan.steps.push({
          kind: 'rename',
          name: def.name,
          animated: def.animated,
          emojiId: live.id,
          detail: `renamed on Discord to :${live.name}: — restore name`,
        });
        continue;
      }
      if (row.asset_hash !== entry.hash && row.asset_hash !== 'adopted' && opts.replaceOutdated) {
        plan.steps.push({
          kind: 'replace',
          name: def.name,
          animated: def.animated,
          emojiId: live.id,
          detail: 'artwork updated since upload — delete and re-upload',
        });
        continue;
      }
      plan.upToDate.push(def.name);
      continue;
    }

    // Not live under EPOCH's record. Is there an emoji with this name already?
    const mine = sameName.find((r) => ownedBy(r, row, gw.botUserId));
    if (mine) {
      plan.steps.push({
        kind: 'adopt',
        name: def.name,
        animated: mine.animated,
        emojiId: mine.id,
        detail: 'EPOCH-created emoji re-linked (no upload)',
      });
      continue;
    }
    if (sameName.length) {
      plan.skipped.push({
        name: def.name,
        reason: sameName.some((r) => r.managed) ? 'managed' : 'conflict',
        detail: `the name :${def.name}: is used by an emoji EPOCH did not create — left untouched`,
      });
      continue;
    }
    if (free[kind] <= 0) {
      plan.skipped.push({ name: def.name, reason: 'capacity', detail: `no free ${kind} emoji slots` });
      continue;
    }
    free[kind]--;
    plan.steps.push({
      kind:
        row && (row.status === 'missing' || row.status === 'installed' || row.status === 'pending')
          ? 'recreate'
          : 'create',
      name: def.name,
      animated: def.animated,
      detail:
        row?.status === 'missing' || (row?.status === 'installed' && !live)
          ? 'was deleted on Discord — upload again'
          : row?.status === 'pending'
            ? 'resume interrupted upload'
            : 'upload',
    });
  }
  return plan;
}

export interface ExecutionReport {
  runId: number;
  status: 'completed' | 'partial' | 'failed';
  done: Array<{ step: Step; emojiId?: string }>;
  failed: Array<{ step: Step; error: string }>;
  /** Steps not attempted because an earlier failure made them pointless (e.g. server full). */
  notAttempted: Step[];
}

/** Discord JSON error codes that mean "no more slots". */
const CAPACITY_CODES = new Set([30008, 30018]);
const PERMISSION_CODES = new Set([50013, 50001]);

function errCode(err: unknown): number | undefined {
  const c = (err as { code?: unknown })?.code;
  return typeof c === 'number' ? c : undefined;
}

function transient(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  if (typeof status === 'number') return status >= 500;
  const code = (err as { code?: unknown })?.code;
  return typeof code === 'string' && /^(ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|UND_ERR)/.test(code);
}

export interface ExecuteOptions {
  actorId: string | null;
  action: string;
  reason: string;
  onProgress?: (done: number, total: number, last: Step) => void | Promise<void>;
  /** Retry budget for transient errors per step. */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

export async function executeEmojiPlan(
  gw: EmojiGateway,
  registry: EmojiRegistry,
  assets: EmojiAssets,
  plan: EmojiPlan,
  opts: ExecuteOptions,
): Promise<ExecutionReport> {
  const runId = registry.startRun(gw.scope, opts.actorId, opts.action, plan.preset, plan.steps.length);
  const report: ExecutionReport = { runId, status: 'completed', done: [], failed: [], notAttempted: [] };
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const full = { static: false, animated: false };
  let fatal = false;

  for (const step of plan.steps) {
    const kind = step.animated ? 'animated' : 'static';
    if (
      fatal ||
      ((step.kind === 'create' || step.kind === 'recreate' || step.kind === 'replace') && full[kind])
    ) {
      report.notAttempted.push(step);
      continue;
    }
    const entry = assets.entry(step.name);
    let attempt = 0;
    let oldDeleted = false;
    for (;;) {
      try {
        let emojiId = step.emojiId;
        if (step.kind === 'replace' && !oldDeleted) {
          // Only EPOCH-owned emojis are ever planned for replacement (see planEmojis).
          await gw.delete(step.emojiId!, `${opts.reason} (replacing updated artwork)`);
          oldDeleted = true;
          registry.markStatus(gw.scope, step.name, 'missing');
        }
        switch (step.kind) {
          case 'adopt':
            registry.markInstalled(
              gw.scope,
              step.name,
              step.emojiId!,
              'adopted',
              step.animated,
              opts.actorId,
            );
            break;
          case 'rename':
            await gw.rename(step.emojiId!, step.name, opts.reason);
            break;
          case 'remove':
            await gw.delete(step.emojiId!, opts.reason);
            registry.markStatus(gw.scope, step.name, 'removed');
            break;
          case 'replace':
          case 'create':
          case 'recreate': {
            if (!entry) throw new Error('asset missing');
            registry.markPending(gw.scope, step.name, entry.hash, entry.animated, opts.actorId);
            const created = await gw.create(step.name, assets.data(step.name), opts.reason);
            emojiId = created.id;
            registry.markInstalled(gw.scope, step.name, created.id, entry.hash, entry.animated, opts.actorId);
            break;
          }
        }
        report.done.push({ step, ...(emojiId ? { emojiId } : {}) });
        registry.progressRun(runId, report.done.length, report.failed.length);
        await opts.onProgress?.(report.done.length + report.failed.length, plan.steps.length, step);
        break;
      } catch (err) {
        const code = errCode(err);
        const uploading = step.kind === 'create' || step.kind === 'recreate' || step.kind === 'replace';
        if (uploading && transient(err)) {
          // Ambiguous failure: Discord may have accepted the upload before the connection dropped.
          // Never retry blindly (that would duplicate the emoji) — look for it first.
          const landed = await gw
            .list()
            .then((all) => all.find((r) => r.name === step.name && r.creatorId === gw.botUserId))
            .catch(() => undefined);
          if (landed && entry) {
            registry.markInstalled(gw.scope, step.name, landed.id, entry.hash, entry.animated, opts.actorId);
            report.done.push({ step, emojiId: landed.id });
            registry.progressRun(runId, report.done.length, report.failed.length);
            await opts.onProgress?.(report.done.length + report.failed.length, plan.steps.length, step);
            break;
          }
        }
        if (transient(err) && attempt < (opts.retries ?? 3)) {
          attempt++;
          await sleep(Math.min(30_000, 1000 * 2 ** attempt + Math.random() * 500));
          continue;
        }
        const msg = (err as Error)?.message ?? String(err);
        report.failed.push({ step, error: msg });
        if (code !== undefined && CAPACITY_CODES.has(code)) full[kind] = true;
        if (code !== undefined && PERMISSION_CODES.has(code)) fatal = true;
        registry.progressRun(runId, report.done.length, report.failed.length);
        await opts.onProgress?.(report.done.length + report.failed.length, plan.steps.length, step);
        break;
      }
    }
  }
  report.status =
    report.failed.length || report.notAttempted.length
      ? report.done.length
        ? 'partial'
        : 'failed'
      : 'completed';
  if (!plan.steps.length) report.status = 'completed';
  registry.finishRun(runId, report.status, report.done.length, report.failed.length, {
    done: report.done.map((d) => `${d.step.kind}:${d.step.name}`),
    failed: report.failed.map((f) => `${f.step.kind}:${f.step.name}: ${f.error}`),
    notAttempted: report.notAttempted.map((s) => s.name),
  });
  return report;
}

/**
 * Reconcile the registry with live state without changing Discord: mark deleted emojis missing,
 * and recover interrupted uploads (a `pending` row whose EPOCH-created emoji now exists).
 */
export async function reconcile(
  gw: EmojiGateway,
  registry: EmojiRegistry,
): Promise<{ missing: string[]; recovered: string[] }> {
  const remote = await gw.list();
  const byId = new Map(remote.map((r) => [r.id, r]));
  const missing: string[] = [];
  const recovered: string[] = [];
  for (const row of registry.all(gw.scope)) {
    if (row.status === 'installed' && row.emoji_id && !byId.has(row.emoji_id)) {
      registry.markStatus(gw.scope, row.name, 'missing');
      missing.push(row.name);
    } else if (row.status === 'pending') {
      const mine = remote.find((r) => r.name === row.name && r.creatorId === gw.botUserId);
      if (mine) {
        registry.markInstalled(gw.scope, row.name, mine.id, row.asset_hash, mine.animated, row.installed_by);
        recovered.push(row.name);
      }
    }
  }
  return { missing, recovered };
}
