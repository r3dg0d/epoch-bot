/**
 * X / Twitter link fixer. Discord's native preview for x.com is usually broken (no video, no stats), so
 * EPOCH replies with an embed-friendly mirror link (FxTwitter by default — free, no API key) that gives
 * Discord the video player, likes, reposts and replies. Tracking parameters (?s=20, ?t=…, ?a=…) are dropped.
 *
 * Links are left alone when the author deliberately suppressed the preview (<https://…>), hid them in a
 * spoiler (||…||) or posted them as code.
 */
export const LINK_SERVICES = {
  fxtwitter: 'fxtwitter.com',
  fixupx: 'fixupx.com',
  vxtwitter: 'vxtwitter.com',
} as const;
export type LinkService = keyof typeof LINK_SERVICES;

export const MAX_FIXES_PER_MESSAGE = 4;

const STATUS =
  /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w{1,15}|i\/web)\/status(?:es)?\/(\d{1,25})((?:\/(?:photo|video)\/\d)?)(?:[/?#][^\s<>|)\]]*)?/gi;

/** Remove regions where links must not be rewritten: code, spoilers, suppressed <links>. */
function maskIgnored(content: string): string {
  const blank = (s: string) => ' '.repeat(s.length);
  return content
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/\|\|[\s\S]*?\|\|/g, blank)
    .replace(/<https?:\/\/[^>\s]+>/g, blank);
}

export interface FixedLink {
  original: string;
  fixed: string;
  user: string;
  id: string;
}

export function fixXLinks(content: string, service: LinkService = 'fxtwitter'): FixedLink[] {
  const host = LINK_SERVICES[service];
  const out: FixedLink[] = [];
  const seen = new Set<string>();
  for (const m of maskIgnored(content).matchAll(STATUS)) {
    const [original, user, id, media] = [m[0], m[1]!, m[2]!, m[3] ?? ''];
    if (seen.has(id)) continue;
    seen.add(id);
    const path = user.toLowerCase() === 'i/web' ? `i/status/${id}` : `${user}/status/${id}`;
    out.push({ original, user, id, fixed: `https://${host}/${path}${media}` });
    if (out.length >= MAX_FIXES_PER_MESSAGE) break;
  }
  return out;
}

/** Remembers which reply belongs to which original message, so deleting the original removes the fix. */
export class FixReplies {
  private readonly map = new Map<string, { channelId: string; replyId: string }>();
  constructor(private readonly max = 2000) {}
  set(originalId: string, channelId: string, replyId: string): void {
    this.map.set(originalId, { channelId, replyId });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
  take(originalId: string) {
    const v = this.map.get(originalId);
    this.map.delete(originalId);
    return v;
  }
}
