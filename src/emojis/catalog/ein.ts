import { check, einTile, starPath } from '../art/glyphs.js';
import { C, W, arc, circle, dot, ellipse, g, line, path, rect, type El, type Layer } from '../art/kit.js';
import { st, type StaticDef } from './types.js';

/**
 * EPOCH Intelligence Network status glyphs. Every one sits on the same obsidian hexagon tile, so the
 * functional set is instantly recognisable in automated announcements and reads on any theme.
 */
const tile = (glyph: El[], rim: string = C.platinum): Layer[] => [einTile(rim), glyph];

const nk = { nokey: true } as const;

/** Small paper inside a tile. */
const miniDoc = (x: number, y: number, w: number, h: number, fill: string = C.ivory, lines = 3): El[] => {
  const f = 10;
  const els: El[] = [
    path(
      `M${x} ${y + 4} Q${x} ${y} ${x + 4} ${y} H${x + w - f} L${x + w} ${y + f} V${y + h - 4} Q${x + w} ${y + h} ${x + w - 4} ${y + h} H${x + 4} Q${x} ${y + h} ${x} ${y + h - 4} Z`,
      { fill, ...nk },
    ),
  ];
  for (let i = 0; i < lines; i++) {
    const ly = y + 16 + i * 10;
    if (ly > y + h - 8) break;
    els.push(
      line(
        [
          [x + 8, ly],
          [x + w - (i === lines - 1 ? 18 : 8), ly],
        ],
        { stroke: C.silver, w: 4, ...nk },
      ),
    );
  }
  return els;
};

/** Evidence-strength bars (filled count of 3). */
function bars(filled: number, color: string): El[] {
  const els: El[] = [];
  [
    [38, 22],
    [57, 38],
    [76, 54],
  ].forEach(([x, h], i) =>
    els.push(rect(x!, 88 - h!, 15, h!, 3, { fill: i < filled ? color : C.graphite, ...nk })),
  );
  return els;
}

