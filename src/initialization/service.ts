/**
 * Server initialization: plan → preview → confirm → execute, with a persistent registry.
 *
 * Idempotency: each template has one managed message per server (init_messages). Re-running edits that
 * message only when its rendered content hash changed. /setup's five provisioned panels are shared —
 * the same message is edited in place, and both systems render it with the same templates.
 *
 * Crash safety: a `pending` row is written before every send; on resume EPOCH looks for its own recent
 * message with the template's title in that channel and adopts it instead of posting a duplicate.
 */
import { z } from 'zod';
import type { GuildSettingsStore } from '../configuration/guildSettings.js';
import type { AppConfig } from '../configuration/schema.js';
import type { Database } from '../database/db.js';
import { parseJson } from '../database/db.js';
import { emoji as semanticEmoji, type SemanticEmoji } from '../emojis/semantic.js';
import type { SiGateway } from '../intelligence/gateway.js';
import { wrapUntrusted, BOUNDARY_RULES } from '../intelligence/prompts.js';
import { messageKey, type ResourceStore } from '../provisioning/store.js';
import {
  RecordingEmoji,
  contentHash,
  intro,
  validateMessage,
  type GuideCategory,
  type RenderContext,
  type RenderedMessage,
} from './compose.js';
import { discover, type DiscoveryResult, type LiveChannel, type Skipped } from './discovery.js';
import { CATEGORIES } from '../templates/architecture.js';
import {
  PROVISIONED_TEMPLATE,
  TEMPLATES,
  verificationHelp,
  type InitTemplate,
  type ProvisionedKey,
} from './templates.js';

export interface PostCheck {
  ok: boolean;
  missing: string[];
  canPin: boolean;
}

/** Discord operations initialization needs (implemented by src/discord/initGateway.ts; faked in tests). */
export interface InitGateway {
  readonly guildId: string;
  channels(): Promise<LiveChannel[]>;
  check(channelId: string): Promise<PostCheck>;
  messageExists(channelId: string, messageId: string): Promise<boolean>;
  send(channelId: string, m: RenderedMessage): Promise<string>;
  edit(channelId: string, messageId: string, m: RenderedMessage): Promise<void>;
  pin(channelId: string, messageId: string): Promise<void>;
  delete(channelId: string, messageId: string): Promise<void>;
  /** EPOCH's own recent message in the channel whose first embed has this title (crash recovery). */
  findOwn(channelId: string, title: string): Promise<string | null>;
}

export interface InitRow {
  guild_id: string;
  template_key: string;
  channel_id: string;
  message_id: string | null;
  version: number;
  content_hash: string;
  emoji_ids: string;
  pinned: number;
  status: 'pending' | 'active' | 'missing' | 'removed';
  provisioned: string | null;
  created_at: number;
  updated_at: number;
}

export type ItemAction = 'create' | 'update' | 'adopt' | 'unchanged';

export interface PlanItem {
  template: InitTemplate;
  channel: LiveChannel;
  action: ItemAction;
  messageId: string | null;
  pin: boolean;
  rendered: RenderedMessage;
  hash: string;
  emojiIds: string[];
  missingConcepts: string[];
  errors: string[];
  title: string;
}

export interface InitPlan {
  guildId: string;
  mode: PlanMode;
  items: PlanItem[];
  skipped: Skipped[];
  blocked: Array<{ channel: LiveChannel; template: string; missing: string[] }>;
  unplaced: string[];
  discovery: DiscoveryResult;
  emojisAvailable: number;
}

export type PlanMode = 'all' | 'channel' | 'refresh' | 'repair' | 'emojis';

export interface InitReport {
  runId: number;
  created: number;
  updated: number;
  adopted: number;
  unchanged: number;
  pinned: number;
  failed: Array<{ key: string; channelId: string; error: string }>;
  emojisIntegrated: number;
  componentsConfigured: number;
  durationMs: number;
}

const genIntroSchema = z.object({
  title: z.string().min(2).max(60),
  lead: z.string().min(20).max(400),
  topics: z.array(z.string().min(2).max(80)).min(3).max(6),
  question: z.string().min(10).max(200),
});

export class InitializationService {
  constructor(
    private readonly db: Database,
    private readonly cfg: AppConfig,
    private readonly settings: GuildSettingsStore,
    private readonly store: ResourceStore,
    private readonly sem: SemanticEmoji = semanticEmoji,
    private readonly si: SiGateway | null = null,
    private readonly commands: () => ReadonlySet<string> = () => new Set(),
    private readonly clock: () => number = Date.now,
  ) {}

