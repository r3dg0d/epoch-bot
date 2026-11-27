import { brainFolds, brainPath, palm, sparkle } from '../art/glyphs.js';
import {
  C,
  W,
  arc,
  circle,
  dot,
  ellipse,
  line,
  paintOnly,
  ngon,
  path,
  poly,
  rect,
  roundedPoly,
  smoothClosed,
  smoothOpen,
  type El,
} from '../art/kit.js';
import { infinityPath } from './branding.js';
import { st, type StaticDef } from './types.js';

/** Vertical double helix between y0 and y1 centred on cx. */
export function helix(
  cx: number,
  y0: number,
  y1: number,
  amp: number,
  turns: number,
  o: { a?: string; b?: string; rung?: string; phase?: number; skipRungs?: number[]; rungs?: number } = {},
): { back: El[]; front: El[]; rungs: El[] } {
  const N = 48;
  const phase = o.phase ?? 0;
  const strand = (off: number) => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      pts.push([cx + amp * Math.sin(2 * Math.PI * (turns * t) + off + phase), y0 + (y1 - y0) * t]);
    }
    return smoothOpen(pts);
  };
  const rungs: El[] = [];
  const nR = o.rungs ?? Math.round(turns * 6);
  for (let i = 1; i < nR; i++) {
    if (o.skipRungs?.includes(i)) continue;
    const t = i / nR;
    const y = y0 + (y1 - y0) * t;
    const xa = cx + amp * Math.sin(2 * Math.PI * turns * t + phase);
    const xb = cx + amp * Math.sin(2 * Math.PI * turns * t + Math.PI + phase);
    if (Math.abs(xa - xb) < 8) continue;
    rungs.push(
      line(
        [
          [xa, y],
          [xb, y],
        ],
        { stroke: o.rung ?? C.silver, w: 4.5, cap: 'butt' },
      ),
    );
  }
  return {
    back: [path(strand(Math.PI), { stroke: o.b ?? C.platinum, w: W.line })],
    front: [path(strand(0), { stroke: o.a ?? C.ivory, w: W.line })],
    rungs,
  };
}

/** Simple human figure (head + body) standing at (cx, top) with height h. */
export function figure(
  cx: number,
  top: number,
  h: number,
  color: string,
  arms: 'down' | 'open' | 'up' = 'down',
  nokey = false,
): El[] {
  const els = figureParts(cx, top, h, color, arms);
  return nokey ? paintOnly(els) : els;
}

function figureParts(cx: number, top: number, h: number, color: string, arms: 'down' | 'open' | 'up'): El[] {
  const hr = h * 0.13;
  const sw = h * 0.11;
  const bodyTop = top + hr * 2 + h * 0.06;
  const els: El[] = [circle(cx, top + hr, hr, { fill: color })];
  els.push(
    line(
      [
        [cx, bodyTop + sw / 2],
        [cx, top + h * 0.62],
      ],
      { stroke: color, w: sw },
    ),
  );
  els.push(
    line(
      [
        [cx, top + h * 0.6],
        [cx - h * 0.16, top + h - sw / 2],
      ],
      { stroke: color, w: sw },
    ),
  );
  els.push(
    line(
      [
        [cx, top + h * 0.6],
        [cx + h * 0.16, top + h - sw / 2],
      ],
      { stroke: color, w: sw },
    ),
  );
  const sy = bodyTop + sw * 0.8;
  if (arms === 'down') {
    els.push(
      line(
        [
          [cx - h * 0.2, top + h * 0.5],
          [cx, sy],
          [cx + h * 0.2, top + h * 0.5],
        ],
        { stroke: color, w: sw * 0.9 },
      ),
    );
  } else if (arms === 'open') {
    els.push(
      line(
        [
          [cx - h * 0.3, sy + h * 0.1],
          [cx, sy],
          [cx + h * 0.3, sy + h * 0.1],
        ],
        { stroke: color, w: sw * 0.9 },
      ),
    );
  } else {
    els.push(
      line(
        [
          [cx - h * 0.26, top + h * 0.02],
          [cx, sy],
          [cx + h * 0.26, top + h * 0.02],
        ],
        { stroke: color, w: sw * 0.9 },
      ),
    );
  }
  return els;
}

/** Cell: membrane + nucleus. */
const cell = (cx: number, cy: number, r: number, fill: string, nucleus: string, wobble = 0): El[] => {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const rr = r * (1 + (i % 2 ? wobble : -wobble));
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  return [
    path(smoothClosed(pts), { fill }),
    circle(cx + r * 0.12, cy - r * 0.08, r * 0.36, { fill: nucleus, nokey: true }),
  ];
};

