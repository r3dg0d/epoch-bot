/**
 * Sticker & soundboard deployment: plan → (administrator confirmation) → execute → verify → report.
 *
 * Safety properties
 *  - EPOCH only ever modifies or deletes assets recorded in its own registry (or, when adopting, assets
 *    whose creator is the bot itself). Assets made by anyone else are never touched — a name clash is
 *    reported as a conflict and skipped.
 *  - Capacity is respected: the plan installs the highest-priority assets that fit; the rest are
 *    "deferred" and stay in the repository. Discord's "maximum reached" error stops the run cleanly.
 *  - Idempotent: assets already installed with the same file hash are skipped, so repeated runs never
 *    create duplicates. A 'pending' marker is written before each upload so a crash mid-upload is
 *    recovered by `sync` (which adopts the bot-created asset by name) instead of uploading twice.
 *  - Transient failures (5xx, network) retry with backoff; rate limits are handled by discord.js REST.
 */
import { readFileSync } from 'node:fs';
import type { Database } from '../database/db.js';
import type { ExpressionAsset, ExpressionCatalog, ExpressionKind, ExpressionPreset } from './catalog.js';

export interface RemoteExpression {
  id: string;
  name: string;
  /** User who created it (null when Discord does not say). */
  creatorId: string | null;
}

export interface EmojiChoice {
  /** Custom emoji in this guild (soundboard only), resolved from EPOCH's emoji registry. */
  id?: string;
  /** Unicode emoji (sound) or Discord emoji name (sticker tag). */
  name?: string;
}

export interface ExpressionGateway {
  readonly kind: ExpressionKind;
  readonly guildId: string;
  readonly botUserId: string;
  list(): Promise<RemoteExpression[]>;
  capacity(): Promise<number>;
  canCreate(): Promise<boolean>;
  create(asset: ExpressionAsset, data: Buffer, emoji: EmojiChoice, reason: string): Promise<RemoteExpression>;
  delete(id: string, reason: string): Promise<void>;
}

export interface RegistryRow {
  guild_id: string;
  kind: ExpressionKind;
  slug: string;
  name: string;
  discord_id: string | null;
  asset_hash: string;
  emoji_id: string | null;
  emoji_name: string | null;
  status: 'pending' | 'installed' | 'missing' | 'removed';
  installed_by: string | null;
  installed_at: number | null;
  updated_at: number;
}

export class ExpressionRegistry {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  rows(guildId: string, kind: ExpressionKind): RegistryRow[] {
    return this.db.all<RegistryRow>(
      'SELECT * FROM expression_registry WHERE guild_id = ? AND kind = ? ORDER BY slug',
      [guildId, kind],
    );
  }

  installed(guildId: string, kind: ExpressionKind): Map<string, RegistryRow> {
    return new Map(
      this.rows(guildId, kind)
        .filter((r) => r.status === 'installed')
        .map((r) => [r.slug, r]),
    );
  }

  get(guildId: string, kind: ExpressionKind, slug: string): RegistryRow | undefined {
    return this.db.get<RegistryRow>(
      'SELECT * FROM expression_registry WHERE guild_id = ? AND kind = ? AND slug = ?',
      [guildId, kind, slug],
    );
  }

  /** Discord ID of an installed asset (used by /initialize to attach stickers). */
  discordId(guildId: string, kind: ExpressionKind, slug: string): string | null {
    const r = this.get(guildId, kind, slug);
    return r?.status === 'installed' ? r.discord_id : null;
  }

  mark(
    guildId: string,
    kind: ExpressionKind,
    slug: string,
    fields: Partial<Omit<RegistryRow, 'guild_id' | 'kind' | 'slug'>> & {
      name: string;
      asset_hash: string;
      status: RegistryRow['status'];
    },
  ): void {
    const now = this.clock();
    this.db.run(
      `INSERT INTO expression_registry (guild_id, kind, slug, name, discord_id, asset_hash, emoji_id, emoji_name, status, installed_by, installed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, kind, slug) DO UPDATE SET name = excluded.name, discord_id = COALESCE(excluded.discord_id, expression_registry.discord_id),
         asset_hash = excluded.asset_hash, emoji_id = excluded.emoji_id, emoji_name = excluded.emoji_name, status = excluded.status,
         installed_by = COALESCE(excluded.installed_by, expression_registry.installed_by),
         installed_at = COALESCE(excluded.installed_at, expression_registry.installed_at), updated_at = excluded.updated_at`,
      [
        guildId,
        kind,
        slug,
        fields.name,
        fields.discord_id ?? null,
        fields.asset_hash,
        fields.emoji_id ?? null,
        fields.emoji_name ?? null,
        fields.status,
        fields.installed_by ?? null,
        fields.installed_at ?? null,
        now,
      ],
    );
  }

