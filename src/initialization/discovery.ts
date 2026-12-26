/**
 * Channel discovery: decides which live channel each template belongs in, without relying only on
 * hardcoded names. Order of evidence: (1) the provisioning registry (stable keys → channel IDs, which
 * survives renames), (2) normalised channel names incl. Unicode/emoji prefixes, (3) for unknown text
 * channels with a topic, a generated introduction. Channels whose purpose cannot be established are
 * skipped and reported — EPOCH never posts into a channel it does not understand.
 */
import type { GuideCategory } from './compose.js';
import type { InitTemplate } from './templates.js';
import { findChannel } from '../templates/architecture.js';
import { HORIZON_CATEGORY } from '../horizon/model.js';

export type LiveChannelType = 'text' | 'announcement' | 'voice' | 'stage' | 'forum' | 'category' | 'other';

export interface LiveChannel {
  id: string;
  name: string;
  type: LiveChannelType;
  parentId: string | null;
  topic: string | null;
  position: number;
  /** No member can see it: only EPOCH and administrators. */
  hidden?: boolean;
}

export interface Target {
  template: InitTemplate;
  channel: LiveChannel;
  via: 'registry' | 'name' | 'generated';
}

export interface Skipped {
  channel: LiveChannel;
  reason: string;
}

export interface DiscoveryResult {
  channels: LiveChannel[];
  targets: Target[];
  /** Unknown text channels with a topic: candidates for a generated introduction. */
  generated: LiveChannel[];
  skipped: Skipped[];
  /** Templates whose channel does not exist on this server. */
  unplaced: InitTemplate[];
  structure: GuideCategory[];
  /** Channel ID → provisioning key. */
  keyOf: Map<string, string>;
}

/** Lowercase, strip decorative prefixes (emoji, ◈, │, ・…), unify separators. */
export function normaliseName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

const STAFF_CATEGORY = /admin|staff|moderat|mod-|logs?$|internal|private/;

export function discover(
  live: LiveChannel[],
  templates: InitTemplate[],
  registry: { channelKeyToId: Map<string, string>; categoryKeyToId: Map<string, string> },
): DiscoveryResult {
  const byId = new Map(live.map((c) => [c.id, c]));
  const keyOf = new Map<string, string>();
  for (const [k, id] of registry.channelKeyToId) if (byId.has(id)) keyOf.set(id, k);
  const catKeyOf = new Map<string, string>();
  for (const [k, id] of registry.categoryKeyToId) if (byId.has(id)) catKeyOf.set(id, k);

  const postable = (c: LiveChannel) => c.type === 'text' || c.type === 'announcement';
  const targets: Target[] = [];
  const unplaced: InitTemplate[] = [];
  const claimed = new Set<string>();
  for (const t of templates) {
    const regId = registry.channelKeyToId.get(t.channelKey);
    let ch = regId ? byId.get(regId) : undefined;
    let via: Target['via'] = 'registry';
    if (!ch) {
      const wanted = new Set([t.channelKey, ...(t.names ?? [])].map(normaliseName));
      ch = live.find((c) => postable(c) && wanted.has(normaliseName(c.name)) && !keyOf.has(c.id));
      via = 'name';
    }
    if (!ch || !postable(ch)) {
      unplaced.push(t);
      continue;
    }
    // Staff templates only ever go into channels inside a staff/administration category.
    if (t.staff) {
      const parent = ch.parentId ? byId.get(ch.parentId) : undefined;
      const parentKey = ch.parentId ? catKeyOf.get(ch.parentId) : undefined;
      const spec = via === 'registry' ? findChannel(t.channelKey) : undefined;
      const managedStaff =
        spec?.category.key === parentKey && ['staff', 'staff-log'].includes(spec?.channel.access ?? '');
      if (
        !managedStaff &&
        parentKey !== 'administration' &&
        !STAFF_CATEGORY.test(normaliseName(parent?.name ?? ''))
      ) {
        unplaced.push(t);
        continue;
      }
    }
    targets.push({ template: t, channel: ch, via });
    claimed.add(ch.id);
  }

  const skipped: Skipped[] = [];
  const generated: LiveChannel[] = [];
  for (const c of live) {
    if (claimed.has(c.id) || c.type === 'category') continue;
    if (c.type === 'voice' || c.type === 'stage') {
      skipped.push({ channel: c, reason: 'voice channel' });
      continue;
    }
    if (c.type === 'forum') {
      skipped.push({ channel: c, reason: 'forum channel (an introduction would create a post)' });
      continue;
    }
    if (c.type === 'other') {
      skipped.push({ channel: c, reason: 'unsupported channel type' });
      continue;
    }
    const parent = c.parentId ? byId.get(c.parentId) : undefined;
    if (c.hidden || parent?.name === HORIZON_CATEGORY) {
      skipped.push({
        channel: c,
        reason: c.hidden ? 'hidden from members' : 'managed by the Horizon Challenge',
      });
      continue;
    }
    if (
      parent &&
      (catKeyOf.get(parent.id) === 'administration' || STAFF_CATEGORY.test(normaliseName(parent.name)))
    ) {
      skipped.push({ channel: c, reason: 'staff channel with no known purpose' });
      continue;
    }
    if (c.topic && c.topic.trim().length >= 8) generated.push(c);
    else skipped.push({ channel: c, reason: 'purpose unknown (no matching template and no channel topic)' });
  }

  // Live structure for the server guide (staff categories excluded).
  const structure: GuideCategory[] = live
    .filter((c) => c.type === 'category')
    .sort((a, b) => a.position - b.position)
    .filter(
      (cat) => catKeyOf.get(cat.id) !== 'administration' && !STAFF_CATEGORY.test(normaliseName(cat.name)),
    )
    .map((cat) => ({
      key: catKeyOf.get(cat.id) ?? null,
      name: cat.name,
      channels: live
        .filter(
          (c) =>
            c.parentId === cat.id &&
            c.type !== 'category' &&
            !c.hidden &&
            !['staff', 'staff-log'].includes(findChannel(keyOf.get(c.id) ?? '')?.channel.access ?? ''),
        )
        .sort((a, b) => a.position - b.position)
        .map((c) => ({
          key: keyOf.get(c.id) ?? null,
          id: c.id,
          name: c.name,
          voice: c.type === 'voice' || c.type === 'stage',
        })),
    }))
    .filter((cat) => cat.channels.length);

  return { channels: live, targets, generated, skipped, unplaced, structure, keyOf };
}
