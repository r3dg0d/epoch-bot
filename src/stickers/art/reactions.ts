/** Everyday community reaction stickers — original Synth poses and short captions (no meme artwork). */
import { check, doc, magnifier, sparkle, starPath } from '../../emojis/art/glyphs.js';
import { C, circle, dot, g, line, path, poly, rect, type El, type Layer } from '../../emojis/art/kit.js';
import type { StickerDef } from '../types.js';
import {
  caption,
  emblemAt,
  figure,
  figureLayers,
  glow,
  human,
  radial,
  rays,
  text,
  type FigureOpts,
} from './scene.js';

const cap = (s: string, y = 234, maxSize = 30, color: string = C.ivory): Layer =>
  caption(s, 128, y, { maxW: 226, maxSize, color, spacing: 0.04 });

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

const DOWN = { upper: 170, lower: 180, hand: 'fist' } as const;
const UP = { upper: 40, lower: 15, hand: 'fist' } as const;
const SHRUG = { upper: 120, lower: 40, hand: 'palm' } as const;

function chefHat(cx: number, top: number, s = 1): El[] {
  return [
    path(
      `M${cx - 36 * s} ${top + 44 * s} Q${cx - 48 * s} ${top + 18 * s} ${cx - 24 * s} ${top + 16 * s} Q${cx - 16 * s} ${top} ${cx} ${top + 8 * s} Q${cx + 16 * s} ${top} ${cx + 24 * s} ${top + 16 * s} Q${cx + 48 * s} ${top + 18 * s} ${cx + 36 * s} ${top + 44 * s} Z`,
      { fill: C.ivory },
    ),
    rect(cx - 34 * s, top + 40 * s, 68 * s, 16 * s, 4, { fill: C.platinum }),
  ];
}

function confetti(seed: number, n: number, box: [number, number, number, number]): El[] {
  const r = rng(seed);
  const out: El[] = [];
  const cols = [C.gold, C.signal, C.mind, C.bio, C.ember, C.ivory];
  for (let i = 0; i < n; i++) {
    const x = box[0] + r() * box[2];
    const y = box[1] + r() * box[3];
    out.push(
      g(`rotate(${Math.round(r() * 180)} ${x.toFixed(1)} ${y.toFixed(1)})`, [
        rect(x - 5, y - 2.5, 10, 5, 1.5, { fill: cols[i % cols.length]! }),
      ]),
    );
  }
  return out;
}

function tears(x: number, y: number, side: 1 | -1): El[] {
  return [0, 1, 2].map((i) =>
    path(`M${x + side * i * 8} ${y + i * 16} q-5 9 0 12 q5 -3 0 -12 Z`, { fill: C.signal }),
  );
}

const chart = (up: boolean): El[] => {
  const pts = up
    ? 'M30 178 L72 150 L96 162 L140 112 L170 124 L222 58'
    : 'M30 70 L72 98 L96 86 L140 136 L170 124 L222 186';
  const color = up ? C.bio : C.alert;
  return [
    path(pts, { stroke: color, w: 9, join: 'round' }),
    g(up ? 'translate(222 58) rotate(45)' : 'translate(222 186) rotate(135)', [
      poly(
        [
          [0, -16],
          [13, 10],
          [-13, 10],
        ],
        { fill: color },
      ),
    ]),
  ];
};

const plain = (f: FigureOpts) => figureLayers(figure(f));

