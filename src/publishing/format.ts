/**
 * Platform formatting and draft generation. Pure functions over trusted inputs (registry data and the
 * Intelligence Network's own analysis records). Reddit/Bluesky/social content is never fed back in here.
 */
import { BSKY_LIMIT, graphemes } from '../integrations/bluesky.js';
import { EVIDENCE_LABELS, type Evidence } from '../research/evidence.js';
import type { Draft, DraftInput, Link, Platform } from './store.js';

export const REDDIT_TITLE_MAX = 300;
export const REDDIT_BODY_MAX = 40_000;

const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
const cut = (s: string, n: number) =>
  graphemes(s) <= n
    ? s
    : `${[...seg.segment(s)]
        .slice(0, Math.max(0, n - 1))
        .map((x) => x.segment)
        .join('')
        .trimEnd()}…`;

/** Shorten the head to fit Bluesky's limit; the tail (links) is never cut. */
export function fitPost(parts: { head: string; tail: string }): string {
  const head = parts.head.trim();
  const tail = parts.tail.trim();
  const join = (h: string) => (tail ? `${h}\n\n${tail}` : h);
  if (graphemes(join(head)) <= BSKY_LIMIT) return join(head);
  return join(cut(head, BSKY_LIMIT - (tail ? graphemes(tail) + 2 : 0)));
}

export interface Formatted {
  bluesky: { text: string };
  reddit: { title: string; body: string; flair: string | null };
  discord: { title: string; body: string; links: Link[] };
}

/** Each platform's rendition of a draft (variants override the base content). */
export function formatDraft(d: Pick<Draft, 'title' | 'body' | 'links' | 'variants'>): Formatted {
  const first = d.links[0]?.url;
  const blueskyBase = fitPost({
    head: [d.title, d.body].filter(Boolean).join('\n\n'),
    tail: first ?? '',
  });
  const redditBody = [
    d.variants.reddit?.body ?? d.body,
    d.links.length ? d.links.map((l) => `- [${l.label.replace(/[[\]]/g, '')}](${l.url})`).join('\n') : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    bluesky: { text: d.variants.bluesky?.text ?? blueskyBase },
    reddit: {
      title: cut(
        (d.variants.reddit?.title ?? d.title ?? d.body.split('\n')[0] ?? '').replace(/\s+/g, ' ').trim(),
        REDDIT_TITLE_MAX,
      ),
      body: redditBody.slice(0, REDDIT_BODY_MAX),
      flair: d.variants.reddit?.flair ?? null,
    },
    discord: {
      title: d.variants.discord?.title ?? d.title ?? '',
      body: d.variants.discord?.body ?? d.body,
      links: d.links,
    },
  };
}

