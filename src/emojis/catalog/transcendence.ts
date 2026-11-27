import { brainPath } from '../art/glyphs.js';
import { figure } from './transhumanism.js';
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
  smoothClosed,
  type El,
} from '../art/kit.js';
import { st, type StaticDef } from './types.js';

/** Points along a lemniscate of Bernoulli centred at (cx, cy) with half-width a. */
export function lemniscate(cx: number, cy: number, a: number, n = 64, squash = 1): Array<[number, number]> {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    const d = 1 + Math.sin(t) ** 2;
    return [cx + (a * Math.cos(t)) / d, cy + (squash * a * Math.sin(t) * Math.cos(t)) / d] as [
      number,
      number,
    ];
  });
}

/** Isometric slab: top rhombus centred at (cx, cy), half-width hw, half-height hh, thickness t. */
export function slab(
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  t: number,
  top: string,
  left: string,
  right: string,
): El[] {
  return [
    poly(
      [
        [cx - hw, cy],
        [cx, cy + hh],
        [cx, cy + hh + t],
        [cx - hw, cy + t],
      ],
      { fill: left },
    ),
    poly(
      [
        [cx, cy + hh],
        [cx + hw, cy],
        [cx + hw, cy + t],
        [cx, cy + hh + t],
      ],
      { fill: right },
    ),
    poly(
      [
        [cx, cy - hh],
        [cx + hw, cy],
        [cx, cy + hh],
        [cx - hw, cy],
      ],
      { fill: top },
    ),
  ];
}