export const REACTIONS: StickerDef[] = [
  {
    slug: 'we-are-so-back',
    name: 'We Are So Back',
    description: 'Charts up, spirits up — we are so back',
    category: 'reaction',
    tag: 'chart_with_upwards_trend',
    unicode: '📈',
    emoji: 'we_are_so_back',
    priority: 1,
    art: () => ({
      layers: [
        chart(true),
        ...plain({ eyes: 'shades', mouth: 'grin', y: 102, scale: 0.9, left: UP, right: UP }),
        cap('WE ARE SO BACK', 234, 28),
      ],
    }),
  },
  {
    slug: 'its-over',
    name: "It's Over",
    description: 'Charts down, antenna down — it is over',
    category: 'reaction',
    tag: 'chart_with_downwards_trend',
    unicode: '📉',
    emoji: 'its_over',
    priority: 1,
    art: () => ({
      layers: [
        chart(false),
        ...plain({
          eyes: 'sad',
          mouth: 'frown',
          y: 110,
          scale: 0.9,
          antenna: -28,
          tilt: -6,
          left: DOWN,
          right: DOWN,
        }),
        cap("IT'S OVER", 234, 32),
      ],
    }),
  },
  {
    slug: 'based',
    name: 'Based',
    description: 'Calm, confident, unbothered — based',
    category: 'reaction',
    tag: 'moyai',
    unicode: '🗿',
    emoji: 'based',
    priority: 1,
    art: () => ({
      layers: [
        ...plain({
          eyes: 'shades',
          mouth: 'smirk',
          y: 98,
          left: { upper: 150, lower: 250, hand: 'fist' },
          right: { upper: 150, lower: 110, hand: 'fist' },
        }),
        [path('M104 152 Q128 176 152 152', { stroke: C.gold, w: 5 })],
        cap('BASED', 234, 40, C.goldLight),
      ],
    }),
  },
  {
    slug: 'absolutely-based',
    name: 'Absolutely Based',
    description: 'Maximum based: crowned, radiant and unbothered',
    category: 'reaction',
    tag: 'crown',
    unicode: '👑',
    emoji: 'based',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'shades',
        mouth: 'smirk',
        y: 112,
        scale: 0.86,
        left: { upper: 150, lower: 250, hand: 'fist' },
        right: { upper: 150, lower: 110, hand: 'fist' },
      });
      return {
        layers: [
          [rays(128, 104, 80, 124, 26, C.gold, 0.45, 3)],
          ...figureLayers(f),
          [
            path('M88 52 L96 20 L114 40 L128 12 L142 40 L160 20 L168 52 Z', { fill: C.gold }),
            dot(128, 30, 4, C.ivory, { nokey: true }),
          ],
          cap('ABSOLUTELY BASED', 234, 26, C.goldLight),
        ],
      };
    },
  },
  {
    slug: 'hopium',
    name: 'Hopium',
    description: 'A deep breath of pure optimism',
    category: 'reaction',
    tag: 'rainbow',
    unicode: '🌈',
    emoji: 'hopium',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'stars',
        mouth: 'o',
        x: 106,
        y: 96,
        scale: 0.86,
        left: DOWN,
        right: { upper: 120, lower: 70, hand: 'fist' },
      });
      return {
        layers: [
          [
            path('M24 120 A104 104 0 0 1 232 120', { stroke: C.alert, w: 7, nokey: true, opacity: 0.55 }),
            path('M36 120 A92 92 0 0 1 220 120', { stroke: C.amber, w: 7, nokey: true, opacity: 0.55 }),
            path('M48 120 A80 80 0 0 1 208 120', { stroke: C.bio, w: 7, nokey: true, opacity: 0.55 }),
            path('M60 120 A68 68 0 0 1 196 120', { stroke: C.signal, w: 7, nokey: true, opacity: 0.55 }),
          ],
          ...figureLayers({ ...f, hands: [] }),
          [rect(170, 124, 42, 74, 14, { fill: C.signal }), rect(180, 112, 22, 16, 4, { fill: C.platinum })],
          [path('M190 112 Q190 92 150 104 Q126 110 118 118', { stroke: C.platinum, w: 5 })],
          [text('H', 191, 162, { maxW: 26, maxSize: 30, color: C.ivory, key: 0.01 })],
          f.hands,
          cap('HOPIUM', 234, 36),
        ],
      };
    },
  },
  {
    slug: 'copium',
    name: 'Copium',
    description: 'Inhaling reassurance while everything is fine',
    category: 'reaction',
    tag: 'face_exhaling',
    unicode: '😮‍💨',
    emoji: 'copium',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'closed',
        mouth: 'o',
        x: 106,
        y: 96,
        scale: 0.86,
        left: DOWN,
        right: { upper: 120, lower: 70, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          [path('M58 46 q-6 10 0 14 q6 -4 0 -14 Z', { fill: C.ice })],
          [rect(170, 124, 42, 74, 14, { fill: C.silver }), rect(180, 112, 22, 16, 4, { fill: C.platinum })],
          [path('M190 112 Q190 92 150 104 Q126 110 118 118', { stroke: C.platinum, w: 5 })],
          [text('C', 191, 162, { maxW: 26, maxSize: 30, color: C.obsidian, key: 0.01 })],
          f.hands,
          cap('COPIUM', 234, 36),
        ],
      };
    },
  },
  {
    slug: 'let-him-cook',
    name: 'Let Him Cook',
    description: 'Do not interrupt — he is cooking',
    category: 'reaction',
    tag: 'fire',
    unicode: '🔥',
    emoji: 'let_it_cook',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'angry',
        mouth: 'smirk',
        y: 108,
        scale: 0.86,
        left: DOWN,
        right: { upper: 120, lower: 60, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          chefHat(128, 30, 0.9),
          [
            path('M156 176 L230 152', { stroke: C.graphite, w: 8 }),
            path('M150 160 Q150 182 176 182 H206 Q228 180 226 160 Z', { fill: C.graphite }),
          ],
          [path('M168 150 q6 -18 14 -6 q4 -16 14 -4 q8 -12 10 6 Z', { fill: C.ember })],
          f.hands,
          cap('LET HIM COOK', 234, 30),
        ],
      };
    },
  },
  {
    slug: 'let-her-cook',
    name: 'Let Her Cook',
    description: 'Do not interrupt — she is cooking',
    category: 'reaction',
    tag: 'fire',
    unicode: '🔥',
    emoji: 'let_it_cook',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'happy',
        mouth: 'smirk',
        y: 108,
        scale: 0.86,
        head: C.ivory,
        left: { upper: 120, lower: 60, hand: 'fist' },
        right: DOWN,
      });
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          chefHat(128, 30, 0.9),
          [
            path('M30 150 L26 196 Q26 204 36 204 H92 Q102 204 102 196 L98 150 Z', { fill: C.platinum }),
            rect(24, 144, 80, 10, 5, { fill: C.silver }),
          ],
          [path('M72 126 L94 60', { stroke: C.gold, w: 6 }), circle(96, 56, 8, { fill: C.gold })],
          [path('M42 140 Q36 124 44 112 M64 138 Q58 120 66 106', { stroke: C.platinum, w: 4, nokey: true })],
          f.hands,
          cap('LET HER COOK', 234, 30),
        ],
      };
    },
  },
  {
    slug: 'touch-grass',
    name: 'Touch Grass',
    description: 'A friendly reminder to step outside',
    category: 'reaction',
    tag: 'herb',
    unicode: '🌿',
    emoji: 'touch_grass',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'happy',
        mouth: 'smile',
        x: 112,
        y: 94,
        scale: 0.84,
        tilt: 8,
        left: DOWN,
        right: { upper: 150, lower: 160, hand: 'palm' },
      });
      const blades: El[] = [];
      const r = rng(4);
      for (let i = 0; i < 22; i++) {
        const x = 30 + i * 9 + r() * 4;
        const h = 18 + r() * 26;
        blades.push(
          path(
            `M${x - 4} 206 Q${x} ${206 - h * 0.6} ${x + (r() - 0.5) * 12} ${206 - h} Q${x + 2} ${206 - h * 0.5} ${x + 4} 206 Z`,
            { fill: i % 3 ? C.bio : '#5aa877' },
          ),
        );
      }
      return {
        layers: [
          [rect(18, 200, 220, 14, 7, { fill: '#3e7a55' })],
          ...figureLayers(f),
          blades,
          cap('TOUCH GRASS', 236, 30),
        ],
      };
    },
  },
  {
    slug: 'source-please',
    name: 'Source Please',
    description: 'Interesting claim. Source?',
    category: 'reaction',
    tag: 'link',
    unicode: '🔗',
    emoji: 'source_please',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'flat',
        mouth: 'line',
        x: 96,
        y: 96,
        scale: 0.86,
        left: DOWN,
        right: { upper: 70, lower: 10, hand: 'palm' },
      });
      return {
        layers: [
          ...figureLayers(f),
          [g('rotate(8 196 96)', doc(166, 50, 62, 80, { lines: 3 }))],
          [
            path('M186 124 a8 8 0 0 1 0 -16 h10 M206 108 a8 8 0 0 1 0 16 h-10 M188 116 H204', {
              stroke: C.signal,
              w: 4,
              nokey: true,
            }),
          ],
          cap('SOURCE PLEASE', 234, 30),
        ],
      };
    },
  },
  {
    slug: 'citation-needed',
    name: 'Citation Needed',
    description: 'A claim without a citation, flagged politely',
    category: 'reaction',
    tag: 'pushpin',
    unicode: '📌',
    emoji: 'citation_needed',
    priority: 1,
    art: () => ({
      layers: [
        ...plain({
          eyes: 'calm',
          mouth: 'line',
          x: 74,
          y: 128,
          scale: 0.72,
          left: DOWN,
          right: { upper: 60, lower: 40, hand: 'point' },
        }),
        [rect(98, 24, 150, 60, 14, { fill: C.ivory }), path('M128 84 L118 102 L144 84 Z', { fill: C.ivory })],
        [text('[CITATION NEEDED]', 173, 54, { maxW: 132, maxSize: 20, color: C.signal, key: 0.01 })],
        cap('CITATION NEEDED', 234, 28),
      ],
    }),
  },
  {
    slug: 'extraordinary-claims',
    name: 'Extraordinary Claims',
    description: 'Extraordinary claims require extraordinary evidence',
    category: 'reaction',
    tag: 'face_with_monocle',
    unicode: '🧐',
    emoji: 'skepticism',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'flat',
        mouth: 'smirk',
        x: 100,
        y: 92,
        scale: 0.84,
        left: DOWN,
        right: { upper: 100, lower: 60, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          magnifier(186, 76, 30, { lens: C.ice }),
          f.hands,
          caption('EXTRAORDINARY CLAIMS', 128, 210, { maxW: 226, maxSize: 22, color: C.ivory }),
          caption('REQUIRE EXTRAORDINARY EVIDENCE', 128, 236, {
            maxW: 226,
            maxSize: 15,
            color: C.goldLight,
            weight: 500,
            key: 0.5,
          }),
        ],
      };
    },
  },
  {
    slug: 'interesting',
    name: 'Interesting',
    description: 'Hmm. Interesting.',
    category: 'reaction',
    tag: 'thinking',
    unicode: '🤔',
    emoji: 'thinking_si',
    priority: 2,
    art: () => ({
      layers: [
        ...plain({
          eyes: 'side',
          mouth: 'smirk',
          y: 96,
          tilt: -4,
          left: DOWN,
          right: { upper: 150, lower: 330, hand: 'point' },
        }),
        [sparkle(206, 40, 12, C.goldLight)],
        cap('INTERESTING', 234, 32),
      ],
    }),
  },
  {
    slug: 'fascinating',
    name: 'Fascinating',
    description: 'Genuinely fascinating',
    category: 'reaction',
    tag: 'star_struck',
    unicode: '🤩',
    emoji: 'research',
    priority: 2,
    art: () => ({
      defs: radial('fs', [
        [0, C.signal, 0.45],
        [1, C.signal, 0],
      ]),
      layers: [
        [glow('<circle cx="128" cy="92" r="110" fill="url(#fs)"/>')],
        ...plain({
          eyes: 'stars',
          mouth: 'o',
          y: 96,
          left: { upper: 110, lower: 40, hand: 'palm' },
          right: { upper: 110, lower: 40, hand: 'palm' },
        }),
        [
          sparkle(30, 40, 10, C.goldLight),
          sparkle(226, 50, 12, C.goldLight),
          sparkle(220, 150, 7, C.goldLight),
        ],
        cap('FASCINATING', 234, 32),
      ],
    }),
  },
  {
    slug: 'huge-breakthrough',
    name: 'Huge Breakthrough',
    description: 'A genuinely huge breakthrough — celebrate (after checking the evidence)',
    category: 'reaction',
    tag: 'bulb',
    unicode: '💡',
    emoji: 'breakthrough',
    priority: 1,
    art: () => {
      const f = figure({ eyes: 'stars', mouth: 'grin', y: 132, scale: 0.78, left: UP, right: UP });
      return {
        layers: [
          [rays(128, 44, 40, 70, 16, C.goldLight, 0.7, 3.5)],
          [circle(128, 40, 30, { fill: C.goldLight }), rect(116, 64, 24, 14, 4, { fill: C.platinum })],
          [path('M118 40 L126 50 L138 30', { stroke: C.obsidian, w: 3.5, nokey: true })],
          ...figureLayers(f),
          cap('HUGE BREAKTHROUGH', 236, 26, C.goldLight),
        ],
      };
    },
  },
  {
    slug: 'not-a-breakthrough',
    name: 'Not a Breakthrough',
    description: 'Interesting, perhaps — but not a breakthrough',
    category: 'reaction',
    tag: 'no_entry_sign',
    unicode: '🚫',
    emoji: 'skepticism',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'flat',
        mouth: 'line',
        x: 86,
        y: 96,
        scale: 0.82,
        left: DOWN,
        right: { upper: 80, lower: 60, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          [
            line(
              [
                [180, 130],
                [180, 206],
              ],
              { stroke: C.graphite, w: 7 },
            ),
            circle(180, 92, 44, { fill: C.ivory }),
          ],
          [
            circle(180, 88, 16, { fill: C.goldLight, nokey: true, opacity: 0.6 }),
            rect(172, 104, 16, 8, 2, { fill: C.silver, nokey: true }),
            circle(180, 92, 38, { fill: 'none', stroke: C.alert, w: 7, nokey: true }),
            line(
              [
                [154, 66],
                [206, 118],
              ],
              { stroke: C.alert, w: 7, nokey: true },
            ),
          ],
          f.hands,
          cap('NOT A BREAKTHROUGH', 236, 24),
        ],
      };
    },
  },
  {
    slug: 'skill-issue',
    name: 'Skill Issue',
    description: 'A sympathetic shrug: skill issue',
    category: 'reaction',
    tag: 'person_shrugging',
    unicode: '🤷',
    emoji: 'si_facepalm',
    priority: 1,
    art: () => ({
      layers: [
        ...plain({ eyes: 'flat', mouth: 'smirk', y: 100, tilt: 6, left: SHRUG, right: SHRUG }),
        cap('SKILL ISSUE', 234, 32),
      ],
    }),
  },
  {
    slug: 'humanity-wins',
    name: 'Humanity Wins',
    description: 'Humans and synths celebrating a shared victory',
    category: 'reaction',
    tag: 'trophy',
    unicode: '🏆',
    emoji: 'humanism',
    priority: 1,
    art: () => {
      const f = figure({ eyes: 'happy', mouth: 'grin', x: 170, y: 104, scale: 0.68, left: UP, right: UP });
      return {
        layers: [
          [rays(100, 64, 44, 92, 18, C.gold, 0.4, 3)],
          human(82, 206, 150, C.ivory, 'up'),
          [
            path('M58 34 H106 V48 Q106 72 82 74 Q58 72 58 48 Z', { fill: C.gold }),
            rect(76, 74, 12, 12, 2, { fill: C.gold }),
            rect(66, 86, 32, 8, 3, { fill: C.gold }),
          ],
          ...figureLayers(f),
          confetti(12, 16, [20, 10, 216, 120]),
          cap('HUMANITY WINS', 234, 30, C.goldLight),
        ],
      };
    },
  },
  {
    slug: 'the-future-is-now',
    name: 'The Future Is Now',
    description: 'The future is not coming — it is here',
    category: 'reaction',
    tag: 'crystal_ball',
    unicode: '🔮',
    emoji: 'futurism',
    priority: 2,
    art: () => ({
      layers: [
        [circle(128, 96, 84, { fill: C.obsidian, stroke: C.platinum, w: 5 })],
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) =>
          line(
            [
              [128 + 72 * Math.sin((i * Math.PI) / 6), 96 - 72 * Math.cos((i * Math.PI) / 6)],
              [128 + 64 * Math.sin((i * Math.PI) / 6), 96 - 64 * Math.cos((i * Math.PI) / 6)],
            ],
            { stroke: i % 3 ? C.graphite : C.ivory, w: 4, nokey: true },
          ),
        ),
        [
          line(
            [
              [128, 96],
              [128, 40],
            ],
            { stroke: C.gold, w: 7, nokey: true },
          ),
          line(
            [
              [128, 96],
              [170, 96],
            ],
            { stroke: C.ivory, w: 7, nokey: true },
          ),
          circle(128, 96, 8, { fill: C.gold, nokey: true }),
        ],
        [emblemAt(128, 132, 34, C.ivory, 0.5)],
        cap('THE FUTURE IS NOW', 222, 30),
      ],
    }),
  },
  {
    slug: 'this-is-the-way',
    name: 'This Is the Way',
    description: 'Pointing confidently toward the path forward',
    category: 'reaction',
    tag: 'point_right',
    unicode: '👉',
    emoji: 'progress',
    priority: 2,
    art: () => ({
      layers: [
        [path('M150 210 Q190 150 236 130', { stroke: C.gold, w: 10, dash: '1 18', nokey: true })],
        [
          line(
            [
              [196, 70],
              [196, 206],
            ],
            { stroke: C.graphite, w: 8 },
          ),
          path('M150 40 H222 L240 58 L222 76 H150 Z', { fill: C.gold }),
        ],
        [text('FORWARD', 192, 58, { maxW: 64, maxSize: 15, color: C.obsidian, key: 0.01 })],
        ...plain({
          eyes: 'calm',
          mouth: 'smile',
          x: 86,
          y: 98,
          scale: 0.84,
          left: DOWN,
          right: { upper: 80, lower: 80, hand: 'point' },
        }),
        cap('THIS IS THE WAY', 234, 30),
      ],
    }),
  },
  {
    slug: 'trust-but-verify',
    name: 'Trust but Verify',
    description: 'Trust, but verify — check the primary source',
    category: 'reaction',
    tag: 'mag',
    unicode: '🔍',
    emoji: 'trust_the_science',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'calm',
        mouth: 'smile',
        x: 92,
        y: 96,
        scale: 0.84,
        left: DOWN,
        right: { upper: 110, lower: 80, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers({ ...f, hands: [] }),
          doc(150, 60, 80, 104, { lines: 4 }),
          [check(190, 136, 26, C.bio, { w: 6 })],
          magnifier(170, 112, 26, { lens: C.ice }),
          f.hands,
          cap('TRUST, BUT VERIFY', 234, 28),
        ],
      };
    },
  },
  {
    slug: 'im-listening',
    name: "I'm Listening",
    description: 'Antenna up, fully attentive',
    category: 'reaction',
    tag: 'ear',
    unicode: '👂',
    emoji: 'si_peek',
    priority: 2,
    art: () => ({
      layers: [
        [0, 1, 2].map((i) =>
          path(`M${206 + i * 12} ${60 - i * 6} Q${222 + i * 14} 98 ${206 + i * 12} ${136 + i * 6}`, {
            stroke: C.signal,
            w: 5,
            nokey: true,
            opacity: 1 - i * 0.25,
          }),
        ),
        ...plain({
          eyes: 'wide',
          mouth: 'line',
          y: 100,
          tilt: 10,
          antenna: 10,
          left: DOWN,
          right: { upper: 40, lower: 330, hand: 'palm' },
        }),
        cap("I'M LISTENING", 234, 30),
      ],
    }),
  },
  {
    slug: 'robot-facepalm',
    name: 'Robot Facepalm',
    description: 'The Synth, palm firmly to visor',
    category: 'reaction',
    tag: 'person_facepalming',
    unicode: '🤦',
    emoji: 'si_facepalm',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'closed',
        mouth: 'frown',
        y: 100,
        tilt: -8,
        left: DOWN,
        right: { upper: 150, lower: 320, hand: 'none' },
      });
      return {
        layers: [
          ...figureLayers(f),
          [
            g('translate(126 104) rotate(-8)', [
              rect(-34, -20, 68, 30, 12, { fill: C.platinum }),
              rect(-32, -40, 12, 26, 6, { fill: C.platinum }),
              rect(-18, -46, 12, 30, 6, { fill: C.platinum }),
              rect(-4, -46, 12, 30, 6, { fill: C.platinum }),
              rect(10, -42, 12, 28, 6, { fill: C.platinum }),
            ]),
          ],
        ],
      };
    },
  },
  {
    slug: 'robot-laughing',
    name: 'Robot Laughing',
    description: 'The Synth laughing until its servos ache',
    category: 'reaction',
    tag: 'joy',
    unicode: '😂',
    emoji: 'si_laugh',
    priority: 1,
    art: () => {
      const f = figure({
        eyes: 'happy',
        mouth: 'open',
        y: 104,
        tilt: -10,
        left: { upper: 150, lower: 80, hand: 'fist' },
        right: { upper: 140, lower: 280, hand: 'fist' },
      });
      return {
        layers: [
          ...figureLayers(f),
          [...tears(74, 98, -1), ...tears(182, 92, 1)],
          [
            text('HA', 40, 42, { maxW: 60, maxSize: 34, color: C.goldLight, rotate: -14 }),
            text('HA', 212, 34, { maxW: 60, maxSize: 30, color: C.goldLight, rotate: 12 }),
          ],
        ],
      };
    },
  },
  {
    slug: 'robot-crying',
    name: 'Robot Crying',
    description: 'The Synth, overcome with feelings',
    category: 'reaction',
    tag: 'sob',
    unicode: '😭',
    emoji: 'si_sad',
    priority: 1,
    art: () => {
      const f = figure({ eyes: 'sad', mouth: 'wavy', y: 98, antenna: -20, left: DOWN, right: DOWN });
      return {
        layers: [
          ...figureLayers(f),
          [...tears(98, 112, -1), ...tears(158, 112, 1)],
          [path('M84 214 Q128 206 172 214', { stroke: C.signal, w: 6, nokey: true, opacity: 0.6 })],
        ],
      };
    },
  },
  {
    slug: 'robot-celebrating',
    name: 'Robot Celebrating',
    description: 'Party mode engaged',
    category: 'reaction',
    tag: 'tada',
    unicode: '🎉',
    emoji: 'si_approve',
    priority: 1,
    art: () => {
      const f = figure({ eyes: 'happy', mouth: 'grin', y: 112, scale: 0.9, left: UP, right: UP });
      return {
        layers: [
          confetti(5, 26, [10, 10, 236, 210]),
          ...figureLayers(f),
          [
            poly(
              [
                [128, 4],
                [106, 52],
                [150, 52],
              ],
              { fill: C.mind },
            ),
            dot(128, 4, 6, C.gold),
            path('M114 36 H142 M110 46 H146', { stroke: C.goldLight, w: 3, nokey: true }),
          ],
        ],
      };
    },
  },
  {
    slug: 'robot-staring',
    name: 'Robot Staring',
    description: 'The Synth, staring. Intently.',
    category: 'reaction',
    tag: 'eyes',
    unicode: '👀',
    emoji: 'si_shocked',
    priority: 2,
    art: () => {
      const f = figure({
        eyes: 'wide',
        mouth: 'line',
        y: 150,
        scale: 1.7,
        noBody: true,
        left: { upper: 180, lower: 180, hand: 'none' },
        right: { upper: 180, lower: 180, hand: 'none' },
      });
      return { layers: [[rect(0, 214, 256, 42, 0, { fill: 'none', nokey: true })], f.head, f.face] };
    },
  },
  {
    slug: 'robot-confused',
    name: 'Robot Confused',
    description: 'The Synth cannot parse this',
    category: 'reaction',
    tag: 'question',
    unicode: '❓',
    emoji: 'thinking_si',
    priority: 1,
    art: () => ({
      layers: [
        ...plain({ eyes: 'side', mouth: 'wavy', y: 104, tilt: 12, antenna: 20, left: SHRUG, right: DOWN }),
        [
          text('?', 40, 40, { maxW: 40, maxSize: 54, color: C.mind, rotate: -16 }),
          text('?', 214, 30, { maxW: 30, maxSize: 40, color: C.signal, rotate: 14 }),
          text('?', 222, 92, { maxW: 24, maxSize: 30, color: C.goldLight, rotate: 6 }),
        ],
      ],
    }),
  },
  {
    slug: 'robot-disappointed',
    name: 'Robot Disappointed',
    description: 'Not angry. Just disappointed.',
    category: 'reaction',
    tag: 'disappointed',
    unicode: '😞',
    emoji: 'si_disapprove',
    priority: 1,
    art: () => ({
      layers: [
        ...plain({ eyes: 'flat', mouth: 'frown', y: 108, tilt: -4, antenna: -24, left: DOWN, right: DOWN }),
        [
          path(
            'M196 46 Q206 30 222 38 Q238 30 240 48 Q252 60 236 68 Q224 78 210 68 Q192 70 196 56 Q186 50 196 46 Z',
            { fill: C.platinum },
          ),
          text('sigh', 218, 54, { maxW: 34, maxSize: 15, color: C.obsidian, weight: 500, key: 0.01 }),
        ],
      ],
    }),
  },
];

void starPath;
