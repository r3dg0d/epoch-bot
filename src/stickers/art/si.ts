/** Synthetic-intelligence stickers starring the Synth, EPOCH's synthetic humanoid mascot. */
import { brainFolds, brainPath, check, doc, graph, sparkle } from '../../emojis/art/glyphs.js';
import {
  C,
  circle,
  dot,
  g,
  line,
  ngon,
  path,
  poly,
  rect,
  roundedPoly,
  type El,
  type Layer,
} from '../../emojis/art/kit.js';
import type { StickerDef } from '../types.js';
import { caption, figure, figureLayers, glow, radial, rays, stars, text } from './scene.js';

const cap = (s: string, y = 234, maxSize = 26): Layer =>
  caption(s, 128, y, { maxW: 224, maxSize, color: C.ivory, spacing: 0.04 });

/** Seeded scatter helper. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/** Radial burst network (used by Intelligence Explosion and others). */
function burstNetwork(cx: number, cy: number, rings: number[], counts: number[], seed: number): El[] {
  const r = rng(seed);
  const nodes: Array<[number, number]> = [[cx, cy]];
  const edges: Array<[number, number]> = [];
  let prevStart = 0;
  let prevCount = 1;
  rings.forEach((R, ri) => {
    const start = nodes.length;
    const n = counts[ri]!;
    for (let i = 0; i < n; i++) {
      const a = ((i + r() * 0.4) / n) * Math.PI * 2 + ri * 0.3;
      nodes.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
      edges.push([prevStart + Math.floor((i / n) * prevCount), start + i]);
      if (i) edges.push([start + i - 1, start + i]);
    }
    prevStart = start;
    prevCount = n;
  });
  return graph(nodes, edges, { edge: C.platinum, node: C.signal, r: 4.5, w: 2.5, hub: 0, hubColor: C.gold });
}

