/**
 * Shared motifs of the EPOCH icon system: the Synth (the community's synthetic-humanoid mascot),
 * documents, magnifier, badges, hands, brain, nodes and the 20XX numerals. Reusing these keeps
 * proportions, stroke weights and silhouettes consistent across the collection.
 */
import {
  C,
  W,
  circle,
  dot,
  g,
  line,
  ngon,
  path,
  rect,
  roundedPoly,
  smoothClosed,
  type El,
  type PaintOpts,
} from './kit.js';

// ── The Synth ────────────────────────────────────────────────────────────────

export type Eyes =
  | 'calm'
  | 'happy'
  | 'sad'
  | 'wide'
  | 'flat'
  | 'up'
  | 'stars'
  | 'shades'
  | 'closed'
  | 'goggles'
  | 'angry'
  | 'side';
export type Mouth = 'none' | 'line' | 'smile' | 'grin' | 'open' | 'o' | 'frown' | 'smirk' | 'wavy';

export interface SynthOpts {
  eyes?: Eyes;
  mouth?: Mouth;
  /** Visor tint behind the eyes. */
  visor?: string;
  eyeColor?: string;
  /** Antenna tilt in degrees (droops when sad). */
  antenna?: number;
  /** Head colour. */
  head?: string;
}

/** Head geometry (shared so add-ons can align to it). */
export const SYNTH = { x: 22, y: 34, w: 84, h: 74, r: 28, cx: 64, eyeY: 68, visorY: 54, visorH: 28 } as const;

/** Head shell + antenna + ear pods (one keylined layer). */
export function synthShell(o: SynthOpts = {}): El[] {
  const tilt = o.antenna ?? 0;
  return [
    circle(20, 72, 9, { fill: C.platinum }),
    circle(108, 72, 9, { fill: C.platinum }),
    g(`rotate(${tilt} 70 36)`, [path('M66 36 L70 6 L74 36 Z', { fill: o.head ?? C.ivory })]),
    rect(SYNTH.x, SYNTH.y, SYNTH.w, SYNTH.h, SYNTH.r, { fill: o.head ?? C.ivory }),
  ];
}

