/**
 * Sticker scene kit — compositions on a 256-unit grid rendered at 320×320.
 *
 * Builds on the emoji icon kit (same palette, keyline house style, Synth mascot and the traced official
 * emblem) but adds what stickers need: a full-body Synth with posable arms, a human silhouette,
 * typography (Jost, OFL) with obsidian keylines and automatic fitting, and backdrops.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { EMBLEM_BOX, EMBLEM_PATH } from '../../emojis/art/emblem.js';
import { synthFace, synthShell, type SynthOpts } from '../../emojis/art/glyphs.js';
import { C, W, circle, fmt, g, path, rect, type El, type Layer, type Pass } from '../../emojis/art/kit.js';

export { C, W };
export const GRID = 256;
/** Uniform safe-area scale: every sticker keeps the same transparent padding. */
export const STICKER_SAFE = 0.94;

// ── Fonts ─────────────────────────────────────────────────────────────────────

function fontDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const up of ['../../..', '../../../..', '../../../../..']) {
    const d = join(here, up, 'assets', 'fonts');
    if (existsSync(join(d, 'Jost-700-Bold.ttf'))) return d;
  }
  throw new Error('assets/fonts/Jost-700-Bold.ttf not found');
}
export const FONT_FILES = (): string[] => {
  const d = fontDir();
  return [join(d, 'Jost-700-Bold.ttf'), join(d, 'Jost-500-Medium.ttf')];
};

const require = createRequire(import.meta.url);
interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
type ResvgM = new (svg: string, o: object) => { getBBox(): BBox | undefined };
const measureCache = new Map<string, { w: number; asc: number; h: number }>();

