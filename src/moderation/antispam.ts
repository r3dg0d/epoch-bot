import { createHash } from 'node:crypto';
import type { AppConfig } from '../configuration/schema.js';
import { assessLinks, type LinkVerdict } from '../security/links.js';
import { RateLimiter } from '../security/rateLimit.js';

export interface MessageSignal {
  guildId: string;
  channelId: string;
  userId: string;
  content: string;
  mentionCount: number;
  hasAttachments: boolean;
}

export type SpamFinding =
  | { type: 'burst'; count: number }
  | { type: 'mentions'; count: number }
  | { type: 'duplicate'; count: number; channels: number }
  | { type: 'link'; verdicts: LinkVerdict[] };

/**
 * Heuristic anti-spam. Keeps only short-lived, hashed fingerprints in memory — no message content
 * is stored. Findings are *signals*: the caller applies reversible measures (delete, short timeout)
 * and routes everything to human review.
 */
export class SpamDetector {
  private readonly limiter: RateLimiter;
  private readonly dupes = new Map<string, Array<{ t: number; channel: string }>>();

  constructor(
    private readonly cfg: AppConfig['moderation']['antiSpam'],
    private readonly clock: () => number = Date.now,
  ) {
    this.limiter = new RateLimiter(clock);
  }

  inspect(m: MessageSignal, allowedDomains: string[] = []): SpamFinding[] {
    const findings: SpamFinding[] = [];
    const windowMs = this.cfg.windowSeconds * 1000;
    const burst = this.limiter.hit(`${m.guildId}:${m.userId}`, this.cfg.maxMessages, windowMs);
    if (!burst.ok) findings.push({ type: 'burst', count: burst.count + 1 });
    if (m.mentionCount >= this.cfg.maxMentions) findings.push({ type: 'mentions', count: m.mentionCount });

    const normalized = m.content.toLowerCase().replace(/\s+/g, ' ').trim();
    if (normalized.length >= 12 || (m.hasAttachments && normalized.length > 0)) {
      const fp = createHash('sha256')
        .update(`${m.guildId}:${m.userId}:${normalized}`)
        .digest('base64url')
        .slice(0, 22);
      const t = this.clock();
      const list = (this.dupes.get(fp) ?? []).filter((x) => x.t > t - windowMs * 4);
      list.push({ t, channel: m.channelId });
      this.dupes.set(fp, list);
      if (list.length >= this.cfg.duplicateThreshold) {
        findings.push({
          type: 'duplicate',
          count: list.length,
          channels: new Set(list.map((x) => x.channel)).size,
        });
      }
      if (this.dupes.size > 20_000) this.gc(t, windowMs * 4);
    }
    const verdicts = assessLinks(m.content, allowedDomains);
    if (verdicts.length) findings.push({ type: 'link', verdicts });
    return findings;
  }

  private gc(t: number, horizon: number) {
    for (const [k, v] of this.dupes) if (!v.some((x) => x.t > t - horizon)) this.dupes.delete(k);
  }
}

export function describeFinding(f: SpamFinding): string {
  switch (f.type) {
    case 'burst':
      return `message burst (${f.count} messages in the window)`;
    case 'mentions':
      return `mention spam (${f.count} mentions)`;
    case 'duplicate':
      return `duplicate message ×${f.count} across ${f.channels} channel(s)`;
    case 'link':
      return `suspicious link: ${f.verdicts.map((v) => `${v.host} — ${v.reasons.join('; ')}`).join(' | ')}`;
  }
}
