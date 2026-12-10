/**
 * Persistent record of every emoji EPOCH has uploaded (per guild, plus the bot application), and the
 * process-wide resolver that turns `:ein_verified:` into Discord markup for bot messages — with a plain
 * fallback whenever an emoji is not installed, so messages never show broken text.
 */
import type { Database } from '../database/db.js';

export const APP_SCOPE = 'app';

export type RegistryStatus = 'pending' | 'installed' | 'missing' | 'removed';

export interface RegistryRow {
  scope: string;
  name: string;
  emoji_id: string | null;
  asset_hash: string;
  animated: number;
  status: RegistryStatus;
  installed_by: string | null;
  installed_at: number | null;
  updated_at: number;
}

export class EmojiRegistry {
  constructor(
    private readonly db: Database,
    private readonly resolver: EmojiResolver = emojiResolver,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Load every installed emoji into the resolver (startup). */
  hydrate(): number {
    const rows = this.db.all<RegistryRow>(
      "SELECT * FROM emoji_registry WHERE status = 'installed' AND emoji_id IS NOT NULL",
    );
    for (const r of rows) this.resolver.set(r.scope, r.name, r.emoji_id!, !!r.animated);
    return rows.length;
  }

  all(scope: string): RegistryRow[] {
    return this.db.all<RegistryRow>('SELECT * FROM emoji_registry WHERE scope = ? ORDER BY name', [scope]);
  }

  get(scope: string, name: string): RegistryRow | undefined {
    return this.db.get<RegistryRow>('SELECT * FROM emoji_registry WHERE scope = ? AND name = ?', [
      scope,
      name,
    ]);
  }

  byEmojiId(emojiId: string): RegistryRow | undefined {
    return this.db.get<RegistryRow>('SELECT * FROM emoji_registry WHERE emoji_id = ?', [emojiId]);
  }

  installed(scope: string): Map<string, RegistryRow> {
    return new Map(
      this.all(scope)
        .filter((r) => r.status === 'installed')
        .map((r) => [r.name, r]),
    );
  }

  /** Crash-safety marker written immediately before an upload. */
  markPending(scope: string, name: string, hash: string, animated: boolean, actor: string | null) {
    const t = this.clock();
    this.db.run(
      `INSERT INTO emoji_registry (scope, name, emoji_id, asset_hash, animated, status, installed_by, updated_at)
       VALUES (?, ?, NULL, ?, ?, 'pending', ?, ?)
       ON CONFLICT (scope, name) DO UPDATE SET asset_hash = excluded.asset_hash, animated = excluded.animated,
         status = 'pending', emoji_id = NULL, installed_by = excluded.installed_by, updated_at = excluded.updated_at`,
      [scope, name, hash, animated ? 1 : 0, actor, t],
    );
  }

  markInstalled(
    scope: string,
    name: string,
    emojiId: string,
    hash: string,
    animated: boolean,
    actor: string | null,
  ) {
    const t = this.clock();
    this.db.run(
      `INSERT INTO emoji_registry (scope, name, emoji_id, asset_hash, animated, status, installed_by, installed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'installed', ?, ?, ?)
       ON CONFLICT (scope, name) DO UPDATE SET emoji_id = excluded.emoji_id, asset_hash = excluded.asset_hash,
         animated = excluded.animated, status = 'installed', installed_by = excluded.installed_by,
         installed_at = excluded.installed_at, updated_at = excluded.updated_at`,
      [scope, name, emojiId, hash, animated ? 1 : 0, actor, t, t],
    );
    this.resolver.set(scope, name, emojiId, animated);
  }

  markStatus(scope: string, name: string, status: Exclude<RegistryStatus, 'installed' | 'pending'>) {
    this.db.run('UPDATE emoji_registry SET status = ?, updated_at = ? WHERE scope = ? AND name = ?', [
      status,
      this.clock(),
      scope,
      name,
    ]);
    this.resolver.remove(scope, name);
  }

  /** A managed emoji was deleted on Discord (event or sync). */
  markMissingById(emojiId: string): RegistryRow | undefined {
    const row = this.byEmojiId(emojiId);
    if (row && row.status === 'installed') this.markStatus(row.scope, row.name, 'missing');
    return row;
  }

  startRun(
    scope: string,
    actor: string | null,
    action: string,
    preset: string | null,
    planned: number,
  ): number {
    const t = this.clock();
    return this.db.run(
      "INSERT INTO emoji_runs (scope, actor_id, action, preset, status, planned, created_at, updated_at) VALUES (?, ?, ?, ?, 'running', ?, ?, ?)",
      [scope, actor, action, preset, planned, t, t],
    ).lastInsertRowid;
  }

  finishRun(
    id: number,
    status: 'completed' | 'partial' | 'failed',
    completed: number,
    failed: number,
    report: unknown,
  ) {
    this.db.run(
      'UPDATE emoji_runs SET status = ?, completed = ?, failed = ?, report = ?, updated_at = ? WHERE id = ?',
      [status, completed, failed, JSON.stringify(report), this.clock(), id],
    );
  }

  /** Live progress while a run is going (so status commands are accurate mid-run). */
  progressRun(id: number, completed: number, failed: number) {
    this.db.run(
      "UPDATE emoji_runs SET completed = ?, failed = ?, updated_at = ? WHERE id = ? AND status = 'running'",
      [completed, failed, this.clock(), id],
    );
  }

  lastRun(scope: string) {
    return this.db.get<{
      id: number;
      action: string;
      preset: string | null;
      status: string;
      planned: number;
      completed: number;
      failed: number;
      updated_at: number;
    }>(
      'SELECT id, action, preset, status, planned, completed, failed, updated_at FROM emoji_runs WHERE scope = ? ORDER BY id DESC LIMIT 1',
      [scope],
    );
  }
}

export interface ResolvedEmoji {
  id: string;
  name: string;
  animated: boolean;
}

/** A live guild emoji as reported by Discord (input to `syncGuild`). */
export interface LiveEmoji extends ResolvedEmoji {
  /** False when the emoji is unusable (e.g. the server lost the boost level that unlocked it). */
  available: boolean;
  /** Restricted to roles EPOCH does not hold — EPOCH cannot use it. */
  restricted: boolean;
}

/**
 * Markup resolver for bot messages. Guild emojis are preferred (members see the same glyph they can
 * use), then the bot application's own emojis, then the supplied fallback. Only real emojis known to be
 * usable are ever returned — IDs come from the registry or from Discord's live emoji list, never guessed.
 */
export class EmojiResolver {
  private readonly scopes = new Map<string, Map<string, ResolvedEmoji>>();
  private readonly listeners = new Set<(scope: string) => void>();

