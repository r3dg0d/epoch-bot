/**
 * Transhumanism & futurism stickers. These depict speculative ideas as artistic concepts — nothing here
 * presents an unrealised technology as an achievement.
 */
import { sparkle } from '../../emojis/art/glyphs.js';
import {
  C,
  circle,
  dot,
  g,
  ngon,
  path,
  poly,
  rect,
  roundedPoly,
  smoothOpen,
  type El,
  type Layer,
} from '../../emojis/art/kit.js';
import type { StickerDef } from '../types.js';
import { caption, glow, human, radial, rays, stars } from './scene.js';

const cap = (s: string, y = 234, maxSize = 26): Layer =>
  caption(s, 128, y, { maxW: 224, maxSize, color: C.ivory, spacing: 0.04 });

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

const infinity = (cx: number, cy: number, w: number, h: number) =>
  `M${cx} ${cy} C${cx + w * 0.18} ${cy - h} ${cx + w / 2} ${cy - h} ${cx + w / 2} ${cy} C${cx + w / 2} ${cy + h} ${cx + w * 0.18} ${cy + h} ${cx} ${cy} C${cx - w * 0.18} ${cy - h} ${cx - w / 2} ${cy - h} ${cx - w / 2} ${cy} C${cx - w / 2} ${cy + h} ${cx - w * 0.18} ${cy + h} ${cx} ${cy} Z`;

/** Thick upward chevron band centred at (cx, cy). */
const chev = (cx: number, cy: number, s: number, t: number, fill: string) =>
  poly(
    [
      [cx - s, cy + s * 0.5],
      [cx, cy - s * 0.5],
      [cx + s, cy + s * 0.5],
      [cx + s, cy + s * 0.5 + t],
      [cx, cy - s * 0.5 + t],
      [cx - s, cy + s * 0.5 + t],
    ],
    { fill },
  );