export const SI: StickerDef[] = [
  {
    slug: 'let-si-cook',
    name: 'Let SI Cook',
    description: 'The Synth concentrating intensely on a computational task',
    category: 'si',
    tag: 'cook',
    unicode: '🧑‍🍳',
    emoji: 'let_it_cook',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'angry',
        mouth: 'line',
        y: 102,
        scale: 0.9,
        left: { upper: 135, lower: 95, hand: 'fist' },
        right: { upper: 140, lower: 80, hand: 'fist' },
      });
      const hat: El[] = [
        path('M92 62 Q80 36 104 34 Q112 18 128 26 Q144 18 152 34 Q176 36 164 62 Z', { fill: C.ivory }),
        rect(94, 58, 68, 16, 4, { fill: C.platinum }),
      ];
      const pan: El[] = [
        line(
          [
            [180, 178],
            [236, 160],
          ],
          { stroke: C.graphite, w: 9 },
        ),
        path('M40 172 Q40 196 76 198 H164 Q190 196 190 172 Z', { fill: C.graphite }),
        rect(34, 164, 162, 12, 6, { fill: C.silver }),
      ];
      const chip: El[] = [
        rect(92, 140, 46, 30, 6, { fill: C.obsidian, stroke: C.gold, w: 3 }),
        path('M100 155 H130 M115 146 V164', { stroke: C.signal, w: 3, nokey: true }),
      ];
      const steam = [38, 214].map((x, i) =>
        path(`M${x} 156 Q${x - 8} 140 ${x} 126 T${x} 98`, {
          stroke: C.platinum,
          w: 4,
          opacity: 0.85 - i * 0.1,
        }),
      );
      return {
        layers: [
          steam,
          ...figureLayers({ ...f, hands: [] }),
          hat,
          pan,
          chip,
          f.hands,
          [sparkle(212, 120, 10, C.gold), sparkle(30, 126, 8, C.ember)],
          cap('LET SI COOK', 232),
        ],
      };
    },
  },
  {
    slug: 'big-brain',
    name: 'Big Brain',
    description: 'The Synth with an oversized, glowing computational brain',
    category: 'si',
    tag: 'brain',
    unicode: '🧠',
    emoji: 'big_brain',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'happy',
        mouth: 'smirk',
        y: 150,
        scale: 0.78,
        left: { upper: 160, lower: 180, hand: 'none' },
        right: { upper: 160, lower: 180, hand: 'none' },
      });
      return {
        defs: radial('bb', [
          [0, C.mind, 0.55],
          [1, C.mind, 0],
        ]),
        layers: [
          [glow('<ellipse cx="128" cy="64" rx="120" ry="72" fill="url(#bb)"/>')],
          ...figureLayers(f),
          [path(brainPath(32, 8, 192, 118), { fill: C.mind })],
          brainFolds(32, 8, 192, 118, C.ivory, 5),
          [
            rays(128, 64, 104, 124, 18, C.mind, 0.6, 3),
            sparkle(28, 30, 10, C.goldLight),
            sparkle(230, 120, 9, C.goldLight),
          ],
          cap('BIG BRAIN', 238, 24),
        ],
      };
    },
  },
  {
    slug: 'galaxy-brain',
    name: 'Galaxy Brain',
    description: 'A synthetic mind containing an entire galaxy',
    category: 'si',
    tag: 'milky_way',
    unicode: '🌌',
    emoji: 'galaxy_brain',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'stars',
        mouth: 'o',
        y: 150,
        scale: 0.78,
        left: { upper: 160, lower: 180, hand: 'none' },
        right: { upper: 160, lower: 180, hand: 'none' },
      });
      const arms = [0, 1, 2].map((k) => {
        const pts: string[] = [];
        for (let i = 0; i <= 28; i++) {
          const a = (i / 28) * 4.2 + (k * 2 * Math.PI) / 3;
          const r = 4 + i * 2.1;
          pts.push(`${(128 + r * Math.cos(a)).toFixed(1)} ${(66 + r * 0.55 * Math.sin(a)).toFixed(1)}`);
        }
        return path(`M${pts.join(' L')}`, {
          stroke: k === 0 ? C.ice : k === 1 ? C.mind : C.goldLight,
          w: 4.5,
          nokey: true,
        });
      });
      return {
        defs: radial('gb', [
          [0, C.ivory, 0.9],
          [0.25, C.mind, 0.6],
          [1, '#1a1030', 0],
        ]),
        layers: [
          ...figureLayers(f),
          [path('M40 96 Q36 14 128 10 Q220 14 216 96 Q190 120 128 120 Q66 120 40 96 Z', { fill: '#120c22' })],
          [
            glow('<ellipse cx="128" cy="66" rx="80" ry="46" fill="url(#gb)"/>'),
            stars(42, 46, [48, 18, 160, 96], C.ivory),
            ...arms,
            dot(128, 66, 7, C.ivory, { nokey: true }),
          ],
          [
            path('M40 96 Q36 14 128 10 Q220 14 216 96', {
              stroke: C.platinum,
              w: 4,
              fill: 'none',
              nokey: true,
            }),
          ],
          cap('GALAXY BRAIN', 238, 24),
        ],
      };
    },
  },
  {
    slug: 'asi-awakened',
    name: 'ASI Awakened',
    description: 'An advanced intelligence emerging from a geometric core',
    category: 'si',
    tag: 'sparkles',
    unicode: '✨',
    emoji: 'asi_awaken',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'calm',
        eyeColor: C.goldLight,
        mouth: 'none',
        y: 86,
        scale: 0.82,
        noBody: true,
        left: { upper: 110, lower: 60, hand: 'palm' },
        right: { upper: 110, lower: 60, hand: 'palm' },
      });
      return {
        defs: radial('aw', [
          [0, C.goldLight, 0.85],
          [0.5, C.gold, 0.25],
          [1, C.gold, 0],
        ]),
        layers: [
          [
            glow('<circle cx="128" cy="110" r="124" fill="url(#aw)"/>'),
            rays(128, 110, 70, 122, 28, C.goldLight, 0.55, 3),
          ],
          ...figureLayers(f),
          [path(roundedPoly(ngon(128, 182, 58, 6, 0), 6), { fill: C.obsidian, stroke: C.gold, w: 6 })],
          [
            path('M128 124 L178 153 L128 182 L78 153 Z', { fill: C.goldLight, nokey: true }),
            path('M128 182 V240 M78 153 L78 211 M178 153 V211', { stroke: C.gold, w: 3, nokey: true }),
            path('M98 140 L128 124 L158 140', { stroke: C.ivory, w: 3, nokey: true }),
          ],
          [text('ASI AWAKENED', 128, 236, { maxW: 200, maxSize: 22, color: C.ivory, spacing: 0.08 })],
        ],
      };
    },
  },
  {
    slug: 'processing',
    name: 'Processing',
    description: 'The Synth with a loading indicator on its visor',
    category: 'si',
    tag: 'hourglass_flowing_sand',
    unicode: '⏳',
    emoji: 'ein_processing',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'closed',
        mouth: 'line',
        y: 96,
        left: { upper: 165, lower: 190, hand: 'fist' },
        right: { upper: 165, lower: 170, hand: 'fist' },
      });
      // Replace the eyes with a spinner on the visor (head centre 128,96 → visor centre ≈ 128,93).
      const spin = Array.from({ length: 10 }, (_, i) => {
        const a = (i / 10) * Math.PI * 2;
        return dot(128 + 18 * Math.cos(a), 93 + 9 * Math.sin(a), 2 + (i / 10) * 2.5, C.signal, {
          nokey: true,
          opacity: 0.25 + 0.075 * i,
        });
      });
      return {
        layers: [
          ...figureLayers({ ...f, face: f.face.slice(0, 0) }),
          [...f.face.slice(0, 1)],
          [
            rect(96, 79, 64, 28, 14, { fill: C.obsidian, nokey: true }),
            ...spin,
            line(
              [
                [120, 121],
                [136, 121],
              ],
              { stroke: C.obsidian, w: 4.5, nokey: true },
            ),
          ],
          cap('PROCESSING', 234, 26),
        ],
      };
    },
  },
  {
    slug: 'thinking',
    name: 'Thinking',
    description: 'The Synth thoughtfully holding its chin',
    category: 'si',
    tag: 'thinking',
    unicode: '🤔',
    emoji: 'thinking_si',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'up',
        mouth: 'smirk',
        y: 96,
        tilt: -6,
        left: { upper: 170, lower: 180, hand: 'fist' },
        right: { upper: 150, lower: 330, hand: 'point' },
      });
      return {
        layers: [
          ...figureLayers(f),
          [circle(212, 52, 6, { fill: C.ivory }), circle(226, 30, 9, { fill: C.ivory })],
          [
            path(
              'M188 18 Q200 0 224 10 Q248 4 248 26 Q256 44 236 50 Q224 62 206 52 Q186 52 188 36 Q178 28 188 18 Z',
              { fill: C.ivory },
            ),
          ],
          [text('?', 220, 30, { maxW: 30, maxSize: 30, color: C.obsidian, key: 0.01 })],
        ],
      };
    },
  },
  {
    slug: 'neural-overload',
    name: 'Neural Overload',
    description: 'The Synth overwhelmed by excessive information',
    category: 'si',
    tag: 'exploding_head',
    unicode: '🤯',
    emoji: 'neural_activity',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'wide',
        mouth: 'wavy',
        y: 108,
        antenna: 18,
        left: { upper: 60, lower: 20, hand: 'palm' },
        right: { upper: 60, lower: 20, hand: 'palm' },
      });
      const r = rng(9);
      const bits: El[] = [];
      for (let i = 0; i < 16; i++) {
        const a = r() * Math.PI * 2;
        const R = 98 + r() * 22;
        const x = 128 + R * Math.cos(a);
        const y = 104 + R * 0.95 * Math.sin(a);
        if (y > 200) continue;
        bits.push(
          r() < 0.5
            ? rect(x - 7, y - 5, 14, 10, 2, { fill: [C.signal, C.mind, C.gold, C.ember][i % 4]! })
            : circle(x, y, 5, { fill: [C.ice, C.goldLight, C.bio][i % 3]! }),
        );
      }
      return {
        layers: [
          bits,
          ...figureLayers(f),
          [
            path('M70 30 L80 46 L66 48 L78 66', { stroke: C.goldLight, w: 4 }),
            path('M186 30 L176 46 L190 48 L178 66', { stroke: C.goldLight, w: 4 }),
          ],
          cap('NEURAL OVERLOAD', 238, 22),
        ],
      };
    },
  },
  {
    slug: 'hallucination-detected',
    name: 'Hallucination Detected',
    description: 'A confused Synth surrounded by contradictory data',
    category: 'si',
    tag: 'face_with_spiral_eyes',
    unicode: '😵‍💫',
    emoji: 'ein_correction',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'side',
        mouth: 'wavy',
        y: 104,
        tilt: 8,
        left: { upper: 120, lower: 50, hand: 'palm' },
        right: { upper: 170, lower: 180, hand: 'fist' },
      });
      const bubble = (x: number, y: number, w: number, label: string, color: string): El[] => [
        rect(x - w / 2, y - 15, w, 30, 10, { fill: C.ivory }),
        text(label, x, y, { maxW: w - 12, maxSize: 18, color, key: 0.01 }),
      ];
      return {
        layers: [
          ...figureLayers(f),
          [
            ...bubble(46, 40, 72, '2+2=5', C.alert),
            ...bubble(204, 34, 76, 'TRUE', C.bio),
            ...bubble(212, 76, 80, 'FALSE', C.alert),
            ...bubble(40, 86, 64, '¿?', C.mind),
          ],
          [
            path('M128 4 L146 36 H110 Z', { fill: C.amber }),
            text('!', 128, 25, { maxW: 10, maxSize: 20, color: C.obsidian, key: 0.01 }),
          ],
          cap('HALLUCINATION DETECTED', 236, 22),
        ],
      };
    },
  },
  {
    slug: 'context-window-full',
    name: 'Context Window Full',
    description: 'The Synth struggling under overflowing documents',
    category: 'si',
    tag: 'books',
    unicode: '📚',
    emoji: 'ein_warning',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'flat',
        mouth: 'wavy',
        y: 132,
        scale: 0.86,
        left: { upper: 45, lower: 20, hand: 'palm' },
        right: { upper: 45, lower: 20, hand: 'palm' },
      });
      const papers: Layer = [];
      const spec: Array<[number, number, number]> = [
        [54, 8, -14],
        [104, 2, 6],
        [150, 10, 18],
        [76, 30, 4],
        [128, 28, -8],
      ];
      for (const [x, y, rot] of spec)
        papers.push(g(`rotate(${rot} ${x + 25} ${y + 30})`, doc(x, y, 50, 60, { lines: 3 })));
      return {
        layers: [
          ...figureLayers(f),
          papers,
          [
            rect(40, 190, 176, 18, 9, { fill: C.obsidian, stroke: C.alert, w: 3 }),
            rect(44, 194, 168, 10, 5, { fill: C.alert, nokey: true }),
          ],
          cap('CONTEXT WINDOW FULL', 234, 20),
        ],
      };
    },
  },
  {
    slug: 'training-complete',
    name: 'Training Complete',
    description: 'A triumphant Synth beside a completed progress bar',
    category: 'si',
    tag: 'trophy',
    unicode: '🏆',
    emoji: 'training',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'happy',
        mouth: 'grin',
        y: 94,
        left: { upper: 40, lower: 10, hand: 'fist' },
        right: { upper: 40, lower: 10, hand: 'fist' },
      });
      return {
        layers: [
          [rays(128, 94, 86, 124, 20, C.gold, 0.4, 3)],
          ...figureLayers(f),
          [
            rect(30, 206, 196, 20, 10, { fill: C.obsidian, stroke: C.gold, w: 3 }),
            rect(35, 211, 186, 10, 5, { fill: C.gold, nokey: true }),
          ],
          [
            text('TRAINING COMPLETE · 100%', 128, 242, {
              maxW: 220,
              maxSize: 17,
              color: C.ivory,
              spacing: 0.04,
            }),
          ],
          [
            sparkle(30, 40, 11, C.goldLight),
            sparkle(226, 48, 13, C.goldLight),
            sparkle(40, 150, 7, C.goldLight),
          ],
        ],
      };
    },
  },
  {
    slug: 'recursive-improvement',
    name: 'Recursive Improvement',
    description: 'The Synth upgrading a smaller version of itself',
    category: 'si',
    tag: 'arrows_counterclockwise',
    unicode: '🔄',
    emoji: 'recursive',
    priority: 2,
    art: () => {
      const big = figure({
        eyes: 'calm',
        mouth: 'smile',
        x: 92,
        y: 92,
        scale: 0.84,
        left: { upper: 170, lower: 180, hand: 'fist' },
        right: { upper: 130, lower: 110, hand: 'palm' },
      });
      const small = figure({
        eyes: 'happy',
        mouth: 'smile',
        x: 190,
        y: 156,
        scale: 0.46,
        core: C.signal,
        left: { upper: 160, lower: 180, hand: 'fist' },
        right: { upper: 40, lower: 30, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers(big),
          ...figureLayers(small),
          [
            path('M206 96 A26 26 0 1 1 168 82', { stroke: C.gold, w: 5 }),
            poly(
              [
                [166, 72],
                [176, 88],
                [160, 90],
              ],
              { fill: C.gold },
            ),
          ],
          [path('M212 64 L218 44 L224 64 Z', { fill: C.bio }), rect(215, 64, 6, 12, 2, { fill: C.bio })],
          cap('RECURSIVE IMPROVEMENT', 238, 20),
        ],
      };
    },
  },
  {
    slug: 'human-approved',
    name: 'Human Approved',
    description: 'The Synth giving an enthusiastic thumbs-up',
    category: 'si',
    tag: 'thumbsup',
    unicode: '👍',
    emoji: 'si_approve',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'happy',
        mouth: 'smile',
        y: 96,
        left: { upper: 170, lower: 180, hand: 'fist' },
        right: { upper: 110, lower: 30, hand: 'thumb' },
      });
      return {
        layers: [
          ...figureLayers(f),
          [sparkle(226, 30, 12, C.goldLight), sparkle(206, 60, 7, C.goldLight)],
          cap('HUMAN APPROVED', 236, 24),
        ],
      };
    },
  },
  {
    slug: 'alignment-check',
    name: 'Alignment Check',
    description: 'The Synth reviewing a verification checklist',
    category: 'si',
    tag: 'clipboard',
    unicode: '📋',
    emoji: 'alignment',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'calm',
        mouth: 'line',
        x: 92,
        y: 92,
        scale: 0.86,
        left: { upper: 170, lower: 180, hand: 'fist' },
        right: { upper: 120, lower: 80, hand: 'fist' },
      });
      const items = [0, 1, 2, 3].map((i) => [
        rect(170, 96 + i * 24, 14, 14, 3, { fill: C.obsidian, nokey: true }),
        ...(i < 3 ? [check(177, 103 + i * 24, 12, C.bio, { nokey: true, w: 4 })] : []),
        line(
          [
            [190, 103 + i * 24],
            [214 - (i % 2) * 8, 103 + i * 24],
          ],
          { stroke: C.silver, w: 4, nokey: true },
        ),
      ]);
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          [rect(158, 72, 70, 124, 8, { fill: C.ivory }), rect(178, 64, 30, 14, 4, { fill: C.graphite })],
          items.flat(),
          f.hands,
          cap('ALIGNMENT CHECK', 236, 24),
        ],
      };
    },
  },
  {
    slug: 'compute-please',
    name: 'Compute Please',
    description: 'The Synth holding up an empty compute meter',
    category: 'si',
    tag: 'battery',
    unicode: '🪫',
    emoji: 'compute',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'sad',
        mouth: 'o',
        y: 100,
        antenna: -14,
        left: { upper: 120, lower: 60, hand: 'fist' },
        right: { upper: 120, lower: 60, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          [
            rect(70, 150, 116, 50, 10, { fill: C.obsidian, stroke: C.platinum, w: 5 }),
            rect(186, 164, 10, 22, 3, { fill: C.platinum }),
          ],
          [
            rect(78, 158, 12, 34, 3, { fill: C.alert, nokey: true }),
            path('M100 175 H172', { stroke: C.graphite, w: 2, dash: '4 5', nokey: true }),
          ],
          f.hands,
          cap('COMPUTE PLEASE', 234, 24),
        ],
      };
    },
  },
  {
    slug: 'intelligence-explosion',
    name: 'Intelligence Explosion',
    description: 'An expanding geometric neural network',
    category: 'si',
    tag: 'boom',
    unicode: '💥',
    emoji: 'singularity',
    priority: 2,
    art: () => ({
      defs: radial('ie', [
        [0, C.goldLight, 0.9],
        [0.35, C.signal, 0.35],
        [1, C.signal, 0],
      ]),
      layers: [
        [glow('<circle cx="128" cy="110" r="122" fill="url(#ie)"/>')],
        burstNetwork(128, 110, [36, 70, 102], [6, 12, 18], 5),
        [sparkle(128, 110, 22, C.ivory), sparkle(40, 28, 9, C.goldLight), sparkle(220, 196, 10, C.goldLight)],
        [stars(77, 30, [10, 10, 236, 200], C.ice)],
        cap('INTELLIGENCE EXPLOSION', 236, 20),
      ],
    }),
  },
];