/** Measure text at 100 px (advance width / ink box) using resvg with the bundled font. */
export function measure(text: string, weight = 700, spacing = 0): { w: number; asc: number; h: number } {
  const key = `${weight}|${spacing}|${text}`;
  const hit = measureCache.get(key);
  if (hit) return hit;
  const R = (require('@resvg/resvg-js') as { Resvg: ResvgM }).Resvg;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="400" viewBox="0 0 4000 400"><text x="100" y="200" font-family="Jost" font-weight="${weight}" font-size="100" letter-spacing="${spacing}">${esc(text)}</text></svg>`;
  const b = new R(svg, {
    font: { loadSystemFonts: false, fontFiles: FONT_FILES(), defaultFontFamily: 'Jost' },
  }).getBBox();
  const m = b ? { w: b.width, asc: 200 - b.y, h: b.height } : { w: text.length * 55, asc: 70, h: 70 };
  measureCache.set(key, m);
  return m;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface TextOpts {
  /** Maximum width and height on the grid; size is the largest that fits both. */
  maxW: number;
  maxSize?: number;
  color?: string;
  weight?: 500 | 700;
  spacing?: number;
  /** Keyline thickness multiplier. */
  key?: number;
  /** Optional rotation (degrees) around the text centre. */
  rotate?: number;
}

/** Centred caption whose ink box is centred vertically at (cx, cy); fitted to maxW. */
export function text(str: string, cx: number, cy: number, o: TextOpts): El {
  const weight = o.weight ?? 700;
  const sp = o.spacing ?? 0;
  const m = measure(str, weight, sp * 100);
  const size = Math.min(o.maxSize ?? 40, (o.maxW / m.w) * 100);
  const baseline = cy + ((m.asc - m.h / 2) * size) / 100;
  const left = cx - ((m.w / 2 + 0) * size) / 100;
  const k = W.key * 2.2 * (o.key ?? 1);
  const common = `x="${fmt(left)}" y="${fmt(baseline)}" font-family="Jost" font-weight="${weight}" font-size="${fmt(size)}" letter-spacing="${fmt(sp * size)}"`;
  const rot = o.rotate ? ` transform="rotate(${o.rotate} ${fmt(cx)} ${fmt(cy)})"` : '';
  return {
    render(pass: Pass) {
      return pass === 'key'
        ? `<text ${common} fill="${C.obsidian}" stroke="${C.obsidian}" stroke-width="${fmt(k * 2)}" stroke-linejoin="round"${rot}>${esc(str)}</text>`
        : `<text ${common} fill="${o.color ?? C.ivory}"${rot}>${esc(str)}</text>`;
    },
  };
}

/** Two-line caption helper: splits at the most balanced space when the text is long. */
export function caption(str: string, cx: number, cy: number, o: TextOpts & { lineGap?: number }): El[] {
  const one = measure(str, o.weight ?? 700);
  const words = str.split(' ');
  const oneSize = Math.min(o.maxSize ?? 40, (o.maxW / one.w) * 100);
  if (words.length < 2 || oneSize >= (o.maxSize ?? 40) * 0.72) return [text(str, cx, cy, o)];
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const d = Math.abs(measure(words.slice(0, i).join(' ')).w - measure(words.slice(i).join(' ')).w);
    if (d < bestDiff) [best, bestDiff] = [i, d];
  }
  const a = words.slice(0, best).join(' ');
  const b = words.slice(best).join(' ');
  const size = Math.min(o.maxSize ?? 40, (o.maxW / Math.max(measure(a).w, measure(b).w)) * 100);
  const gap = (o.lineGap ?? 1.02) * size * 0.72;
  return [
    text(a, cx, cy - gap / 2, { ...o, maxSize: size }),
    text(b, cx, cy + gap / 2, { ...o, maxSize: size }),
  ];
}

// ── Document ─────────────────────────────────────────────────────────────────────

/** Serialise layers into a 256-grid sticker SVG (transparent background, uniform padding). */
export function stickerSvg(layers: Layer[], title?: string, defs = ''): string {
  const body = layers
    .map((layer) => {
      const key = layer.map((e) => e.render('key')).join('');
      const paint = layer.map((e) => e.render('paint')).join('');
      return (key ? `<g>${key}</g>` : '') + `<g>${paint}</g>`;
    })
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 256 256">` +
    (title ? `<title>${esc(title)}</title>` : '') +
    `<defs><clipPath id="safe"><rect x="2" y="2" width="252" height="252" rx="18"/></clipPath>${defs}</defs>` +
    `<g transform="translate(128 128) scale(${STICKER_SAFE}) translate(-128 -128)"><g clip-path="url(#safe)">${body}</g></g></svg>`
  );
}

/** Raw paint-only markup (glows, gradients) that should never get a keyline. */
export const glow = (markup: string): El => ({ render: (p) => (p === 'key' ? '' : markup) });

/** Fade elements as a whole (keyline and paint together), so faded shapes never leave dark keylines. */
export function fade(opacity: number, els: El[]): El {
  return {
    render(pass) {
      if (opacity <= 0.01) return '';
      const inner = els.map((e) => e.render(pass)).join('');
      return inner ? (opacity >= 0.99 ? inner : `<g opacity="${opacity.toFixed(2)}">${inner}</g>`) : '';
    },
  };
}

/** Radial gradient definition (use with `glow`). */
export const radial = (id: string, stops: Array<[number, string, number]>) =>
  `<radialGradient id="${id}">${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`;

// ── The official emblem on the 256 grid ─────────────────────────────────────────

/** Place the traced Next Epoch emblem centred at (cx, cy) with height h. */
export function emblemAt(cx: number, cy: number, h: number, color: string = C.ivory, keyScale = 1): El {
  const s = h / EMBLEM_BOX.h;
  const tx = cx - (EMBLEM_BOX.x + EMBLEM_BOX.w / 2) * s;
  const ty = cy - (EMBLEM_BOX.y + EMBLEM_BOX.h / 2) * s;
  const t = `translate(${fmt(tx)} ${fmt(ty)}) scale(${s.toFixed(5)}) translate(0 2048) scale(0.1 -0.1)`;
  const k = (2 * W.key * 1.6 * keyScale) / (s * 0.1);
  return {
    render(pass) {
      return pass === 'key'
        ? `<path d="${EMBLEM_PATH}" transform="${t}" fill="${C.obsidian}" stroke="${C.obsidian}" stroke-width="${fmt(k)}" stroke-linejoin="round"/>`
        : `<path d="${EMBLEM_PATH}" transform="${t}" fill="${color}"/>`;
    },
  };
}