  set(scope: string, name: string, id: string, animated: boolean) {
    let m = this.scopes.get(scope);
    if (!m) this.scopes.set(scope, (m = new Map<string, ResolvedEmoji>()));
    m.set(name, { id, name, animated });
  }

  remove(scope: string, name: string) {
    this.scopes.get(scope)?.delete(name);
  }

  clear() {
    this.scopes.clear();
  }

  /**
   * Replace a guild's entries with Discord's live emoji list (source of truth for what exists and is
   * usable right now): unavailable and role-restricted emojis are excluded. Returns whether anything
   * changed, and notifies listeners (e.g. initialization refresh) when it did.
   */
  syncGuild(guildId: string, live: LiveEmoji[]): boolean {
    const next = new Map<string, ResolvedEmoji>();
    for (const e of live)
      if (e.available && !e.restricted && e.name)
        next.set(e.name, { id: e.id, name: e.name, animated: e.animated });
    const prev = this.scopes.get(guildId);
    const same =
      !!prev &&
      prev.size === next.size &&
      [...next].every(([k, v]) => prev.get(k)?.id === v.id && prev.get(k)?.animated === v.animated);
    this.scopes.set(guildId, next);
    if (!same) for (const l of this.listeners) l(guildId);
    return !same;
  }

  onChange(listener: (scope: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The emoji for `name`, or null when not installed anywhere usable. */
  lookup(name: string, guildId?: string | null): ResolvedEmoji | null {
    return (
      (guildId ? this.scopes.get(guildId)?.get(name) : undefined) ??
      this.scopes.get(APP_SCOPE)?.get(name) ??
      null
    );
  }

  /** Markup for `name`, or null when not installed anywhere usable. */
  get(name: string, guildId?: string | null): string | null {
    const e = this.lookup(name, guildId);
    return e ? formatEmoji(e) : null;
  }

  /** Markup for `name` or the fallback (which may be ''), with a trailing space when non-empty. */
  e(name: string, guildId: string | null | undefined, fallback = ''): string {
    const v = this.get(name, guildId) ?? fallback;
    return v ? `${v} ` : '';
  }

  /** Every usable emoji name for a guild (guild + application scopes). */
  names(guildId: string | null): string[] {
    return [
      ...new Set([
        ...(guildId ? (this.scopes.get(guildId)?.keys() ?? []) : []),
        ...(this.scopes.get(APP_SCOPE)?.keys() ?? []),
      ]),
    ];
  }
}

/** Discord message markup: `<:name:id>` or `<a:name:id>`. */
export const formatEmoji = (e: ResolvedEmoji) => `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`;

/** CDN image URL for an emoji (used for embed thumbnails and footer icons). */
export const emojiImageUrl = (e: ResolvedEmoji, size = 128) =>
  `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'png'}?size=${size}`;

/** Process-wide resolver (hydrated from the registry at startup). */
export const emojiResolver = new EmojiResolver();

/** Glyphs for evidence classes in EIN announcements. */
export const EVIDENCE_EMOJI: Record<string, { name: string; fallback: string }> = {
  replicated: { name: 'replicated', fallback: '' },
  'clinical-trial': { name: 'clinical_trial', fallback: '' },
  'peer-reviewed': { name: 'evidence_high', fallback: '' },
  'official-announcement': { name: 'evidence_medium', fallback: '' },
  'commercial-release': { name: 'evidence_medium', fallback: '' },
  'engineering-prototype': { name: 'evidence_medium', fallback: '' },
  'laboratory-demonstration': { name: 'evidence_medium', fallback: '' },
  preclinical: { name: 'preclinical', fallback: '' },
  'animal-study': { name: 'preclinical', fallback: '' },
  preprint: { name: 'evidence_low', fallback: '' },
  'expert-commentary': { name: 'evidence_low', fallback: '' },
  theoretical: { name: 'evidence_low', fallback: '' },
  unverified: { name: 'evidence_low', fallback: '' },
};
