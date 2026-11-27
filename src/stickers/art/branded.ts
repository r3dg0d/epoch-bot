/** Official branded stickers — all built around the traced original Next Epoch emblem. */
import { ngon, roundedPoly } from '../../emojis/art/kit.js';
import { check, sparkle, starPath } from '../../emojis/art/glyphs.js';
import { C, circle, g, line, path, poly, rect } from '../../emojis/art/kit.js';
import type { StickerDef } from '../types.js';
import { banner, emblemAt, glow, radial, rays, stars, text } from './scene.js';

export const BRANDED: StickerDef[] = [
  {
    slug: 'epoch',
    name: 'Epoch',
    description: 'The official emblem of The Next Epoch',
    category: 'branding',
    tag: 'black_circle',
    unicode: '⚫',
    emoji: 'epoch',
    priority: 1,
    art: () => ({
      defs: radial('halo', [
        [0, C.goldLight, 0.35],
        [0.6, C.gold, 0.08],
        [1, C.gold, 0],
      ]),
      layers: [
        [glow('<circle cx="128" cy="124" r="118" fill="url(#halo)"/>')],
        [circle(128, 124, 104, { fill: C.obsidian, stroke: C.gold, w: 5 })],
        [circle(128, 124, 92, { stroke: C.graphite, w: 2, nokey: true, fill: 'none' })],
        [emblemAt(128, 124, 158, C.ivory)],
        [sparkle(206, 50, 13, C.goldLight), sparkle(52, 200, 9, C.goldLight)],
      ],
    }),
  },
  {
    slug: 'welcome-to-epoch',
    name: 'Welcome to Epoch',
    description: 'Welcome to The Next Epoch — the official emblem with a greeting',
    category: 'branding',
    tag: 'wave',
    unicode: '👋',
    emoji: 'epoch',
    priority: 1,
    art: () => ({
      defs: radial('wh', [
        [0, C.goldLight, 0.3],
        [1, C.gold, 0],
      ]),
      layers: [
        [
          glow('<circle cx="128" cy="84" r="80" fill="url(#wh)"/>'),
          rays(128, 84, 62, 92, 24, C.gold, 0.35, 2.5),
        ],
        [emblemAt(128, 84, 128, C.ivory)],
        [...banner(128, 196, 226, 58, C.gold)],
        [
          text('WELCOME TO', 128, 182, {
            maxW: 120,
            maxSize: 15,
            color: C.goldLight,
            weight: 500,
            spacing: 0.18,
            key: 0.4,
          }),
          text('THE NEXT EPOCH', 128, 205, {
            maxW: 196,
            maxSize: 26,
            color: C.ivory,
            spacing: 0.06,
            key: 0.4,
          }),
        ],
      ],
    }),
  },
  {
    slug: 'beyond-the-limits',
    name: 'Beyond the Limits',
    description: 'The emblem breaking through a geometric boundary',
    category: 'branding',
    tag: 'boom',
    unicode: '💥',
    emoji: 'transcendence',
    priority: 2,
    art: () => {
      const shards: Array<[number, number, number, number]> = [
        [190, 46, 16, 20],
        [214, 86, 12, -30],
        [160, 26, 11, 45],
        [222, 40, 9, 10],
        [178, 70, 8, 70],
      ];
      return {
        layers: [
          [
            path('M34 92 H150 M150 92 L162 78 M34 92 V222 H200 V128 M200 128 L214 116', {
              stroke: C.platinum,
              w: 9,
              cap: 'square',
              join: 'miter',
            }),
            path('M150 92 L170 104 L162 118 L184 120 L200 128', { stroke: C.platinum, w: 5, nokey: false }),
          ],
          [rect(46, 104, 142, 106, 4, { fill: C.obsidian, stroke: C.graphite, w: 3 })],
          [stars(7, 26, [52, 110, 130, 96], C.platinum)],
          [emblemAt(150, 104, 150, C.ivory)],
          shards.map(([x, y, s, r]) =>
            g(`rotate(${r} ${x} ${y})`, [
              poly(
                [
                  [x, y - s],
                  [x + s * 0.8, y + s * 0.6],
                  [x - s * 0.7, y + s * 0.5],
                ],
                { fill: C.platinum },
              ),
            ]),
          ),
          [sparkle(226, 22, 12, C.goldLight), sparkle(108, 60, 8, C.goldLight)],
          [text('BEYOND THE LIMITS', 120, 236, { maxW: 200, maxSize: 22, color: C.ivory, spacing: 0.06 })],
        ],
      };
    },
  },
  {
    slug: 'founding-member',
    name: 'Founding Member',
    description: 'Gold Epoch insignia commemorating the founding members',
    category: 'branding',
    tag: 'medal',
    unicode: '🏅',
    emoji: 'epoch_founder',
    priority: 1,
    art: () => {
      const laurel = (side: 1 | -1) =>
        [0, 1, 2, 3, 4, 5].map((i) => {
          const a = 205 - i * 24;
          const r = 96;
          const x = 128 + side * r * Math.sin((a * Math.PI) / 180);
          const y = 116 - r * Math.cos((a * Math.PI) / 180);
          return g(`rotate(${side * (a - 90)} ${x} ${y})`, [
            path(`M${x - 11} ${y} Q${x} ${y - 9} ${x + 11} ${y} Q${x} ${y + 9} ${x - 11} ${y} Z`, {
              fill: C.gold,
            }),
          ]);
        });
      return {
        layers: [
          [
            path('M92 176 L74 236 L98 224 L112 244 L124 184 Z', { fill: C.graphite }),
            path('M164 176 L182 236 L158 224 L144 244 L132 184 Z', { fill: C.graphite }),
          ],
          [...laurel(1), ...laurel(-1)],
          [path(roundedPoly(ngon(128, 116, 78, 8, 22.5), 8), { fill: C.obsidian, stroke: C.gold, w: 7 })],
          [
            path(roundedPoly(ngon(128, 116, 64, 8, 22.5), 6), {
              fill: 'none',
              stroke: C.goldLight,
              w: 2,
              nokey: true,
            }),
          ],
          [emblemAt(128, 112, 122, C.goldLight, 0.8)],
          [...banner(128, 196, 196, 40, C.goldLight, C.gold)],
          [
            text('FOUNDING MEMBER', 128, 196, {
              maxW: 168,
              maxSize: 20,
              color: C.obsidian,
              spacing: 0.05,
              key: 0.01,
            }),
          ],
          [sparkle(212, 40, 12, C.goldLight), sparkle(42, 54, 8, C.goldLight)],
        ],
      };
    },
  },
  {
    slug: 'verified',
    name: 'Verified',
    description: 'Official Next Epoch verification seal',
    category: 'branding',
    tag: 'white_check_mark',
    unicode: '✅',
    emoji: 'epoch_verified',
    priority: 1,
    art: () => ({
      layers: [
        [path(starPath(128, 122, 108, 96, 16), { fill: C.ivory })],
        [circle(128, 122, 84, { fill: C.obsidian, stroke: C.gold, w: 4 })],
        [emblemAt(128, 116, 120, C.ivory)],
        [circle(186, 182, 30, { fill: C.bio })],
        [check(186, 182, 28, C.obsidian, { nokey: true, w: 7 })],
        [text('VERIFIED', 128, 238, { maxW: 130, maxSize: 24, color: C.ivory, spacing: 0.14 })],
      ],
    }),
  },
  {
    slug: 'initialize',
    name: 'Initialize',
    description: 'The Epoch emblem assembling from geometric fragments',
    category: 'branding',
    tag: 'gear',
    unicode: '⚙️',
    emoji: 'epoch',
    priority: 2,
    art: () => {
      const frags: Array<[number, number, number, number, string]> = [
        [44, 58, 14, 20, C.platinum],
        [212, 70, 12, -40, C.signal],
        [34, 150, 10, 60, C.gold],
        [222, 160, 15, 15, C.platinum],
        [70, 24, 9, -10, C.gold],
        [190, 28, 8, 75, C.platinum],
      ];
      return {
        layers: [
          [circle(128, 100, 86, { fill: 'none', stroke: C.graphite, w: 3, dash: '6 10', nokey: true })],
          frags.map(([x, y, s, r, c]) =>
            g(`rotate(${r} ${x} ${y})`, [
              poly(
                [
                  [x, y - s],
                  [x + s, y + s * 0.6],
                  [x - s, y + s * 0.6],
                ],
                { fill: c },
              ),
            ]),
          ),
          [
            line(
              [
                [56, 58],
                [84, 78],
              ],
              { stroke: C.platinum, w: 2.5, dash: '3 5', nokey: true },
            ),
            line(
              [
                [208, 74],
                [176, 88],
              ],
              { stroke: C.signal, w: 2.5, dash: '3 5', nokey: true },
            ),
            line(
              [
                [38, 148],
                [74, 136],
              ],
              { stroke: C.gold, w: 2.5, dash: '3 5', nokey: true },
            ),
            line(
              [
                [218, 158],
                [184, 146],
              ],
              { stroke: C.platinum, w: 2.5, dash: '3 5', nokey: true },
            ),
          ],
          [emblemAt(128, 96, 124, C.ivory)],
          [rect(52, 220, 152, 14, 7, { fill: C.obsidian, stroke: C.platinum, w: 3 })],
          [rect(57, 224, 104, 6, 3, { fill: C.signal, nokey: true })],
          [text('INITIALIZE', 128, 196, { maxW: 150, maxSize: 22, color: C.ivory, spacing: 0.16 })],
        ],
      };
    },
  },
  {
    slug: 'observe-analyze-advance',
    name: 'Observe Analyze Advance',
    description: 'EPOCH Intelligence Network: observe, analyze, advance',
    category: 'branding',
    tag: 'eye',
    unicode: '👁️',
    emoji: 'epoch_intelligence',
    priority: 2,
    art: () => ({
      layers: [
        [path(roundedPoly(ngon(128, 104, 92, 6, 90), 14), { fill: C.obsidian, stroke: C.platinum, w: 6 })],
        [path('M62 104 Q128 44 194 104 Q128 164 62 104 Z', { fill: C.ivory })],
        [
          circle(128, 104, 28, { fill: C.obsidian, nokey: true }),
          circle(128, 104, 16, { fill: C.signal, nokey: true }),
          circle(120, 96, 5, { fill: C.ivory, nokey: true }),
        ],
        [
          path('M74 166 L88 178 L74 190', { stroke: C.platinum, w: 7 }),
          path('M120 166 L134 178 L120 190', { stroke: C.signal, w: 7 }),
          path('M166 166 L180 178 L166 190', { stroke: C.gold, w: 7 }),
        ],
        [...banner(128, 226, 236, 34, C.platinum)],
        [
          text('OBSERVE · ANALYZE · ADVANCE', 128, 226, {
            maxW: 212,
            maxSize: 15,
            color: C.ivory,
            spacing: 0.06,
            key: 0.3,
          }),
        ],
      ],
    }),
  },
  {
    slug: 'build-the-future',
    name: 'Build the Future',
    description: 'A futuristic skyline crowned by the Epoch emblem',
    category: 'branding',
    tag: 'building_construction',
    unicode: '🏗️',
    emoji: 'civilization',
    priority: 2,
    art: () => ({
      defs: radial('bf', [
        [0, C.signal, 0.35],
        [1, C.signal, 0],
      ]),
      layers: [
        [
          glow('<ellipse cx="128" cy="110" rx="120" ry="96" fill="url(#bf)"/>'),
          stars(19, 30, [14, 14, 228, 110], C.ivory),
        ],
        [
          path('M20 196 V150 H40 V128 H56 V196 Z', { fill: C.graphite }),
          path('M200 196 V120 Q210 108 220 120 V196 Z', { fill: C.graphite }),
          path('M60 196 V100 L76 84 L92 100 V196 Z', { fill: C.platinum }),
          path('M164 196 V96 H196 V196 Z', { fill: C.platinum }),
          path('M110 196 V92 L128 30 L146 92 V196 Z', { fill: C.ivory }),
          path('M94 196 V140 H108 V196 Z M148 196 V132 H162 V196 Z', { fill: C.silver }),
        ],
        [
          path('M118 110 H138 M118 128 H138 M118 146 H138 M118 164 H138', {
            stroke: C.signal,
            w: 3,
            nokey: true,
          }),
          path('M68 116 H84 M68 134 H84 M68 152 H84 M172 112 H188 M172 130 H188 M172 148 H188', {
            stroke: C.gold,
            w: 2.5,
            nokey: true,
          }),
        ],
        [emblemAt(128, 56, 44, C.gold, 0.6)],
        [rect(12, 192, 232, 10, 5, { fill: C.platinum })],
        [text('BUILD THE FUTURE', 128, 226, { maxW: 214, maxSize: 26, color: C.ivory, spacing: 0.05 })],
      ],
    }),
  },
];