// ── Synth figure ────────────────────────────────────────────────────────────────

export type Hand = 'fist' | 'palm' | 'thumb' | 'thumbDown' | 'point' | 'none';

export interface Arm {
  /** Shoulder → elbow angle (compass degrees: 180 = straight down, 90 = out to the right). */
  upper: number;
  /** Elbow → hand angle. */
  lower: number;
  hand?: Hand;
}

export interface FigureOpts extends SynthOpts {
  /** Head centre / scale; body follows. */
  x?: number;
  y?: number;
  scale?: number;
  left?: Arm;
  right?: Arm;
  /** Torso colour and chest core colour. */
  body?: string;
  core?: string;
  /** Head tilt in degrees. */
  tilt?: number;
  /** Omit the torso (head-and-arms only, e.g. peeking compositions). */
  noBody?: boolean;
}

const rad = (d: number) => (d * Math.PI) / 180;
const dir = (deg: number, len: number): [number, number] => [
  len * Math.sin(rad(deg)),
  -len * Math.cos(rad(deg)),
];

function handAt(x: number, y: number, angle: number, kind: Hand, color: string): El[] {
  const t = `translate(${fmt(x)} ${fmt(y)}) rotate(${fmt(angle - 180)})`;
  switch (kind) {
    case 'none':
      return [];
    case 'fist':
      return [
        g(t, [
          rect(-13, -6, 26, 22, 9, { fill: color }),
          path('M-7 3 H7', { stroke: C.graphite, w: 2.5, nokey: true }),
        ]),
      ];
    case 'palm':
      return [
        g(`${t} rotate(180)`, [
          rect(-15, -30, 7, 20, 3.5, { fill: color }),
          rect(-6.5, -36, 7, 26, 3.5, { fill: color }),
          rect(2, -34, 7, 24, 3.5, { fill: color }),
          rect(10.5, -27, 7, 18, 3.5, { fill: color }),
          rect(-16, -14, 34, 24, 10, { fill: color }),
          circle(1, -2, 3.5, { fill: C.signal, nokey: true }),
        ]),
      ];
    case 'thumb':
    case 'thumbDown':
      return [
        g(`translate(${fmt(x)} ${fmt(y)}) ${kind === 'thumbDown' ? 'rotate(180)' : ''}`, [
          rect(-11, -32, 10, 22, 5, { fill: color }),
          rect(-14, -16, 28, 26, 8, { fill: color }),
          path('M-6 -6 H8 M-6 2 H8', { stroke: C.graphite, w: 2.5, nokey: true }),
        ]),
      ];
    case 'point':
      return [g(t, [rect(-12, -4, 24, 20, 8, { fill: color }), rect(-4, 10, 8, 24, 4, { fill: color })])];
  }
}

/** Arm (two segments, round joints) ending in a hand. Returns [armEls, handEls]. */
function arm(sx: number, sy: number, a: Arm, s: number, color: string): [El[], El[]] {
  const [ux, uy] = dir(a.upper, 30 * s);
  const ex = sx + ux;
  const ey = sy + uy;
  const [lx, ly] = dir(a.lower, 28 * s);
  const hx = ex + lx;
  const hy = ey + ly;
  const els: El[] = [
    path(`M${fmt(sx)} ${fmt(sy)} L${fmt(ex)} ${fmt(ey)} L${fmt(hx)} ${fmt(hy)}`, {
      stroke: color,
      w: 13 * s,
      join: 'round',
    }),
    circle(ex, ey, 6 * s, { fill: C.silver, nokey: true }),
  ];
  const [hhx, hhy] = dir(a.lower, 6 * s);
  return [
    els,
    a.hand === 'none'
      ? []
      : [
          g(
            `translate(${fmt(hx + hhx)} ${fmt(hy + hhy)}) scale(${fmt(s)}) translate(${fmt(-(hx + hhx))} ${fmt(-(hy + hhy))})`,
            handAt(hx + hhx, hy + hhy, a.lower, a.hand ?? 'fist', C.platinum),
          ),
        ],
  ];
}