  setStatus(
    guildId: string,
    kind: ExpressionKind,
    slug: string,
    status: RegistryRow['status'],
    discordId?: string | null,
  ): void {
    this.db.run(
      `UPDATE expression_registry SET status = ?, discord_id = ${discordId === undefined ? 'discord_id' : '?'}, updated_at = ? WHERE guild_id = ? AND kind = ? AND slug = ?`,
      discordId === undefined
        ? [status, this.clock(), guildId, kind, slug]
        : [status, discordId, this.clock(), guildId, kind, slug],
    );
  }

  startRun(
    guildId: string,
    kind: ExpressionKind,
    actorId: string | null,
    action: string,
    preset: string | null,
    planned: number,
  ): number {
    const now = this.clock();
    return Number(
      this.db.run(
        "INSERT INTO expression_runs (guild_id, kind, actor_id, action, preset, status, planned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)",
        [guildId, kind, actorId, action, preset, planned, now, now],
      ).lastInsertRowid,
    );
  }

  finishRun(id: number, r: DeployReport): void {
    this.db.run(
      'UPDATE expression_runs SET status = ?, completed = ?, failed = ?, deferred = ?, report = ?, updated_at = ? WHERE id = ?',
      [
        r.status,
        r.done.length,
        r.failed.length,
        r.deferred.length,
        JSON.stringify({
          done: r.done,
          failed: r.failed,
          deferred: r.deferred,
          skipped: r.skipped,
          verified: r.verified,
        }),
        this.clock(),
        id,
      ],
    );
  }

  /** Live progress while a run is going (so status commands are accurate mid-run). */
  progressRun(id: number, completed: number, failed: number, deferred: number): void {
    this.db.run(
      "UPDATE expression_runs SET completed = ?, failed = ?, deferred = ?, updated_at = ? WHERE id = ? AND status = 'running'",
      [completed, failed, deferred, this.clock(), id],
    );
  }

  lastRun(guildId: string, kind: ExpressionKind) {
    return this.db.get<{
      id: number;
      action: string;
      status: string;
      planned: number;
      completed: number;
      failed: number;
      deferred: number;
      created_at: number;
    }>(
      'SELECT id, action, status, planned, completed, failed, deferred, created_at FROM expression_runs WHERE guild_id = ? AND kind = ? ORDER BY id DESC LIMIT 1',
      [guildId, kind],
    );
  }
}

// ── Planning ─────────────────────────────────────────────────────────────────────

export type StepAction = 'create' | 'replace' | 'remove';

export interface PlanStep {
  action: StepAction;
  asset: ExpressionAsset;
  /** For replace/remove: the Discord ID being replaced or removed (always EPOCH-owned). */
  existingId?: string;
  reason: string;
}

export interface ExpressionPlan {
  kind: ExpressionKind;
  guildId: string;
  capacity: number;
  used: number;
  free: number;
  steps: PlanStep[];
  /** Wanted but over capacity — kept in the repository for later. */
  deferred: ExpressionAsset[];
  /** Already installed and up to date. */
  upToDate: ExpressionAsset[];
  /** Name already used by an asset EPOCH does not own — never touched. */
  conflicts: Array<{ asset: ExpressionAsset; remote: RemoteExpression }>;
  blockers: string[];
}

export interface PlanOptions {
  mode: 'install' | 'repair' | 'remove';
  preset?: ExpressionPreset;
  slugs?: string[];
  /** Replace EPOCH-installed assets whose generated file changed. */
  replaceOutdated?: boolean;
}