export const ein: StaticDef[] = [
  st('ein_online', 'ein', 3, 'EIN online: the intelligence network is live', () =>
    tile(
      [
        circle(64, 64, 13, { fill: C.bio, ...nk }),
        path(arc(64, 64, 26, 50, 130), { stroke: C.bio, w: W.mid, ...nk }),
        path(arc(64, 64, 26, 230, 310), { stroke: C.bio, w: W.mid, ...nk }),
        path(arc(64, 64, 38, 55, 125), { stroke: C.bio, w: W.thin, ...nk }),
        path(arc(64, 64, 38, 235, 305), { stroke: C.bio, w: W.thin, ...nk }),
      ],
      C.bio,
    ),
  ),
  st('ein_offline', 'ein', 4, 'EIN offline: the intelligence network is paused or unreachable', () =>
    tile(
      [
        circle(64, 64, 22, { stroke: C.silver, w: W.mid, ...nk }),
        line(
          [
            [44, 84],
            [84, 44],
          ],
          { stroke: C.silver, w: W.mid, ...nk },
        ),
      ],
      C.graphite,
    ),
  ),
  st('ein_scanning', 'ein', 4, 'EIN scanning: sources are being swept for new research', () =>
    tile(
      [
        circle(64, 64, 34, { stroke: C.signal, w: 3, ...nk }),
        circle(64, 64, 18, { stroke: C.signal, w: 3, ...nk }),
        path('M64 64 L64 30 A34 34 0 0 1 93.4 47 Z', { fill: C.signal, ...nk }),
        dot(64, 64, 4, C.ivory, nk),
        dot(48, 84, 4.5, C.ivory, nk),
      ],
      C.signal,
    ),
  ),
  st('ein_analyzing', 'ein', 4, 'EIN analysing: findings are under analysis', () =>
    tile(
      [
        line(
          [
            [24, 64],
            [40, 64],
            [48, 42],
            [60, 88],
            [70, 50],
            [78, 64],
            [104, 64],
          ],
          { stroke: C.signal, w: W.mid, ...nk },
        ),
        dot(104, 64, 5, C.ivory, nk),
      ],
      C.signal,
    ),
  ),
  st('ein_verified', 'ein', 3, 'EIN verified: a claim checked against its sources', () =>
    tile([check(64, 66, 56, C.bio, { ...nk, w: 10 })], C.bio),
  ),
  st('ein_warning', 'ein', 3, 'EIN warning: treat with caution', () =>
    tile(
      [
        path('M64 30 L96 88 H32 Z', { fill: C.amber, stroke: C.amber, w: 6, ...nk }),
        line(
          [
            [64, 50],
            [64, 70],
          ],
          { stroke: C.obsidian, w: 6, ...nk },
        ),
        dot(64, 80, 3.6, C.obsidian, nk),
      ],
      C.amber,
    ),
  ),
  st('ein_breakthrough', 'ein', 3, 'EIN breakthrough: a major development', () =>
    tile(
      [
        path(starPath(64, 64, 36, 14, 8), { fill: C.gold, ...nk }),
        circle(64, 64, 9, { fill: C.goldLight, ...nk }),
      ],
      C.gold,
    ),
  ),
  st('ein_research', 'ein', 4, 'EIN research: a new paper or finding', () =>
    tile(miniDoc(42, 30, 44, 68, C.ivory, 4)),
  ),
  st('ein_briefing', 'ein', 4, 'EIN briefing: a scheduled intelligence briefing', () =>
    tile([
      rect(32, 34, 64, 60, 6, { fill: C.ivory, ...nk }),
      rect(32, 34, 64, 14, 6, { fill: C.signal, ...nk }),
      line(
        [
          [40, 60],
          [62, 60],
        ],
        { stroke: C.silver, w: 4, ...nk },
      ),
      line(
        [
          [40, 72],
          [62, 72],
        ],
        { stroke: C.silver, w: 4, ...nk },
      ),
      line(
        [
          [40, 84],
          [56, 84],
        ],
        { stroke: C.silver, w: 4, ...nk },
      ),
      rect(68, 56, 20, 30, 3, { fill: C.platinum, ...nk }),
    ]),
  ),
  st('ein_correction', 'ein', 4, 'EIN correction: a published item has been corrected', () =>
    tile(
      [
        g('rotate(45 64 64)', [
          rect(56, 24, 16, 56, 3, { fill: C.amber, ...nk }),
          rect(56, 20, 16, 10, 3, { fill: C.ember, ...nk }),
          path('M56 80 H72 L64 98 Z', { fill: C.ivory, ...nk }),
          path('M61 92 H67 L64 98 Z', { fill: C.obsidian, ...nk }),
        ]),
        line(
          [
            [34, 96],
            [58, 96],
          ],
          { stroke: C.amber, w: 4, ...nk },
        ),
      ],
      C.amber,
    ),
  ),
  st('evidence_high', 'ein', 3, 'Evidence: high (strong, replicated or systematic evidence)', () =>
    tile(bars(3, C.bio), C.bio),
  ),
  st('evidence_medium', 'ein', 3, 'Evidence: medium (credible but limited evidence)', () =>
    tile(bars(2, C.amber), C.amber),
  ),
  st('evidence_low', 'ein', 3, 'Evidence: low (preliminary, anecdotal or speculative)', () =>
    tile(bars(1, C.alert), C.alert),
  ),
  st('clinical_trial', 'ein', 4, 'Clinical trial: tested in human participants', () =>
    tile(
      [
        rect(38, 32, 52, 66, 6, { fill: C.ivory, ...nk }),
        rect(52, 26, 24, 12, 4, { fill: C.silver, ...nk }),
        path('M64 52 V80 M50 66 H78', { stroke: C.bio, w: 9, cap: 'butt', ...nk }),
      ],
      C.bio,
    ),
  ),
  st('preclinical', 'ein', 4, 'Preclinical: laboratory or animal research', () =>
    tile(
      [
        ellipse(64, 66, 34, 20, { fill: C.platinum, ...nk }),
        ellipse(64, 62, 34, 20, { fill: C.obsidian, stroke: C.ivory, w: 4, ...nk }),
        dot(52, 58, 5, C.bio, nk),
        dot(70, 66, 6.5, C.mind, nk),
        dot(78, 54, 3.5, C.bio, nk),
        dot(56, 70, 3, C.signal, nk),
      ],
      C.platinum,
    ),
  ),
  st('replicated', 'ein', 4, 'Replicated: independently reproduced', () =>
    tile(
      [
        ...miniDoc(30, 36, 36, 50, C.platinum, 3),
        ...miniDoc(60, 44, 36, 50, C.ivory, 3),
        circle(84, 88, 14, { fill: C.bio, ...nk }),
        check(84, 89, 16, C.obsidian, { ...nk, w: 4.5 }),
      ],
      C.bio,
    ),
  ),
  st('retracted', 'ein', 4, 'Retracted: withdrawn by the authors or publisher', () =>
    tile(
      [
        ...miniDoc(42, 30, 44, 68, C.silver, 4),
        line(
          [
            [36, 36],
            [92, 92],
          ],
          { stroke: C.alert, w: 9, ...nk },
        ),
        line(
          [
            [92, 36],
            [36, 92],
          ],
          { stroke: C.alert, w: 9, ...nk },
        ),
      ],
      C.alert,
    ),
  ),
];
