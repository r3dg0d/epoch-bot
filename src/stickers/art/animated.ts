/**
 * Animated stickers (APNG). Every animation is a seamless loop of restrained motion: no flashing, no
 * full-frame luminance swings (checked by the generator), modest frame counts to stay well under 512 KiB.
 */
import { brainPath, sparkle } from '../../emojis/art/glyphs.js';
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
import type { AnimatedStickerDef } from '../types.js';
import {
  caption,
  emblemAt,
  fade,
  figure,
  figureLayers,
  glow,
  human,
  radial,
  rays,
  stars,
  text,
} from './scene.js';

const TAU = Math.PI * 2;
const cap = (s: string, y = 234, maxSize = 26): Layer =>
  caption(s, 128, y, { maxW: 224, maxSize, color: C.ivory, spacing: 0.04 });
const ease = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x));
const f1 = (n: number) => n.toFixed(1);

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

const chev = (cx: number, cy: number, s: number, t: number, fill: string, opacity = 1) =>
  poly(
    [
      [cx - s, cy + s * 0.5],
      [cx, cy - s * 0.5],
      [cx + s, cy + s * 0.5],
      [cx + s, cy + s * 0.5 + t],
      [cx, cy - s * 0.5 + t],
      [cx - s, cy + s * 0.5 + t],
    ],
    { fill, opacity },
  );

const lemniscate = (u: number, cx: number, cy: number, a: number): [number, number] => {
  const s = Math.sin(u);
  const c = Math.cos(u);
  return [cx + (a * c) / (1 + s * s), cy + (a * s * c) / (1 + s * s)];
};