export const FUTURISM: StickerDef[] = [
  {
    slug: 'h-plus',
    name: 'H Plus',
    description: 'An elegant H+ emblem for transhumanism',
    category: 'futurism',
    tag: 'heavy_plus_sign',
    unicode: '➕',
    emoji: 'transhumanism',
    priority: 2,
    art: () => ({
      layers: [
        [path(roundedPoly(ngon(128, 120, 108, 8, 22.5), 14), { fill: C.obsidian, stroke: C.platinum, w: 6 })],
        [
          path(roundedPoly(ngon(128, 120, 94, 8, 22.5), 10), {
            fill: 'none',
            stroke: C.graphite,
            w: 2,
            nokey: true,
          }),
        ],
        [
          rect(52, 66, 26, 108, 4, { fill: C.ivory }),
          rect(118, 66, 26, 108, 4, { fill: C.ivory }),
          rect(70, 108, 56, 24, 3, { fill: C.ivory }),
        ],
        [rect(168, 64, 20, 64, 4, { fill: C.gold }), rect(146, 86, 64, 20, 4, { fill: C.gold })],
        [
          path('M52 196 H96 L108 184 H148 L160 196 H204', { stroke: C.signal, w: 3, nokey: true }),
          dot(52, 196, 4, C.signal, { nokey: true }),
          dot(204, 196, 4, C.signal, { nokey: true }),
        ],
      ],
    }),
  },
  {
    slug: 'ascend',
    name: 'Ascend',
    description: 'A human silhouette rising beyond biological limits',
    category: 'futurism',
    tag: 'arrow_up',
    unicode: '⬆️',
    emoji: 'ascension',
    priority: 2,
    art: () => {
      const r = rng(3);
      const motes: El[] = [];
      for (let i = 0; i < 18; i++) {
        const x = 96 + r() * 64;
        const y = 120 + r() * 90;
        motes.push(
          rect(x, y, 5, 5, 1, {
            fill: [C.gold, C.ivory, C.signal][i % 3]!,
            nokey: true,
            opacity: 1 - (y - 120) / 110,
          }),
        );
      }
      return {
        defs: radial('as', [
          [0, C.goldLight, 0.8],
          [1, C.gold, 0],
        ]),
        layers: [
          [
            glow('<ellipse cx="128" cy="42" rx="110" ry="50" fill="url(#as)"/>'),
            rays(128, 30, 40, 110, 22, C.goldLight, 0.35, 2.5),
          ],
          [
            path('M74 206 L128 172 L182 206', { stroke: C.platinum, w: 6 }),
            path('M92 222 L128 198 L164 222', { stroke: C.graphite, w: 5 }),
          ],
          [glow(motes.map((m) => m.render('paint')).join(''))],
          human(128, 168, 140, C.ivory, 'up'),
          cap('ASCEND', 236, 28),
        ],
      };
    },
  },
  {
    slug: 'beyond-biology',
    name: 'Beyond Biology',
    description: 'A human figure transitioning into an abstract digital form',
    category: 'futurism',
    tag: 'dna',
    unicode: '🧬',
    emoji: 'posthuman',
    priority: 2,
    art: () => {
      const r = rng(11);
      const px: El[] = [];
      for (let row = 0; row < 14; row++)
        for (let col = 0; col < 9; col++) {
          const x = 128 + col * 11;
          const y = 32 + row * 12;
          const spread = col / 8;
          if (r() < spread * 0.85) continue;
          px.push(
            rect(x + spread * r() * 30, y - spread * r() * 14, 8, 8, 1.5, {
              fill: [C.signal, C.mind, C.ice, C.ivory][(row + col) % 4]!,
            }),
          );
        }
      return {
        layers: [
          [glow('<rect x="20" y="20" width="216" height="190" rx="24" fill="none"/>')],
          human(110, 210, 186, C.ivory),
          [rect(118, 18, 130, 196, 0, { fill: 'transparent', nokey: true })],
          px,
          [path('M24 214 H232', { stroke: C.platinum, w: 4, nokey: true })],
          cap('BEYOND BIOLOGY', 238, 24),
        ],
      };
    },
  },
  {
    slug: 'longevity-escape-velocity',
    name: 'Longevity Escape Velocity',
    description: 'Lifespan as an accelerating trajectory — a concept, not a result',
    category: 'futurism',
    tag: 'chart_with_upwards_trend',
    unicode: '📈',
    emoji: 'lev',
    priority: 2,
    art: () => {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= 20; i++) {
        const x = 34 + i * 9.5;
        pts.push([x, 186 - 4 * Math.exp(i / 5.4)]);
      }
      return {
        layers: [
          [rect(18, 16, 220, 188, 18, { fill: C.obsidian, stroke: C.platinum, w: 5 })],
          [
            path('M34 186 H222 M34 186 V34', { stroke: C.graphite, w: 3, nokey: true }),
            path('M34 160 L222 108', { stroke: C.silver, w: 2.5, dash: '6 6', nokey: true }),
          ],
          [path(smoothOpen(pts), { stroke: C.gold, w: 6, nokey: true })],
          [
            g('translate(216 34) rotate(20)', [
              poly(
                [
                  [0, -14],
                  [10, 8],
                  [-10, 8],
                ],
                { fill: C.gold },
              ),
            ]),
          ],
          [sparkle(198, 70, 9, C.goldLight), sparkle(60, 52, 7, C.ice)],
          cap('LONGEVITY ESCAPE VELOCITY', 232, 20),
        ],
      };
    },
  },
  {
    slug: 'rejuvenated',
    name: 'Rejuvenated',
    description: 'A biological cell undergoing symbolic renewal',
    category: 'futurism',
    tag: 'seedling',
    unicode: '🌱',
    emoji: 'rejuvenation',
    priority: 2,
    art: () => ({
      defs: radial('rj', [
        [0, C.bio, 0.6],
        [1, C.bio, 0],
      ]),
      layers: [
        [glow('<circle cx="128" cy="110" r="116" fill="url(#rj)"/>')],
        [
          path('M200 74 A84 84 0 1 1 128 26', { stroke: C.bio, w: 7 }),
          poly(
            [
              [118, 12],
              [140, 26],
              [118, 40],
            ],
            { fill: C.bio },
          ),
        ],
        [circle(128, 110, 64, { fill: C.ivory })],
        [
          circle(128, 110, 64, { fill: 'none', stroke: C.bio, w: 3, nokey: true, opacity: 0.6 }),
          circle(122, 104, 26, { fill: C.mind, nokey: true }),
          circle(114, 96, 7, { fill: C.ivory, nokey: true }),
        ],
        [
          dot(160, 82, 5, C.bio, { nokey: true }),
          dot(156, 140, 6, C.signal, { nokey: true }),
          dot(96, 146, 4, C.gold, { nokey: true }),
          dot(166, 116, 3.5, C.ember, { nokey: true }),
        ],
        [sparkle(206, 160, 12, C.goldLight), sparkle(40, 60, 9, C.goldLight), sparkle(52, 178, 7, C.bio)],
        cap('REJUVENATED', 234, 28),
      ],
    }),
  },
  {
    slug: 'immortality-loading',
    name: 'Immortality Loading',
    description: 'An infinity symbol above a progress bar — still loading',
    category: 'futurism',
    tag: 'infinity',
    unicode: '♾️',
    emoji: 'digital_immortality',
    priority: 1,
    art: () => ({
      layers: [
        [path(infinity(128, 92, 200, 60), { stroke: C.gold, w: 16 })],
        [path(infinity(128, 92, 200, 60), { stroke: C.goldLight, w: 4, nokey: true, opacity: 0.8 })],
        [rect(30, 168, 196, 24, 12, { fill: C.obsidian, stroke: C.platinum, w: 4 })],
        [
          rect(36, 174, 128, 12, 6, { fill: C.signal, nokey: true }),
          path('M60 174 L52 186 M84 174 L76 186 M108 174 L100 186 M132 174 L124 186 M156 174 L148 186', {
            stroke: C.ice,
            w: 3,
            nokey: true,
            opacity: 0.6,
          }),
        ],
        cap('IMMORTALITY LOADING', 222, 22),
      ],
    }),
  },
  {
    slug: 'uploading-consciousness',
    name: 'Uploading Consciousness',
    description: 'A human mind transitioning into digital information',
    category: 'futurism',
    tag: 'floppy_disk',
    unicode: '💾',
    emoji: 'mind_upload',
    priority: 2,
    art: () => {
      const r = rng(21);
      const bits: El[] = [];
      for (let i = 0; i < 26; i++) {
        const t = i / 26;
        const x = 136 + Math.sin(t * 9) * 18 + (r() - 0.5) * 16 + t * 50;
        const y = 70 - t * 58;
        bits.push(
          rect(x, y, 6 - t * 2, 6 - t * 2, 1, { fill: [C.signal, C.mind, C.ivory][i % 3]!, nokey: true }),
        );
      }
      return {
        layers: [
          [
            path(
              'M64 210 V176 Q46 170 48 150 L40 134 Q36 126 46 122 L50 108 Q46 66 84 48 Q122 32 156 52 Q186 72 184 112 Q182 144 160 160 V210 Z',
              { fill: C.ivory },
            ),
          ],
          [
            path('M86 76 Q108 54 142 64 Q166 76 162 104 Q158 128 130 130 Q104 132 92 116 Q78 98 86 76 Z', {
              fill: C.mind,
              nokey: true,
            }),
          ],
          [
            path('M104 80 Q118 74 128 88 M138 76 Q150 90 140 108 M100 104 Q116 98 124 116', {
              stroke: C.ivory,
              w: 3.5,
              nokey: true,
            }),
          ],
          bits,
          [
            rect(176, 8, 64, 40, 10, { fill: C.obsidian, stroke: C.signal, w: 4 }),
            path('M186 28 H230 M186 18 H214 M186 38 H222', { stroke: C.signal, w: 3, nokey: true }),
          ],
          cap('UPLOADING CONSCIOUSNESS', 236, 20),
        ],
      };
    },
  },
  {
    slug: 'digital-ascension',
    name: 'Digital Ascension',
    description: 'A geometric consciousness rising into a computational universe',
    category: 'futurism',
    tag: 'gem',
    unicode: '💎',
    emoji: 'transcendence',
    priority: 2,
    art: () => {
      const floor: string[] = [];
      for (let i = -6; i <= 6; i++) floor.push(`M128 150 L${128 + i * 40} 214`);
      for (const y of [160, 172, 188, 210]) {
        const w = ((y - 150) / 64) * 240;
        floor.push(`M${128 - w} ${y} H${128 + w}`);
      }
      return {
        defs: radial('da', [
          [0, C.signal, 0.55],
          [1, C.signal, 0],
        ]),
        layers: [
          [
            glow('<circle cx="128" cy="80" r="100" fill="url(#da)"/>'),
            stars(31, 40, [12, 8, 232, 130], C.ice),
          ],
          [glow(`<path d="${floor.join(' ')}" stroke="${C.signal}" stroke-width="2" opacity="0.55"/>`)],
          [
            poly(
              [
                [128, 22],
                [166, 78],
                [128, 134],
                [90, 78],
              ],
              { fill: C.ivory },
            ),
          ],
          [
            path('M128 22 L128 134 M90 78 H166 M128 22 L106 78 L128 134 L150 78 Z', {
              stroke: C.signal,
              w: 2.5,
              nokey: true,
            }),
          ],
          [
            rect(122, 146, 12, 4, 1, { fill: C.ivory, nokey: true }),
            rect(124, 156, 8, 3, 1, { fill: C.ivory, nokey: true, opacity: 0.6 }),
          ],
          cap('DIGITAL ASCENSION', 236, 24),
        ],
      };
    },
  },
  {
    slug: 'full-dive',
    name: 'Full Dive',
    description: 'A human entering an immersive virtual world',
    category: 'futurism',
    tag: 'goggles',
    unicode: '🥽',
    emoji: 'full_dive',
    priority: 2,
    art: () => ({
      layers: [
        [0, 1, 2, 3].map((i) =>
          rect(36 + i * 18, 20 + i * 14, 184 - i * 36, 168 - i * 28, 22 - i * 4, {
            fill: i === 0 ? C.obsidian : 'none',
            stroke: [C.platinum, C.signal, C.mind, C.gold][i]!,
            w: 4,
            nokey: i > 0,
          }),
        ),
        [
          glow(
            `<path d="M42 120 H214 M128 26 V184 M60 50 L196 160 M196 50 L60 160" stroke="${C.signal}" stroke-width="1.5" opacity="0.35"/>`,
          ),
        ],
        [g('rotate(-35 128 112)', human(128, 168, 108, C.ivory, 'up'))],
        [
          g('rotate(-35 128 112)', [
            rect(112, 66, 32, 9, 4, { fill: C.obsidian, nokey: true }),
            rect(116, 68, 24, 5, 2, { fill: C.signal, nokey: true }),
          ]),
        ],
        cap('FULL DIVE', 234, 28),
      ],
    }),
  },
  {
    slug: 'accelerate',
    name: 'Accelerate',
    description: 'Powerful ascending geometric arrows',
    category: 'futurism',
    tag: 'rocket',
    unicode: '🚀',
    emoji: 'accelerate',
    priority: 1,
    art: () => ({
      layers: [
        [
          glow(
            `<path d="M24 200 L78 146 M44 214 L104 154 M70 222 L122 170" stroke="${C.platinum}" stroke-width="4" stroke-linecap="round" opacity="0.55"/>`,
          ),
        ],
        [g('rotate(32 128 118)', [chev(128, 176, 46, 16, C.graphite)])],
        [g('rotate(32 128 118)', [chev(128, 130, 56, 18, C.platinum)])],
        [g('rotate(32 128 118)', [chev(128, 78, 68, 22, C.gold)])],
        [sparkle(222, 150, 10, C.goldLight), sparkle(40, 60, 8, C.goldLight)],
        cap('ACCELERATE', 234, 30),
      ],
    }),
  },
  {
    slug: 'the-singularity',
    name: 'The Singularity',
    description: 'Matter and information converging toward a single point',
    category: 'futurism',
    tag: 'cyclone',
    unicode: '🌀',
    emoji: 'singularity',
    priority: 1,
    art: () => {
      const r = rng(8);
      const streaks: string[] = [];
      for (let i = 0; i < 34; i++) {
        const a = r() * Math.PI * 2;
        const R0 = 70 + r() * 50;
        const R1 = R0 - 18 - r() * 20;
        streaks.push(
          `M${(128 + R0 * Math.cos(a)).toFixed(1)} ${(108 + R0 * 0.6 * Math.sin(a)).toFixed(1)} L${(128 + R1 * Math.cos(a + 0.25)).toFixed(1)} ${(108 + R1 * 0.6 * Math.sin(a + 0.25)).toFixed(1)}`,
        );
      }
      return {
        defs: radial('sg', [
          [0, C.ivory, 1],
          [0.12, C.goldLight, 0.9],
          [0.45, C.ember, 0.25],
          [1, C.ember, 0],
        ]),
        layers: [
          [glow('<ellipse cx="128" cy="108" rx="124" ry="92" fill="url(#sg)"/>')],
          [0, 1, 2].map((i) =>
            path(
              `M${128 - (96 - i * 24)} 108 A${96 - i * 24} ${(96 - i * 24) * 0.42} 0 1 0 ${128 + (96 - i * 24)} 108 A${96 - i * 24} ${(96 - i * 24) * 0.42} 0 1 0 ${128 - (96 - i * 24)} 108`,
              { stroke: [C.platinum, C.gold, C.goldLight][i]!, w: 5 - i, nokey: true },
            ),
          ),
          [
            glow(
              `<path d="${streaks.join(' ')}" stroke="${C.ivory}" stroke-width="2.2" stroke-linecap="round" opacity="0.75"/>`,
            ),
          ],
          [circle(128, 108, 16, { fill: C.obsidian, stroke: C.goldLight, w: 4 })],
          cap('THE SINGULARITY', 230, 26),
        ],
      };
    },
  },
  {
    slug: 'future-human',
    name: 'Future Human',
    description: 'An elegant augmented human silhouette',
    category: 'futurism',
    tag: 'bust_in_silhouette',
    unicode: '👤',
    emoji: 'augmentation',
    priority: 2,
    art: () => ({
      layers: [
        [circle(128, 110, 100, { fill: C.obsidian, stroke: C.platinum, w: 5 })],
        [
          path(
            'M64 206 Q66 166 102 154 Q86 140 84 112 Q82 64 128 60 Q174 64 172 112 Q170 140 154 154 Q190 166 192 206 Z',
            { fill: C.ivory },
          ),
        ],
        [
          rect(98, 100, 60, 14, 7, { fill: C.obsidian, nokey: true }),
          rect(104, 104, 48, 6, 3, { fill: C.signal, nokey: true }),
        ],
        [
          path('M150 70 Q164 82 166 100 M160 124 H176 L182 132 M124 164 V184 L134 194 H156', {
            stroke: C.gold,
            w: 3,
            nokey: true,
          }),
          dot(166, 100, 3.5, C.gold, { nokey: true }),
          dot(182, 132, 3.5, C.gold, { nokey: true }),
          dot(156, 194, 3.5, C.gold, { nokey: true }),
        ],
        cap('FUTURE HUMAN', 234, 28),
      ],
    }),
  },
  {
    slug: 'post-scarcity',
    name: 'Post Scarcity',
    description: 'A symbol of technological abundance',
    category: 'futurism',
    tag: 'seedling',
    unicode: '🌾',
    emoji: 'abundance',
    priority: 3,
    art: () => ({
      layers: [
        [circle(128, 106, 92, { fill: C.obsidian, stroke: C.gold, w: 5 })],
        [path(infinity(128, 106, 150, 44), { stroke: C.gold, w: 6, nokey: true, opacity: 0.55 })],
        [
          poly(
            [
              [118, 32],
              [96, 82],
              [120, 82],
              [108, 122],
              [150, 62],
              [124, 62],
              [138, 32],
            ],
            { fill: C.amber },
          ),
        ],
        [
          path('M66 140 Q66 110 96 108 Q96 140 66 140 Z', { fill: C.bio }),
          path('M66 140 L88 118', { stroke: C.obsidian, w: 2.5, nokey: true }),
        ],
        [
          rect(156, 108, 36, 32, 5, { fill: C.platinum }),
          path('M162 108 V100 M174 108 V100 M186 108 V100 M162 140 V148 M174 140 V148 M186 140 V148', {
            stroke: C.platinum,
            w: 3,
          }),
          rect(164, 116, 20, 16, 3, { fill: C.signal, nokey: true }),
        ],
        [
          path('M104 178 L128 158 L152 178 V198 H104 Z', { fill: C.ivory }),
          rect(122, 182, 12, 16, 2, { fill: C.gold, nokey: true }),
        ],
        cap('POST SCARCITY', 236, 26),
      ],
    }),
  },
  {
    slug: 'to-the-stars',
    name: 'To the Stars',
    description: 'A human standing beneath a vast cosmic horizon',
    category: 'futurism',
    tag: 'star2',
    unicode: '🌟',
    emoji: 'space',
    priority: 2,
    art: () => ({
      defs: radial('ts', [
        [0, C.mind, 0.55],
        [1, '#120c22', 0],
      ]),
      layers: [
        [path('M16 168 V40 Q16 16 40 16 H216 Q240 16 240 40 V168 Z', { fill: '#0f0f1c' })],
        [
          glow('<ellipse cx="170" cy="70" rx="90" ry="60" fill="url(#ts)"/>'),
          stars(55, 70, [20, 20, 216, 140], C.ivory),
          glow(
            `<path d="M30 120 Q120 40 236 60" stroke="${C.ice}" stroke-width="10" opacity="0.18" fill="none"/>`,
          ),
        ],
        [
          circle(190, 64, 22, { fill: C.platinum }),
          path('M160 70 Q190 56 222 64', { stroke: C.gold, w: 3, nokey: true }),
        ],
        [path('M10 170 Q80 140 150 160 Q200 172 246 160 V188 H10 Z', { fill: C.graphite })],
        human(86, 164, 56, C.ivory, 'open'),
        cap('TO THE STARS', 222, 30),
      ],
    }),
  },
  {
    slug: 'civilization-2100',
    name: 'Civilization 2100',
    description: 'An advanced futuristic cityscape',
    category: 'futurism',
    tag: 'cityscape',
    unicode: '🏙️',
    emoji: '2100',
    priority: 3,
    art: () => ({
      defs: radial('cv', [
        [0, C.goldLight, 0.45],
        [1, C.gold, 0],
      ]),
      layers: [
        [
          glow('<ellipse cx="128" cy="150" rx="128" ry="80" fill="url(#cv)"/>'),
          stars(71, 24, [10, 6, 236, 70], C.ivory),
        ],
        [path('M88 40 A44 12 0 1 0 176 40 A44 12 0 1 0 88 40', { stroke: C.platinum, w: 5 })],
        [
          path('M18 190 V140 Q18 118 40 118 Q62 118 62 140 V190 Z', { fill: C.platinum }),
          path('M70 190 V70 Q80 56 90 70 V190 Z', { fill: C.ivory }),
          path('M98 190 V96 L112 82 L126 96 V190 Z', { fill: C.silver }),
          path('M132 190 V58 Q146 30 160 58 V190 Z', { fill: C.ivory }),
          path('M168 190 V110 H196 V190 Z', { fill: C.platinum }),
          path('M202 190 V130 Q220 112 238 130 V190 Z', { fill: C.silver }),
        ],
        [
          path('M8 160 Q128 132 248 160', { stroke: C.signal, w: 4 }),
          rect(108, 144, 38, 10, 5, { fill: C.ivory, stroke: C.signal, w: 2.5, nokey: true }),
        ],
        [rect(8, 186, 240, 8, 4, { fill: C.gold })],
        cap('CIVILIZATION 2100', 226, 26),
      ],
    }),
  },
];
