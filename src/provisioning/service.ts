import type { Logger } from 'pino';
import type { AppConfig } from '../configuration/schema.js';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { Database } from '../database/db.js';
import { DEFAULT_RULES } from '../templates/content.js';
import { buildDesiredState, type DesiredState } from './desired.js';
import { createRun, execute, type ExecutionReport, type MessageContext } from './executor.js';
import { plan as makePlan } from './planner.js';
import { loadPresetFile, resolveArchitecture } from './presets.js';
import { ResourceStore } from './store.js';
import type { GuildGateway, MessagePayload, Plan } from './types.js';

export interface PlanOptions {
  mode: Plan['mode'];
  applyIdentity?: boolean;
  /** Restrict the plan to steps for these resource keys (scoped setups such as `/setup utilities`). */
  scope?: ReadonlySet<string>;
}

/** High-level `/setup` orchestration shared by the slash commands and the test-suite. */
export class ProvisioningService {
  readonly store: ResourceStore;

  constructor(
    private readonly db: Database,
    private readonly cfg: AppConfig,
    private readonly settings: GuildSettingsStore,
    private readonly log: Logger,
    private readonly buildMessage: (key: string, ctx: MessageContext) => MessagePayload,
  ) {
    this.store = new ResourceStore(db);
  }

  async prepare(gateway: GuildGateway, opts: PlanOptions): Promise<{ plan: Plan; desired: DesiredState }> {
    const snapshot = await gateway.snapshot();
    const settings = this.settings.get(snapshot.id);
    const presetName = this.settings.preset(snapshot.id);
    const architecture = resolveArchitecture(loadPresetFile(presetName), settings.extras);
    const optionalFeatures = new Set<string>();
    if (settings.community.promotion.milestoneRoles) optionalFeatures.add('contribution-roles');
    if (architecture.some((category) => category.key === 'radar')) optionalFeatures.add('radar');
    const desired = buildDesiredState(architecture, this.cfg, snapshot.features, {
      applyIdentity: opts.applyIdentity ?? false,
      rulesText: settings.rules ?? DEFAULT_RULES,
      optionalFeatures,
    });
    const managed = this.store.all(snapshot.id);
    const alive = new Set<string>();
    for (const rec of managed.values()) {
      if (rec.kind !== 'message') continue;
      const [ch, msg] = rec.discordId.split('/');
      if (ch && msg && (await gateway.messageExists(ch, msg).catch(() => false))) alive.add(rec.key);
    }
    const plan = makePlan({
      snapshot,
      managed,
      desired,
      mode: opts.mode,
      preset: presetName,
      messageAlive: (r) => alive.has(r.key),
    });
    if (opts.scope) {
      const scope = opts.scope;
      const rolesTouched = plan.steps.some((s) => s.kind === 'role' && scope.has(s.key));
      plan.steps = plan.steps.filter(
        (s) => scope.has(s.key) || (s.kind === 'role-positions' && rolesTouched),
      );
      plan.orphaned = [];
    }
    return { plan, desired };
  }

  async apply(
    gateway: GuildGateway,
    plan: Plan,
    desired: DesiredState,
    userId: string,
  ): Promise<ExecutionReport> {
    const runId = createRun(this.db, plan, userId);
    return execute(plan, runId, {
      db: this.db,
      gateway,
      store: this.store,
      desired,
      buildMessage: this.buildMessage,
      log: this.log,
      reason: `EPOCH /setup ${plan.mode} by ${userId}`,
    });
  }

  /** Plan and apply in one go, then verify convergence by re-planning. */
  async converge(gateway: GuildGateway, userId: string, opts: PlanOptions) {
    const { plan, desired } = await this.prepare(gateway, opts);
    if (plan.blockers.length) return { plan, report: null, remaining: plan };
    const report = await this.apply(gateway, plan, desired, userId);
    const { plan: remaining } = await this.prepare(gateway, { ...opts, mode: 'repair' });
    return { plan, report, remaining };
  }
}