export async function planExpressions(
  gw: ExpressionGateway,
  registry: ExpressionRegistry,
  catalog: ExpressionCatalog,
  o: PlanOptions,
): Promise<ExpressionPlan> {
  const [remote, capacity, canCreate] = await Promise.all([gw.list(), gw.capacity(), gw.canCreate()]);
  const byId = new Map(remote.map((r) => [r.id, r]));
  const byName = new Map(remote.map((r) => [r.name.toLowerCase(), r]));
  const mine = registry.installed(gw.guildId, gw.kind);
  const plan: ExpressionPlan = {
    kind: gw.kind,
    guildId: gw.guildId,
    capacity,
    used: remote.length,
    free: Math.max(0, capacity - remote.length),
    steps: [],
    deferred: [],
    upToDate: [],
    conflicts: [],
    blockers: [],
  };
  if (!canCreate) plan.blockers.push('EPOCH lacks the Create Expressions permission in this server.');

  const wanted: ExpressionAsset[] = o.slugs?.length
    ? o.slugs.map((s) => catalog.find(gw.kind, s)).filter((a): a is ExpressionAsset => !!a)
    : catalog.preset(gw.kind, o.preset ?? 'essential');

  if (o.mode === 'remove') {
    for (const a of wanted) {
      const row = mine.get(a.slug);
      if (row?.discord_id && byId.has(row.discord_id))
        plan.steps.push({
          action: 'remove',
          asset: a,
          existingId: row.discord_id,
          reason: 'installed by EPOCH',
        });
    }
    return plan;
  }

  let free = plan.free;
  for (const a of wanted) {
    const row = mine.get(a.slug);
    const live = row?.discord_id ? byId.get(row.discord_id) : undefined;
    if (live) {
      if (
        row!.asset_hash === a.sha256 ||
        row!.asset_hash === 'adopted' ||
        !(o.replaceOutdated || o.mode === 'repair')
      )
        plan.upToDate.push(a);
      else
        plan.steps.push({
          action: 'replace',
          asset: a,
          existingId: live.id,
          reason: 'generated file changed',
        });
      continue;
    }
    const clash = byName.get(a.name.toLowerCase());
    if (clash) {
      if (clash.creatorId && clash.creatorId === gw.botUserId) {
        plan.upToDate.push(a); // created by EPOCH earlier (e.g. interrupted run) — adopted by sync
      } else plan.conflicts.push({ asset: a, remote: clash });
      continue;
    }
    if (free > 0) {
      plan.steps.push({ action: 'create', asset: a, reason: row ? `re-install (${row.status})` : 'new' });
      free--;
    } else plan.deferred.push(a);
  }
  return plan;
}

// ── Execution ────────────────────────────────────────────────────────────────────

export interface DeployReport {
  runId: number;
  status: 'completed' | 'partial' | 'failed';
  done: Array<{ slug: string; name: string; action: StepAction; id?: string }>;
  failed: Array<{ slug: string; name: string; error: string }>;
  deferred: Array<{ slug: string; name: string }>;
  skipped: Array<{ slug: string; name: string; reason: string }>;
  /** Post-run verification: every created asset present on Discord. */
  verified: boolean;
}

export interface ExecuteOptions {
  actorId: string | null;
  action: string;
  preset?: string | null;
  reason: string;
  resolveEmoji: (asset: ExpressionAsset) => EmojiChoice;
  onProgress?: (done: number, total: number) => Promise<void> | void;
  read?: (path: string) => Buffer;
  sleep?: (ms: number) => Promise<void>;
}

