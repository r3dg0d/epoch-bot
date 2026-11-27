import { check, cornerBadge, doc, magnifier, sparkle, starPath } from '../art/glyphs.js';
import {
  C,
  W,
  arc,
  circle,
  dot,
  ellipse,
  g,
  line,
  ngon,
  path,
  poly,
  polar,
  rect,
  type El,
} from '../art/kit.js';
import { spiralArm, arrow } from './intelligence.js';
import { st, type StaticDef } from './types.js';

/** A clock face (for "pending/preliminary" badges). */
export const clockGlyph = (cx: number, cy: number) => [
  line(
    [
      [cx, cy - 11],
      [cx, cy],
      [cx + 8, cy + 5],
    ],
    { stroke: C.obsidian, w: 5, nokey: true },
  ),
];

/** A small spiral galaxy. */
export function galaxy(cx: number, cy: number, r: number, color: string): El[] {
  return [
    path(spiralArm(cx, cy, r, r * 0.18, 0, 260), { stroke: color, w: W.thin }),
    path(spiralArm(cx, cy, r, r * 0.18, 180, 260), { stroke: color, w: W.thin }),
    circle(cx, cy, r * 0.22, { fill: C.ivory }),
  ];
}

export const science: StaticDef[] = [
  st('science', 'science', 1, 'Science: a minimalist atomic structure', () => [
    [0, 60, 120].map((a) =>
      ellipse(64, 64, 58, 21, { stroke: C.ivory, w: W.mid, transform: `rotate(${a} 64 64)` }),
    ),
    [
      circle(64, 64, 12, { fill: C.signal }),
      dot(...onOrbit(0, 2.6), 7, C.gold),
      dot(...onOrbit(120, 0.4), 7, C.gold),
    ],
  ]),
  st('research', 'science', 1, 'Research: a paper under the magnifying glass', () => [
    doc(12, 6, 74, 100, { lines: 5 }),
    magnifier(84, 82, 24, { rim: C.signal }),
  ]),
  st('breakthrough', 'science', 1, 'Breakthrough: a form breaking through a barrier', () => [
    [
      poly(
        [
          [54, 8],
          [74, 8],
          [74, 40],
          [66, 50],
          [72, 56],
          [54, 58],
        ],
        { fill: C.platinum },
      ),
      poly(
        [
          [54, 72],
          [72, 70],
          [66, 78],
          [74, 88],
          [74, 120],
          [54, 120],
        ],
        { fill: C.platinum },
      ),
      poly(
        [
          [90, 34],
          [100, 40],
          [92, 46],
        ],
        { fill: C.platinum },
      ),
      poly(
        [
          [94, 84],
          [104, 92],
          [92, 96],
        ],
        { fill: C.platinum },
      ),
      poly(
        [
          [104, 58],
          [112, 62],
          [104, 68],
        ],
        { fill: C.platinum },
      ),
    ],
    arrow([8, 64], [112, 64], C.gold, 18, 10),
  ]),
  st('peer_reviewed', 'science', 1, 'Peer reviewed: a paper with the seal of review', () => [
    doc(12, 6, 78, 104, { lines: 5 }),
    cornerBadge(C.bio, [check(99, 99, 26, C.obsidian, { nokey: true, w: 6.5 })]),
  ]),
  st('preprint', 'science', 2, 'Preprint: a paper not yet peer reviewed', () => [
    doc(12, 6, 78, 104, { lines: 5, dashed: true }),
    cornerBadge(C.amber, clockGlyph(99, 101)),
  ]),
  st('hypothesis', 'science', 2, 'Hypothesis: an idea taking shape', () => [
    [
      line([polar(64, 50, 40, -50), polar(64, 50, 46, -50)], { stroke: C.gold, w: W.thin }),
      line([polar(64, 50, 40, 0), polar(64, 50, 46, 0)], { stroke: C.gold, w: W.thin }),
      line([polar(64, 50, 40, 50), polar(64, 50, 46, 50)], { stroke: C.gold, w: W.thin }),
    ],
    [
      rect(50, 94, 28, 24, 5, { fill: C.platinum }),
      path('M64 12 Q98 12 98 46 Q98 64 84 76 Q78 82 78 92 H50 Q50 82 44 76 Q30 64 30 46 Q30 12 64 12 Z', {
        fill: C.ivory,
      }),
      path('M52 78 L58 52 L64 64 L70 52 L76 78', { stroke: C.gold, w: 4.5, nokey: true }),
      line(
        [
          [50, 104],
          [78, 104],
        ],
        { stroke: C.graphite, w: 3, nokey: true },
      ),
    ],
  ]),
  st('experiment', 'science', 2, 'Experiment: a laboratory flask', () => {
    const body = 'M52 14 V46 L16 106 Q12 118 26 118 H102 Q116 118 112 106 L76 46 V14';
    return [
      [
        path(body + ' Z', { fill: C.obsidian, stroke: C.ivory, w: W.mid }),
        line(
          [
            [44, 12],
            [84, 12],
          ],
          { stroke: C.ivory, w: W.line },
        ),
      ],
      [
        path('M32 80 H96 L112 106 Q116 118 102 118 H26 Q12 118 16 106 Z', { fill: C.bio, nokey: true }),
        path(body, { stroke: C.ivory, w: W.mid, nokey: true }),
        dot(54, 98, 5, C.ivory, { nokey: true }),
        dot(72, 104, 3.5, C.ivory, { nokey: true }),
        dot(64, 64, 4, C.bio, { nokey: true }),
        dot(58, 48, 3, C.bio, { nokey: true }),
      ],
    ];
  }),
  st('quantum', 'science', 2, 'Quantum: lobed orbitals around a nucleus', () => [
    [0, 60, 120].flatMap((a, i) => {
      const c = i === 1 ? C.signal : C.mind;
      return [
        ellipse(64, 34, 13, 26, { fill: c, transform: `rotate(${a} 64 64)` }),
        ellipse(64, 94, 13, 26, { fill: c, transform: `rotate(${a} 64 64)` }),
      ];
    }),
    [circle(64, 64, 10, { fill: C.ivory })],
  ]),
  st('fusion', 'science', 2, 'Fusion: two nuclei converging', () => {
    const nucleus = (cx: number, cy: number): El[] => [
      circle(cx - 6, cy - 6, 9, { fill: C.ivory }),
      circle(cx + 7, cy - 3, 9, { fill: C.signal }),
      circle(cx - 1, cy + 8, 9, { fill: C.ivory }),
    ];
    return [
      [...nucleus(22, 34), ...nucleus(106, 94)],
      [
        line(
          [
            [40, 48],
            [52, 58],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
        line(
          [
            [88, 80],
            [76, 70],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
      ],
      [
        path(starPath(64, 64, 26, 9, 8), { fill: C.ember }),
        circle(64, 64, 8, { fill: C.goldLight, nokey: true }),
      ],
    ];
  }),
  st('nanotech', 'science', 3, 'Nanotechnology: a molecular lattice', () => {
    const R = 17;
    const centers: Array<[number, number]> = [[64, 64], ...ngon(64, 64, R * Math.sqrt(3), 6, 0)];
    const verts = new Map<string, [number, number]>();
    const hexes = centers.map(([x, y]) => {
      const v = ngon(x, y, R, 6, 30);
      v.forEach((p) => verts.set(`${Math.round(p[0])},${Math.round(p[1])}`, p));
      return poly(v, { stroke: C.platinum, w: 4 });
    });
    return [
      hexes,
      [...verts.values()].map(([x, y]) => dot(x, y, 4.2, C.signal, { nokey: true })),
      [poly(ngon(64, 64, R, 6, 30), { fill: C.signal })],
    ];
  }),
  st('space', 'science', 1, 'Space: a planet on its orbit', () => [
    [ellipse(64, 66, 58, 26, { stroke: C.platinum, w: W.thin, transform: 'rotate(-20 64 66)' })],
    [circle(64, 66, 20, { fill: C.gold })],
    [
      circle(...polar(64, 66, 44, 230), 10, { fill: C.signal }),
      sparkle(104, 18, 9, C.ivory),
      sparkle(20, 108, 7, C.ivory),
    ],
  ]),
  st('rocket', 'science', 1, 'A rocket: an elegant spacecraft ascending', () => [
    [
      g('rotate(38 64 64)', [
        path('M54 96 Q64 130 74 96 Z', { fill: C.ember }),
        poly(
          [
            [48, 70],
            [30, 96],
            [48, 94],
          ],
          { fill: C.silver },
        ),
        poly(
          [
            [80, 70],
            [98, 96],
            [80, 94],
          ],
          { fill: C.silver },
        ),
        path('M64 2 Q84 22 84 58 V94 H44 V58 Q44 22 64 2 Z', { fill: C.ivory }),
        path('M56 98 Q64 116 72 98 Z', { fill: C.goldLight, nokey: true }),
        circle(64, 48, 10, { fill: C.obsidian, nokey: true }),
        circle(64, 48, 6, { fill: C.signal, nokey: true }),
        line(
          [
            [44, 80],
            [84, 80],
          ],
          { stroke: C.silver, w: 3.5, nokey: true },
        ),
      ]),
    ],
  ]),
  st('moonbase', 'science', 2, 'Moonbase: a habitat on the lunar surface', () => [
    [
      path('M2 122 Q64 88 126 122 Z', { fill: C.platinum }),
      dot(26, 114, 4, C.silver, { nokey: true }),
      dot(100, 112, 5, C.silver, { nokey: true }),
    ],
    [
      path('M30 104 A28 28 0 0 1 86 104 Z', { fill: C.ivory }),
      path('M36 92 H80', { stroke: C.signal, w: 4.5, nokey: true }),
      rect(52, 94, 12, 10, 2, { fill: C.graphite, nokey: true }),
      line(
        [
          [100, 104],
          [100, 66],
        ],
        { stroke: C.silver, w: W.thin },
      ),
      path('M90 68 Q100 52 112 62 Z', { fill: C.silver }),
    ],
    [
      circle(98, 24, 12, { fill: C.signal }),
      path('M92 18 Q98 22 96 28 Q102 30 104 24', { stroke: C.bio, w: 3.5, nokey: true }),
    ],
  ]),
  st('mars', 'science', 1, 'Mars: the red planet with a subtle orbital ring', () => [
    [g('translate(64 66) rotate(-16)', [path('M-62 0 A62 20 0 0 1 62 0', { stroke: C.platinum, w: 3 })])],
    [
      circle(64, 66, 44, { fill: C.rust }),
      path('M32 50 Q46 42 56 52 Q64 60 80 54', { stroke: '#A4512F', w: 6, nokey: true }),
      path('M42 84 Q56 78 70 88', { stroke: '#A4512F', w: 5, nokey: true }),
      circle(86, 78, 6, { fill: '#A4512F', nokey: true }),
      path('M48 26 Q64 22 78 26', { stroke: C.ivory, w: 5, nokey: true }),
    ],
    [
      g('translate(64 66) rotate(-16)', [path('M62 0 A62 20 0 0 1 -62 0', { stroke: C.platinum, w: 3 })]),
      circle(...marsMoon(), 6, { fill: C.platinum }),
    ],
  ]),
  st('dyson_sphere', 'science', 2, 'A Dyson sphere: a star enclosed by a geometric megastructure', () => [
    [circle(64, 64, 54, { stroke: C.ivory, w: W.mid, dash: '24 7', cap: 'butt' })],
    [
      circle(64, 64, 28, { fill: C.gold }),
      circle(64, 64, 14, { fill: C.goldLight, nokey: true }),
      ellipse(64, 64, 26, 54, { stroke: C.platinum, w: 3.5, dash: '16 6', cap: 'butt', nokey: true }),
      ellipse(64, 64, 54, 18, { stroke: C.platinum, w: 3.5, dash: '16 6', cap: 'butt', nokey: true }),
    ],
  ]),
  st('black_hole', 'science', 2, 'A black hole: gravity bending light around nothing', () => [
    [ellipse(64, 70, 60, 16, { stroke: C.ember, w: W.mid })],
    [path(arc(64, 70, 38, 280, 440), { stroke: C.goldLight, w: W.mid })],
    [circle(64, 70, 28, { fill: C.obsidian, stroke: C.ivory, w: 3.5 })],
    [path('M4 70 A60 16 0 0 0 124 70', { stroke: C.ember, w: W.mid })],
  ]),
  st('wormhole', 'science', 3, 'A wormhole: a tunnel through spacetime', () => {
    const grid = { stroke: C.mind, w: 3.5 } as const;
    return [
      [
        path('M10 18 C56 50 56 78 10 110', { stroke: C.mind, w: W.mid }),
        path('M118 18 C72 50 72 78 118 110', { stroke: C.mind, w: W.mid }),
        path('M38 22 C60 50 60 78 38 106', grid),
        path('M90 22 C68 50 68 78 90 106', grid),
        ellipse(64, 18, 54, 12, { stroke: C.signal, w: W.mid }),
        ellipse(64, 110, 54, 12, { stroke: C.signal, w: W.mid }),
        ellipse(64, 64, 12, 4, { stroke: C.ivory, w: 3.5 }),
      ],
    ];
  }),
  st('civilization', 'science', 2, 'Civilisation: a futuristic skyline', () => {
    const towers: Array<[number, number, number, string]> = [
      [8, 20, 50, C.silver],
      [30, 20, 76, C.platinum],
      [76, 20, 62, C.platinum],
      [98, 22, 84, C.silver],
    ];
    return [
      [
        ...towers.map(([x, w, h, c]) => rect(x, 118 - h, w, h, 4, { fill: c })),
        path('M64 4 L72 30 V118 H56 V30 Z', { fill: C.ivory }),
        ...[60, 76, 92].map((y) =>
          line(
            [
              [60, y],
              [68, y],
            ],
            { stroke: C.signal, w: 3, nokey: true },
          ),
        ),
        line(
          [
            [4, 118],
            [124, 118],
          ],
          { stroke: C.ivory, w: W.mid },
        ),
      ],
    ];
  }),
  st('kardashev', 'science', 2, 'The Kardashev scale: planet, star, galaxy', () => [
    [path('M24 98 Q48 92 60 72 Q74 50 98 36', { stroke: C.platinum, w: 3.5, dash: '0.1 9' })],
    [
      circle(22, 104, 14, { fill: C.signal }),
      path('M14 100 Q20 96 24 102 Q28 108 34 104', { stroke: C.bio, w: 3.5, nokey: true }),
    ],
    [
      path(starPath(60, 70, 22, 13, 8), { fill: C.gold }),
      circle(60, 70, 9, { fill: C.goldLight, nokey: true }),
    ],
    galaxy(100, 30, 24, C.mind),
  ]),
  st('first_contact', 'science', 3, 'First contact: two distinct signals meeting', () => [
    [10, 28, 46].map((r, i) =>
      path(arc(4, 64, r + 8, 50, 130), { stroke: C.ivory, w: i === 2 ? W.mid : W.line }),
    ),
    [10, 28, 46].map((r, i) =>
      path(arc(124, 64, r + 8, 230, 310), { stroke: C.signal, w: i === 2 ? W.mid : W.line }),
    ),
    [sparkle(64, 64, 14, C.goldLight)],
  ]),
];

/** Phobos, on the far side of the ring's front arc. */
function marsMoon(): [number, number] {
  const a = (-16 * Math.PI) / 180;
  const t = 0.35;
  const x = 62 * Math.cos(t);
  const y = 20 * Math.sin(t);
  return [64 + x * Math.cos(a) - y * Math.sin(a), 66 + x * Math.sin(a) + y * Math.cos(a)];
}

/** Point at parameter t on the atom's orbit ellipse rotated by `deg`. */
function onOrbit(deg: number, t: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  const x = 58 * Math.cos(t);
  const y = 21 * Math.sin(t);
  return [64 + x * Math.cos(a) - y * Math.sin(a), 64 + x * Math.sin(a) + y * Math.cos(a)];
}