/** Visor, eyes and mouth (drawn inside the shell; no keyline of their own). */
export function synthFace(o: SynthOpts = {}): El[] {
  const eye = o.eyeColor ?? C.signal;
  const els: El[] = [];
  const vy = SYNTH.visorY;
  if (o.eyes !== 'goggles')
    els.push(rect(32, vy, 64, SYNTH.visorH, 14, { fill: o.visor ?? C.obsidian, nokey: true }));
  const ey = SYNTH.eyeY;
  const L = 48;
  const R = 80;
  const nk = { nokey: true } as const;
  switch (o.eyes ?? 'calm') {
    case 'calm':
      els.push(
        rect(L - 5, ey - 7, 10, 14, 5, { fill: eye, ...nk }),
        rect(R - 5, ey - 7, 10, 14, 5, { fill: eye, ...nk }),
      );
      break;
    case 'wide':
      els.push(circle(L, ey, 8, { fill: eye, ...nk }), circle(R, ey, 8, { fill: eye, ...nk }));
      els.push(dot(L, ey, 3, C.obsidian, nk), dot(R, ey, 3, C.obsidian, nk));
      break;
    case 'happy':
      for (const x of [L, R])
        els.push(
          path(`M${x - 8} ${ey + 4} Q${x} ${ey - 10} ${x + 8} ${ey + 4}`, { stroke: eye, w: 5, ...nk }),
        );
      break;
    case 'sad':
      els.push(path(`M${L - 8} ${ey - 2} Q${L} ${ey + 8} ${L + 8} ${ey + 2}`, { stroke: eye, w: 5, ...nk }));
      els.push(path(`M${R - 8} ${ey + 2} Q${R} ${ey + 8} ${R + 8} ${ey - 2}`, { stroke: eye, w: 5, ...nk }));
      break;
    case 'flat':
      els.push(
        line(
          [
            [L - 8, ey + 3],
            [L + 7, ey + 5],
          ],
          { stroke: eye, w: 5, ...nk },
        ),
      );
      els.push(
        line(
          [
            [R - 7, ey + 5],
            [R + 8, ey + 3],
          ],
          { stroke: eye, w: 5, ...nk },
        ),
      );
      break;
    case 'closed':
      els.push(
        line(
          [
            [L - 8, ey],
            [L + 8, ey],
          ],
          { stroke: eye, w: 5, ...nk },
        ),
      );
      els.push(
        line(
          [
            [R - 8, ey],
            [R + 8, ey],
          ],
          { stroke: eye, w: 5, ...nk },
        ),
      );
      break;
    case 'angry':
      els.push(
        path(`M${L - 8} ${ey - 5} L${L + 8} ${ey + 1} L${L + 8} ${ey + 6} L${L - 6} ${ey + 6} Z`, {
          fill: eye,
          ...nk,
        }),
      );
      els.push(
        path(`M${R + 8} ${ey - 5} L${R - 8} ${ey + 1} L${R - 8} ${ey + 6} L${R + 6} ${ey + 6} Z`, {
          fill: eye,
          ...nk,
        }),
      );
      break;
    case 'up':
      els.push(
        rect(L - 3, ey - 9, 10, 12, 5, { fill: eye, ...nk }),
        rect(R - 1, ey - 9, 10, 12, 5, { fill: eye, ...nk }),
      );
      break;
    case 'side':
      els.push(
        rect(L + 1, ey - 6, 10, 13, 5, { fill: eye, ...nk }),
        rect(R + 3, ey - 6, 10, 13, 5, { fill: eye, ...nk }),
      );
      break;
    case 'stars':
      for (const x of [L, R]) els.push(path(starPath(x, ey, 10, 4.2, 4), { fill: C.gold, ...nk }));
      break;
    case 'shades':
      els.push(
        path(
          `M30 ${vy + 2} H98 L94 ${vy + 22} Q92 ${vy + 27} 86 ${vy + 27} H72 Q66 ${vy + 27} 64 ${vy + 14} Q62 ${vy + 27} 56 ${vy + 27} H42 Q36 ${vy + 27} 34 ${vy + 22} Z`,
          {
            fill: C.obsidian,
            ...nk,
          },
        ),
        line(
          [
            [38, vy + 8],
            [50, vy + 8],
          ],
          { stroke: C.goldLight, w: 3.5, ...nk },
        ),
        line(
          [
            [72, vy + 8],
            [84, vy + 8],
          ],
          { stroke: C.goldLight, w: 3.5, ...nk },
        ),
      );
      break;
    case 'goggles':
      els.push(rect(26, vy + 10, 76, 8, 4, { fill: C.graphite, nokey: true }));
      for (const x of [L, R]) {
        els.push(circle(x, ey, 13, { fill: C.obsidian, stroke: C.gold, w: 4.5, ...nk }));
        els.push(dot(x + 1, ey + 1, 4.5, eye, nk), dot(x - 4, ey - 4, 2.2, C.ivory, nk));
      }
      break;
  }
  const my = 95;
  const mk = { stroke: C.obsidian, w: 4.5, nokey: true } as const;
  switch (o.mouth ?? 'line') {
    case 'none':
      break;
    case 'line':
      els.push(
        line(
          [
            [56, my],
            [72, my],
          ],
          mk,
        ),
      );
      break;
    case 'smile':
      els.push(path(`M52 ${my - 3} Q64 ${my + 7} 76 ${my - 3}`, mk));
      break;
    case 'smirk':
      els.push(path(`M54 ${my + 1} Q66 ${my + 3} 76 ${my - 5}`, mk));
      break;
    case 'grin':
      els.push(
        path(`M48 ${my - 5} H80 Q78 ${my + 8} 64 ${my + 8} Q50 ${my + 8} 48 ${my - 5} Z`, {
          fill: C.obsidian,
          nokey: true,
        }),
      );
      break;
    case 'open':
      els.push(
        path(`M50 ${my - 5} H78 Q77 ${my + 9} 64 ${my + 9} Q51 ${my + 9} 50 ${my - 5} Z`, {
          fill: C.obsidian,
          nokey: true,
        }),
      );
      els.push(path(`M56 ${my + 6} Q64 ${my + 1} 72 ${my + 6}`, { stroke: C.alert, w: 3.5, nokey: true }));
      break;
    case 'o':
      els.push(circle(64, my + 1, 6, { fill: C.obsidian, nokey: true }));
      break;
    case 'frown':
      els.push(path(`M53 ${my + 4} Q64 ${my - 5} 75 ${my + 4}`, mk));
      break;
    case 'wavy':
      els.push(path(`M50 ${my} Q54 ${my - 4} 58 ${my} T66 ${my} T74 ${my} T80 ${my}`, { ...mk, w: 4 }));
      break;
  }
  return els;
}

export const synth = (o: SynthOpts = {}): El[] => [...synthShell(o), ...synthFace(o)];

// ── Hands ───────────────────────────────────────────────────────────────────

/**
 * A synthetic hand giving a thumbs-up, drawn in a 44×50 local box (thumb at top-left).
 * Transform it into place; `down` rotates it into a thumbs-down.
 */
