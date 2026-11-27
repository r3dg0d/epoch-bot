/**
 * Animated variants. Each animation is a pure function of phase t ∈ [0, 1) and is seamless
 * (frame(0) ≡ frame(1)) — motion is restrained: rotations through a symmetry angle, steady flows,
 * gentle ripples. No brightness strobing: the validator enforces a ceiling on frame-to-frame
 * luminance change.
 */
import { emblem, EMBLEM_RING, placeEmblem } from '../art/emblem.js';
import { einTile, starPath } from '../art/glyphs.js';
import {
  C,
  W,
  circle,
  clipRect,
  dot,
  g,
  line,
  ngon,
  path,
  poly,
  rect,
  smoothClosed,
  type El,
  type Layer,
} from '../art/kit.js';
import { spiralArm } from './intelligence.js';
import { lemniscate } from './transcendence.js';
import { helix } from './transhumanism.js';
import type { AnimatedDef, Category } from './types.js';

const TAU = Math.PI * 2;
const an = (
  name: string,
  category: Category,
  priority: AnimatedDef['priority'],
  description: string,
  frames: number,
  delayMs: number,
  drawFrame: (t: number) => Layer[],
): AnimatedDef => ({ name, category, priority, description, animated: true, frames, delayMs, drawFrame });

/** Interpolate between two hex colours. */
export function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return (
    '#' +
    pa
      .map((v, i) =>
        Math.round(v + (pb[i]! - v) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));

export const animated: AnimatedDef[] = [
  an('epoch_pulse', 'branding', 2, 'The emblem with a calm ripple expanding from its ring', 36, 50, (t) => {
    const p = placeEmblem(18, 10, 92, 106);
    const [cx, cy] = p.map(EMBLEM_RING.cx, EMBLEM_RING.cy);
    const r0 = EMBLEM_RING.r * p.s;
    const rings: El[] = [];
    for (const off of [0, 0.5]) {
      const k = (t + off) % 1;
      const r = r0 + 4 + k * 14;
      const w = 4.5 * (1 - k) + 0.6;
      // Fade in over the first 15% and out towards the end, so no ring ever pops in or out.
      const vis = Math.min(1, k / 0.15) * (1 - ease(k));
      if (vis > 0.04)
        rings.push(circle(cx, cy, r, { stroke: mix('#2A2A2A', C.goldLight, vis), w, nokey: true }));
    }
    return [rings, [emblem(p, C.ivory)]];
  }),
  an(
    'singularity_spin',
    'intelligence',
    2,
    'The singularity, turning slowly around its centre',
    36,
    50,
    (t) => {
      const rot = -t * 120;
      return [
        [
          g(`rotate(${rot} 64 64)`, [
            ...[0, 120, 240].map((a) =>
              path(spiralArm(64, 64, 58, 13, a, 220), { stroke: C.ivory, w: W.line }),
            ),
            ...[60, 180, 300].map((a) =>
              path(spiralArm(64, 64, 44, 13, a, 180), { stroke: C.silver, w: W.thin }),
            ),
          ]),
        ],
        [circle(64, 64, 10, { fill: C.goldLight })],
      ];
    },
  ),
  an(
    'asi_awaken',
    'intelligence',
    2,
    'Superintelligence waking: nested forms counter-rotating around a brightening core',
    36,
    50,
    (t) => {
      const glow = 0.5 - 0.5 * Math.cos(TAU * t);
      return [
        [
          circle(64, 64, 57, { stroke: C.platinum, w: W.mid }),
          g(`rotate(${t * 60} 64 64)`, [poly(ngon(64, 64, 45, 6, 30), { stroke: C.ivory, w: W.mid })]),
          g(`rotate(${-t * 120} 64 64)`, [poly(ngon(64, 64, 31, 3, 0), { stroke: C.gold, w: W.mid })]),
        ],
        [circle(64, 64, 10 + glow * 4, { fill: mix(C.signal, '#A7D8EE', glow) })],
      ];
    },
  ),
  an(
    'accelerating',
    'reactions',
    2,
    'Chevrons streaming upward, faster and brighter as they rise',
    28,
    40,
    (t) => {
      const chevs: El[] = [];
      const gap = 32;
      for (let i = -1; i < 5; i++) {
        const y = 112 - i * gap - t * gap;
        const k = Math.min(1, Math.max(0, (112 - y) / 110));
        chevs.push(
          line(
            [
              [24, y + 24],
              [64, y],
              [104, y + 24],
            ],
            { stroke: mix(C.ember, C.goldLight, k), w: 11 },
          ),
        );
      }
      return [[clipRect(0, 2, 128, 124, chevs)]];
    },
  ),
  an('dna_rotate', 'transhumanism', 2, 'A double helix turning on its axis', 36, 50, (t) => {
    const h = helix(64, 8, 120, 28, 1.6, { phase: -TAU * t });
    return [[...h.back, ...h.rungs], h.front];
  }),
  an('mind_uploading', 'transcendence', 3, 'A mind streaming into the network, bit by bit', 36, 50, (t) => {
    const px: El[] = [];
    const lanes = [18, 40, 62, 84];
    lanes.forEach((y0, li) => {
      for (let j = 0; j < 3; j++) {
        const k = (t + j / 3 + li * 0.17) % 1;
        const x = 76 + k * 46;
        const y = y0 - k * 12;
        const s = 11 - k * 6;
        px.push(
          rect(x - s / 2, y - s / 2, s, s, 2, { fill: (li + j) % 2 ? C.signal : C.ivory, nokey: true }),
        );
      }
    });
    return [
      [
        path(
          'M50 122 V104 Q38 104 35 96 L34 86 L24 82 L31 72 L25 62 Q22 18 64 14 H70 V36 H64 V58 H70 V80 H62 V104 H60 V122 Z',
          { fill: C.ivory },
        ),
      ],
      [clipRect(70, 0, 58, 128, px)],
    ];
  }),
  an(
    'neural_activity',
    'intelligence',
    2,
    'A neural network with signals pulsing through it',
    36,
    50,
    (t) => {
      const cols: Array<Array<[number, number]>> = [
        [
          [18, 30],
          [18, 64],
          [18, 98],
        ],
        [
          [64, 22],
          [64, 50],
          [64, 78],
          [64, 106],
        ],
        [
          [110, 46],
          [110, 82],
        ],
      ];
      const edges: El[] = [];
      for (let c = 0; c < 2; c++)
        for (const a of cols[c]!)
          for (const b of cols[c + 1]!) edges.push(line([a, b], { stroke: C.platinum, w: 3.2 }));
      const routes: Array<[[number, number], [number, number], [number, number], number]> = [
        [cols[0]![0]!, cols[1]![1]!, cols[2]![0]!, 0],
        [cols[0]![2]!, cols[1]![2]!, cols[2]![1]!, 0.5],
        [cols[0]![1]!, cols[1]![0]!, cols[2]![0]!, 0.25],
        [cols[0]![1]!, cols[1]![3]!, cols[2]![1]!, 0.75],
      ];
      const pulses: El[] = [];
      const lit = new Set<string>();
      for (const [a, b, c, off] of routes) {
        const k = (t + off) % 1;
        const [p, q, u] = k < 0.5 ? [a, b, k * 2] : [b, c, (k - 0.5) * 2];
        pulses.push(dot(p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u, 5, C.goldLight, { nokey: true }));
        if (u > 0.85) lit.add(q.join());
      }
      const colors = [C.signal, C.ivory, C.gold];
      const nodes: El[] = [];
      cols.forEach((col, i) =>
        col.forEach(([x, y]) =>
          nodes.push(circle(x, y, 9, { fill: lit.has(`${x},${y}`) ? C.goldLight : colors[i]! })),
        ),
      );
      return [edges, nodes, pulses];
    },
  ),
  an(
    'breakthrough_alert',
    'ein',
    2,
    'EIN breakthrough alert: a slowly turning star with a gentle ripple',
    32,
    50,
    (t) => {
      const k = t;
      const r = 22 + k * 30;
      return [
        einTile(C.gold),
        [
          ...(() => {
            const vis = Math.min(1, k / 0.15) * (1 - ease(k));
            return vis > 0.04
              ? [
                  circle(64, 64, r, {
                    stroke: mix('#14130F', C.goldLight, vis),
                    w: 4 * (1 - k) + 0.8,
                    nokey: true,
                  }),
                ]
              : [];
          })(),
          g(`rotate(${t * 45} 64 64)`, [path(starPath(64, 64, 34, 13, 8), { fill: C.gold, nokey: true })]),
          circle(64, 64, 9, { fill: C.goldLight, nokey: true }),
        ],
      ];
    },
  ),
  an(
    'ein_processing',
    'ein',
    2,
    'EIN processing: the radar sweep of the intelligence network',
    36,
    50,
    (t) => {
      const a = t * 360;
      const blips: Array<[number, number, number]> = [
        [48, 84, 210],
        [86, 46, 40],
        [80, 82, 130],
      ];
      return [
        einTile(C.signal),
        [
          circle(64, 64, 34, { stroke: C.signal, w: 3, nokey: true }),
          circle(64, 64, 18, { stroke: C.signal, w: 3, nokey: true }),
          g(`rotate(${a} 64 64)`, [
            path('M64 64 L64 30 A34 34 0 0 1 93.4 47 Z', { fill: C.signal, nokey: true }),
          ]),
          ...blips.map(([x, y, ang]) => {
            const since = (((a + 60 - ang) % 360) + 360) % 360; // degrees since the beam passed
            const k = Math.min(1, since / 300);
            return dot(x, y, 4.5, mix(C.ivory, '#1F3440', k), { nokey: true });
          }),
          dot(64, 64, 4, C.ivory, { nokey: true }),
        ],
      ];
    },
  ),
  an('infinity_loop', 'transhumanism', 2, 'A point of light travelling an endless loop', 40, 50, (t) => {
    const pts = lemniscate(64, 64, 54, 120, 1.3);
    const at = (k: number) => pts[Math.floor((((k % 1) + 1) % 1) * pts.length) % pts.length]!;
    return [
      [path(smoothClosed(lemniscate(64, 64, 54, 64, 1.3)), { stroke: C.gold, w: W.line })],
      [
        dot(...at(t - 0.06), 4, C.goldLight, { nokey: true }),
        dot(...at(t - 0.03), 5.5, C.goldLight, { nokey: true }),
        circle(...at(t), 9, { fill: C.ivory }),
      ],
    ];
  }),
];