/**
 * Full-body Synth. Returns layers (body+arms, head shell, face, hands) so callers can insert props
 * between them. Head centre defaults to (128, 92) at scale 1 (head ≈ 106 units wide).
 */
export function figure(o: FigureOpts = {}): {
  back: El[];
  body: El[];
  head: El[];
  face: El[];
  hands: El[];
  anchor: { lh: [number, number]; rh: [number, number]; chest: [number, number] };
} {
  const s = o.scale ?? 1;
  const x = o.x ?? 128;
  const y = o.y ?? 92;
  const headT = `translate(${fmt(x)} ${fmt(y)}) rotate(${fmt(o.tilt ?? 0)}) scale(${fmt(s)}) translate(-64 -71)`;
  const torsoTop = y + 40 * s;
  const sh = 34 * s; // shoulder half-width
  const body: El[] = [];
  const back: El[] = [];
  const hands: El[] = [];
  const left = o.left ?? { upper: 200, lower: 180, hand: 'fist' };
  const right = o.right ?? { upper: 160, lower: 180, hand: 'fist' };
  const [la, lh] = arm(
    x - sh,
    torsoTop + 12 * s,
    { ...left, upper: 360 - left.upper, lower: 360 - left.lower },
    s,
    C.platinum,
  );
  const [ra, rh] = arm(x + sh, torsoTop + 12 * s, right, s, C.platinum);
  if (!o.noBody) {
    body.push(
      path(
        `M${fmt(x - 40 * s)} ${fmt(torsoTop + 8 * s)} Q${fmt(x - 40 * s)} ${fmt(torsoTop)} ${fmt(x - 30 * s)} ${fmt(torsoTop)} H${fmt(x + 30 * s)} Q${fmt(x + 40 * s)} ${fmt(torsoTop)} ${fmt(x + 40 * s)} ${fmt(torsoTop + 8 * s)} L${fmt(x + 30 * s)} ${fmt(torsoTop + 62 * s)} Q${fmt(x + 28 * s)} ${fmt(torsoTop + 70 * s)} ${fmt(x + 20 * s)} ${fmt(torsoTop + 70 * s)} H${fmt(x - 20 * s)} Q${fmt(x - 28 * s)} ${fmt(torsoTop + 70 * s)} ${fmt(x - 30 * s)} ${fmt(torsoTop + 62 * s)} Z`,
        { fill: o.body ?? C.ivory },
      ),
      path(
        `M${fmt(x - 22 * s)} ${fmt(torsoTop + 14 * s)} H${fmt(x + 22 * s)} L${fmt(x + 17 * s)} ${fmt(torsoTop + 46 * s)} H${fmt(x - 17 * s)} Z`,
        { fill: C.platinum, nokey: true },
      ),
      circle(x, torsoTop + 29 * s, 8.5 * s, { fill: C.obsidian, nokey: true }),
      circle(x, torsoTop + 29 * s, 5 * s, { fill: o.core ?? C.gold, nokey: true }),
    );
  }
  back.push(...la, ...ra);
  hands.push(...lh, ...rh);
  return {
    back,
    body,
    head: [g(headT, synthShell(o))],
    face: [g(headT, synthFace(o))],
    hands,
    anchor: {
      lh: handPos(
        x - sh,
        torsoTop + 12 * s,
        { ...left, upper: 360 - left.upper, lower: 360 - left.lower },
        s,
      ),
      rh: handPos(x + sh, torsoTop + 12 * s, right, s),
      chest: [x, torsoTop + 29 * s],
    },
  };
}