export function thumb(x: number, y: number, scale = 1, down = false, color: string = C.platinum): El[] {
  const t = `translate(${x} ${y}) scale(${scale})${down ? ' rotate(180 22 25)' : ''}`;
  return [
    g(t, [
      rect(4, 0, 13, 28, 6.5, { fill: color }),
      rect(0, 18, 34, 30, 9, { fill: color }),
      rect(32, 22, 10, 24, 3, { fill: C.silver }),
      line(
        [
          [13, 28],
          [33, 28],
        ],
        { stroke: C.graphite, w: 3, nokey: true },
      ),
      line(
        [
          [13, 37],
          [33, 37],
        ],
        { stroke: C.graphite, w: 3, nokey: true },
      ),
    ]),
  ];
}

/** Open synthetic palm (fingers up) in a 48×58 local box. */
export function palm(x: number, y: number, scale = 1, color: string = C.platinum, rot = 0): El[] {
  return [
    g(`translate(${x} ${y}) scale(${scale}) rotate(${rot} 24 34)`, [
      rect(3, 10, 9, 26, 4.5, { fill: color }),
      rect(14, 0, 9, 32, 4.5, { fill: color }),
      rect(25, 2, 9, 30, 4.5, { fill: color }),
      rect(36, 10, 9, 26, 4.5, { fill: color }),
      rect(2, 26, 44, 30, 12, { fill: color }),
      dot(24, 41, 4.5, C.signal, { nokey: true }),
    ]),
  ];
}

// ── Documents & instruments ──────────────────────────────────────────────────────

/** A paper with folded corner. Box x..x+w, y..y+h. */
export function doc(
  x: number,
  y: number,
  w: number,
  h: number,
  o: { fill?: string; lines?: number; dashed?: boolean; lineColor?: string } = {},
): El[] {
  const f = Math.min(22, w * 0.32);
  const body = `M${x + 6} ${y} H${x + w - f} L${x + w} ${y + f} V${y + h - 6} Q${x + w} ${y + h} ${x + w - 6} ${y + h} H${x + 6} Q${x} ${y + h} ${x} ${y + h - 6} V${y + 6} Q${x} ${y} ${x + 6} ${y} Z`;
  const els: El[] = [];
  if (o.dashed) {
    els.push(path(body, { stroke: o.fill ?? C.ivory, w: W.mid, dash: '9 7', cap: 'butt' }));
  } else {
    els.push(path(body, { fill: o.fill ?? C.ivory }));
  }
  els.push(
    path(`M${x + w - f} ${y} V${y + f - 4} Q${x + w - f} ${y + f} ${x + w - f + 4} ${y + f} H${x + w}`, {
      fill: C.platinum,
      stroke: C.obsidian,
      w: 2.5,
      nokey: true,
    }),
  );
  const n = o.lines ?? 3;
  for (let i = 0; i < n; i++) {
    const ly = y + f + 8 + i * 12;
    if (ly > y + h - 10) break;
    const lw = i === n - 1 ? (w - 24) * 0.6 : w - 24;
    els.push(
      line(
        [
          [x + 12, ly],
          [x + 12 + lw, ly],
        ],
        { stroke: o.lineColor ?? C.silver, w: 5, nokey: true },
      ),
    );
  }
  return els;
}

/** Magnifying glass: lens centre (cx, cy), radius r; handle towards the bottom-right. */
export function magnifier(cx: number, cy: number, r: number, o: { lens?: string; rim?: string } = {}): El[] {
  const a = Math.SQRT1_2;
  const hx = cx + r * a;
  const hy = cy + r * a;
  return [
    line(
      [
        [hx + 2, hy + 2],
        [hx + r * 0.72, hy + r * 0.72],
      ],
      { stroke: C.silver, w: 11 },
    ),
    circle(cx, cy, r, { fill: o.lens ?? 'none', stroke: o.rim ?? C.ivory, w: W.line }),
  ];
}

/** Check mark stroke inside a box centred at (cx, cy) of size s. */
export const check = (cx: number, cy: number, s: number, color: string, o: PaintOpts = {}) =>
  line(
    [
      [cx - s * 0.45, cy + s * 0.02],
      [cx - s * 0.12, cy + s * 0.33],
      [cx + s * 0.45, cy - s * 0.3],
    ],
    { stroke: color, w: W.line, ...o },
  );

/** Circular badge for the bottom-right corner (modifier slot). */
export function cornerBadge(fill: string, content: El[], cx = 99, cy = 99, r = 25): El[] {
  return [circle(cx, cy, r, { fill }), ...content];
}

/** EIN status tile: obsidian hexagon with a platinum rim. */
export function einTile(rim: string = C.platinum): El[] {
  return [path(roundedPoly(ngon(64, 64, 60, 6, 90), 10), { fill: C.obsidian, stroke: rim, w: 5 })];
}

