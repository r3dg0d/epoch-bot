/**
 * Mascot concept exploration: six original characters drawn with the emoji kit, each with three
 * expressions, so they can be compared on equal terms (same grid, keyline and palette). Kairo was
 * selected; the others stay here as the record of the exploration and as future side characters.
 */
import { kairo } from '../emojis/art/kairo.js';
import {
  C,
  W,
  circle,
  ellipse,
  g,
  ngon,
  path,
  poly,
  rect,
  smoothClosed,
  type El,
  type Layer,
} from '../emojis/art/kit.js';

export type Expression = 'neutral' | 'happy' | 'surprised';

export interface Concept {
  key: string;
  name: string;
  archetype: string;
  personality: string;
  palette: { name: string; hex: string }[];
  draw(e: Expression): Layer[];
  /** Scores 1–5 used in the selection write-up. */
  scores: Record<
    'originality' | 'appeal' | 'recognizability' | 'expressiveness' | 'animation' | 'brand',
    number
  >;
}

const eyesFor = (e: Expression, x1: number, x2: number, y: number, col: string, size = 1): El[] => {
  const o = { nokey: true } as const;
  if (e === 'happy')
    return [x1, x2].map((x) =>
      path(`M${x - 6 * size} ${y + 2} Q${x} ${y - 7 * size} ${x + 6 * size} ${y + 2}`, {
        stroke: col,
        w: 4,
        nokey: true,
      }),
    );
  if (e === 'surprised')
    return [x1, x2].flatMap((x) => [
      circle(x, y, 7 * size, { fill: col, ...o }),
      circle(x + 2, y - 2, 2, { fill: C.ivory, ...o }),
    ]);
  return [x1, x2].map((x) =>
    rect(x - 3.5 * size, y - 6 * size, 7 * size, 12 * size, 3.5 * size, { fill: col, ...o }),
  );
};

const kairoConcept: Concept = {
  key: 'kairo',
  name: 'Kairo',
  archetype: 'Compact hovering companion',
  personality:
    'Curious, upbeat and a little earnest. Shows up early, asks good questions, celebrates other people’s breakthroughs.',
  palette: [
    { name: 'Ivory shell', hex: C.ivory },
    { name: 'Screen', hex: '#141A22' },
    { name: 'Signal eyes', hex: '#8FE3F2' },
    { name: 'Orbit gold', hex: C.gold },
    { name: 'Spark', hex: C.goldLight },
    { name: 'Fins', hex: C.platinum },
  ],
  draw: (e) =>
    kairo(
      e === 'happy'
        ? { eyes: 'happy', mouth: 'grin', blush: true, thrust: 0.6 }
        : e === 'surprised'
          ? { eyes: 'wide', mouth: 'o', thrust: 1, spark: 1.3 }
          : { eyes: 'open', mouth: 'smile', thrust: 0.6 },
    ),
  scores: { originality: 4, appeal: 5, recognizability: 5, expressiveness: 5, animation: 5, brand: 5 },
};

const lattice: Concept = {
  key: 'lattice',
  name: 'Lattice',
  archetype: 'Floating geometric construct',
  personality:
    'Calm, precise and dryly funny. Thinks in structures; rearranges its facets when it changes its mind.',
  palette: [
    { name: 'Facet ivory', hex: C.ivory },
    { name: 'Facet platinum', hex: C.platinum },
    { name: 'Lens', hex: '#6CB6DA' },
    { name: 'Satellites', hex: C.goldLight },
    { name: 'Edges', hex: C.graphite },
  ],
  draw: (e) => {
    const hex = ngon(64, 64, 44, 6, 90);
    const facets: El[] = [
      poly(hex, { fill: C.ivory }),
      ...[0, 2, 4].map((i) =>
        poly([[64, 64], hex[i]!, hex[(i + 1) % 6]!], { fill: C.platinum, nokey: true }),
      ),
      ...hex.map((p) => path(`M64 64 L${p[0]} ${p[1]}`, { stroke: C.silver, w: 1.6, nokey: true })),
    ];
    const lens: El[] =
      e === 'happy'
        ? [
            circle(64, 64, 15, { fill: '#141A22' }),
            path('M54 66 Q64 54 74 66', { stroke: '#8FE3F2', w: 4, nokey: true }),
          ]
        : [
            circle(64, 64, 15, { fill: '#141A22' }),
            circle(64, 64, e === 'surprised' ? 10 : 7, { fill: '#8FE3F2', nokey: true }),
            circle(67, 61, 2.4, { fill: C.ivory, nokey: true }),
          ];
    return [
      [path('M8 70 Q64 98 120 58', { stroke: C.gold, w: W.thin, keyScale: 0.8 })],
      facets,
      lens,
      [circle(14, 72, 6, { fill: C.goldLight }), circle(114, 56, 4.5, { fill: C.goldLight })],
    ];
  },
  scores: { originality: 4, appeal: 3, recognizability: 4, expressiveness: 2, animation: 4, brand: 4 },
};

