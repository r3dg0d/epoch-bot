/**
 * Kairo stickers: the mascot's emoji animations at sticker scale (Kairo's 128 grid placed on the
 * sticker's 256 grid) with a short caption. Reusing the emoji frames keeps the character identical
 * everywhere; the captions add the phrases the community already uses.
 */
import { mascotAnimated } from '../../emojis/catalog/mascot.js';
import { C, g, type Layer } from '../../emojis/art/kit.js';
import type { AnimatedStickerDef } from '../types.js';
import { caption } from './scene.js';

const frameOf = (name: string) => {
  const d = mascotAnimated.find((a) => a.name === name);
  if (!d) throw new Error(`unknown Kairo animation ${name}`);
  return (t: number) => d.drawFrame(t);
};

/** Kairo frame scaled into the upper part of the sticker, leaving room for the caption. */
const place = (layers: Layer[]): Layer[] => layers.map((layer) => [g('translate(30 4) scale(1.53)', layer)]);

const sticker = (
  slug: string,
  name: string,
  description: string,
  words: string,
  animation: string,
  tag: string,
  unicode: string,
  emoji: string,
): AnimatedStickerDef => {
  const draw = frameOf(animation);
  return {
    slug,
    name,
    description,
    category: 'reaction',
    tag,
    unicode,
    emoji,
    priority: 1,
    frames: 30,
    delayMs: 70,
    loop: true,
    frame: (t) => ({
      layers: [
        ...place(draw(t)),
        caption(words, 128, 230, { maxW: 228, maxSize: 30, color: C.ivory, spacing: 0.04 }),
      ],
    }),
  };
};

export const MASCOT_STICKERS: AnimatedStickerDef[] = [
  sticker(
    'kairo-welcome',
    'Kairo Welcome',
    'Kairo, The Next Epoch mascot, waving the community flag in welcome',
    'WELCOME, HUMAN',
    'kairo_welcome',
    'wave',
    '\u{1F44B}',
    'kairo_welcome',
  ),
  sticker(
    'kairo-gm-humanity',
    'Good Morning Humanity',
    'Kairo stretching awake as the sun rises: good morning, humanity',
    'GOOD MORNING, HUMANITY',
    'kairo_gm',
    'sunrise',
    '\u{1F305}',
    'kairo_gm',
  ),
  sticker(
    'kairo-more-compute',
    'More Compute',
    'Kairo hugging a GPU with its fans spinning: more compute',
    'MORE COMPUTE',
    'kairo_compute',
    'zap',
    '⚡',
    'kairo_compute',
  ),
  sticker(
    'kairo-agi-achieved',
    'AGI Achieved',
    'Kairo with star eyes as its spark swells into a star: AGI achieved',
    'AGI ACHIEVED',
    'kairo_agi',
    'star2',
    '\u{1F31F}',
    'kairo_agi',
  ),
  sticker(
    'kairo-let-it-cook',
    'Kairo Let It Cook',
    'Kairo smirking with a thumbs up while flames rise: let it cook',
    'LET IT COOK',
    'kairo_cooking',
    'fire',
    '\u{1F525}',
    'kairo_cooking',
  ),
  sticker(
    'kairo-ascending',
    'Humanity Ascending',
    'Kairo flying upward past speed lines: humanity ascending',
    'HUMANITY ASCENDING',
    'kairo_ascending',
    'rocket',
    '\u{1F680}',
    'kairo_ascending',
  ),
];