function handPos(sx: number, sy: number, a: Arm, s: number): [number, number] {
  const [ux, uy] = dir(a.upper, 30 * s);
  const [lx, ly] = dir(a.lower, 34 * s);
  return [sx + ux + lx, sy + uy + ly];
}

/** Standard layer order for a figure, with optional props behind and in front. */
export function figureLayers(
  f: ReturnType<typeof figure>,
  behind: Layer[] = [],
  front: Layer[] = [],
): Layer[] {
  return [...behind, f.back, f.body, f.head, f.face, f.hands, ...front].filter((l) => l.length);
}

// ── Human silhouette ─────────────────────────────────────────────────────────────

/** Elegant standing human silhouette (head + tapered body), height h, feet at (cx, base). */
export function human(
  cx: number,
  base: number,
  h: number,
  color: string = C.ivory,
  arms: 'down' | 'up' | 'open' = 'down',
): El[] {
  const s = h / 120;
  const T = (px: number, py: number) => `${fmt(cx + px * s)} ${fmt(base - 120 * s + py * s)}`;
  const els: El[] = [circle(cx, base - 120 * s + 13 * s, 12.5 * s, { fill: color })];
  els.push(
    path(
      `M${T(-15, 30)} Q${T(0, 25)} ${T(15, 30)} L${T(13, 70)} L${T(9, 120)} L${T(2, 120)} L${T(0, 80)} L${T(-2, 120)} L${T(-9, 120)} L${T(-13, 70)} Z`,
      { fill: color },
    ),
  );
  const armPath =
    arms === 'up'
      ? [`M${T(-13, 34)} L${T(-30, 2)}`, `M${T(13, 34)} L${T(30, 2)}`]
      : arms === 'open'
        ? [`M${T(-13, 34)} L${T(-40, 22)}`, `M${T(13, 34)} L${T(40, 22)}`]
        : [`M${T(-14, 34)} L${T(-19, 72)}`, `M${T(14, 34)} L${T(19, 72)}`];
  for (const d of armPath) els.push(path(d, { stroke: color, w: 8 * s }));
  return els;
}

// ── Backdrops ───────────────────────────────────────────────────────────────────

/** Obsidian disc with a platinum/gold rim — the standard sticker plate. */
export function plate(
  cx = 128,
  cy = 128,
  r = 116,
  rim: string = C.platinum,
  fill: string = C.obsidian,
): El[] {
  return [circle(cx, cy, r, { fill, stroke: rim, w: 6 })];
}

/** Rounded caption banner (obsidian bar with a thin rim). */
export function banner(
  cx: number,
  cy: number,
  w: number,
  h: number,
  rim: string = C.gold,
  fill: string = C.obsidian,
): El[] {
  return [rect(cx - w / 2, cy - h / 2, w, h, h / 2, { fill, stroke: rim, w: 4 })];
}

/** Deterministic starfield (paint only, no keyline). */
export function stars(
  seed: number,
  n: number,
  box: [number, number, number, number],
  color: string = C.ivory,
): El {
  let s = seed >>> 0 || 1;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  let out = '';
  for (let i = 0; i < n; i++) {
    const x = box[0] + rnd() * box[2];
    const y = box[1] + rnd() * box[3];
    const r = 0.6 + rnd() * 1.6;
    out += `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" fill="${color}" opacity="${fmt(0.35 + rnd() * 0.6)}"/>`;
  }
  return glow(out);
}

/** Radiating rays behind a centre point (paint only). */
export function rays(
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  count: number,
  color: string,
  opacity = 0.5,
  width = 3,
): El {
  let d = '';
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    d += `M${fmt(cx + r0 * Math.cos(a))} ${fmt(cy + r0 * Math.sin(a))} L${fmt(cx + r1 * Math.cos(a))} ${fmt(cy + r1 * Math.sin(a))} `;
  }
  return glow(
    `<path d="${d}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${opacity}"/>`,
  );
}
