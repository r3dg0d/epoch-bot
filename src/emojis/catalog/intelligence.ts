import { graph } from '../art/glyphs.js';
import { C, W, circle, dot, line, ngon, path, poly, polar, rect, smoothOpen, type El } from '../art/kit.js';
import { st, type StaticDef } from './types.js';

/** Spiral arm from radius r0 at angle a0 inward to radius r1 over `sweep` degrees. */
export function spiralArm(cx: number, cy: number, r0: number, r1: number, a0: number, sweep: number): string {
  const pts: Array<[number, number]> = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = r0 * Math.pow(r1 / r0, t);
    pts.push(polar(cx, cy, r, a0 + sweep * t));
  }
  return smoothOpen(pts);
}

function sierpinski(x: number, y: number, s: number, depth: number, out: Array<Array<[number, number]>>) {
  const h = (s * Math.sqrt(3)) / 2;
  if (depth === 0) {
    out.push([
      [x, y],
      [x + s / 2, y + h],
      [x - s / 2, y + h],
    ]);
    return;
  }
  sierpinski(x, y, s / 2, depth - 1, out);
  sierpinski(x - s / 4, y + h / 2, s / 2, depth - 1, out);
  sierpinski(x + s / 4, y + h / 2, s / 2, depth - 1, out);
}

const arrow = (
  from: [number, number],
  to: [number, number],
  color: string,
  head = 15,
  w: number = W.line,
): El[] => {
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const a1 = ang + Math.PI * 0.78;
  const a2 = ang - Math.PI * 0.78;
  return [
    line([from, to], { stroke: color, w }),
    line(
      [
        [to[0] + head * Math.cos(a1), to[1] + head * Math.sin(a1)],
        to,
        [to[0] + head * Math.cos(a2), to[1] + head * Math.sin(a2)],
      ],
      { stroke: color, w },
    ),
  ];
};
export { arrow };