/** Problems that would stop a platform from accepting the draft (empty = fine). */
export function validateFor(
  platform: Platform,
  d: Pick<Draft, 'title' | 'body' | 'links' | 'variants'>,
): string[] {
  const f = formatDraft(d);
  const out: string[] = [];
  const urls = d.links.map((l) => l.url);
  if (urls.some((u) => !/^https:\/\/[^\s]+$/.test(u))) out.push('Links must be https URLs.');
  switch (platform) {
    case 'bluesky':
      if (!f.bluesky.text.trim()) out.push('The Bluesky post is empty.');
      if (graphemes(f.bluesky.text) > BSKY_LIMIT)
        out.push(`The Bluesky post exceeds ${BSKY_LIMIT} characters.`);
      break;
    case 'reddit':
      if (!f.reddit.title) out.push('A Reddit post needs a title.');
      if (/discord\.(gg|com\/invite)\//i.test(f.reddit.body))
        out.push(
          'Reddit posts made by the app must not link to Discord invites (Devvit rules: no off-platform promotion).',
        );
      break;
    case 'discord':
      if (!f.discord.body.trim()) out.push('The Discord post is empty.');
      if (f.discord.body.length > 4000) out.push('The Discord post exceeds 4000 characters.');
      break;
  }
  return out;
}

// ── Deterministic Bluesky record keys (idempotency that survives a database restore) ──────────────

const B32 = '234567abcdefghijklmnopqrstuvwxyz';

/** AT Protocol TID (13 chars, base32-sortable) from a time in ms and a 10-bit clock id. */
export function tid(ms: number, clockId: number): string {
  let v = (BigInt(ms) * 1000n) << 10n;
  v |= BigInt(clockId & 1023);
  let s = '';
  for (let i = 0; i < 13; i++) {
    s = B32[Number(v & 31n)]! + s;
    v >>= 5n;
  }
  return s;
}

/** The record key a draft's Bluesky post uses — the same on every retry, even after a restore. */
export const blueskyRkey = (d: Pick<Draft, 'id' | 'createdAt'>) => tid(d.createdAt, d.id);

// ── Draft generators ───────────────────────────────────────────────────────────

const TOPIC_TAGS: Record<string, string> = {
  si: '#AI',
  agi: '#AGI',
  robotics: '#Robotics',
  longevity: '#Longevity',
  transhumanism: '#Transhumanism',
  neuroscience: '#Neuroscience',
  bci: '#BCI',
  quantum: '#QuantumComputing',
  space: '#Space',
  fusion: '#FusionEnergy',
  energy: '#Energy',
};

export function hashtagsFor(topics: string[], max = 2): string {
  const tags: string[] = [];
  for (const t of topics) {
    const k = Object.keys(TOPIC_TAGS).find((x) => t.toLowerCase().includes(x));
    if (k && !tags.includes(TOPIC_TAGS[k]!)) tags.push(TOPIC_TAGS[k]!);
    if (tags.length >= max) break;
  }
  return tags.join(' ');
}

export interface BreakthroughSource {
  id: number;
  title: string;
  url: string;
  sourceName: string;
  evidence: Evidence | null;
  topics: string[];
  summary: string;
  whyItMatters: string | null;
  limitations: string[];
}

/**
 * A breakthrough becomes a draft for Bluesky and Reddit. Wording stays factual: the evidence label says
 * whether it is peer-reviewed or a preprint, limitations are always shown, and nothing claims more than
 * the source does. Nothing is published without an administrator's approval.
 */
export function breakthroughDraft(
  b: BreakthroughSource,
  opts: { redditFlair?: string | null; targets: Platform[] },
): DraftInput {
  const evidence = b.evidence ? EVIDENCE_LABELS[b.evidence] : 'Evidence level not established';
  const limitations = b.limitations.length
    ? b.limitations
        .slice(0, 4)
        .map((l) => `- ${l}`)
        .join('\n')
    : '- The source does not state its limitations; treat the result as preliminary until independently confirmed.';
  const tags = hashtagsFor(b.topics);
  return {
    sourceKind: 'breakthrough',
    sourceRef: `item:${b.id}`,
    title: b.title,
    body: b.summary,
    links: [{ label: `${b.sourceName} — original source`, url: b.url }],
    targets: opts.targets,
    variants: {
      bluesky: {
        text: fitPost({
          head: `${b.title} (${evidence.split(' (')[0]})`,
          tail: [b.url, tags].filter(Boolean).join('\n'),
        }),
      },
      reddit: {
        title: b.title,
        flair: opts.redditFlair ?? undefined,
        body: [
          `**Summary.** ${b.summary}`,
          `**Evidence.** ${evidence} — ${b.sourceName}.`,
          b.whyItMatters ? `**Why it could matter.** ${b.whyItMatters}` : '',
          `**Limitations.**\n${limitations}`,
          'What do you think — how significant is this, and what would it take to confirm it? Constructive discussion welcome.',
          '*Surfaced by the EPOCH Intelligence Network and approved by a moderator.*',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    },
  };
}

export function announcementDraft(opts: {
  messageId: string;
  invite: string | null;
  reddit: string | null;
}): DraftInput {
  const tail = [opts.reddit ? `Reddit: ${opts.reddit}` : null, opts.invite ? `Discord: ${opts.invite}` : null]
    .filter(Boolean)
    .join('\n');
  return {
    sourceKind: 'announcement',
    sourceRef: `expansion:${opts.messageId}`,
    title: null,
    body: 'The Next Epoch is growing beyond Discord. Join a community exploring synthetic intelligence, transhumanism, radical longevity and the future of civilization.',
    targets: ['bluesky'],
    variants: {
      bluesky: {
        text: fitPost({
          head: 'The Next Epoch is growing beyond Discord. Join a community exploring synthetic intelligence, transhumanism, radical longevity and the future of civilization.',
          tail,
        }),
      },
    },
  };
}

export function milestoneDraft(members: number, invite: string | null): DraftInput {
  const head = `The Next Epoch just reached ${members.toLocaleString('en-US')} members. Thank you to everyone building the future with us.`;
  return {
    sourceKind: 'milestone',
    sourceRef: `milestone:${members}`,
    title: null,
    body: head,
    targets: ['bluesky'],
    variants: { bluesky: { text: fitPost({ head, tail: invite ? `Join us: ${invite}` : '' }) } },
  };
}