/** Four- or n-pointed star path. */
export function starPath(cx: number, cy: number, R: number, r: number, points = 4, rot = 0): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 ? r : R;
    const ang = ((rot + (180 / points) * i) * Math.PI) / 180;
    pts.push(`${(cx + rr * Math.sin(ang)).toFixed(2)} ${(cy - rr * Math.cos(ang)).toFixed(2)}`);
  }
  return `M${pts.join(' L')} Z`;
}

/** Small four-point sparkle. */
export const sparkle = (cx: number, cy: number, R: number, color: string = C.goldLight, o: PaintOpts = {}) =>
  path(starPath(cx, cy, R, R * 0.32, 4), { fill: color, ...o });

/** Node graph helper: edges then nodes. */
export function graph(
  nodes: Array<[number, number]>,
  edges: Array<[number, number]>,
  o: {
    edge?: string;
    node?: string;
    r?: number;
    w?: number;
    hub?: number;
    hubColor?: string;
    nokey?: boolean;
  } = {},
): El[] {
  const nk = o.nokey ? { nokey: true } : {};
  const els: El[] = edges.map(([a, b]) =>
    line([nodes[a]!, nodes[b]!], { stroke: o.edge ?? C.ivory, w: o.w ?? W.thin, ...nk }),
  );
  nodes.forEach(([x, y], i) =>
    els.push(
      circle(x, y, i === o.hub ? (o.r ?? 7) * 1.5 : (o.r ?? 7), {
        fill: i === o.hub ? (o.hubColor ?? C.signal) : (o.node ?? C.signal),
        ...nk,
      }),
    ),
  );
  return els;
}

// ── Brain ────────────────────────────────────────────────────────────────────

/** Side-view brain outline (scalloped) fitted to a box; returns the outline path. */
export function brainPath(x: number, y: number, w: number, h: number): string {
  // Unit-box control points (frontal lobe on the left), with alternating radii for the gyri.
  const base: Array<[number, number]> = [
    [0.06, 0.62],
    [0.02, 0.42],
    [0.1, 0.22],
    [0.26, 0.08],
    [0.44, 0.02],
    [0.62, 0.04],
    [0.78, 0.12],
    [0.92, 0.28],
    [0.98, 0.48],
    [0.94, 0.66],
    [0.84, 0.78],
    [0.7, 0.8],
    [0.62, 0.92],
    [0.5, 0.94],
    [0.42, 0.84],
    [0.28, 0.86],
    [0.14, 0.8],
  ];
  return smoothClosed(base.map(([u, v]) => [x + u * w, y + v * h]));
}

/** Gyri fold lines for a brain fitted to the same box. */
export function brainFolds(
  x: number,
  y: number,
  w: number,
  h: number,
  color: string = C.silver,
  wd = 4,
): El[] {
  const P = (u: number, v: number) => `${(x + u * w).toFixed(1)} ${(y + v * h).toFixed(1)}`;
  const o = { stroke: color, w: wd, nokey: true } as const;
  return [
    path(`M${P(0.3, 0.12)} Q${P(0.36, 0.3)} ${P(0.26, 0.42)} T${P(0.24, 0.68)}`, o),
    path(`M${P(0.52, 0.06)} Q${P(0.46, 0.24)} ${P(0.56, 0.36)} T${P(0.5, 0.6)} T${P(0.56, 0.8)}`, o),
    path(`M${P(0.76, 0.16)} Q${P(0.68, 0.3)} ${P(0.78, 0.42)} T${P(0.8, 0.64)}`, o),
    path(`M${P(0.1, 0.5)} Q${P(0.2, 0.52)} ${P(0.24, 0.46)}`, o),
  ];
}

// ── Numerals (2030 / 2050 / 2100) ─────────────────────────────────────────────

/** Geometric numerals on a 26×40 cell, stroke-drawn. */
const DIGITS: Record<string, string> = {
  '0': 'M13 0 Q26 0 26 13 V27 Q26 40 13 40 Q0 40 0 27 V13 Q0 0 13 0 Z',
  '1': 'M5 9 L15 0 V40',
  '2': 'M1 10 Q2 0 13 0 Q25 0 25 11 Q25 18 17 25 L1 40 H26',
  '3': 'M1 4 Q5 0 13 0 Q25 0 25 10 Q25 19 12 19 Q26 19 26 29 Q26 40 13 40 Q4 40 0 35',
  '5': 'M25 0 H3 L1 18 Q6 15 13 15 Q26 15 26 27.5 Q26 40 13 40 Q4 40 0 35',
};

export function numeral(text: string, x: number, y: number, scale: number, color: string, w = 7): El[] {
  return [...text].map((ch, i) =>
    g(`translate(${x + i * 36 * scale} ${y}) scale(${scale})`, [
      path(DIGITS[ch] ?? '', { stroke: color, w: w / scale, keyScale: 1 / scale }),
    ]),
  );
}
