import type { Layer } from '../art/kit.js';

export const CATEGORIES = [
  'branding',
  'intelligence',
  'transhumanism',
  'transcendence',
  'philosophy',
  'science',
  'reactions',
  'ein',
  'mascot',
] as const;
export type Category = (typeof CATEGORIES)[number];

interface BaseDef {
  name: string;
  category: Category;
  description: string;
  /** 1 (install first) … 5 (optional). Within a tier, collection order decides. */
  priority: 1 | 2 | 3 | 4 | 5;
}

export interface StaticDef extends BaseDef {
  animated: false;
  draw(): Layer[];
}

export interface AnimatedDef extends BaseDef {
  animated: true;
  frames: number;
  /** Per-frame delay in ms (multiple of 10; ≥ 40 to stay well clear of flashing rates). */
  delayMs: number;
  /** Draw frame at phase t ∈ [0, 1). Must be seamless: drawFrame(0) ≡ drawFrame(1). */
  drawFrame(t: number): Layer[];
}

export type EmojiDef = StaticDef | AnimatedDef;

export const st = (
  name: string,
  category: Category,
  priority: BaseDef['priority'],
  description: string,
  draw: () => Layer[],
): StaticDef => ({ name, category, priority, description, animated: false, draw });