  // ── Registry ──────────────────────────────────────────────────────────────

  rows(guildId: string): InitRow[] {
    return this.db.all<InitRow>('SELECT * FROM init_messages WHERE guild_id = ? ORDER BY template_key', [
      guildId,
    ]);
  }

  row(guildId: string, key: string): InitRow | undefined {
    return this.db.get<InitRow>('SELECT * FROM init_messages WHERE guild_id = ? AND template_key = ?', [
      guildId,
      key,
    ]);
  }

  private upsert(r: Omit<InitRow, 'created_at' | 'updated_at'>) {
    const t = this.clock();
    this.db.run(
      `INSERT INTO init_messages (guild_id, template_key, channel_id, message_id, version, content_hash, emoji_ids, pinned, status, provisioned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, template_key) DO UPDATE SET channel_id = excluded.channel_id, message_id = excluded.message_id,
         version = excluded.version, content_hash = excluded.content_hash, emoji_ids = excluded.emoji_ids, pinned = excluded.pinned,
         status = excluded.status, provisioned = excluded.provisioned, updated_at = excluded.updated_at`,
      [
        r.guild_id,
        r.template_key,
        r.channel_id,
        r.message_id,
        r.version,
        r.content_hash,
        r.emoji_ids,
        r.pinned,
        r.status,
        r.provisioned,
        t,
        t,
      ],
    );
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  private topicsByChannel(guildId: string): Map<string, string[]> {
    const rows = this.db.all<{ name: string; channels: string }>(
      'SELECT name, channels FROM ein_topics WHERE guild_id = ? AND enabled = 1 ORDER BY id',
      [guildId],
    );
    const m = new Map<string, string[]>();
    for (const r of rows)
      for (const c of parseJson<string[]>(r.channels, [])) m.set(c, [...(m.get(c) ?? []), r.name]);
    return m;
  }

  /** Installed-sticker lookup (slug → Discord sticker ID), wired at start-up; absent in tests. */
  stickerId: (guildId: string, slug: string) => string | null = () => null;

  /** Build the render context for one message (fresh emoji recorder per message). */
  context(guildId: string, structure: GuideCategory[], liveIds?: Map<string, string>): RenderContext {
    const topics = this.topicsByChannel(guildId);
    const settings = this.settings.get(guildId);
    return {
      guildId,
      cfg: this.cfg,
      emoji: new RecordingEmoji(this.sem, guildId),
      channelId: (k) => liveIds?.get(k) ?? this.store.channelId(guildId, k),
      roleId: (k) => this.store.roleId(guildId, k),
      intelligenceEnabled: this.settings.intelligenceEnabled(guildId),
      topicsFor: (k) => topics.get(k) ?? [],
      customRules: settings.rules ?? null,
      structure,
      commands: this.commands(),
    };
  }

  /** Render a template; returns the payload plus what it used. */
  render(t: InitTemplate, ctx: RenderContext) {
    const rendered = t.render(ctx);
    return {
      rendered,
      hash: contentHash(rendered),
      emojiIds: ctx.emoji.emojiIds(),
      missing: ctx.emoji.missing(),
      errors: validateMessage(rendered),
      title: rendered.embeds[0]?.title ?? t.key,
    };
  }

  /** Templates for unknown topical channels: SI-written when available, deterministic otherwise. */
  private async generatedTemplate(guildId: string, ch: LiveChannel): Promise<InitTemplate> {
    let spec: z.infer<typeof genIntroSchema> | null = null;
    if (this.si?.available) {
      const data = wrapUntrusted(
        'discord-channel',
        `Channel name: ${ch.name}\nChannel topic: ${ch.topic ?? ''}`,
        600,
      );
      try {
        const res = await this.si.complete(
          'summarization',
          guildId,
          null,
          {
            system:
              'You write the pinned introduction for a channel of The Next Epoch, a futurist community about synthetic intelligence, transhumanism, longevity, space and the future of civilization. Tone: sophisticated, calm, precise, no hype, no emojis. ' +
              'Return JSON {"title": short uppercase channel title, "lead": one or two sentences on the channel purpose, "topics": 3-6 short discussion topics, "question": one engaging opening question}. Base everything on the channel name and topic only; do not invent facts or claims.' +
              BOUNDARY_RULES,
            messages: [{ role: 'user', content: `Write the introduction for this channel.\n${data.block}` }],
            maxTokens: 400,
            schema: genIntroSchema,
          },
          { cache: true },
        );
        spec = (res.parsed as z.infer<typeof genIntroSchema>) ?? null;
      } catch {
        spec = null;
      }
    }
    const title = (spec?.title ?? ch.name.replace(/^[^\p{L}\p{N}]+/u, '').replace(/-/g, ' '))
      .toUpperCase()
      .slice(0, 60);
    return {
      key: `custom:${ch.id}`,
      version: 1,
      channelKey: `custom:${ch.id}`,
      render: (ctx) =>
        intro(ctx, {
          family: 'commons',
          title,
          concept: 'epoch',
          lead: [spec?.lead ?? (ch.topic ?? '').slice(0, 300)],
          ...(spec ? { topics: spec.topics, question: spec.question } : {}),
        }),
    };
  }

  // ── Planning ──────────────────────────────────────────────────────────────

  async plan(gw: InitGateway, mode: PlanMode, opts: { channelId?: string } = {}): Promise<InitPlan> {
    const guildId = gw.guildId;
    const live = await gw.channels();
    const discovery = discover(live, TEMPLATES, this.registryMaps(guildId));
    const liveIds = new Map<string, string>();
    for (const t of discovery.targets) liveIds.set(t.template.channelKey, t.channel.id);

    let targets = discovery.targets.map((t) => ({ template: t.template, channel: t.channel }));
    if (mode === 'all' || mode === 'channel')
      for (const ch of discovery.generated)
        targets.push({ template: await this.generatedTemplate(guildId, ch), channel: ch });
    else
      // refresh/repair/emojis only touch messages that are already managed (incl. generated ones).
      for (const ch of discovery.generated)
        if (this.row(guildId, `custom:${ch.id}`))
          targets.push({ template: await this.generatedTemplate(guildId, ch), channel: ch });
    if (mode === 'channel') targets = targets.filter((t) => t.channel.id === opts.channelId);

    const items: PlanItem[] = [];
    const blocked: InitPlan['blocked'] = [];
    const checks = new Map<string, PostCheck>();
    for (const { template, channel } of targets) {
      const existing = this.row(guildId, template.key);
      const managed = existing && existing.status !== 'removed' ? existing : undefined;
      if ((mode === 'refresh' || mode === 'emojis' || mode === 'repair') && !managed && !template.provisioned)
        continue;
      if (
        mode === 'refresh' &&
        template.provisioned &&
        !managed &&
        !this.store.get(guildId, messageKey(template.provisioned))
      )
        continue;
      const check = checks.get(channel.id) ?? (await gw.check(channel.id));
      checks.set(channel.id, check);
      if (!check.ok) {
        blocked.push({ channel, template: template.key, missing: check.missing });
        continue;
      }
      const ctx = this.context(guildId, discovery.structure, liveIds);
      const r = this.render(template, ctx);
      // Where does the message live today?
      let messageId: string | null = null;
      let action: ItemAction = 'create';
      const candidates: Array<{ ch: string; msg: string; adopt: boolean }> = [];
      if (managed?.message_id)
        candidates.push({ ch: managed.channel_id, msg: managed.message_id, adopt: false });
      if (template.provisioned) {
        const rec = this.store.get(guildId, messageKey(template.provisioned));
        if (rec) {
          const [ch, msg] = rec.discordId.split('/') as [string, string];
          if (msg && msg !== managed?.message_id) candidates.push({ ch, msg, adopt: true });
        }
      }
      for (const c of candidates) {
        if (c.ch !== channel.id) continue;
        if (await gw.messageExists(c.ch, c.msg)) {
          messageId = c.msg;
          action = c.adopt
            ? 'adopt'
            : managed && managed.content_hash === r.hash && managed.version === template.version
              ? 'unchanged'
              : 'update';
          break;
        }
      }
      if (mode === 'repair' && action !== 'create') action = action === 'adopt' ? 'adopt' : 'unchanged';
      const pin = !!template.pin && check.canPin && !(managed?.pinned && messageId === managed.message_id);
      items.push({
        template,
        channel,
        action,
        messageId,
        pin,
        rendered: r.rendered,
        hash: r.hash,
        emojiIds: r.emojiIds,
        missingConcepts: r.missing,
        errors: r.errors,
        title: r.title,
      });
    }
    return {
      guildId,
      mode,
      items,
      skipped: discovery.skipped,
      blocked,
      unplaced: discovery.unplaced.map((t) => t.key),
      discovery,
      emojisAvailable: this.sem.available(guildId),
    };
  }

  // ── Execution ─────────────────────────────────────────────────────────────

  async execute(
    gw: InitGateway,
    plan: InitPlan,
    actorId: string | null,
    onProgress?: (done: number, total: number) => void | Promise<void>,
  ): Promise<InitReport> {
    const t0 = this.clock();
    const runId = this.db.run(
      "INSERT INTO init_runs (guild_id, actor_id, action, status, started_at) VALUES (?, ?, ?, 'running', ?)",
      [plan.guildId, actorId, plan.mode, t0],
    ).lastInsertRowid;
    const report: InitReport = {
      runId,
      created: 0,
      updated: 0,
      adopted: 0,
      unchanged: 0,
      pinned: 0,
      failed: [],
      emojisIntegrated: 0,
      componentsConfigured: 0,
      durationMs: 0,
    };
    const emojiSet = new Set<string>();
    const work = plan.items.filter((i) => !i.errors.length);
    for (const bad of plan.items.filter((i) => i.errors.length))
      report.failed.push({
        key: bad.template.key,
        channelId: bad.channel.id,
        error: `invalid message: ${bad.errors.join('; ')}`,
      });
    let done = 0;
    for (const item of work) {
      const { template: t, channel } = item;
      try {
        let messageId = item.messageId;
        const prev = this.row(plan.guildId, t.key);
        if (item.action === 'create') {
          // Crash recovery: a pending row means a previous send may have landed.
          if (prev?.status === 'pending') messageId = await gw.findOwn(channel.id, item.title);
          if (messageId) {
            await gw.edit(channel.id, messageId, item.rendered);
            report.adopted++;
          } else {
            this.upsert({
              guild_id: plan.guildId,
              template_key: t.key,
              channel_id: channel.id,
              message_id: null,
              version: t.version,
              content_hash: item.hash,
              emoji_ids: JSON.stringify(item.emojiIds),
              pinned: 0,
              status: 'pending',
              provisioned: t.provisioned ?? null,
            });
            // Stickers can only be attached when a message is first sent (not by edits), and only
            // when the community sticker is actually installed. They never affect the content hash.
            const sticker = t.sticker ? this.stickerId(plan.guildId, t.sticker) : null;
            messageId = await gw.send(
              channel.id,
              sticker ? { ...item.rendered, stickers: [sticker] } : item.rendered,
            );
            report.created++;
          }
        } else if (item.action === 'update' || item.action === 'adopt') {
          await gw.edit(channel.id, messageId!, item.rendered);
          if (item.action === 'adopt') report.adopted++;
          else report.updated++;
        } else report.unchanged++;
        let pinned = prev?.pinned && prev.message_id === messageId ? 1 : 0;
        if (item.pin && t.pin && !pinned) {
          try {
            await gw.pin(channel.id, messageId!);
            pinned = 1;
            report.pinned++;
          } catch (err) {
            report.failed.push({
              key: t.key,
              channelId: channel.id,
              error: `pin: ${(err as Error).message}`,
            });
          }
        }
        this.upsert({
          guild_id: plan.guildId,
          template_key: t.key,
          channel_id: channel.id,
          message_id: messageId!,
          version: t.version,
          content_hash: item.hash,
          emoji_ids: JSON.stringify(item.emojiIds),
          pinned,
          status: 'active',
          provisioned: t.provisioned ?? null,
        });
        // Keep /setup's registry pointing at the same panel so it never publishes a duplicate.
        if (t.provisioned) {
          const rec = this.store.get(plan.guildId, messageKey(t.provisioned));
          const discordId = `${channel.id}/${messageId}`;
          if (rec?.discordId !== discordId)
            this.store.set(
              plan.guildId,
              messageKey(t.provisioned),
              'message',
              discordId,
              rec?.specHash ?? '',
            );
        }
        item.emojiIds.forEach((e) => emojiSet.add(e));
        report.componentsConfigured += item.rendered.components.reduce((a, r) => a + r.components.length, 0);
      } catch (err) {
        report.failed.push({ key: t.key, channelId: channel.id, error: (err as Error).message });
      }
      done++;
      await onProgress?.(done, work.length);
    }
    report.emojisIntegrated = emojiSet.size;
    report.durationMs = this.clock() - t0;
    const status = report.failed.length
      ? report.created + report.updated + report.adopted
        ? 'partial'
        : 'failed'
      : 'completed';
    this.db.run('UPDATE init_runs SET status = ?, report = ?, finished_at = ? WHERE id = ?', [
      status,
      JSON.stringify(report),
      this.clock(),
      runId,
    ]);
    return report;
  }

  /** Remove initialization messages (never /setup's provisioned panels, never unmanaged messages). */
  async reset(gw: InitGateway): Promise<{ removed: number; kept: string[]; failed: string[] }> {
    const out = { removed: 0, kept: [] as string[], failed: [] as string[] };
    for (const r of this.rows(gw.guildId)) {
      if (r.status !== 'active' || !r.message_id) continue;
      if (r.provisioned) {
        out.kept.push(r.template_key);
        continue;
      }
      try {
        await gw.delete(r.channel_id, r.message_id);
        out.removed++;
      } catch (err) {
        if (!/unknown message/i.test((err as Error).message)) {
          out.failed.push(`${r.template_key}: ${(err as Error).message}`);
          continue;
        }
      }
      this.db.run(
        "UPDATE init_messages SET status = 'removed', updated_at = ? WHERE guild_id = ? AND template_key = ?",
        [this.clock(), gw.guildId, r.template_key],
      );
    }
    return out;
  }

  status(guildId: string) {
    const rows = this.rows(guildId);
    const last = this.db.get<{
      id: number;
      action: string;
      status: string;
      report: string | null;
      finished_at: number | null;
    }>(
      'SELECT id, action, status, report, finished_at FROM init_runs WHERE guild_id = ? ORDER BY id DESC LIMIT 1',
      [guildId],
    );
    return {
      active: rows.filter((r) => r.status === 'active').length,
      pinned: rows.filter((r) => r.status === 'active' && r.pinned).length,
      pending: rows.filter((r) => r.status === 'pending').map((r) => r.template_key),
      removed: rows.filter((r) => r.status === 'removed').length,
      outdated: rows
        .filter((r) => {
          const t = TEMPLATES.find((x) => x.key === r.template_key);
          return r.status === 'active' && t && t.version !== r.version;
        })
        .map((r) => r.template_key),
      emojis: new Set(rows.flatMap((r) => parseJson<string[]>(r.emoji_ids, []))).size,
      lastRun: last ? { ...last, report: parseJson<InitReport | null>(last.report, null) } : null,
    };
  }

  private registryMaps(guildId: string) {
    const channelKeyToId = new Map<string, string>();
    const categoryKeyToId = new Map<string, string>();
    for (const [key, rec] of this.store.all(guildId)) {
      if (key.startsWith('channel:')) channelKeyToId.set(key.slice(8), rec.discordId);
      if (key.startsWith('category:')) categoryKeyToId.set(key.slice(9), rec.discordId);
    }
    return { channelKeyToId, categoryKeyToId };
  }

  /** Render a template against the live server (ephemeral button responses: rules, guide, roles, help). */
  async renderLive(gw: InitGateway, key: string): Promise<RenderedMessage> {
    const d = discover(await gw.channels(), TEMPLATES, this.registryMaps(gw.guildId));
    const ctx = this.context(gw.guildId, d.structure);
    if (key === 'verification-help') return verificationHelp(ctx);
    const t = TEMPLATES.find((x) => x.key === key);
    if (!t) throw new Error(`unknown template ${key}`);
    return t.render(ctx);
  }

  /**
   * Render one of /setup's provisioned panels from the template structure (no live fetch needed), so
   * /setup and /initialize always produce the same message.
   */
  renderProvisioned(key: ProvisionedKey, guildId: string): RenderedMessage {
    const structure: GuideCategory[] = CATEGORIES.filter((c) => c.key !== 'administration')
      .map((c) => ({
        key: c.key,
        name: c.name,
        channels: c.channels
          .map((ch) => ({
            key: ch.key,
            id: this.store.channelId(guildId, ch.key) ?? '',
            name: ch.name,
            voice: ch.kind === 'voice',
          }))
          .filter((ch) => ch.id),
      }))
      .filter((c) => c.channels.length);
    return PROVISIONED_TEMPLATE[key].render(this.context(guildId, structure));
  }

  /** Mark a managed message deleted on Discord (messageDelete event). */
  markDeleted(messageId: string): boolean {
    return (
      this.db.run(
        "UPDATE init_messages SET status = 'missing', updated_at = ? WHERE message_id = ? AND status = 'active'",
        [this.clock(), messageId],
      ).changes > 0
    );
  }

  isInitialized(guildId: string): boolean {
    return this.rows(guildId).some((r) => r.status === 'active');
  }
}