export const transcendence: StaticDef[] = [
  st('consciousness', 'transcendence', 2, 'Consciousness: an abstract, luminous point of awareness', () => {
    const rays: El[] = [];
    for (let i = 0; i < 12; i++) {
      const long = i % 3 === 0;
      rays.push(
        line([polar(64, 64, 46, i * 30), polar(64, 64, long ? 60 : 54, i * 30)], {
          stroke: long ? C.ivory : C.mind,
          w: W.thin,
        }),
      );
    }
    return [
      [
        ...rays,
        path(arc(64, 64, 34, 20, 160), { stroke: C.mind, w: W.mid }),
        path(arc(64, 64, 34, 200, 340), { stroke: C.mind, w: W.mid }),
      ],
      [circle(64, 64, 20, { fill: C.mind }), circle(64, 64, 10, { fill: C.ivory, nokey: true })],
    ];
  }),
  st('mind_upload', 'transcendence', 2, 'Mind upload: a human mind dissolving into information', () => {
    const px: Array<[number, number, number, string]> = [
      [76, 18, 12, C.ivory],
      [78, 42, 11, C.ivory],
      [76, 66, 10, C.signal],
      [78, 88, 9, C.ivory],
      [94, 28, 10, C.signal],
      [96, 54, 9, C.ivory],
      [96, 76, 8, C.signal],
      [110, 16, 8, C.signal],
      [112, 40, 7, C.signal],
      [114, 62, 6, C.ivory],
    ];
    return [
      [
        path(
          'M50 122 V104 Q38 104 35 96 L34 86 L24 82 L31 72 L25 62 Q22 18 64 14 H70 V36 H64 V58 H70 V80 H62 V104 H60 V122 Z',
          { fill: C.ivory },
        ),
      ],
      px.map(([x, y, s, c]) => rect(x - s / 2, y - s / 2, s, s, 2, { fill: c })),
    ];
  }),
  st(
    'digital_immortality',
    'transcendence',
    3,
    'Digital immortality: an endless loop built from digital nodes',
    () => {
      const pts = lemniscate(64, 64, 52, 64, 1.3);
      const nodes = [0, 8, 16, 24, 32, 40, 48, 56].map((i) => pts[i]!);
      return [
        [path(smoothClosed(pts), { stroke: C.signal, w: W.mid })],
        nodes.map(([x, y], i) => circle(x, y, i % 2 ? 6 : 8, { fill: i % 2 ? C.signal : C.ivory })),
      ];
    },
  ),
  st('simulation', 'transcendence', 2, 'Simulation theory: nested dimensional cubes', () => [
    [
      line(
        [
          [14, 14],
          [42, 42],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
      line(
        [
          [114, 14],
          [86, 42],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
      line(
        [
          [14, 114],
          [42, 86],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
      line(
        [
          [114, 114],
          [86, 86],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
      rect(14, 14, 100, 100, 6, { stroke: C.ivory, w: W.line }),
    ],
    [
      rect(42, 42, 44, 44, 4, { fill: C.obsidian, stroke: C.signal, w: W.line }),
      dot(64, 64, 6, C.signal, { nokey: true }),
    ],
  ]),
  st('full_dive', 'transcendence', 3, 'Full-dive VR: a mind diving into a virtual world', () => [
    [ellipse(64, 100, 56, 20, { fill: C.obsidian, stroke: C.mind, w: W.mid })],
    [
      path('M30 100 H98 M44 92 L36 108 M64 90 V110 M84 92 L92 108', {
        stroke: C.signal,
        w: 2.5,
        nokey: true,
      }),
    ],
    // An upright figure with raised arms, turned head-first towards the portal.
    [g('rotate(165 64 50)', figure(64, 4, 92, C.ivory, 'up'))],
  ]),
  st('virtual_reality', 'transcendence', 2, 'Virtual reality: a minimalist headset', () => [
    [path('M24 46 Q64 4 104 46', { stroke: C.silver, w: W.line })],
    [
      path(
        'M30 38 H98 Q118 38 118 58 V74 Q118 96 98 96 H80 Q72 96 68 88 Q64 82 60 88 Q56 96 48 96 H30 Q10 96 10 74 V58 Q10 38 30 38 Z',
        { fill: C.platinum },
      ),
      path(
        'M30 46 H98 Q110 46 110 58 V72 Q110 86 98 86 H82 Q76 86 72 80 Q64 72 56 80 Q52 86 46 86 H30 Q18 86 18 72 V58 Q18 46 30 46 Z',
        { fill: C.obsidian, nokey: true },
      ),
      line(
        [
          [30, 58],
          [52, 58],
        ],
        { stroke: C.signal, w: 4, nokey: true },
      ),
      line(
        [
          [76, 58],
          [98, 58],
        ],
        { stroke: C.signal, w: 4, nokey: true },
      ),
    ],
  ]),
  st('brain_emulation', 'transcendence', 3, 'Whole-brain emulation: a brain rebuilt as circuitry', () => {
    const tr = { stroke: C.signal, w: 3.5, nokey: true } as const;
    return [
      [path(brainPath(6, 12, 116, 96), { fill: C.obsidian, stroke: C.ivory, w: W.mid })],
      [
        path('M26 64 H48 L58 52 H78', tr),
        path('M38 40 L50 30 H66', tr),
        path('M48 84 H66 L76 74 H96', tr),
        path('M88 40 V56 L100 66', tr),
        path('M66 100 V86', tr),
        ...[
          [26, 64],
          [78, 52],
          [38, 40],
          [66, 30],
          [96, 74],
          [88, 40],
          [100, 66],
          [66, 100],
        ].map(([x, y]) => dot(x!, y!, 5, C.ivory, { nokey: true })),
      ],
    ];
  }),
  st(
    'digital_soul',
    'transcendence',
    3,
    'The digital soul: a flame of consciousness inside a computational lattice',
    () => {
      const hex = ngon(64, 64, 58, 6, 0);
      return [
        [
          poly(hex, { stroke: C.ivory, w: W.mid }),
          ...[0, 2, 4].map((i) => line([hex[i]!, [64, 64]], { stroke: C.platinum, w: 3, dash: '5 6' })),
        ],
        [
          path('M64 24 Q90 54 84 80 Q80 102 64 102 Q48 102 44 80 Q40 58 64 24 Z', { fill: C.mind }),
          path('M64 54 Q76 70 74 84 Q72 94 64 94 Q56 94 54 84 Q52 72 64 54 Z', {
            fill: C.ivory,
            nokey: true,
          }),
        ],
      ];
    },
  ),
  st('transcendence', 'transcendence', 2, 'Transcendence: a form rising beyond a boundary', () => [
    [
      line(
        [
          [8, 82],
          [120, 82],
        ],
        { stroke: C.platinum, w: W.mid },
      ),
    ],
    [
      line(
        [
          [64, 124],
          [64, 92],
        ],
        { stroke: C.gold, w: W.thin, dash: '0.1 10' },
      ),
    ],
    [
      path('M40 66 Q64 54 88 66', { stroke: C.goldLight, w: W.thin }),
      poly(
        [
          [64, 6],
          [86, 34],
          [64, 62],
          [42, 34],
        ],
        { fill: C.gold },
      ),
      poly(
        [
          [64, 6],
          [86, 34],
          [64, 34],
        ],
        { fill: C.goldLight, nokey: true },
      ),
    ],
  ]),
  st('base_reality', 'transcendence', 3, 'Base reality: a solid foundational plane', () => [
    slab(64, 54, 56, 30, 22, C.ivory, C.platinum, C.silver),
    [dot(64, 54, 6, C.gold, { nokey: true })],
  ]),
  st('virtual_world', 'transcendence', 3, 'A virtual world: a digital planetary sphere', () => {
    const o = { stroke: C.signal, w: 3.5, nokey: true } as const;
    return [
      [circle(64, 64, 56, { fill: C.obsidian, stroke: C.signal, w: W.mid })],
      [
        ellipse(64, 64, 26, 56, o),
        line(
          [
            [64, 8],
            [64, 120],
          ],
          o,
        ),
        path('M14 40 H114 M8 64 H120 M14 88 H114', o),
      ],
      [circle(100, 28, 9, { fill: C.ivory })],
    ];
  }),
  st('substrate', 'transcendence', 3, 'Substrate: layered computational architecture', () => [
    slab(64, 88, 54, 26, 8, C.graphite, C.graphite, C.graphite),
    slab(64, 62, 54, 26, 8, C.silver, C.graphite, C.graphite),
    [
      ...slab(64, 36, 54, 26, 8, C.ivory, C.silver, C.platinum),
      path('M40 36 L52 30 L64 36 L76 30 L88 36', { stroke: C.signal, w: 3.5, nokey: true }),
      dot(64, 36, 4.5, C.signal, { nokey: true }),
    ],
  ]),
];
