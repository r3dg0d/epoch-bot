import { animated } from './animated.js';
import { branding } from './branding.js';
import { ein } from './ein.js';
import { intelligence } from './intelligence.js';
import { mascotAnimated, mascotStatic } from './mascot.js';
import { philosophy } from './philosophy.js';
import { reactions } from './reactions.js';
import { science } from './science.js';
import { transcendence } from './transcendence.js';
import { transhumanism } from './transhumanism.js';
import type { AnimatedDef, EmojiDef, StaticDef } from './types.js';

export * from './types.js';

/** Every static emoji, in collection order. */
export const STATIC_EMOJIS: StaticDef[] = [
  ...branding,
  ...intelligence,
  ...transhumanism,
  ...transcendence,
  ...philosophy,
  ...science,
  ...reactions,
  ...ein,
  ...mascotStatic,
];

export const ANIMATED_EMOJIS: AnimatedDef[] = [...animated, ...mascotAnimated];

export const COLLECTION: EmojiDef[] = [...STATIC_EMOJIS, ...ANIMATED_EMOJIS];

export const BY_NAME = new Map(COLLECTION.map((d) => [d.name, d]));