export const intelligence: StaticDef[] = [
  st('si', 'intelligence', 1, 'Synthetic intelligence: a radial neural lattice around a bright core', () => {
    const ring = ngon(64, 64, 46, 6, 0);
    const nodes = [...ring, [64, 64] as [number, number]];
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < 6; i++) edges.push([i, (i + 1) % 6], [i, 6]);
    return [graph(nodes, edges, { edge: C.ivory, node: C.signal, r: 9.5, w: 5, hub: 6, hubColor: C.ivory })];
  }),
  st('agi', 'intelligence', 1, 'Artificial general intelligence: a unified geometric core', () => {
    const v = ngon(64, 64, 56, 6, 0);
    return [
      [
        poly(v, { fill: C.obsidian, stroke: C.ivory, w: W.line }),
        poly([[64, 64], v[5]!, v[0]!, v[1]!], { fill: C.signal, nokey: true }),
        line([[64, 64], v[3]!], { stroke: C.ivory, w: W.mid, nokey: true }),
        line([[64, 64], v[5]!], { stroke: C.ivory, w: W.mid, nokey: true }),
        line([[64, 64], v[1]!], { stroke: C.ivory, w: W.mid, nokey: true }),
        dot(64, 64, 7, C.goldLight, { nokey: true }),
      ],
    ];
  }),
  st(
    'asi',
    'intelligence',
    1,
    'Artificial superintelligence: nested geometric forms around a radiant centre',
    () => [
      [
        circle(64, 64, 57, { stroke: C.platinum, w: W.mid }),
        poly(ngon(64, 64, 45, 6, 30), { stroke: C.ivory, w: W.mid }),
        poly(ngon(64, 64, 31, 3, 0), { stroke: C.gold, w: W.mid }),
      ],
      [circle(64, 64, 11, { fill: C.signal })],
    ],
  ),
  st('singularity', 'intelligence', 1, 'The singularity: everything converging on one central point', () => [
    [
      ...[0, 120, 240].map((a) => path(spiralArm(64, 64, 58, 13, a, 220), { stroke: C.ivory, w: W.line })),
      ...[60, 180, 300].map((a) => path(spiralArm(64, 64, 44, 13, a, 180), { stroke: C.silver, w: W.thin })),
    ],
    [circle(64, 64, 10, { fill: C.goldLight })],
  ]),
  st('neural_network', 'intelligence', 2, 'A layered neural network: inputs, hidden layer, outputs', () => {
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
    const els: El[] = [];
    for (let c = 0; c < 2; c++)
      for (const a of cols[c]!)
        for (const b of cols[c + 1]!) els.push(line([a, b], { stroke: C.platinum, w: 3.2 }));
    const colors = [C.signal, C.ivory, C.gold];
    cols.forEach((col, i) => col.forEach(([x, y]) => els.push(circle(x, y, 9, { fill: colors[i]! }))));
    return [els];
  }),
  st('reasoning', 'intelligence', 2, 'Reasoning: branching logical pathways with one path resolved', () => {
    const o = { stroke: C.platinum, w: W.mid, join: 'round' as const };
    const gold = { stroke: C.gold, w: W.line };
    return [
      [
        path('M20 64 H36 Q42 64 42 58 V40 Q42 34 48 34 H62', o),
        path('M42 70 V88 Q42 94 48 94 H62', o),
        path('M62 34 H74 Q80 34 80 28 V22 Q80 18 86 18 H104', o),
        path('M80 40 V46 Q80 50 86 50 H104', gold),
        path('M62 94 H74 Q80 94 80 88 V82 Q80 78 86 78 H104', o),
        path('M80 100 V106 Q80 110 86 110 H104', o),
        path('M20 64 H36 Q42 64 42 58 V40 Q42 34 48 34 H74 Q80 34 80 40', { ...gold, nokey: true }),
        circle(20, 64, 11, { fill: C.ivory }),
        circle(62, 34, 7, { fill: C.ivory }),
        circle(62, 94, 7, { fill: C.ivory }),
        circle(106, 18, 7, { fill: C.silver }),
        circle(106, 78, 7, { fill: C.silver }),
        circle(106, 110, 7, { fill: C.silver }),
      ],
      [circle(106, 50, 10, { fill: C.gold })],
    ];
  }),
  st(
    'inference',
    'intelligence',
    2,
    'Inference: a stream of data flowing through a computational core',
    () => {
      const hex = ngon(64, 64, 26, 6, 0);
      return [
        [
          dot(10, 64, 4, C.signal),
          dot(22, 64, 5.5, C.signal),
          line(
            [
              [30, 64],
              [40, 64],
            ],
            { stroke: C.signal, w: W.line },
          ),
          dot(12, 36, 3.5, C.platinum),
          line(
            [
              [22, 40],
              [42, 50],
            ],
            { stroke: C.platinum, w: W.thin },
          ),
          dot(12, 92, 3.5, C.platinum),
          line(
            [
              [22, 88],
              [42, 78],
            ],
            { stroke: C.platinum, w: W.thin },
          ),
        ],
        [poly(hex, { fill: C.signal }), poly(ngon(64, 64, 13, 6, 0), { fill: C.ivory, nokey: true })],
        arrow([92, 64], [118, 64], C.ivory, 13),
      ];
    },
  ),
  st('training', 'intelligence', 3, 'Training: computation climbing towards capability', () => {
    const bars = [
      [12, 30, C.graphite],
      [38, 48, C.silver],
      [64, 68, C.platinum],
      [90, 92, C.ivory],
    ] as const;
    return [
      bars.map(([x, h, c]) => rect(x, 118 - h, 22, h, 4, { fill: c })),
      arrow([16, 70], [104, 12], C.signal, 15),
    ];
  }),
  st('recursive', 'intelligence', 3, 'Recursion: a self-similar triangle within triangles', () => {
    const tris: Array<Array<[number, number]>> = [];
    sierpinski(64, 10, 116, 2, tris);
    return [tris.map((t, i) => poly(t, { fill: i % 3 === 0 ? C.signal : C.ivory }))];
  }),
  st('alignment', 'intelligence', 2, 'Alignment: two intelligences moving in the same direction', () => [
    arrow([14, 82], [70, 26], C.ivory, 18),
    arrow([52, 116], [108, 60], C.signal, 18),
  ]),
  st('robotics', 'intelligence', 2, 'Robotics: a minimalist robot head', () => [
    [
      rect(10, 54, 14, 30, 4, { fill: C.silver }),
      rect(104, 54, 14, 30, 4, { fill: C.silver }),
      line(
        [
          [64, 30],
          [64, 14],
        ],
        { stroke: C.platinum, w: W.mid },
      ),
      circle(64, 12, 7, { fill: C.ember }),
      rect(22, 28, 84, 84, 14, { fill: C.platinum }),
      circle(46, 60, 12, { fill: C.obsidian, nokey: true }),
      circle(82, 60, 12, { fill: C.obsidian, nokey: true }),
      circle(46, 60, 5.5, { fill: C.signal, nokey: true }),
      circle(82, 60, 5.5, { fill: C.signal, nokey: true }),
      rect(40, 82, 48, 16, 5, { fill: C.obsidian, nokey: true }),
      ...[52, 64, 76].map((x) =>
        line(
          [
            [x, 85],
            [x, 95],
          ],
          { stroke: C.silver, w: 3, nokey: true },
        ),
      ),
    ],
  ]),
  st('android', 'intelligence', 3, 'An android: an elegant synthetic humanoid bust', () => [
    [
      path('M12 124 Q12 88 48 82 H80 Q116 88 116 124 Z', { fill: C.platinum }),
      rect(54, 66, 20, 22, 6, { fill: C.silver }),
      path('M64 10 Q90 10 90 40 Q90 62 74 72 Q64 77 54 72 Q38 62 38 40 Q38 10 64 10 Z', { fill: C.ivory }),
      rect(44, 34, 40, 10, 5, { fill: C.obsidian, nokey: true }),
      rect(50, 37, 28, 4, 2, { fill: C.signal, nokey: true }),
      line(
        [
          [64, 50],
          [64, 66],
        ],
        { stroke: C.silver, w: 2.5, nokey: true },
      ),
      path('M40 104 Q64 96 88 104', { stroke: C.silver, w: 3, nokey: true }),
      dot(64, 108, 5, C.signal, { nokey: true }),
    ],
  ]),
  st('local_si', 'intelligence', 2, 'Local SI: a neural processor running inside your own machine', () => {
    const nodes: Array<[number, number]> = [
      [64, 34],
      [44, 68],
      [84, 68],
      [64, 56],
    ];
    return [
      [
        path('M54 96 L50 112 H78 L74 96 Z', { fill: C.silver }),
        line(
          [
            [36, 114],
            [92, 114],
          ],
          { stroke: C.platinum, w: W.line },
        ),
        rect(8, 14, 112, 84, 10, { fill: C.obsidian, stroke: C.ivory, w: W.mid }),
        ...graph(
          nodes,
          [
            [0, 1],
            [1, 2],
            [2, 0],
            [0, 3],
            [1, 3],
            [2, 3],
          ],
          {
            edge: C.platinum,
            node: C.signal,
            r: 7,
            w: 3.5,
            hub: 3,
            hubColor: C.goldLight,
            nokey: true,
          },
        ),
      ],
    ];
  }),
  st('compute', 'intelligence', 2, 'Compute: an advanced microprocessor', () => {
    const pins: El[] = [];
    for (const p of [44, 58, 72, 86]) {
      pins.push(
        line(
          [
            [p - 2, 10],
            [p - 2, 26],
          ],
          { stroke: C.platinum, w: W.mid },
        ),
      );
      pins.push(
        line(
          [
            [p - 2, 102],
            [p - 2, 118],
          ],
          { stroke: C.platinum, w: W.mid },
        ),
      );
      pins.push(
        line(
          [
            [10, p - 2],
            [26, p - 2],
          ],
          { stroke: C.platinum, w: W.mid },
        ),
      );
      pins.push(
        line(
          [
            [102, p - 2],
            [118, p - 2],
          ],
          { stroke: C.platinum, w: W.mid },
        ),
      );
    }
    return [
      [...pins, rect(24, 24, 80, 80, 12, { fill: C.obsidian, stroke: C.platinum, w: W.mid })],
      [
        rect(44, 44, 40, 40, 6, { fill: C.gold, nokey: true }),
        path('M54 54 H74 V74 H54 Z', { stroke: C.obsidian, w: 3, nokey: true }),
      ],
    ];
  }),
  st('agent', 'intelligence', 2, 'An autonomous agent: a self-navigating pointer leaving a trail', () => [
    [path('M58 70 Q34 92 14 116', { stroke: C.platinum, w: W.mid, dash: '0.1 12' })],
    [
      poly(
        [
          [110, 16],
          [70, 108],
          [60, 70],
          [20, 58],
        ],
        { fill: C.signal, join: 'round' },
      ),
      dot(64, 64, 6, C.ivory, { nokey: true }),
    ],
  ]),
];