const bloom: Concept = {
  key: 'bloom',
  name: 'Bloom',
  archetype: 'Synthetic lifeform',
  personality:
    'Gentle and wide-eyed. Grows a new filament every time it learns something, and glows when it is happy.',
  palette: [
    { name: 'Membrane', hex: '#C9B9F2' },
    { name: 'Core', hex: C.mind },
    { name: 'Sprout', hex: C.bio },
    { name: 'Filaments', hex: '#6CB6DA' },
    { name: 'Eyes', hex: '#141A22' },
  ],
  draw: (e) => {
    const body = smoothClosed(
      [
        [64, 22],
        [92, 40],
        [100, 70],
        [86, 92],
        [64, 98],
        [42, 92],
        [28, 70],
        [36, 40],
      ],
      0.9,
    );
    const tendrils: El[] = [44, 64, 84].map((x, i) =>
      path(`M${x} 94 q${i === 1 ? 0 : (x - 64) / 6} 8 ${(i - 1) * 4} 14 t${(i - 1) * 3} 12`, {
        stroke: '#6CB6DA',
        w: W.thin,
      }),
    );
    return [
      tendrils,
      [
        path(body, { fill: '#C9B9F2' }),
        ellipse(64, 72, 20, 14, { fill: C.mind, opacity: 0.45, nokey: true }),
      ],
      [
        path('M64 22 Q60 8 50 6 Q58 16 64 22Z', { fill: C.bio }),
        path('M64 22 Q70 10 80 10 Q72 18 64 22Z', { fill: C.bio }),
      ],
      eyesFor(e, 52, 76, 58, '#141A22', 1.2),
      e === 'happy'
        ? [
            ellipse(44, 70, 4, 2.6, { fill: '#E98BB3', nokey: true }),
            ellipse(84, 70, 4, 2.6, { fill: '#E98BB3', nokey: true }),
          ]
        : [],
    ];
  },
  scores: { originality: 4, appeal: 4, recognizability: 3, expressiveness: 4, animation: 4, brand: 3 },
};

const vela: Concept = {
  key: 'vela',
  name: 'Vela',
  archetype: 'Miniature explorer',
  personality:
    'Brave, practical and always packed. Plants a flag on every new idea and logs field notes for everyone else.',
  palette: [
    { name: 'Suit', hex: C.ivory },
    { name: 'Dome', hex: '#A9DDEC' },
    { name: 'Mind orb', hex: C.goldLight },
    { name: 'Pack', hex: C.graphite },
    { name: 'Flag', hex: C.ember },
  ],
  draw: (e) => [
    [
      path('M96 30 L96 74', { stroke: C.silver, w: W.thin }),
      poly(
        [
          [96, 30],
          [116, 36],
          [96, 42],
        ],
        { fill: C.ember },
      ),
    ],
    [rect(34, 60, 60, 46, 16, { fill: C.ivory }), rect(86, 66, 14, 30, 6, { fill: C.graphite })],
    [
      circle(64, 50, 30, { fill: '#A9DDEC', opacity: 0.9 }),
      circle(64, 54, 14, { fill: C.goldLight, nokey: true }),
    ],
    eyesFor(e, 57, 71, 53, '#141A22', 0.6),
    [
      path('M44 34 Q50 26 60 24', { stroke: '#FFFFFF', w: 3, nokey: true }),
      rect(42, 102, 16, 10, 5, { fill: C.graphite }),
      rect(70, 102, 16, 10, 5, { fill: C.graphite }),
    ],
  ],
  scores: { originality: 3, appeal: 4, recognizability: 3, expressiveness: 3, animation: 3, brand: 3 },
};

