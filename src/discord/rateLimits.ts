/**
 * Remembers Discord rate-limit waits so long pauses are visible. discord.js waits out 429s on its own
 * (correct, and it never duplicates a request), but silently: an emoji install that hits Discord's
 * per-server upload limit can sit for most of an hour with nothing in the logs or the status command.
 * The REST client reports each wait here; status commands show "waiting until HH:MM".
 */
export type UploadKind = 'emoji' | 'sticker' | 'sound';

export interface RateLimitWait {
  kind: UploadKind;
  /** Guild ID, or the application ID for application emojis. */
  scope: string;
  route: string;
  method: string;
  global: boolean;
  /** Epoch ms when Discord allows the next request. */
  until: number;
}

/** The subset of discord.js's RateLimitData this needs. */
export interface RateLimitInfo {
  route: string;
  method: string;
  majorParameter: string;
  global: boolean;
  /** ms until the bucket resets (discord.js: timeToReset). */
  timeToReset: number;
  /** ms Discord asked to wait, when larger (discord.js: retryAfter / sublimitTimeout). */
  retryAfter?: number;
  sublimitTimeout?: number;
}

/** Which upload a REST route belongs to (null for everything else). */
export function uploadKind(route: string): UploadKind | null {
  if (/\/emojis(\/|$)/.test(route)) return 'emoji';
  if (/\/stickers(\/|$)/.test(route)) return 'sticker';
  if (/\/soundboard-sounds(\/|$)/.test(route)) return 'sound';
  return null;
}

export class RateLimitTracker {
  private readonly waits = new Map<string, RateLimitWait>();
  constructor(private readonly clock: () => number = Date.now) {}

  /** Record a wait; returns it when it concerns an upload route, else null. */
  note(info: RateLimitInfo): RateLimitWait | null {
    const kind = uploadKind(info.route);
    if (!kind) return null;
    const ms = Math.max(info.timeToReset, info.retryAfter ?? 0, info.sublimitTimeout ?? 0);
    const wait: RateLimitWait = {
      kind,
      scope: info.majorParameter,
      route: info.route,
      method: info.method,
      global: info.global,
      until: this.clock() + ms,
    };
    const key = `${wait.scope}|${kind}`;
    const prev = this.waits.get(key);
    if (!prev || prev.until < wait.until) this.waits.set(key, wait);
    return wait;
  }

  /** The current wait for uploads of this kind in this scope, if one is still running. */
  current(scope: string, kind: UploadKind): RateLimitWait | undefined {
    const w = this.waits.get(`${scope}|${kind}`);
    if (!w) return undefined;
    if (w.until <= this.clock()) {
      this.waits.delete(`${scope}|${kind}`);
      return undefined;
    }
    return w;
  }
}

/** "waiting for Discord's upload limit until 01:12 (in 27 minutes)" in Discord timestamp markup. */
export function waitLine(w: RateLimitWait): string {
  const s = Math.ceil(w.until / 1000);
  return `⏳ Waiting for Discord's ${w.global ? 'global' : 'upload'} rate limit until <t:${s}:t> (<t:${s}:R>). It resumes on its own.`;
}
