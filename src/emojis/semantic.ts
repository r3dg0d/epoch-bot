/**
 * Semantic emoji resolver: concepts ("verification", "longevity", "space_exploration") resolve to the
 * best *installed* emoji from an ordered alias list. One visual vocabulary for the whole bot.
 *
 *   emoji.resolve('longevity', guildId)      → '<:longevity:123…>' (or the next alias that is installed)
 *   emoji.component('space_exploration', g)   → { id, name, animated } for buttons/select options
 *   emoji.image('epoch', g)                   → CDN URL for embed thumbnails / footer icons
 *
 * Aliases name emojis from the EPOCH collection (src/emojis/catalog); resolution only ever returns an
 * emoji that the live server or the bot application actually has (EmojiResolver). Missing concepts
 * resolve to a restrained fallback or to nothing — never to broken markup.
 */
import type { APIMessageComponentEmoji } from 'discord.js';
import {
  emojiImageUrl,
  emojiResolver,
  formatEmoji,
  type EmojiResolver,
  type ResolvedEmoji,
} from './registry.js';

export const CONCEPTS = {
  // Identity
  epoch: ['epoch', 'epoch_ivory', 'epoch_gold'],
  epoch_gold: ['epoch_gold', 'epoch', 'epoch_ivory'],
  founder: ['epoch_founder', 'epoch_gold', 'epoch'],
  verification: ['epoch_verified', 'confirmed', 'ein_verified'],
  confirmed: ['confirmed', 'epoch_verified', 'ein_verified'],
  intelligence_network: ['epoch_intelligence', 'ein_online', 'si'],
  ascension: ['epoch_ascension', 'ascension', 'accelerate'],
  community: ['epoch', 'we_are_so_back', 'hype'],
  // Synthetic intelligence
  synthetic_intelligence: ['si', 'agi', 'neural_network', 'asi'],
  agi: ['agi', 'asi', 'si'],
  superintelligence: ['asi', 'agi', 'si'],
  singularity: ['singularity', 'singularity_spin', 'asi'],
  neural_network: ['neural_network', 'si', 'neural_activity'],
  local_models: ['local_si', 'compute', 'si'],
  compute: ['compute', 'local_si'],
  si_development: ['agent', 'neural_network', 'compute'],
  robotics: ['robotics', 'android'],
  alignment: ['alignment', 'confirmed', 'epoch_verified'],
  reasoning: ['reasoning', 'big_brain', 'si'],
  // Transhumanism
  transhumanism: ['transhumanism', 'posthuman', 'augmentation'],
  longevity: ['longevity', 'lev', 'rejuvenation', 'dna'],
  dna: ['dna', 'dna_rotate', 'gene_editing'],
  augmentation: ['augmentation', 'bci', 'transhumanism'],
  bci: ['bci', 'brain_emulation', 'augmentation'],
  cryonics: ['cryonics', 'longevity'],
  immortality: ['immortalism', 'epoch_infinity', 'infinity_loop', 'longevity'],
  // Digital transcendence
  consciousness: ['consciousness', 'digital_soul', 'mind_upload'],
  mind_upload: ['mind_upload', 'mind_uploading', 'brain_emulation', 'consciousness'],
  digital_transcendence: ['mind_upload', 'digital_soul', 'transcendence', 'consciousness'],
  simulation: ['simulation', 'virtual_world'],
  virtual_reality: ['virtual_reality', 'full_dive', 'virtual_world', 'mind_upload'],
  // Philosophy & civilization
  philosophy: ['big_brain', 'humanism', 'thinking_si', 'consciousness'],
  acceleration: ['accelerate', 'eacc', 'progress', 'accelerating'],
  cosmism: ['cosmism', 'space', 'galaxy_brain'],
  optimism: ['optimism', 'hopium', 'we_are_so_back'],
  economics: ['abundance', 'progress', 'optimism'],
  debate: ['skepticism', 'source_please', 'thinking_si'],
  civilization: ['civilization', 'kardashev', 'dyson_sphere', 'mars'],
  technospirituality: ['technospirituality', 'consciousness', 'asi'],
  // Science & space
  science: ['science', 'experiment', 'research'],
  research: ['research', 'peer_reviewed', 'science', 'ein_research'],
  breakthrough: ['breakthrough', 'ein_breakthrough', 'breakthrough_alert'],
  space_exploration: ['rocket', 'space', 'mars'],
  space: ['space', 'rocket', 'mars'],
  quantum: ['quantum', 'science'],
  emerging_technology: ['fusion', 'quantum', 'nanotech', 'compute'],
  prediction: ['2050', '2030', 'kardashev'],
  // Community
  question: ['thinking_si', 'skepticism', 'citation_needed'],
  suggestion: ['hypothesis', 'thinking_si', 'progress'],
  humor: ['si_laugh', 'galaxy_brain', 'based'],
  conversation: ['si_approve', 'hype', 'epoch'],
  introduction: ['si_approve', 'we_are_so_back', 'epoch'],
  off_topic: ['touch_grass', 'hopium', 'si_laugh'],
  // Building
  project: ['progress', 'compute', 'agent'],
  developer: ['compute', 'local_si', 'neural_network'],
  collaboration: ['alignment', 'first_contact', 'progress', 'si_approve'],
  // Intelligence network & operations
  ein: ['ein_online', 'epoch_intelligence', 'si'],
  ein_offline: ['ein_offline'],
  briefing: ['ein_briefing', 'research'],
  analysis: ['ein_analyzing', 'neural_network', 'si'],
  evidence_high: ['evidence_high', 'peer_reviewed'],
  evidence_medium: ['evidence_medium'],
  evidence_low: ['evidence_low', 'preprint'],
  peer_reviewed: ['peer_reviewed', 'evidence_high'],
  preprint: ['preprint', 'evidence_low'],
  clinical_trial: ['clinical_trial'],
  preclinical: ['preclinical'],
  replicated: ['replicated'],
  unverified: ['evidence_low', 'speculation'],
  correction: ['ein_correction', 'citation_needed'],
  retraction: ['retracted', 'ein_correction'],
  warning: ['ein_warning', 'citation_needed'],
  document: ['research', 'ein_research', 'peer_reviewed'],
  status: ['ein_online', 'epoch'],
  moderation: ['ein_warning', 'confirmed'],
  security: ['ein_warning', 'ein_scanning'],
  scanning: ['ein_scanning', 'ein_processing'],
  // Community growth & utilities
  promotion: ['accelerate', 'accelerating', 'rocket', 'progress'],
  bump_success: ['epoch_verified', 'confirmed', 'ein_verified'],
  reminder: ['epoch_pulse', 'ein_online', 'epoch'],
  leaderboard: ['epoch_gold', 'epoch_founder', 'epoch'],
  platinum: ['epoch_ivory', 'epoch'],
  milestone: ['epoch_ascension', 'ascension', 'epoch_gold', 'accelerate'],
  growth: ['accelerating', 'accelerate', 'progress', 'optimism'],
  partnership: ['first_contact', 'alignment', 'si_approve', 'epoch'],
  assistant: ['epoch_intelligence', 'si', 'neural_network'],
  directory: ['research', 'ein_research', 'epoch'],
} as const satisfies Record<string, readonly string[]>;

