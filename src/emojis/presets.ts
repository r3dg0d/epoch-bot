/**
 * Emoji collection presets, install ranking and server capacity.
 *
 * Ranking (used whenever capacity forces a choice): core branding → everyday reactions → primary
 * community subjects (the Essential and Standard lists, in their written order), then everything else
 * by priority tier and collection order. Animated emojis use separate Discord slots and are ranked
 * separately.
 */
import { ANIMATED_EMOJIS, BY_NAME, COLLECTION, STATIC_EMOJIS, type EmojiDef } from './catalog/index.js';

export const PRESETS = ['essential', 'standard', 'complete'] as const;
export type PresetName = (typeof PRESETS)[number];

/** ~25 highest-value emojis: branding, SI, transhumanism, longevity, space, research, top reactions. */
export const ESSENTIAL: readonly string[] = [
  'epoch',
  'epoch_ivory',
  'epoch_verified',
  'based',
  'accelerate',
  'we_are_so_back',
  'its_over',
  'copium',
  'hopium',
  'big_brain',
  'source_please',
  'confirmed',
  'si',
  'agi',
  'asi',
  'singularity',
  'transhumanism',
  'longevity',
  'lev',
  'dna',
  'rocket',
  'space',
  'science',
  'research',
  'breakthrough',
];

/** ~50: Essential plus the remaining major subjects and the most-used reactions. */
export const STANDARD: readonly string[] = [
  ...ESSENTIAL,
  'epoch_gold',
  'epoch_founder',
  'epoch_intelligence',
  'hype',
  'let_it_cook',
  'galaxy_brain',
  'thinking_si',
  'si_laugh',
  'si_shocked',
  'si_approve',
  'citation_needed',
  'touch_grass',
  'peer_reviewed',
  'neural_network',
  'robotics',
  'compute',
  'local_si',
  'agent',
  'mind_upload',
  'cryonics',
  'bci',
  'mars',
  'black_hole',
  'eacc',
  'optimism',
];

export interface Ranked {
  static: EmojiDef[];
  animated: EmojiDef[];
}

const tierRank = (d: EmojiDef) => {
  const i = STANDARD.indexOf(d.name);
  return i >= 0 ? i : 1000 + d.priority * 1000 + COLLECTION.indexOf(d);
};

/** All emojis in install-priority order (static and animated ranked separately). */
export function ranked(): Ranked {
  return {
    static: [...STATIC_EMOJIS].sort((a, b) => tierRank(a) - tierRank(b)),
    animated: [...ANIMATED_EMOJIS].sort(
      (a, b) => a.priority - b.priority || COLLECTION.indexOf(a) - COLLECTION.indexOf(b),
    ),
  };
}

/** Emojis belonging to a preset, ranked. */
export function presetMembers(preset: PresetName): Ranked {
  const r = ranked();
  if (preset === 'complete') return r;
  const names = new Set(preset === 'essential' ? ESSENTIAL : STANDARD);
  return { static: r.static.filter((d) => names.has(d.name)), animated: [] };
}

export function presetsOf(name: string): PresetName[] {
  const out: PresetName[] = [];
  if (ESSENTIAL.includes(name)) out.push('essential');
  if (STANDARD.includes(name)) out.push('standard');
  if (BY_NAME.has(name)) out.push('complete');
  return out;
}

// ── Capacity ──────────────────────────────────────────────────────────────────

export interface Slots {
  static: number;
  animated: number;
}

/**
 * Guild emoji slots by boost tier (static and animated are counted separately):
 * no boost 50, Level 1 100, Level 2 150, Level 3 250. Application emojis: 2000 combined.
 */
export function guildSlots(premiumTier: number): Slots {
  const per = [50, 100, 150, 250][Math.max(0, Math.min(3, premiumTier))]!;
  return { static: per, animated: per };
}

export interface CapacityReport {
  total: Slots;
  used: Slots;
  free: Slots;
}

export function capacity(total: Slots, existing: Array<{ animated: boolean }>): CapacityReport {
  const used = {
    static: existing.filter((e) => !e.animated).length,
    animated: existing.filter((e) => e.animated).length,
  };
  return {
    total,
    used,
    free: {
      static: Math.max(0, total.static - used.static),
      animated: Math.max(0, total.animated - used.animated),
    },
  };
}

export interface Recommendation {
  preset: PresetName;
  /** Whether every member of the preset fits in the free slots (beyond what is already installed). */
  fits: boolean;
  reason: string;
}

/**
 * Recommend the largest preset that fits. Already-installed EPOCH emojis do not need new slots.
 * When even Complete does not fit, recommend Complete anyway if it would install more than Standard
 * (it is ranked so the most important emojis go first), noting that it will be trimmed to capacity.
 */
export function recommend(free: Slots, installed: ReadonlySet<string>): Recommendation {
  const need = (p: PresetName) => {
    const m = presetMembers(p);
    return {
      static: m.static.filter((d) => !installed.has(d.name)).length,
      animated: m.animated.filter((d) => !installed.has(d.name)).length,
    };
  };
  const fits = (p: PresetName) => {
    const n = need(p);
    return n.static <= free.static && n.animated <= free.animated;
  };
  if (fits('complete'))
    return { preset: 'complete', fits: true, reason: 'The whole collection fits in the free emoji slots.' };
  const completeGain =
    Math.min(free.static, need('complete').static) + Math.min(free.animated, need('complete').animated);
  if (fits('standard')) {
    if (completeGain > need('standard').static)
      return {
        preset: 'complete',
        fits: false,
        reason: `Complete does not fit entirely, but prioritised to capacity it installs ${completeGain} emojis (Standard: ${need('standard').static}). The most important emojis install first.`,
      };
    return { preset: 'standard', fits: true, reason: 'Standard fits; Complete exceeds the free slots.' };
  }
  if (fits('essential'))
    return { preset: 'essential', fits: true, reason: 'Only Essential fits in the free slots.' };
  return {
    preset: 'essential',
    fits: false,
    reason: `Not even Essential fits (${free.static} static slot(s) free). The highest-priority emojis will be installed until the server is full.`,
  };
}