const isCapacityError = (e: unknown) => {
  const err = e as { code?: number; message?: string };
  return (
    err.code === 30039 ||
    err.code === 30045 ||
    /maximum number of (stickers|soundboard)/i.test(err.message ?? '')
  );
};
const isTransient = (e: unknown) => {
  const err = e as { status?: number; code?: string | number };
  return (
    (typeof err.status === 'number' && err.status >= 500) ||
    ['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'EAI_AGAIN'].includes(String(err.code))
  );
};

export async function executeExpressionPlan(
  gw: ExpressionGateway,
  registry: ExpressionRegistry,
  plan: ExpressionPlan,
  o: ExecuteOptions,
): Promise<DeployReport> {
  const read = o.read ?? ((p: string) => readFileSync(p));
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const runId = registry.startRun(
    gw.guildId,
    gw.kind,
    o.actorId,
    o.action,
    o.preset ?? null,
    plan.steps.length,
  );
  const report: DeployReport = {
    runId,
    status: 'completed',
    done: [],
    failed: [],
    deferred: plan.deferred.map((a) => ({ slug: a.slug, name: a.name })),
    skipped: plan.conflicts.map((c) => ({
      slug: c.asset.slug,
      name: c.asset.name,
      reason: 'name used by an asset EPOCH does not own',
    })),
    verified: true,
  };
  let capacityHit = false;
  let n = 0;
  for (const step of plan.steps) {
    n++;
    const a = step.asset;
    if (capacityHit && step.action !== 'remove') {
      report.deferred.push({ slug: a.slug, name: a.name });
      continue;
    }
    try {
      if (step.action === 'remove') {
        await gw.delete(step.existingId!, o.reason);
        registry.setStatus(gw.guildId, gw.kind, a.slug, 'removed', null);
        report.done.push({ slug: a.slug, name: a.name, action: 'remove' });
      } else {
        const data = read(a.path);
        if (data.length !== a.bytes)
          throw new Error('asset file does not match the manifest (regenerate assets)');
        if (step.action === 'replace') {
          await gw.delete(step.existingId!, o.reason);
          registry.setStatus(gw.guildId, gw.kind, a.slug, 'removed', null);
        }
        const emoji = o.resolveEmoji(a);
        registry.mark(gw.guildId, gw.kind, a.slug, {
          name: a.name,
          asset_hash: a.sha256,
          status: 'pending',
          emoji_id: emoji.id ?? null,
          emoji_name: emoji.name ?? null,
        });
        let created: RemoteExpression | null = null;
        for (let attempt = 0; ; attempt++) {
          try {
            created = await gw.create(a, data, emoji, o.reason);
            break;
          } catch (e) {
            if (isTransient(e) && attempt < 2) {
              await sleep(2000 * 2 ** attempt);
              continue;
            }
            throw e;
          }
        }
        registry.mark(gw.guildId, gw.kind, a.slug, {
          name: a.name,
          asset_hash: a.sha256,
          status: 'installed',
          discord_id: created.id,
          emoji_id: emoji.id ?? null,
          emoji_name: emoji.name ?? null,
          installed_by: o.actorId,
          installed_at: Date.now(),
        });
        report.done.push({ slug: a.slug, name: a.name, action: step.action, id: created.id });
      }
    } catch (e) {
      if (step.action !== 'remove') registry.setStatus(gw.guildId, gw.kind, a.slug, 'missing');
      if (isCapacityError(e)) {
        capacityHit = true;
        report.deferred.push({ slug: a.slug, name: a.name });
      } else
        report.failed.push({
          slug: a.slug,
          name: a.name,
          error: ((e as Error).message ?? String(e)).slice(0, 200),
        });
    }
    registry.progressRun(runId, report.done.length, report.failed.length, report.deferred.length);
    await o.onProgress?.(n, plan.steps.length);
  }
  // Verify against live state.
  try {
    const live = new Set((await gw.list()).map((r) => r.id));
    for (const d of report.done)
      if (d.action !== 'remove' && d.id && !live.has(d.id)) {
        report.verified = false;
        report.failed.push({ slug: d.slug, name: d.name, error: 'not present on Discord after upload' });
      }
  } catch {
    report.verified = false;
  }
  report.status = report.failed.length ? (report.done.length ? 'partial' : 'failed') : 'completed';
  registry.finishRun(runId, report);
  return report;
}

/**
 * Reconcile the registry with Discord: mark deleted assets missing, recover interrupted uploads
 * ('pending') and adopt EPOCH-created assets by name. Never modifies anything on Discord.
 */
export async function reconcileExpressions(
  gw: ExpressionGateway,
  registry: ExpressionRegistry,
  catalog: ExpressionCatalog,
) {
  const remote = await gw.list();
  const byId = new Map(remote.map((r) => [r.id, r]));
  const byName = new Map(remote.map((r) => [r.name.toLowerCase(), r]));
  const out = { missing: [] as string[], adopted: [] as string[], recovered: [] as string[] };
  for (const row of registry.rows(gw.guildId, gw.kind)) {
    if (row.status === 'installed' && row.discord_id && !byId.has(row.discord_id)) {
      registry.setStatus(gw.guildId, gw.kind, row.slug, 'missing');
      out.missing.push(row.slug);
    }
    if (row.status === 'pending') {
      const r = byName.get(row.name.toLowerCase());
      if (r && r.creatorId === gw.botUserId) {
        registry.mark(gw.guildId, gw.kind, row.slug, {
          name: row.name,
          asset_hash: row.asset_hash,
          status: 'installed',
          discord_id: r.id,
        });
        out.recovered.push(row.slug);
      } else registry.setStatus(gw.guildId, gw.kind, row.slug, 'missing');
    }
  }
  const mine = registry.installed(gw.guildId, gw.kind);
  for (const a of catalog.of(gw.kind)) {
    if (mine.has(a.slug)) continue;
    const r = byName.get(a.name.toLowerCase());
    if (r && r.creatorId === gw.botUserId) {
      registry.mark(gw.guildId, gw.kind, a.slug, {
        name: a.name,
        asset_hash: 'adopted',
        status: 'installed',
        discord_id: r.id,
      });
      out.adopted.push(a.slug);
    }
  }
  return out;
}
