/**
 * Official platform registry (Reddit, X, Bluesky, YouTube, …). The single source of every social URL EPOCH
 * shows: /socials, /support, the community-expansion announcement and onboarding all read from here, and
 * administrators change it only through /socials-admin. Every change bumps the per-guild registry version
 * so managed announcements know whether they are current.
 */
import type { Database } from '../database/db.js';

export const SOCIAL_CATEGORIES = ['community', 'social', 'directory', 'resource'] as const;
export type SocialCategory = (typeof SOCIAL_CATEGORIES)[number];

export interface SocialPlatform {
  key: string;
  name: string;
  url: string;
  buttonLabel: string | null;
  description: string | null;
  emoji: string | null;
  category: SocialCategory;
  position: number;
  enabled: boolean;
  updatedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

export type SocialInput = Pick<SocialPlatform, 'key' | 'name' | 'url'> &
  Partial<
    Pick<SocialPlatform, 'buttonLabel' | 'description' | 'emoji' | 'category' | 'position' | 'enabled'>
  >;

interface Row {
  key: string;
  name: string;
  url: string;
  button_label: string | null;
  description: string | null;
  emoji: string | null;
  category: SocialCategory;
  position: number;
  enabled: number;
  updated_by: string | null;
  created_at: number;
  updated_at: number;
}

const toPlatform = (r: Row): SocialPlatform => ({
  key: r.key,
  name: r.name,
  url: r.url,
  buttonLabel: r.button_label,
  description: r.description,
  emoji: r.emoji,
  category: r.category,
  position: r.position,
  enabled: !!r.enabled,
  updatedBy: r.updated_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const SOCIAL_KEY_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Hosts a well-known platform key must point at (prevents a typo'd or look-alike domain). */
export const PLATFORM_HOSTS: Readonly<Record<string, readonly string[]>> = {
  discord: ['discord.gg', 'discord.com'],
  reddit: ['reddit.com'],
  wiki: ['reddit.com'],
  x: ['x.com', 'twitter.com'],
  bluesky: ['bsky.app'],
  youtube: ['youtube.com'],
  grivio: ['griv.io'],
};

const hostMatches = (host: string, allowed: readonly string[]) =>
  allowed.some((a) => host === a || host.endsWith(`.${a}`));

/**
 * Validate an official link: absolute https, a real public host name, no credentials, no whitespace or
 * markdown-breaking characters, at most 512 characters. Returns the normalised URL or throws a
 * member-readable error.
 */
export function validateUrl(raw: string, allowedHosts?: readonly string[]): string {
  const s = raw.trim();
  if (s.length > 512) throw new Error('URLs are limited to 512 characters.');
  if (/[\s<>()[\]"'`]/.test(s)) throw new Error('That URL contains characters that are not allowed.');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error('That is not a valid URL.');
  }
  if (u.protocol !== 'https:') throw new Error('Only https:// links are allowed.');
  if (u.username || u.password) throw new Error('Links must not contain credentials.');
  const host = u.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || host.includes('..'))
    throw new Error('Links must use a public domain name.');
  if (allowedHosts && !hostMatches(host.replace(/^www\./, ''), allowedHosts))
    throw new Error(`This platform's link must be on ${allowedHosts.join(' or ')}.`);
  return u.toString();
}

/** A short text mark: a Unicode emoji/symbol or a custom emoji reference. No mentions or markdown. */
export function validateMark(raw: string): string {
  const s = raw.trim();
  if (/^<a?:[A-Za-z0-9_]{2,32}:\d{17,20}>$/.test(s)) return s;
  if (s.length > 8 || /[\s<>@#*_~`|[\]()\\]/.test(s) || /[A-Za-z0-9]/.test(s))
    throw new Error('Use a single emoji or symbol (or a custom emoji from this server).');
  return s;
}

/** Can Discord render this mark as a button emoji? (𝕏, for example, is a letter, not an emoji.) */
export function buttonEmoji(
  mark: string | null,
): string | { id: string; name: string; animated: boolean } | null {
  if (!mark) return null;
  const custom = /^<(a?):([A-Za-z0-9_]{2,32}):(\d{17,20})>$/.exec(mark);
  if (custom) return { animated: custom[1] === 'a', name: custom[2]!, id: custom[3]! };
  return /^(\p{Extended_Pictographic}|\p{Regional_Indicator}{2})[️‍\p{Extended_Pictographic}\p{Emoji_Modifier}]*$/u.test(
    mark,
  )
    ? mark
    : null;
}

const clean = (s: string | null | undefined, max: number) => {
  if (s === undefined || s === null) return s ?? null;
  const t = s.replace(/@(everyone|here)/gi, '@​$1').trim();
  if (!t) return null;
  if (t.length > max) throw new Error(`Text is limited to ${max} characters.`);
  return t;
};

export class SocialRegistry {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {}

  version(guildId: string): number {
    return (
      this.db.get<{ version: number }>('SELECT version FROM social_registry WHERE guild_id = ?', [guildId])
        ?.version ?? 0
    );
  }

  /** Record that the registry (platforms or listings) changed. */
  touch(guildId: string): number {
    const t = this.clock();
    this.db.run(
      `INSERT INTO social_registry (guild_id, version, updated_at) VALUES (?, 1, ?)
       ON CONFLICT (guild_id) DO UPDATE SET version = version + 1, updated_at = excluded.updated_at`,
      [guildId, t],
    );
    return this.version(guildId);
  }

  all(guildId: string, opts: { enabledOnly?: boolean } = {}): SocialPlatform[] {
    return this.db
      .all<Row>(
        `SELECT * FROM social_platforms WHERE guild_id = ? ${opts.enabledOnly ? 'AND enabled = 1' : ''} ORDER BY position, name`,
        [guildId],
      )
      .map(toPlatform);
  }

  get(guildId: string, key: string): SocialPlatform | undefined {
    const r = this.db.get<Row>('SELECT * FROM social_platforms WHERE guild_id = ? AND key = ?', [
      guildId,
      key,
    ]);
    return r ? toPlatform(r) : undefined;
  }

  /** The official Discord invite, when registered and enabled. */
  invite(guildId: string): string | null {
    const d = this.get(guildId, 'discord');
    return d?.enabled ? d.url : null;
  }

  private normalise(key: string, p: Partial<SocialInput>) {
    return {
      name: p.name !== undefined ? clean(p.name, 80) : undefined,
      url: p.url !== undefined ? validateUrl(p.url, PLATFORM_HOSTS[key]) : undefined,
      buttonLabel: p.buttonLabel !== undefined ? clean(p.buttonLabel, 40) : undefined,
      description: p.description !== undefined ? clean(p.description, 700) : undefined,
      emoji: p.emoji !== undefined ? (p.emoji === null ? null : validateMark(p.emoji)) : undefined,
      category: p.category,
      position: p.position,
      enabled: p.enabled,
    };
  }

  add(guildId: string, input: SocialInput, actorId: string | null): SocialPlatform {
    if (!SOCIAL_KEY_RE.test(input.key))
      throw new Error('Platform keys are 1–32 lowercase letters, digits or hyphens.');
    if (this.get(guildId, input.key)) throw new Error(`A platform with key \`${input.key}\` already exists.`);
    const n = this.normalise(input.key, input);
    if (!n.name) throw new Error('A display name is required.');
    if (input.category && !SOCIAL_CATEGORIES.includes(input.category)) throw new Error('Unknown category.');
    const t = this.clock();
    this.db.tx(() => {
      this.db.run(
        `INSERT INTO social_platforms (guild_id, key, name, url, button_label, description, emoji, category, position, enabled, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          guildId,
          input.key,
          n.name,
          n.url!,
          n.buttonLabel ?? null,
          n.description ?? null,
          n.emoji ?? null,
          input.category ?? 'social',
          input.position ?? 100,
          input.enabled ?? true,
          actorId,
          t,
          t,
        ],
      );
      this.touch(guildId);
    });
    return this.get(guildId, input.key)!;
  }

  edit(
    guildId: string,
    key: string,
    patch: Partial<Omit<SocialInput, 'key'>>,
    actorId: string | null,
  ): SocialPlatform {
    const cur = this.get(guildId, key);
    if (!cur) throw new Error(`Unknown platform \`${key}\`.`);
    const n = this.normalise(key, patch);
    if (patch.name !== undefined && !n.name) throw new Error('The display name cannot be empty.');
    if (patch.category && !SOCIAL_CATEGORIES.includes(patch.category)) throw new Error('Unknown category.');
    const next = {
      name: n.name ?? cur.name,
      url: n.url ?? cur.url,
      buttonLabel: n.buttonLabel !== undefined ? n.buttonLabel : cur.buttonLabel,
      description: n.description !== undefined ? n.description : cur.description,
      emoji: n.emoji !== undefined ? n.emoji : cur.emoji,
      category: n.category ?? cur.category,
      position: n.position ?? cur.position,
      enabled: n.enabled ?? cur.enabled,
    };
    this.db.tx(() => {
      this.db.run(
        `UPDATE social_platforms SET name = ?, url = ?, button_label = ?, description = ?, emoji = ?, category = ?, position = ?,
           enabled = ?, updated_by = ?, updated_at = ? WHERE guild_id = ? AND key = ?`,
        [
          next.name,
          next.url,
          next.buttonLabel,
          next.description,
          next.emoji,
          next.category,
          next.position,
          next.enabled,
          actorId,
          this.clock(),
          guildId,
          key,
        ],
      );
      this.touch(guildId);
    });
    return this.get(guildId, key)!;
  }

  remove(guildId: string, key: string): boolean {
    return this.db.tx(() => {
      const gone =
        this.db.run('DELETE FROM social_platforms WHERE guild_id = ? AND key = ?', [guildId, key]).changes >
        0;
      if (gone) this.touch(guildId);
      return gone;
    });
  }
}