export const transhumanism: StaticDef[] = [
  st(
    'transhumanism',
    'transhumanism',
    1,
    'Transhumanism: an original H+ mark — two pillars bridged, and a step beyond',
    () => [
      [
        rect(14, 26, 20, 90, 6, { fill: C.ivory }),
        rect(62, 26, 20, 90, 6, { fill: C.ivory }),
        rect(30, 61, 36, 18, 3, { fill: C.ivory }),
      ],
      [path('M104 12 V48 M86 30 H122', { stroke: C.gold, w: 11, cap: 'round' })],
    ],
  ),
  st(
    'posthuman',
    'transhumanism',
    3,
    'The posthuman: an evolved humanoid within an orbit of new senses',
    () => [
      [ellipse(64, 66, 54, 22, { stroke: C.platinum, w: W.thin, transform: 'rotate(-18 64 66)' })],
      [...figure(64, 12, 106, C.ivory, 'open')],
      [dot(64, 56, 6, C.signal, { nokey: true }), dot(110, 46, 6, C.signal), dot(18, 86, 5, C.mind)],
    ],
  ),
  st('immortalism', 'transhumanism', 2, 'Immortalism: a human figure held within an endless loop', () => [
    [path(infinityPath(64, 76, 56, 30), { stroke: C.gold, w: W.line })],
    [...figure(64, 18, 72, C.ivory, 'open')],
  ]),
  st('longevity', 'transhumanism', 1, 'Longevity: an hourglass inside an unbroken cycle', () => {
    const cyc = arc(64, 64, 55, 20, 340);
    return [
      [
        path(cyc, { stroke: C.bio, w: W.line }),
        poly(
          [
            [86, 12],
            [74, 6],
            [80, 20],
          ],
          { fill: C.bio },
        ),
      ],
      [
        line(
          [
            [40, 24],
            [88, 24],
          ],
          { stroke: C.platinum, w: W.line },
        ),
        line(
          [
            [40, 104],
            [88, 104],
          ],
          { stroke: C.platinum, w: W.line },
        ),
        path('M46 26 H82 Q82 50 64 64 Q82 78 82 102 H46 Q46 78 64 64 Q46 50 46 26 Z', { fill: C.ivory }),
        path('M54 40 H74 Q72 50 64 56 Q56 50 54 40 Z', { fill: C.gold, nokey: true }),
        path('M64 70 Q70 80 74 96 H54 Q58 80 64 70 Z', { fill: C.gold, nokey: true }),
      ],
    ];
  }),
  st('rejuvenation', 'transhumanism', 2, 'Rejuvenation: a cell renewing itself', () => [
    [path(arc(64, 64, 56, 200, 520), { stroke: C.bio, w: W.thin, dash: '10 9', cap: 'round' })],
    cell(62, 66, 40, C.bio, C.ivory),
    [sparkle(100, 26, 16, C.goldLight), sparkle(26, 104, 10, C.goldLight)],
  ]),
  st('dna', 'transhumanism', 1, 'DNA: a minimalist double helix', () => {
    const h = helix(64, 8, 120, 28, 1.6);
    return [[...h.back, ...h.rungs], h.front];
  }),
  st('gene_editing', 'transhumanism', 2, 'Gene editing: a helix with a precisely targeted edit', () => {
    const h = helix(54, 8, 120, 26, 1.6, { skipRungs: [5] });
    return [
      [...h.back, ...h.rungs],
      h.front,
      [
        path('M78 50 H92 M78 78 H92', { stroke: C.gold, w: W.mid }),
        path('M98 44 V36 H110 M98 84 V92 H110 M118 36 V44 M118 92 V84', { stroke: C.gold, w: W.mid }),
        circle(106, 64, 9, { fill: C.gold }),
      ],
    ];
  }),
  st(
    'telomere',
    'transhumanism',
    3,
    'Telomeres: a chromosome with its protective endpoints highlighted',
    () => {
      const arm = (x1: number, y1: number, x2: number, y2: number) =>
        line(
          [
            [x1, y1],
            [x2, y2],
          ],
          { stroke: C.ivory, w: 22 },
        );
      const cap = (x: number, y: number) => circle(x, y, 11.5, { fill: C.gold });
      return [
        [arm(36, 20, 92, 108), arm(92, 20, 36, 108)],
        [circle(64, 64, 9, { fill: C.platinum, nokey: true })],
        [cap(36, 20), cap(92, 20), cap(36, 108), cap(92, 108)],
      ];
    },
  ),
  st('senolytics', 'transhumanism', 3, 'Senolytics: an aged cell targeted for removal', () => [
    cell(58, 68, 38, C.silver, C.graphite, 0.08),
    [
      circle(58, 68, 48, { stroke: C.ember, w: W.mid, dash: '20 10' }),
      line(
        [
          [58, 8],
          [58, 30],
        ],
        { stroke: C.ember, w: W.mid },
      ),
      line(
        [
          [58, 106],
          [58, 120],
        ],
        { stroke: C.ember, w: W.mid },
      ),
      line(
        [
          [10, 68],
          [22, 68],
        ],
        { stroke: C.ember, w: W.mid },
      ),
    ],
    [
      circle(106, 26, 13, { fill: C.ember }),
      line(
        [
          [100, 26],
          [112, 26],
        ],
        { stroke: C.obsidian, w: 5, nokey: true },
      ),
    ],
  ]),
  st('regeneration', 'transhumanism', 2, 'Regeneration: living tissue growing back', () => {
    const hexAt = (cx: number, cy: number, fill: string, nokey = false) =>
      path(roundedPoly(ngon(cx, cy, 21, 6, 0), 4), { fill, ...(nokey ? { nokey } : {}) });
    const R = 21 * Math.sqrt(3);
    return [
      [
        hexAt(64 - R / 2, 34, C.ivory),
        hexAt(64 + R / 2, 34, C.ivory),
        hexAt(64 - R, 66, C.ivory),
        hexAt(64, 66, C.bio),
        hexAt(64 - R / 2, 98, C.ivory),
      ],
      [
        path(roundedPoly(ngon(64 + R, 66, 21, 6, 0), 4), { stroke: C.bio, w: W.thin, dash: '6 5' }),
        path(roundedPoly(ngon(64 + R / 2, 98, 14, 6, 0), 3), { fill: C.bio }),
      ],
    ];
  }),
  st('cryonics', 'transhumanism', 2, 'Cryonics: a human form preserved in ice, waiting for tomorrow', () => [
    [rect(30, 6, 68, 116, 34, { fill: C.ice })],
    [rect(38, 14, 52, 100, 26, { fill: '#D8EFF6', nokey: true })],
    figure(64, 24, 82, C.graphite, 'down', true),
    [sparkle(102, 22, 14, C.ivory), sparkle(24, 96, 10, C.ivory)],
  ]),
  st('augmentation', 'transhumanism', 2, 'Augmentation: a cybernetic hand', () => [
    [
      rect(40, 92, 48, 30, 8, { fill: C.silver }),
      line(
        [
          [40, 106],
          [88, 106],
        ],
        { stroke: C.graphite, w: 3, nokey: true },
      ),
    ],
    palm(16, 6, 2.0 * 0.83, C.platinum),
    [
      circle(64, 76, 8, { fill: C.obsidian, nokey: true }),
      circle(64, 76, 4, { fill: C.signal, nokey: true }),
    ],
  ]),
  st('bci', 'transhumanism', 2, 'Brain–computer interface: a mind wired to a machine', () => [
    [path(brainPath(6, 14, 78, 64), { fill: C.ivory }), ...brainFolds(6, 14, 78, 64)],
    [
      path('M58 76 Q62 96 80 96 H92', { stroke: C.signal, w: W.mid }),
      rect(90, 78, 32, 36, 6, { fill: C.obsidian, stroke: C.signal, w: 4 }),
      ...[86, 96, 106].map((y) =>
        line(
          [
            [96, y],
            [116, y],
          ],
          { stroke: C.signal, w: 3, nokey: true },
        ),
      ),
    ],
  ]),
  st('biotech', 'transhumanism', 2, 'Biotechnology: a leaf whose veins are circuitry', () => [
    [path('M18 112 Q10 36 70 16 Q112 4 116 12 Q120 66 82 100 Q52 124 18 112 Z', { fill: C.bio })],
    [
      path('M18 112 L50 80 L84 46 L104 26', { stroke: C.ivory, w: 4.5, nokey: true }),
      path('M50 80 H72 L80 72', { stroke: C.ivory, w: 3.5, nokey: true }),
      path('M66 64 V44 L72 38', { stroke: C.ivory, w: 3.5, nokey: true }),
      dot(80, 72, 5, C.ivory, { nokey: true }),
      dot(72, 38, 5, C.ivory, { nokey: true }),
      dot(40, 60, 5, C.ivory, { nokey: true }),
      path('M40 60 V80 L44 84', { stroke: C.ivory, w: 3.5, nokey: true }),
    ],
  ]),
  st(
    'lev',
    'transhumanism',
    1,
    'Longevity escape velocity: life expectancy accelerating past the clock',
    () => [
      [
        line(
          [
            [8, 108],
            [120, 108],
          ],
          { stroke: C.silver, w: W.thin, dash: '8 7' },
        ),
      ],
      [
        path('M10 104 C50 102 74 92 88 64 C96 48 100 32 104 18', { stroke: C.gold, w: W.line }),
        poly(
          [
            [104, 6],
            [114, 26],
            [94, 24],
          ],
          { fill: C.gold },
        ),
      ],
      [dot(10, 104, 7, C.ivory)],
    ],
  ),
];