export type Concept = keyof typeof CONCEPTS;

/** Restrained Unicode fallbacks for text (only where a symbol aids reading; most concepts omit). */
const TEXT_FALLBACK: Partial<Record<Concept, string>> = {
  epoch: '◈',
  epoch_gold: '◈',
  founder: '◈',
  warning: '⚠',
  verification: '✓',
  confirmed: '✓',
  bump_success: '✓',
  leaderboard: '◈',
  milestone: '◈',
};

export class SemanticEmoji {
  constructor(private readonly resolver: EmojiResolver = emojiResolver) {}

  /** The installed emoji for a concept (first installed alias), or null. */
  find(concept: Concept, guildId: string | null | undefined): ResolvedEmoji | null {
    for (const name of CONCEPTS[concept]) {
      const e = this.resolver.lookup(name, guildId);
      if (e) return e;
    }
    return null;
  }

  /** Message markup for a concept; falls back to a restrained symbol or ''. */
  resolve(concept: Concept, guildId: string | null | undefined, fallback?: string): string {
    const e = this.find(concept, guildId);
    return e ? formatEmoji(e) : (fallback ?? TEXT_FALLBACK[concept] ?? '');
  }

  /** `resolve` plus a trailing space when non-empty — convenient as a prefix. */
  prefix(concept: Concept, guildId: string | null | undefined, fallback?: string): string {
    const v = this.resolve(concept, guildId, fallback);
    return v ? `${v} ` : '';
  }

  /** Structured emoji for components (buttons, select options); undefined when not installed. */
  component(concept: Concept, guildId: string | null | undefined): APIMessageComponentEmoji | undefined {
    const e = this.find(concept, guildId);
    return e ? { id: e.id, name: e.name, animated: e.animated } : undefined;
  }

  /** Image URL for embed thumbnails/footer icons (the only way to show emblems where markup does not render). */
  image(concept: Concept, guildId: string | null | undefined, size = 128): string | undefined {
    const e = this.find(concept, guildId);
    return e ? emojiImageUrl(e, size) : undefined;
  }

  /** How many custom emojis EPOCH can use in this guild (server + application). */
  available(guildId: string | null): number {
    return this.resolver.names(guildId).length;
  }

  /** Concepts with no installed emoji (for previews/reports). */
  missing(concepts: Iterable<Concept>, guildId: string | null): Concept[] {
    return [...new Set(concepts)].filter((c) => !this.find(c, guildId));
  }
}

/** Process-wide semantic resolver. */
export const emoji = new SemanticEmoji();
