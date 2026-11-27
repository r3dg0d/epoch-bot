import type { Layer } from '../emojis/art/kit.js';

export type StickerCategory = 'branding' | 'si' | 'futurism' | 'reaction';

export interface StickerDef {
  slug: string;
  /** Discord sticker name (2–30 characters). */
  name: string;
  /** Discord description (2–100 characters). */
  description: string;
  category: StickerCategory;
  /** Discord's name for the related Unicode emoji (the client uses this as the sticker's tag). */
  tag: string;
  /** Unicode fallback emoji shown in previews/registry. */
  unicode: string;
  /** EPOCH custom emoji this sticker relates to (resolved against the live registry, never invented). */
  emoji?: string;
  /** 1 = essential, 2 = standard, 3 = complete. */
  priority: 1 | 2 | 3;
  /** Static artwork. */
  art: () => { layers: Layer[]; defs?: string };
}

export interface AnimatedStickerDef extends Omit<StickerDef, 'art'> {
  /** Frame artwork for normalised time t ∈ [0, 1). Loops seamlessly when frame(0) ≡ frame(1). */
  frame: (t: number) => { layers: Layer[]; defs?: string };
  frames: number;
  /** Per-frame delay in ms. */
  delayMs: number;
  /** Seamless loop (true) or play-once-and-hold. */
  loop: boolean;
}