export const ANIMATED: AnimatedStickerDef[] = [
  {
    slug: 'epoch-initialization',
    name: 'Epoch Initialization',
    description: 'The Epoch emblem assembling from geometric fragments (animated)',
    category: 'branding',
    tag: 'gear',
    unicode: '⚙️',
    emoji: 'epoch',
    priority: 2,
    frames: 30,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const r = rng(17);
      const frags: El[] = [];
      // 0 → 0.45 assemble; 0.45 → 0.85 hold the emblem; 0.85 → 1 emblem fades while fragments return outside.
      const assemble = t < 0.85 ? ease(t / 0.45) : 0;
      const fragOpacity = t < 0.85 ? 1 - ease((t - 0.3) / 0.15) : ease((t - 0.85) / 0.15);
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU + r() * 0.3;
        const R0 = 112;
        const R1 = 18 + r() * 30;
        const R = R0 + (R1 - R0) * assemble;
        const x = 128 + R * Math.cos(a);
        const y = 104 + R * Math.sin(a);
        const s = 6 + r() * 7;
        frags.push(
          fade(fragOpacity, [
            g(`rotate(${f1((1 - assemble) * 180 + i * 25)} ${f1(x)} ${f1(y)})`, [
              poly(
                [
                  [x, y - s],
                  [x + s, y + s * 0.6],
                  [x - s, y + s * 0.6],
                ],
                { fill: [C.platinum, C.gold, C.signal][i % 3]! },
              ),
            ]),
          ]),
        );
      }
      const em = t < 0.85 ? ease((t - 0.25) / 0.3) : 1 - ease((t - 0.85) / 0.15);
      const pulse = t > 0.55 && t < 0.85 ? 0.35 + 0.25 * Math.sin(((t - 0.55) / 0.3) * Math.PI) : 0.1;
      return {
        defs: radial('ei', [
          [0, C.goldLight, 1],
          [1, C.gold, 0],
        ]),
        layers: [
          [glow(`<circle cx="128" cy="104" r="96" fill="url(#ei)" opacity="${f1(pulse * em)}"/>`)],
          [circle(128, 104, 86, { fill: 'none', stroke: C.graphite, w: 3, dash: '6 10', nokey: true })],
          frags,
          [
            fade(em, [
              g(`translate(128 104) scale(${(0.7 + 0.3 * em).toFixed(3)}) translate(-128 -104)`, [
                emblemAt(128, 104, 128, C.ivory),
              ]),
            ]),
          ],
          [rect(52, 216, 152, 14, 7, { fill: C.obsidian, stroke: C.platinum, w: 3 })],
          [
            rect(
              57,
              220,
              Math.max(1, 142 * (t < 0.85 ? Math.min(1, t / 0.55) : 1 - ease((t - 0.85) / 0.15))),
              6,
              3,
              { fill: C.signal, nokey: true },
            ),
          ],
          [text('INITIALIZE', 128, 196, { maxW: 150, maxSize: 22, color: C.ivory, spacing: 0.16 })],
        ],
      };
    },
  },
  {
    slug: 'asi-awakening',
    name: 'ASI Awakening',
    description: 'A synthetic intelligence awakening from its geometric core (animated)',
    category: 'si',
    tag: 'sparkles',
    unicode: '✨',
    emoji: 'asi_awaken',
    priority: 2,
    frames: 32,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const b = 0.5 + 0.5 * Math.sin(t * TAU);
      const f = figure({
        eyes: 'calm',
        eyeColor: b > 0.5 ? C.goldLight : C.gold,
        mouth: 'none',
        y: 86 - 4 * Math.sin(t * TAU),
        scale: 0.82,
        noBody: true,
        left: { upper: 110, lower: 60, hand: 'palm' },
        right: { upper: 110, lower: 60, hand: 'palm' },
      });
      return {
        defs: radial('aa', [
          [0, C.goldLight, 0.85],
          [0.5, C.gold, 0.25],
          [1, C.gold, 0],
        ]),
        layers: [
          [
            glow(
              `<circle cx="128" cy="110" r="124" fill="url(#aa)" opacity="${(0.55 + 0.35 * b).toFixed(2)}"/>`,
            ),
            glow(
              `<g transform="rotate(${f1((t * 360) / 28)} 128 110)">${rays(128, 110, 70, 122, 28, C.goldLight, 0.5, 3).render('paint')}</g>`,
            ),
          ],
          ...figureLayers(f),
          [path(roundedPoly(ngon(128, 182, 58, 6, 0), 6), { fill: C.obsidian, stroke: C.gold, w: 6 })],
          [
            path('M128 124 L178 153 L128 182 L78 153 Z', {
              fill: C.goldLight,
              nokey: true,
              opacity: 0.7 + 0.3 * b,
            }),
            path('M128 182 V240 M78 153 L78 211 M178 153 V211', { stroke: C.gold, w: 3, nokey: true }),
          ],
          [text('ASI AWAKENING', 128, 236, { maxW: 200, maxSize: 22, color: C.ivory, spacing: 0.08 })],
        ],
      };
    },
  },
  {
    slug: 'singularity-formation',
    name: 'Singularity Formation',
    description: 'Matter and information spiralling into a single point (animated)',
    category: 'futurism',
    tag: 'cyclone',
    unicode: '🌀',
    emoji: 'singularity_spin',
    priority: 2,
    frames: 36,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const r = rng(8);
      const base: Array<[number, number]> = Array.from({ length: 12 }, () => [r() * TAU, r()]);
      const streaks: string[] = [];
      for (let k = 0; k < 3; k++)
        for (const [a0, ph] of base) {
          const p = (ph + t) % 1; // inward progress, wraps seamlessly
          const a = a0 + (k * TAU) / 3 + p * 1.6;
          const R0 = 120 - p * 96;
          const R1 = R0 - 14;
          streaks.push(
            `M${f1(128 + R0 * Math.cos(a))} ${f1(108 + R0 * 0.6 * Math.sin(a))} L${f1(128 + R1 * Math.cos(a + 0.22))} ${f1(108 + R1 * 0.6 * Math.sin(a + 0.22))}`,
          );
        }
      return {
        defs: radial('sf', [
          [0, C.ivory, 1],
          [0.12, C.goldLight, 0.9],
          [0.45, C.ember, 0.25],
          [1, C.ember, 0],
        ]),
        layers: [
          [glow('<ellipse cx="128" cy="108" rx="124" ry="92" fill="url(#sf)"/>')],
          [0, 1, 2].map((i) =>
            path(
              `M${128 - (96 - i * 24)} 108 A${96 - i * 24} ${(96 - i * 24) * 0.42} 0 1 0 ${128 + (96 - i * 24)} 108 A${96 - i * 24} ${(96 - i * 24) * 0.42} 0 1 0 ${128 - (96 - i * 24)} 108`,
              {
                stroke: [C.platinum, C.gold, C.goldLight][i]!,
                w: 5 - i,
                nokey: true,
                dash: '14 10',
                transform: `rotate(0)`,
              },
            ),
          ),
          [
            glow(
              `<path d="${streaks.join(' ')}" stroke="${C.ivory}" stroke-width="2.2" stroke-linecap="round" opacity="0.8"/>`,
            ),
          ],
          [circle(128, 108, 16, { fill: C.obsidian, stroke: C.goldLight, w: 4 })],
          cap('THE SINGULARITY', 230, 26),
        ],
      };
    },
  },
  {
    slug: 'neural-activity',
    name: 'Neural Activity',
    description: 'Signals travelling through a synthetic brain (animated)',
    category: 'si',
    tag: 'brain',
    unicode: '🧠',
    emoji: 'neural_activity',
    priority: 2,
    frames: 30,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const nodes: Array<[number, number]> = [
        [72, 96],
        [100, 62],
        [134, 52],
        [168, 66],
        [190, 100],
        [160, 128],
        [124, 136],
        [90, 124],
        [128, 94],
      ];
      const edges: Array<[number, number]> = [
        [0, 1],
        [1, 2],
        [2, 3],
        [3, 4],
        [4, 5],
        [5, 6],
        [6, 7],
        [7, 0],
        [8, 1],
        [8, 3],
        [8, 5],
        [8, 7],
        [8, 0],
        [8, 4],
      ];
      const pulses: El[] = edges.map(([a, b], i) => {
        const p = (t + i / edges.length) % 1;
        const [x0, y0] = nodes[a]!;
        const [x1, y1] = nodes[b]!;
        return dot(x0 + (x1 - x0) * p, y0 + (y1 - y0) * p, 3.6, i % 3 ? C.goldLight : C.ice, { nokey: true });
      });
      return {
        defs: radial('na', [
          [0, C.mind, 0.5],
          [1, C.mind, 0],
        ]),
        layers: [
          [
            glow(
              `<ellipse cx="128" cy="96" rx="120" ry="90" fill="url(#na)" opacity="${(0.7 + 0.3 * Math.sin(t * TAU)).toFixed(2)}"/>`,
            ),
          ],
          [path(brainPath(44, 30, 168, 132), { fill: C.obsidian, stroke: C.mind, w: 5 })],
          edges.map(([a, b]) => line([nodes[a]!, nodes[b]!], { stroke: C.graphite, w: 2.5, nokey: true })),
          nodes.map(([x, y], i) =>
            dot(x, y, i === 8 ? 8 : 5.5, i === 8 ? C.gold : C.signal, { nokey: true }),
          ),
          pulses,
          cap('NEURAL ACTIVITY', 218, 26),
        ],
      };
    },
  },
  {
    slug: 'accelerating',
    name: 'Accelerating',
    description: 'Ascending chevrons in continuous motion (animated)',
    category: 'futurism',
    tag: 'rocket',
    unicode: '🚀',
    emoji: 'accelerating',
    priority: 1,
    frames: 24,
    delayMs: 60,
    loop: true,
    frame: (t) => {
      const items: El[] = [];
      for (let k = 0; k < 4; k++) {
        const p = (k + t) / 4; // 0 (bottom) → 1 (top), wraps
        const y = 200 - p * 170;
        const s = 40 + p * 30;
        const op = p < 0.15 ? p / 0.15 : p > 0.85 ? (1 - p) / 0.15 : 1;
        items.push(
          fade(op, [chev(128, y, s, 14 + p * 8, p > 0.6 ? C.gold : p > 0.3 ? C.platinum : C.silver)]),
        );
      }
      return {
        layers: [
          [
            glow(
              `<path d="M36 220 L36 160 M64 228 L64 176 M192 228 L192 176 M220 220 L220 160" stroke="${C.platinum}" stroke-width="4" stroke-linecap="round" stroke-dasharray="10 12" stroke-dashoffset="${f1(-t * 44)}" opacity="0.5"/>`,
            ),
          ],
          [g('rotate(28 128 118)', items)],
          cap('ACCELERATE', 234, 30),
        ],
      };
    },
  },
  {
    slug: 'consciousness-upload',
    name: 'Consciousness Upload',
    description: 'A mind streaming into digital information (animated)',
    category: 'futurism',
    tag: 'floppy_disk',
    unicode: '💾',
    emoji: 'mind_upload',
    priority: 2,
    frames: 30,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const r = rng(21);
      const bits: El[] = [];
      for (let i = 0; i < 22; i++) {
        const ph = (i / 22 + t) % 1;
        const x = 140 + Math.sin(ph * 7 + i) * 10 + ph * 52 + (r() - 0.5) * 8;
        const y = 92 - ph * 70;
        const op = ph < 0.1 ? ph / 0.1 : ph > 0.85 ? (1 - ph) / 0.15 : 1;
        bits.push(
          rect(x, y, 6 - ph * 2, 6 - ph * 2, 1, {
            fill: [C.signal, C.mind, C.ivory][i % 3]!,
            nokey: true,
            opacity: op,
          }),
        );
      }
      const fill = 0.15 + 0.85 * t;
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
              opacity: 0.75 + 0.25 * Math.sin(t * TAU),
            }),
          ],
          bits,
          [
            rect(176, 8, 64, 40, 10, { fill: C.obsidian, stroke: C.signal, w: 4 }),
            rect(184, 34, Math.max(1, 48 * fill), 6, 3, { fill: C.signal, nokey: true }),
            path('M186 20 H214', { stroke: C.signal, w: 3, nokey: true }),
          ],
          cap('UPLOADING CONSCIOUSNESS', 236, 20),
        ],
      };
    },
  },
  {
    slug: 'digital-ascension-animated',
    name: 'Digital Ascension Live',
    description: 'A geometric consciousness rising over a moving computational grid (animated)',
    category: 'futurism',
    tag: 'gem',
    unicode: '💎',
    emoji: 'transcendence',
    priority: 3,
    frames: 30,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const floor: string[] = [];
      for (let i = -6; i <= 6; i++) floor.push(`M128 150 L${128 + i * 40} 214`);
      for (let k = 0; k < 4; k++) {
        const p = ((k + t) / 4) ** 2;
        const y = 150 + p * 64;
        const w = ((y - 150) / 64) * 240;
        floor.push(`M${f1(128 - w)} ${f1(y)} H${f1(128 + w)}`);
      }
      const bob = 6 * Math.sin(t * TAU);
      return {
        defs: radial('dl', [
          [0, C.signal, 0.55],
          [1, C.signal, 0],
        ]),
        layers: [
          [
            glow('<circle cx="128" cy="80" r="100" fill="url(#dl)"/>'),
            stars(31, 40, [12, 8, 232, 130], C.ice),
          ],
          [glow(`<path d="${floor.join(' ')}" stroke="${C.signal}" stroke-width="2" opacity="0.55"/>`)],
          [
            g(`translate(0 ${f1(bob)})`, [
              poly(
                [
                  [128, 22],
                  [166, 78],
                  [128, 134],
                  [90, 78],
                ],
                { fill: C.ivory },
              ),
            ]),
          ],
          [
            g(`translate(0 ${f1(bob)})`, [
              path('M128 22 L128 134 M90 78 H166 M128 22 L106 78 L128 134 L150 78 Z', {
                stroke: C.signal,
                w: 2.5,
                nokey: true,
              }),
            ]),
          ],
          cap('DIGITAL ASCENSION', 236, 24),
        ],
      };
    },
  },
  {
    slug: 'immortality-loading-animated',
    name: 'Immortality Loading Live',
    description: 'An infinity symbol with a travelling light — still loading (animated)',
    category: 'futurism',
    tag: 'infinity',
    unicode: '♾️',
    emoji: 'digital_immortality',
    priority: 2,
    frames: 36,
    delayMs: 60,
    loop: true,
    frame: (t) => {
      const trail: El[] = [];
      for (let k = 0; k < 8; k++) {
        const [x, y] = lemniscate((t - k * 0.012) * TAU, 128, 92, 100);
        trail.push(dot(x, y, 7 - k * 0.7, k ? C.goldLight : C.ivory, { nokey: true, opacity: 1 - k * 0.11 }));
      }
      const d: string[] = [];
      for (let i = 0; i <= 96; i++) {
        const [x, y] = lemniscate((i / 96) * TAU, 128, 92, 100);
        d.push(`${i ? 'L' : 'M'}${f1(x)} ${f1(y)}`);
      }
      return {
        layers: [
          [path(d.join(' ') + 'Z', { stroke: C.gold, w: 16 })],
          trail,
          [rect(30, 168, 196, 24, 12, { fill: C.obsidian, stroke: C.platinum, w: 4 })],
          [
            rect(36, 174, 128, 12, 6, { fill: C.signal, nokey: true }),
            ...[0, 1, 2, 3, 4].map((i) => {
              const x = 44 + ((i * 24 + t * 24) % 120);
              return line(
                [
                  [x, 175],
                  [x - 7, 185],
                ],
                { stroke: C.ice, w: 3, nokey: true, opacity: 0.6 },
              );
            }),
          ],
          cap('IMMORTALITY LOADING', 222, 22),
        ],
      };
    },
  },
  {
    slug: 'dna-rotation',
    name: 'DNA Rotation',
    description: 'A slowly rotating double helix (animated)',
    category: 'futurism',
    tag: 'dna',
    unicode: '🧬',
    emoji: 'dna_rotate',
    priority: 2,
    frames: 36,
    delayMs: 60,
    loop: true,
    frame: (t) => {
      const back: El[] = [];
      const front: El[] = [];
      const N = 15;
      for (let i = 0; i < N; i++) {
        const y = 24 + i * 12.5;
        const ph = i * 0.55 + t * TAU;
        const xa = 128 + 46 * Math.sin(ph);
        const xb = 128 - 46 * Math.sin(ph);
        const za = Math.cos(ph);
        back.push(
          line(
            [
              [xa, y],
              [xb, y],
            ],
            { stroke: C.graphite, w: 3.5, nokey: true },
          ),
        );
        const da = dot(xa, y, 6 + 2 * za, za > 0 ? C.signal : '#3f7c99', { nokey: true });
        const db = dot(xb, y, 6 - 2 * za, za < 0 ? C.bio : '#4a8261', { nokey: true });
        (za > 0 ? front : back).push(da);
        (za < 0 ? front : back).push(db);
      }
      return {
        layers: [
          [rect(54, 12, 148, 196, 30, { fill: C.obsidian, stroke: C.platinum, w: 4 })],
          back,
          front,
          cap('DNA', 234, 34),
        ],
      };
    },
  },
  {
    slug: 'robot-laughing-animated',
    name: 'Robot Laughing Live',
    description: 'The Synth bouncing with laughter (animated)',
    category: 'reaction',
    tag: 'joy',
    unicode: '😂',
    emoji: 'si_laugh',
    priority: 1,
    frames: 20,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const bounce = Math.abs(Math.sin(t * TAU * 2)) * 8;
      const tilt = -10 + 4 * Math.sin(t * TAU * 2);
      const f = figure({
        eyes: 'happy',
        mouth: 'open',
        y: 108 - bounce,
        tilt,
        left: { upper: 150, lower: 80, hand: 'fist' },
        right: { upper: 140, lower: 280, hand: 'fist' },
      });
      const ha = (x: number, y: number, rot: number, ph: number) =>
        text('HA', x, y - 6 * Math.sin((t + ph) * TAU * 2), {
          maxW: 60,
          maxSize: 32,
          color: C.goldLight,
          rotate: rot,
        });
      return { layers: [...figureLayers(f), [ha(40, 46, -14, 0), ha(214, 38, 12, 0.25)]] };
    },
  },
  {
    slug: 'robot-celebrating-animated',
    name: 'Robot Celebrating Live',
    description: 'Party mode engaged, with falling confetti (animated)',
    category: 'reaction',
    tag: 'tada',
    unicode: '🎉',
    emoji: 'si_approve',
    priority: 1,
    frames: 30,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const r = rng(5);
      const conf: El[] = [];
      const cols = [C.gold, C.signal, C.mind, C.bio, C.ember, C.ivory];
      for (let i = 0; i < 26; i++) {
        const x0 = 10 + r() * 236;
        const y0 = r();
        const y = -10 + ((y0 + t) % 1) * 240;
        const x = x0 + 8 * Math.sin((t + y0) * TAU);
        const rot = (y0 * 360 + t * 360) % 360;
        conf.push(
          g(`rotate(${f1(rot)} ${f1(x)} ${f1(y)})`, [
            rect(x - 5, y - 2.5, 10, 5, 1.5, { fill: cols[i % cols.length]! }),
          ]),
        );
      }
      const wave = 12 * Math.sin(t * TAU * 2);
      const f = figure({
        eyes: 'happy',
        mouth: 'grin',
        y: 112,
        scale: 0.9,
        left: { upper: 40 + wave, lower: 15 + wave, hand: 'fist' },
        right: { upper: 40 - wave, lower: 15 - wave, hand: 'fist' },
      });
      return {
        layers: [
          conf,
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
          ],
        ],
      };
    },
  },
  {
    slug: 'intelligence-explosion-animated',
    name: 'Intelligence Explosion Live',
    description: 'A neural network expanding outward in waves (animated)',
    category: 'si',
    tag: 'boom',
    unicode: '💥',
    emoji: 'singularity',
    priority: 2,
    frames: 30,
    delayMs: 70,
    loop: true,
    frame: (t) => {
      const els: El[] = [];
      for (let k = 0; k < 3; k++) {
        const p = (k + t) / 3;
        const R = 20 + p * 100;
        const n = 6 + Math.round(p * 14);
        const op = p < 0.1 ? p / 0.1 : 1 - p ** 2;
        const pts = Array.from(
          { length: n },
          (_, i) =>
            [128 + R * Math.cos((i / n) * TAU + k), 108 + R * Math.sin((i / n) * TAU + k)] as [
              number,
              number,
            ],
        );
        pts.forEach((pt, i) => {
          els.push(line([[128, 108], pt], { stroke: C.platinum, w: 1.6, nokey: true, opacity: op * 0.5 }));
          els.push(
            line([pt, pts[(i + 1) % n]!], { stroke: C.signal, w: 2.2, nokey: true, opacity: op * 0.8 }),
          );
          els.push(dot(pt[0], pt[1], 4, C.signal, { nokey: true, opacity: op }));
        });
      }
      return {
        defs: radial('ix', [
          [0, C.goldLight, 0.9],
          [0.35, C.signal, 0.35],
          [1, C.signal, 0],
        ]),
        layers: [
          [glow('<circle cx="128" cy="108" r="122" fill="url(#ix)"/>')],
          els,
          [sparkle(128, 108, 20 + 3 * Math.sin(t * TAU), C.ivory)],
          cap('INTELLIGENCE EXPLOSION', 236, 20),
        ],
      };
    },
  },
];

void human;
void emblemAt;
