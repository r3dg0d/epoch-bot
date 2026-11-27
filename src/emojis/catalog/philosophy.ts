import { sparkle } from '../art/glyphs.js';
import { C, W, arc, circle, dot, line, ngon, path, poly, polar, rect, type El } from '../art/kit.js';
import { figure } from './transhumanism.js';
import { st, type StaticDef } from './types.js';

export const philosophy: StaticDef[] = [
  st('eacc', 'philosophy', 2, 'Effective accelerationism: an elegant arrow at full velocity', () => [
    [
      line(
        [
          [10, 80],
          [36, 54],
        ],
        { stroke: C.ember, w: W.thin },
      ),
      line(
        [
          [22, 104],
          [56, 70],
        ],
        { stroke: C.ember, w: W.mid },
      ),
      line(
        [
          [48, 118],
          [62, 104],
        ],
        { stroke: C.ember, w: W.thin },
      ),
    ],
    [
      line(
        [
          [40, 88],
          [100, 28],
        ],
        { stroke: C.gold, w: 10 },
      ),
      poly(
        [
          [118, 10],
          [110, 52],
          [76, 18],
        ],
        { fill: C.gold, join: 'round' },
      ),
    ],
  ]),
  st('singularitarian', 'philosophy', 3, 'Singularitarianism: every line converging on one point', () => {
    const tris: El[] = [];
    for (let i = 0; i < 8; i++) {
      const a = i * 45;
      tris.push(
        poly([polar(64, 64, 58, a - 9), polar(64, 64, 58, a + 9), polar(64, 64, 24, a)], {
          fill: i % 2 ? C.platinum : C.ivory,
        }),
      );
    }
    return [tris, [circle(64, 64, 12, { fill: C.gold })]];
  }),
  st('cosmism', 'philosophy', 3, 'Cosmism: a human figure beneath the cosmic arc', () => [
    [path(arc(64, 92, 54, 270, 450), { stroke: C.mind, w: W.mid })],
    [
      line(
        [
          [22, 120],
          [106, 120],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
    ],
    figure(64, 70, 50, C.ivory, 'up'),
    [
      sparkle(42, 54, 9, C.goldLight),
      sparkle(86, 46, 12, C.ivory),
      sparkle(64, 26, 7, C.goldLight),
      dot(30, 74, 3.5, C.ivory),
      dot(100, 72, 3.5, C.goldLight),
    ],
  ]),
  st('extropy', 'philosophy', 3, 'Extropy: an organised structure expanding outward', () => {
    const els: El[] = [];
    for (let i = 0; i < 6; i++) {
      const a = i * 60;
      const mid = polar(64, 64, 32, a);
      els.push(line([[64, 64], mid], { stroke: C.ivory, w: W.mid }));
      for (const d of [-20, 20]) {
        const tip = polar(64, 64, 54, a + d);
        els.push(line([mid, tip], { stroke: C.platinum, w: W.thin }));
      }
    }
    const nodes: El[] = [];
    for (let i = 0; i < 6; i++) {
      const a = i * 60;
      nodes.push(circle(...polar(64, 64, 32, a), 7, { fill: C.ivory }));
      for (const d of [-20, 20]) nodes.push(circle(...polar(64, 64, 54, a + d), 5, { fill: C.signal }));
    }
    return [els, nodes, [poly(ngon(64, 64, 16, 6, 0), { fill: C.gold })]];
  }),
  st('futurism', 'philosophy', 3, 'Futurism: forward-leaning architecture', () => [
    [
      line(
        [
          [6, 52],
          [30, 52],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
      line(
        [
          [2, 72],
          [36, 72],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
      line(
        [
          [10, 92],
          [40, 92],
        ],
        { stroke: C.platinum, w: W.thin },
      ),
    ],
    [
      poly(
        [
          [66, 118],
          [100, 118],
          [118, 44],
          [110, 44],
        ],
        { fill: C.platinum },
      ),
    ],
    [
      poly(
        [
          [34, 118],
          [76, 118],
          [104, 8],
          [92, 8],
        ],
        { fill: C.ivory },
      ),
      line(
        [
          [20, 118],
          [122, 118],
        ],
        { stroke: C.silver, w: W.mid },
      ),
    ],
  ]),
  st('technospirituality', 'philosophy', 3, 'Technospirituality: sacred geometry, engineered', () => {
    const d = ngon(64, 64, 54, 4, 0);
    return [
      [circle(64, 64, 54, { stroke: C.ivory, w: W.mid })],
      [poly(d, { stroke: C.gold, w: W.mid }), circle(64, 64, 26, { stroke: C.ivory, w: W.mid })],
      [...d.map(([x, y]) => circle(x, y, 8, { fill: C.signal })), circle(64, 64, 9, { fill: C.gold })],
    ];
  }),
  st('optimism', 'philosophy', 2, 'Optimism: the sun rising', () => {
    const rays: El[] = [];
    for (let a = -75; a <= 75; a += 25)
      rays.push(line([polar(64, 90, 44, a), polar(64, 90, 58, a)], { stroke: C.gold, w: W.mid }));
    return [
      rays,
      [
        path('M28 90 A36 36 0 0 1 100 90 Z', { fill: C.gold }),
        line(
          [
            [8, 92],
            [120, 92],
          ],
          { stroke: C.ivory, w: W.mid },
        ),
      ],
      [
        line(
          [
            [36, 106],
            [92, 106],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
        line(
          [
            [50, 118],
            [78, 118],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
      ],
    ];
  }),
  st('skepticism', 'philosophy', 2, 'Skepticism: a geometric question mark', () => [
    [path('M36 40 L50 18 H80 L94 38 V54 L66 72 V86', { stroke: C.ivory, w: 13, cap: 'butt', join: 'miter' })],
    [rect(56, 98, 20, 20, 3, { fill: C.platinum })],
  ]),
  st('humanism', 'philosophy', 3, 'Humanism: a minimalist human figure, arms open', () => [
    figure(64, 8, 112, C.ivory, 'open'),
  ]),
  st('abundance', 'philosophy', 3, 'Abundance: interconnected circles expanding outward', () => {
    const ring = ngon(64, 64, 26, 6, 0);
    return [
      [
        ...ngon(64, 64, 46, 6, 30).map(([x, y]) => circle(x, y, 13, { stroke: C.bio, w: W.thin })),
        ...ring.map(([x, y]) => circle(x, y, 26, { stroke: C.gold, w: W.thin })),
        circle(64, 64, 26, { stroke: C.ivory, w: W.mid }),
      ],
      [circle(64, 64, 8, { fill: C.ivory })],
    ];
  }),
  st('progress', 'philosophy', 2, 'Progress: an ascending staircase', () => [
    [path('M10 118 V94 H38 V70 H66 V46 H94 V22 H118 V118 Z', { fill: C.ivory })],
    [rect(94, 22, 24, 14, 2, { fill: C.gold, nokey: true })],
    [
      line(
        [
          [16, 62],
          [52, 26],
        ],
        { stroke: C.gold, w: W.mid },
      ),
      poly(
        [
          [60, 18],
          [56, 40],
          [38, 22],
        ],
        { fill: C.gold },
      ),
    ],
  ]),
  st('ascension', 'philosophy', 2, 'Ascension: a spire breaking through the circle', () => [
    [path(arc(64, 74, 42, 18, 342), { stroke: C.platinum, w: W.line })],
    [path('M64 4 L72 120 H56 Z', { fill: C.gold })],
  ]),
];