const glyph: Concept = {
  key: 'glyph',
  name: 'Glyph',
  archetype: 'Expressive digital intelligence',
  personality: 'Quick, playful and a bit chaotic. Lives in the Epoch ring and speaks in pixels.',
  palette: [
    { name: 'Ring', hex: C.gold },
    { name: 'Field', hex: '#141A22' },
    { name: 'Pixels', hex: '#8FE3F2' },
    { name: 'Spark', hex: C.goldLight },
  ],
  draw: (e) => {
    const px = (x: number, y: number) =>
      rect(28 + x * 9, 34 + y * 9, 8, 8, 1.6, { fill: '#8FE3F2', nokey: true });
    const eyes =
      e === 'happy'
        ? [
            [1, 2],
            [2, 1],
            [3, 2],
            [5, 2],
            [6, 1],
            [7, 2],
          ]
        : e === 'surprised'
          ? [
              [1, 1],
              [2, 1],
              [1, 2],
              [2, 2],
              [6, 1],
              [7, 1],
              [6, 2],
              [7, 2],
            ]
          : [
              [2, 1],
              [2, 2],
              [6, 1],
              [6, 2],
            ];
    const mouthPx =
      e === 'surprised'
        ? [
            [4, 5],
            [4, 6],
          ]
        : [
            [2, 5],
            [3, 6],
            [4, 6],
            [5, 6],
            [6, 5],
          ];
    return [
      [circle(64, 64, 48, { fill: '#141A22' })],
      [circle(64, 64, 48, { stroke: C.gold, w: W.line })],
      [...eyes, ...mouthPx].map(([x, y]) => px(x!, y!)),
      [g('translate(0 0)', [circle(104, 26, 5, { fill: C.goldLight })])],
    ];
  },
  scores: { originality: 3, appeal: 3, recognizability: 4, expressiveness: 4, animation: 5, brand: 4 },
};

const axon: Concept = {
  key: 'axon',
  name: 'Axon',
  archetype: 'Post-biological creature',
  personality:
    'Thoughtful, quietly mischievous, very fast. Its dendrites twitch when it is about to have an idea.',
  palette: [
    { name: 'Soma', hex: C.ivory },
    { name: 'Dendrites', hex: C.mind },
    { name: 'Myelin', hex: C.goldLight },
    { name: 'Circuit freckles', hex: '#6CB6DA' },
    { name: 'Eyes', hex: '#141A22' },
  ],
  draw: (e) => [
    [
      path('M44 46 L32 24 M32 24 L22 20 M32 24 L30 12', { stroke: C.mind, w: W.mid }),
      path('M84 46 L96 24 M96 24 L106 20 M96 24 L98 12', { stroke: C.mind, w: W.mid }),
      path('M88 90 Q108 96 112 112', { stroke: C.silver, w: W.mid }),
    ],
    [
      path(
        smoothClosed(
          [
            [64, 36],
            [90, 48],
            [96, 74],
            [84, 96],
            [64, 102],
            [44, 96],
            [32, 74],
            [38, 48],
          ],
          0.9,
        ),
        { fill: C.ivory },
      ),
    ],
    [ellipse(100, 100, 5, 3.4, { fill: C.goldLight }), ellipse(109, 108, 4.4, 3, { fill: C.goldLight })],
    eyesFor(e, 54, 74, 66, '#141A22', 1.1),
    [
      circle(46, 82, 1.8, { fill: '#6CB6DA', nokey: true }),
      circle(51, 86, 1.8, { fill: '#6CB6DA', nokey: true }),
      circle(82, 82, 1.8, { fill: '#6CB6DA', nokey: true }),
    ],
  ],
  scores: { originality: 5, appeal: 3, recognizability: 4, expressiveness: 3, animation: 4, brand: 3 },
};

export const CONCEPTS: readonly Concept[] = [kairoConcept, lattice, bloom, vela, glyph, axon];

export const total = (c: Concept) => Object.values(c.scores).reduce((a, b) => a + b, 0);
