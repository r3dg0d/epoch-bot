/**
 * Kairo, The Next Epoch's mascot, as reactions. All poses come from the shared rig in art/kairo.ts,
 * so proportions, colours and keylines match exactly across the set. Animations are pure functions
 * of phase t ∈ [0, 1) and loop seamlessly; motion is gentle (no strobing; the validator checks).
 */
import { brainPath } from '../art/glyphs.js';
import { IDLE_HANDS, KAIRO, kairo, sparkle, type Hand, type KairoPose } from '../art/kairo.js';
import { C, W, circle, clipRect, ellipse, g, path, poly, rect, type El, type Layer } from '../art/kit.js';
import { mix } from './animated.js';
import { st, type AnimatedDef, type StaticDef } from './types.js';

const TAU = Math.PI * 2;
const sin = (t: number, k = 1) => Math.sin(TAU * t * k);
const cos = (t: number, k = 1) => Math.cos(TAU * t * k);
/** 0 → 1 → 0 over one loop. */
const pulse = (t: number) => 0.5 - 0.5 * cos(t);
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x));

const L = (x: number, y: number, kind: Hand['kind'] = 'mitten', rot = 0): Hand => ({
  x,
  y,
  kind,
  rot,
  flip: true,
});
const R = (x: number, y: number, kind: Hand['kind'] = 'mitten', rot = 0): Hand => ({ x, y, kind, rot });
const idleL = IDLE_HANDS[0]!;

/** Hover: a gentle bob and the orbit turning once per loop. */
const hover = (t: number, amp = 2.5): Partial<KairoPose> => ({
  y: sin(t) * amp,
  orbit: t,
  thrust: 0.55 + 0.25 * pulse(t),
});

const an = (
  name: string,
  priority: AnimatedDef['priority'],
  description: string,
  drawFrame: (t: number) => Layer[],
  frames = 32,
  delayMs = 60,
): AnimatedDef => ({
  name,
  category: 'mascot',
  priority,
  description,
  animated: true,
  frames,
  delayMs,
  drawFrame,
});

// ── Props ──────────────────────────────────────────────────────────────────────

const heart = (cx: number, cy: number, s: number, fill = '#E98BB3', nokey = false): El =>
  path(
    `M${cx} ${cy + s * 0.9} C${cx - s * 1.6} ${cy - s * 0.1} ${cx - s * 0.9} ${cy - s * 1.3} ${cx} ${cy - s * 0.45} C${cx + s * 0.9} ${cy - s * 1.3} ${cx + s * 1.6} ${cy - s * 0.1} ${cx} ${cy + s * 0.9}Z`,
    { fill, ...(nokey ? { nokey: true } : {}) },
  );

const question = (x: number, y: number, s = 1, col: string = C.goldLight): El[] => [
  path(
    `M${x - 6 * s} ${y - 6 * s} Q${x - 6 * s} ${y - 14 * s} ${x} ${y - 14 * s} Q${x + 7 * s} ${y - 14 * s} ${x + 6 * s} ${y - 6 * s} Q${x + 5 * s} ${y - 1 * s} ${x} ${y + 1 * s} L${x} ${y + 4 * s}`,
    {
      stroke: col,
      w: W.mid * s,
    },
  ),
  circle(x, y + 11 * s, 3.2 * s, { fill: col }),
];

const bang = (x: number, y: number, s = 1, col: string = C.amber): El[] => [
  rect(x - 3.2 * s, y - 16 * s, 6.4 * s, 18 * s, 3.2 * s, { fill: col }),
  circle(x, y + 8 * s, 3.4 * s, { fill: col }),
];

const sweat = (x: number, y: number, s = 1): El =>
  path(
    `M${x} ${y - 8 * s} Q${x + 6 * s} ${y + 1 * s} ${x} ${y + 4 * s} Q${x - 6 * s} ${y + 1 * s} ${x} ${y - 8 * s}Z`,
    { fill: C.ice },
  );

const note = (x: number, y: number, col: string = C.goldLight): El[] => [
  ellipse(x, y, 4.6, 3.6, { fill: col }),
  path(`M${x + 4} ${y - 1} L${x + 4} ${y - 15} Q${x + 10} ${y - 13} ${x + 11} ${y - 8}`, {
    stroke: col,
    w: 2.8,
  }),
];

const zee = (x: number, y: number, s: number, col: string = C.ice): El =>
  path(
    `M${x - 4 * s} ${y - 4 * s} L${x + 4 * s} ${y - 4 * s} L${x - 4 * s} ${y + 4 * s} L${x + 4 * s} ${y + 4 * s}`,
    {
      stroke: col,
      w: 2.8 * s,
      join: 'miter',
    },
  );

const gpu = (x: number, y: number, spin: number): El[] => [
  rect(x - 22, y - 12, 44, 24, 4, { fill: C.graphite }),
  ...[x - 10, x + 10].flatMap((fx) => [
    circle(fx, y, 8.5, { fill: '#1E2228', nokey: true }),
    ...[0, 120, 240].map((a) =>
      path(
        `M${fx} ${y} L${fx + 7 * Math.cos(((a + spin) * Math.PI) / 180)} ${y + 7 * Math.sin(((a + spin) * Math.PI) / 180)}`,
        {
          stroke: C.silver,
          w: 2.4,
          nokey: true,
        },
      ),
    ),
  ]),
  rect(x - 22, y + 10, 44, 3, 1, { fill: C.gold, nokey: true }),
];

const flask = (x: number, y: number, bubble: number): El[] => [
  path(
    `M${x - 4} ${y - 16} L${x - 4} ${y - 6} L${x - 13} ${y + 10} Q${x - 14} ${y + 14} ${x - 9} ${y + 14} L${x + 9} ${y + 14} Q${x + 14} ${y + 14} ${x + 13} ${y + 10} L${x + 4} ${y - 6} L${x + 4} ${y - 16}Z`,
    {
      fill: '#DDEFF5',
    },
  ),
  path(
    `M${x - 10} ${y + 6} L${x + 10} ${y + 6} L${x + 13} ${y + 11} Q${x + 13} ${y + 13} ${x + 9} ${y + 13} L${x - 9} ${y + 13} Q${x - 13} ${y + 13} ${x - 13} ${y + 11}Z`,
    {
      fill: C.bio,
      nokey: true,
    },
  ),
  circle(x - 2, y + 3 - bubble * 14, 2.2 * (1 - bubble * 0.5), {
    fill: C.bio,
    nokey: true,
    opacity: 1 - bubble,
  }),
  circle(x + 3, y - 2 - ((bubble + 0.5) % 1) * 12, 1.8, {
    fill: C.bio,
    nokey: true,
    opacity: 1 - ((bubble + 0.5) % 1),
  }),
];

const laptop = (x: number, y: number, glow: number): El[] => [
  poly(
    [
      [x - 26, y - 26],
      [x + 26, y - 26],
      [x + 22, y],
      [x - 22, y],
    ],
    { fill: C.graphite },
  ),
  poly(
    [
      [x - 22, y - 22],
      [x + 22, y - 22],
      [x + 19, y - 3],
      [x - 19, y - 3],
    ],
    { fill: mix('#1E2A34', '#2E5568', glow), nokey: true },
  ),
  rect(x - 32, y, 64, 6, 3, { fill: C.platinum }),
];

const cup = (x: number, y: number, steam: number): El[] => [
  rect(x - 9, y - 10, 18, 20, 4, { fill: C.ivory }),
  path(`M${x + 9} ${y - 5} Q${x + 17} ${y - 4} ${x + 9} ${y + 5}`, { stroke: C.ivory, w: 3.4 }),
  rect(x - 7, y - 9, 14, 4, 2, { fill: '#7A5236', nokey: true }),
  ...[x - 4, x + 4].map((sx, i) => {
    const k = (steam + i * 0.5) % 1;
    return path(`M${sx} ${y - 14 - k * 12} q-3 -4 0 -8`, {
      stroke: C.silver,
      w: 2.2,
      nokey: true,
      opacity: Math.sin(Math.PI * k),
    });
  }),
];

const popcorn = (x: number, y: number): El[] => [
  poly(
    [
      [x - 12, y - 8],
      [x + 12, y - 8],
      [x + 9, y + 14],
      [x - 9, y + 14],
    ],
    { fill: C.ivory },
  ),
  path(`M${x - 5} ${y - 8} L${x - 3.5} ${y + 14} M${x + 5} ${y - 8} L${x + 3.5} ${y + 14}`, {
    stroke: C.alert,
    w: 3.2,
    nokey: true,
  }),
  ...[
    [-8, -11],
    [-2, -14],
    [5, -12],
    [10, -10],
    [1, -9],
  ].map(([dx, dy]) => circle(x + dx!, y + dy!, 4.2, { fill: '#F6E7B8' })),
];

const magnifier = (x: number, y: number): El[] => [
  path(`M${x + 7} ${y + 7} L${x + 17} ${y + 17}`, { stroke: C.graphite, w: W.line }),
  circle(x, y, 10, { fill: '#BFE6F1', opacity: 0.85 }),
  circle(x, y, 10, { stroke: C.gold, w: W.thin }),
];

const flag = (x: number, y: number, t: number): El[] => {
  const w = sin(t) * 3;
  return [
    path(`M${x} ${y} L${x} ${y - 34}`, { stroke: C.silver, w: W.thin }),
    path(
      `M${x} ${y - 34} Q${x + 10} ${y - 36 + w} ${x + 22} ${y - 32} L${x + 22} ${y - 18} Q${x + 10} ${y - 22 - w} ${x} ${y - 20}Z`,
      {
        fill: C.gold,
      },
    ),
    circle(x + 11, y - 26, 3.4, { fill: C.ivory, nokey: true }),
  ];
};

const fire = (x: number, y: number, s: number, t: number): El[] => {
  const f = 1 + 0.12 * sin(t, 2);
  return [
    path(
      `M${x} ${y - 22 * s * f} Q${x + 14 * s} ${y - 6 * s} ${x + 10 * s} ${y + 4 * s} Q${x} ${y + 10 * s} ${x - 10 * s} ${y + 4 * s} Q${x - 14 * s} ${y - 6 * s} ${x} ${y - 22 * s * f}Z`,
      {
        fill: C.ember,
      },
    ),
    path(
      `M${x} ${y - 10 * s * f} Q${x + 6 * s} ${y - 2 * s} ${x + 4 * s} ${y + 3 * s} Q${x} ${y + 6 * s} ${x - 4 * s} ${y + 3 * s} Q${x - 6 * s} ${y - 2 * s} ${x} ${y - 10 * s * f}Z`,
      {
        fill: C.amber,
        nokey: true,
      },
    ),
  ];
};

const confetti = (t: number): El[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
    const k = (t + i / 8) % 1;
    const x = 12 + ((i * 37) % 104);
    const y = 4 + k * 60;
    const col = [C.gold, KAIRO.eye, C.mind, C.bio][i % 4]!;
    return g(`rotate(${k * 360 + i * 40} ${x} ${y})`, [
      rect(x - 3, y - 1.6, 6, 3.2, 1, { fill: col, nokey: true, opacity: Math.sin(Math.PI * k) }),
    ]);
  });

const bits = (t: number, x0 = 64): El[] =>
  [0, 1, 2, 3, 4].map((i) => {
    const k = (t + i / 5) % 1;
    const x = x0 - 30 + ((i * 17) % 60);
    const y = 50 - k * 44;
    return rect(x - 2.5, y - 2.5, 5, 5, 1.2, {
      fill: i % 2 ? KAIRO.eye : C.goldLight,
      nokey: true,
      opacity: Math.sin(Math.PI * k),
    });
  });

const speedLines = (t: number, horizontal = false): El[] =>
  [0, 1, 2, 3].map((i) => {
    const k = (t * 2 + i / 4) % 1;
    const o = Math.sin(Math.PI * k);
    if (horizontal) {
      const y = 40 + i * 18;
      const x = 120 - k * 40;
      return path(`M${x} ${y} L${x + 14} ${y}`, { stroke: C.silver, w: 3, nokey: true, opacity: o });
    }
    const x = 26 + i * 25;
    const y = 120 - k * 30;
    return path(`M${x} ${y} L${x} ${y + 12}`, { stroke: C.silver, w: 3, nokey: true, opacity: o });
  });

const tearStream = (x: number, t: number, side: -1 | 1): El[] =>
  [0, 1].map((i) => {
    const k = (t + i / 2 + 0.25) % 1;
    return path(`M${x} ${62 + k * 26} q${side * 3} 4 0 8 q${-side * 3} -4 0 -8Z`, {
      fill: C.ice,
      nokey: true,
      opacity: Math.sin(Math.PI * k),
    });
  });

const k = (p: KairoPose) => kairo(p);
const over = (base: Layer[], ...extra: El[][]): Layer[] => [...base, ...extra];
const under = (extra: El[], base: Layer[]): Layer[] => [extra, ...base];

// ── Static ─────────────────────────────────────────────────────────────────────

export const mascotStatic: StaticDef[] = [
  st('kairo', 'mascot', 1, 'Kairo, The Next Epoch’s companion, smiling', () =>
    k({ eyes: 'open', mouth: 'smile', thrust: 0.6 }),
  ),
  st('kairo_happy', 'mascot', 2, 'Kairo beaming with both hands up', () =>
    k({
      eyes: 'happy',
      mouth: 'grin',
      blush: true,
      thrust: 0.7,
      hands: [L(18, 58, 'open', -20), R(110, 58, 'open', 20)],
    }),
  ),
  st('kairo_hmm', 'mascot', 2, 'Kairo thinking it over, hand on chin', () =>
    over(
      k({ eyes: 'up', mouth: 'flat', look: [3, -2], hands: [idleL, R(80, 96, 'point', -35)] }),
      question(108, 26, 0.8),
    ),
  ),
  st('kairo_ok', 'mascot', 2, 'Kairo giving a thumbs up', () =>
    k({ eyes: 'happy', mouth: 'smile', hands: [idleL, R(106, 72, 'thumb')], thrust: 0.6 }),
  ),
  st('kairo_sus', 'mascot', 2, 'Kairo, unconvinced: one eyebrow raised', () =>
    k({ eyes: 'skeptical', mouth: 'smirk', tilt: -6, hands: [idleL, R(86, 98, 'mitten')] }),
  ),
  st('kairo_peace', 'mascot', 3, 'Kairo flashing a peace sign', () =>
    k({ eyes: 'wink', mouth: 'grin', hands: [idleL, R(104, 62, 'peace', 10)], thrust: 0.6 }),
  ),
];

// ── Animated ───────────────────────────────────────────────────────────────────

export const mascotAnimated: AnimatedDef[] = [
  an('kairo_idle', 1, 'Kairo hovering, its orbit spark circling and an occasional blink', (t) =>
    k({ ...hover(t), eyes: 'open', mouth: 'smile', blink: t > 0.62 && t < 0.72 ? 0.15 : 1 }),
  ),
  an('kairo_wave', 1, 'Kairo waving hello', (t) =>
    k({
      ...hover(t, 1.5),
      eyes: 'happy',
      mouth: 'smile',
      hands: [idleL, R(108, 50, 'open', 20 * sin(t, 2))],
    }),
  ),
  an('kairo_laugh', 1, 'Kairo laughing, shaking with it', (t) =>
    over(
      k({
        y: -2 * Math.abs(sin(t, 3)),
        tilt: 3 * sin(t, 3),
        eyes: 'happy',
        mouth: 'grin',
        blush: true,
        orbit: t,
        thrust: 0.6,
        hands: [L(26, 92), R(102, 92)],
      }),
      tearStream(26, t, -1),
      tearStream(102, t, 1),
    ),
  ),
  an('kairo_think', 1, 'Kairo thinking, the question mark slowly turning', (t) =>
    over(
      k({
        ...hover(t, 1.5),
        eyes: 'up',
        mouth: 'flat',
        look: [3 * sin(t), -2],
        hands: [idleL, R(80, 96, 'point', -35)],
      }),
      [g(`rotate(${8 * sin(t)} 108 30)`, question(108, 28, 0.85))],
    ),
  ),
  an('kairo_celebrate', 1, 'Kairo celebrating under falling confetti', (t) =>
    under(
      confetti(t),
      k({
        y: -4 * Math.abs(sin(t, 2)),
        eyes: 'happy',
        mouth: 'grin',
        blush: true,
        orbit: t,
        thrust: 1,
        hands: [
          L(16, 44 - 6 * Math.abs(sin(t, 2)), 'open', -25),
          R(112, 44 - 6 * Math.abs(sin(t, 2)), 'open', 25),
        ],
      }),
    ),
  ),
  an('kairo_confused', 1, 'Kairo tilting its head left and right, puzzled', (t) =>
    over(
      k({ ...hover(t, 1), tilt: 9 * sin(t), eyes: 'skeptical', mouth: 'wavy' }),
      question(104 + 3 * sin(t), 24, 0.75),
    ),
  ),
  an('kairo_skeptical', 2, 'Kairo narrowing its eyes, not convinced yet', (t) =>
    k({
      ...hover(t, 1),
      eyes: pulse(t) > 0.5 ? 'skeptical' : 'squint',
      mouth: 'smirk',
      tilt: -4 + 2 * sin(t),
      hands: [idleL, R(84, 98, 'mitten')],
    }),
  ),
  an('kairo_shocked', 1, 'Kairo jumping back in shock', (t) => {
    const j = Math.abs(sin(t, 2));
    return over(
      k({
        y: -6 * j,
        stretch: 1 + 0.08 * j,
        eyes: 'wide',
        mouth: 'open',
        orbit: t,
        thrust: 0.8,
        hands: [L(20, 66, 'open', -10), R(108, 66, 'open', 10)],
      }),
      bang(110, 26 + 2 * j, 0.7),
    );
  }),
  an('kairo_sad', 2, 'Kairo sinking a little, its spark dimmed', (t) =>
    k({
      y: 3 + 2 * sin(t),
      eyes: 'sad',
      mouth: 'frown',
      spark: 0.45,
      orbit: t,
      thrust: 0.25,
      hands: [L(30, 96), R(98, 96)],
    }),
  ),
  an('kairo_cry', 2, 'Kairo crying streams of tears', (t) =>
    over(
      k({
        y: 2,
        tilt: 2 * sin(t, 2),
        eyes: 'closed',
        mouth: 'open',
        spark: 0.4,
        orbit: t,
        thrust: 0.3,
        hands: [L(40, 74, 'open', 30), R(88, 74, 'open', -30)],
      }),
      tearStream(30, t, -1),
      tearStream(98, t, 1),
      [path('M44 70 L40 100 M84 70 L88 100', { stroke: C.ice, w: 4, nokey: true, opacity: 0.9 })],
    ),
  ),
  an('kairo_excited', 1, 'Kairo bouncing with star-struck eyes', (t) => {
    const b = Math.abs(sin(t, 2));
    return over(
      k({
        y: -7 * b,
        stretch: 1 + 0.07 * (1 - b),
        eyes: 'star',
        mouth: 'open',
        orbit: t * 2,
        thrust: 1,
        spark: 1.2,
        hands: [L(20, 70 - 8 * b), R(108, 70 - 8 * b)],
      }),
      [sparkle(16, 24, 6 * pulse(t), C.goldLight), sparkle(112, 30, 5 * pulse(t + 0.5), C.goldLight)],
    );
  }),
  an('kairo_facepalm', 1, 'Kairo slowly bringing a hand to its screen', (t) => {
    // Starts (and spends most of the loop) with the hand on the screen.
    const a = ease(1.6 * (0.5 + 0.5 * cos(t)));
    return k({
      ...hover(t, 1),
      eyes: 'closed',
      mouth: 'flat',
      hands: [idleL, R(104 - 26 * a, 84 - 26 * a, 'open', -30 * a)],
    });
  }),
  an('kairo_salute', 2, 'Kairo saluting, steady and proud', (t) =>
    k({ ...hover(t, 1.5), eyes: 'open', mouth: 'flat', hands: [idleL, R(98, 46, 'open', -55)] }),
  ),
  an('kairo_computing', 1, 'Kairo computing: loading eyes and rising data bits', (t) =>
    over(
      k({ ...hover(t, 1), eyes: 'loading', mouth: 'none', orbit: t * 2, hands: [L(30, 90), R(98, 90)] }),
      bits(t),
    ),
  ),
  an('kairo_overheating', 1, 'Kairo overheating: red screen, sweat and steam', (t) =>
    over(
      k({
        x: 1.5 * sin(t, 4),
        eyes: 'x',
        mouth: 'wavy',
        screen: mix('#2A1416', '#5A1C1C', pulse(t)),
        eyeColor: '#FF9A8A',
        orbit: t,
        thrust: 0.4,
      }),
      [sweat(100, 40 + 6 * pulse(t), 0.8)],
      [0, 1].map((i) => {
        const q = (t + i / 2) % 1;
        return circle(44 + i * 40, 30 - q * 22, 5 + q * 5, {
          fill: C.platinum,
          nokey: true,
          opacity: 0.8 * Math.sin(Math.PI * q),
        });
      }),
    ),
  ),
  an('kairo_ascending', 1, 'Kairo ascending, thrusters blazing past speed lines', (t) =>
    under(
      speedLines(t),
      k({
        y: -3 * sin(t, 2),
        stretch: 1.06,
        eyes: 'happy',
        mouth: 'grin',
        orbit: t * 2,
        thrust: 1,
        spark: 1.3,
        hands: [L(18, 50, 'mitten'), R(110, 50, 'mitten')],
      }),
    ),
  ),
  an('kairo_love', 1, 'Kairo with heart eyes, hearts drifting up', (t) =>
    over(
      k({ ...hover(t), eyes: 'heart', mouth: 'smile', blush: true }),
      [0, 1, 2].map((i) => {
        const q = (t + i / 3) % 1;
        return heart(20 + i * 44, 34 - q * 26, 5 + 2 * Math.sin(Math.PI * q), '#E98BB3', true);
      }),
    ),
  ),
  an('kairo_thumbs_up', 1, 'Kairo giving an enthusiastic thumbs up', (t) =>
    k({
      ...hover(t, 1.5),
      eyes: 'happy',
      mouth: 'smile',
      hands: [idleL, R(106, 70 - 4 * Math.abs(sin(t, 2)), 'thumb')],
    }),
  ),
  an('kairo_thumbs_down', 2, 'Kairo giving a thumbs down', (t) =>
    k({
      ...hover(t, 1),
      eyes: 'squint',
      mouth: 'frown',
      hands: [idleL, R(106, 94 + 3 * Math.abs(sin(t, 2)), 'thumbDown')],
    }),
  ),
  an('kairo_yes', 2, 'Kairo nodding yes, a check mark beside it', (t) =>
    over(
      k({
        y: 3 * Math.abs(sin(t, 2)),
        eyes: 'happy',
        mouth: 'grin',
        orbit: t,
        thrust: 0.6,
        look: [0, 2 * Math.abs(sin(t, 2))],
        hands: [idleL, R(106, 76, 'thumb')],
      }),
      [path('M8 34 L16 43 L32 22', { stroke: C.bio, w: W.line })],
    ),
  ),
  an('kairo_no', 2, 'Kairo shaking its head no, a cross beside it', (t) =>
    over(
      k({
        ...hover(t, 0.5),
        look: [5 * sin(t, 2), 0],
        eyes: 'squint',
        mouth: 'frown',
        hands: [L(22, 62, 'open', -10), R(106, 62, 'open', 10)],
      }),
      [path('M10 22 L28 40 M28 22 L10 40', { stroke: C.alert, w: W.line })],
    ),
  ),
  an('kairo_sleep', 2, 'Kairo asleep, Zs drifting up', (t) =>
    over(
      k({
        y: 2 + 2 * sin(t),
        eyes: 'closed',
        mouth: 'none',
        spark: 0.5,
        orbit: t,
        thrust: 0.2,
        hands: [L(30, 96), R(98, 96)],
      }),
      [0, 1, 2].map((i) => {
        const q = (t + i / 3) % 1;
        return g(`translate(0 0)`, [
          zee(92 + q * 16, 36 - q * 26, 0.6 + 0.6 * q, mix('#2A3640', C.ice, Math.sin(Math.PI * q))),
        ]);
      }),
    ),
  ),
  an('kairo_peek', 2, 'Kairo peeking up from below', (t) => {
    const up = ease(t < 0.5 ? t * 2 : 2 - t * 2);
    // Clipped just above the canvas edge: Kairo rises from behind an invisible ledge.
    return k({
      y: 40 - 36 * up,
      eyes: 'side',
      look: [2, 0],
      mouth: 'none',
      orbit: t,
      hands: [L(34, 104), R(94, 104)],
      thrust: 0,
    }).map((layer) => [clipRect(0, 0, 128, 121, layer)]);
  }),
  an('kairo_dance', 1, 'Kairo dancing side to side with music notes', (t) =>
    over(
      k({
        x: 6 * sin(t),
        y: -2 * Math.abs(sin(t, 2)),
        tilt: 8 * sin(t),
        eyes: 'happy',
        mouth: 'grin',
        orbit: t,
        thrust: 0.6,
        hands: [L(20, 60 + 14 * sin(t)), R(108, 60 - 14 * sin(t))],
      }),
      note(18, 34 - 4 * sin(t)),
      note(104, 30 + 4 * sin(t), KAIRO.eye),
    ),
  ),
  an('kairo_clap', 1, 'Kairo clapping', (t) => {
    const c = Math.abs(sin(t, 2));
    return k({
      ...hover(t, 1),
      eyes: 'happy',
      mouth: 'grin',
      hands: [L(48 - 22 * c, 98, 'open', 20), R(80 + 22 * c, 98, 'open', -20)],
    });
  }),
  an('kairo_hype', 1, 'Kairo pumping a fist, fully hyped', (t) => {
    const p = Math.abs(sin(t, 2));
    return over(
      k({
        y: -3 * p,
        eyes: 'star',
        mouth: 'grin',
        orbit: t * 2,
        thrust: 1,
        spark: 1.3,
        hands: [idleL, R(108, 46 - 10 * p, 'fist')],
      }),
      speedLines(t),
    );
  }),
  an('kairo_cooking', 1, 'Kairo letting it cook, flames behind it', (t) =>
    under(
      [...fire(24, 108, 1, t), ...fire(104, 108, 1.15, t + 0.3)],
      k({ ...hover(t, 1), eyes: 'squint', mouth: 'smirk', hands: [idleL, R(104, 78, 'thumb')] }),
    ),
  ),
  an('kairo_accelerate', 1, 'Kairo leaning into full acceleration', (t) =>
    under(
      speedLines(t, true),
      k({
        x: -4,
        tilt: -16,
        y: sin(t, 2),
        eyes: 'happy',
        mouth: 'grin',
        orbit: t * 2,
        thrust: 1,
        hands: [L(26, 98), R(100, 64, 'point', 70)],
      }),
    ),
  ),
  an('kairo_agi', 1, 'Kairo at the intelligence explosion: the spark swelling into a star', (t) => {
    const s = pulse(t);
    return under(
      // Rays turning slowly behind Kairo, lengthening as the spark swells.
      [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        const ang = ((i * 45 + t * 90) * Math.PI) / 180;
        const r0 = 46;
        const r1 = 54 + 6 * s;
        return path(
          `M${64 + r0 * Math.cos(ang)} ${66 + r0 * Math.sin(ang)} L${64 + r1 * Math.cos(ang)} ${66 + r1 * Math.sin(ang)}`,
          {
            stroke: i % 2 ? C.goldLight : KAIRO.eye,
            w: 4,
            nokey: true,
            opacity: 0.55 + 0.35 * s,
          },
        );
      }),
      k({
        ...hover(t, 1.5),
        eyes: 'star',
        mouth: 'open',
        spark: 1 + 0.6 * s,
        hands: [L(18, 52, 'open', -20), R(110, 52, 'open', 20)],
      }),
    );
  }),
  an('kairo_compute', 1, 'Kairo hugging a GPU, fans spinning: more compute', (t) =>
    over(
      k({ ...hover(t, 1), eyes: 'heart', mouth: 'smile', blush: true, hands: 'none' }),
      gpu(64, 104, t * 360),
      [circle(40, 100, 9.5, { fill: C.ivory }), circle(88, 100, 9.5, { fill: C.ivory })],
    ),
  ),
  an('kairo_galaxy_brain', 2, 'Kairo’s screen filled with a slowly turning galaxy', (t) => {
    const arms: El[] = [0, 120, 240].map((a) => {
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= 10; i++) {
        const r = 2 + i * 1.6;
        const ang = ((a + t * 360 + i * 26) * Math.PI) / 180;
        pts.push([64 + r * Math.cos(ang) * 1.3, 66 + r * Math.sin(ang)]);
      }
      return path(pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' '), {
        stroke: i3(a),
        w: 2.2,
        nokey: true,
      });
    });
    return over(
      k({ ...hover(t, 1), eyes: 'dot', eyeColor: '#141A22', mouth: 'none', screen: '#1B1530' }),
      arms,
      [circle(64, 66, 3, { fill: C.ivory, nokey: true })],
    );
  }),
  an('kairo_typing', 2, 'Kairo typing away on a laptop', (t) => {
    const a = Math.abs(sin(t, 4));
    return over(
      k({ ...hover(t, 0.5), eyes: 'open', look: [0, 3], mouth: 'flat', hands: 'none' }),
      laptop(64, 108, pulse(t)),
      [circle(42, 102 - 4 * a, 9, { fill: C.ivory }), circle(86, 102 - 4 * (1 - a), 9, { fill: C.ivory })],
    );
  }),
  an('kairo_coffee', 2, 'Kairo sipping coffee', (t) =>
    over(
      k({ ...hover(t, 1), eyes: 'closed', mouth: 'smile', blush: true, hands: [idleL] }),
      cup(104, 90 - 4 * pulse(t), t),
      [circle(98, 98 - 4 * pulse(t), 9, { fill: C.ivory })],
    ),
  ),
  an('kairo_popcorn', 1, 'Kairo watching the drama with popcorn', (t) =>
    over(
      k({ ...hover(t, 0.8), eyes: 'side', look: [4 * sin(t), 0], mouth: 'smile', hands: 'none' }),
      popcorn(64, 104),
      [
        circle(44, 104, 9.5, { fill: C.ivory }),
        circle(84 + 2 * sin(t, 2), 96 - 6 * pulse((t * 2) % 1), 9.5, { fill: C.ivory }),
      ],
    ),
  ),
  an('kairo_sweat', 2, 'Kairo nervously sweating, fidgeting its hands', (t) =>
    over(
      k({
        x: 1.2 * sin(t, 3),
        eyes: 'wide',
        blink: 0.7,
        look: [3 * sin(t, 2), 0],
        mouth: 'wavy',
        orbit: t,
        thrust: 0.5,
        hands: [L(54 - 3 * sin(t, 4), 100, 'mitten'), R(74 + 3 * sin(t, 4), 100, 'mitten')],
      }),
      [sweat(104, 34 + 8 * pulse(t), 1), sweat(22, 44 + 6 * pulse(t + 0.5), 0.7)],
    ),
  ),
  an('kairo_wink', 2, 'Kairo winking', (t) =>
    k({
      ...hover(t, 1),
      eyes: t > 0.35 && t < 0.75 ? 'wink' : 'open',
      mouth: 'smirk',
      hands: [idleL, R(104, 76, 'point', 20)],
    }),
  ),
  an('kairo_dizzy', 2, 'Kairo dizzy, spiral eyes and a wobbling orbit', (t) =>
    k({
      y: sin(t) * 2,
      tilt: 6 * sin(t),
      ringTilt: -14 + 10 * sin(t),
      eyes: 'spiral',
      mouth: 'wavy',
      orbit: t * 3,
      thrust: 0.4,
      hands: [L(28, 92), R(100, 92)],
    }),
  ),
  an('kairo_heart', 2, 'Kairo holding out a gently beating heart', (t) =>
    over(
      k({ ...hover(t, 1), eyes: 'happy', mouth: 'smile', blush: true, hands: 'none' }),
      [heart(64, 102, 12 + 2 * pulse((t * 2) % 1))],
      [circle(46, 106, 9.5, { fill: C.ivory }), circle(82, 106, 9.5, { fill: C.ivory })],
    ),
  ),
  an('kairo_please', 2, 'Kairo pleading with big wide eyes', (t) =>
    k({
      ...hover(t, 1),
      eyes: 'wide',
      blink: 0.95 + 0.05 * pulse(t),
      mouth: 'o',
      hands: [L(56, 100, 'open', 10), R(72, 100, 'open', -10)],
    }),
  ),
  an('kairo_shrug', 2, 'Kairo shrugging', (t) => {
    const s = pulse(t);
    return k({
      y: -2 * s,
      eyes: 'squint',
      mouth: 'smirk',
      orbit: t,
      thrust: 0.5,
      hands: [L(16, 74 - 8 * s, 'open', -60), R(112, 74 - 8 * s, 'open', 60)],
    });
  }),
  an('kairo_mind_blown', 1, 'Kairo’s mind blown: sparkles bursting outward', (t) =>
    over(
      k({ ...hover(t, 1), eyes: 'wide', mouth: 'open', spark: 1.3 }),
      [0, 1, 2, 3, 4, 5].map((i) => {
        const q = (t + i / 6) % 1;
        const a = (i * 60 * Math.PI) / 180;
        return sparkle(
          64 + Math.cos(a) * (14 + q * 44),
          36 + Math.sin(a) * (10 + q * 26),
          5 * Math.sin(Math.PI * q),
          i % 2 ? C.goldLight : KAIRO.eye,
          { nokey: true },
        );
      }),
    ),
  ),
  an('kairo_search', 2, 'Kairo scanning for sources with a magnifier', (t) =>
    over(
      k({ ...hover(t, 1), eyes: 'open', look: [5 * sin(t), 0], mouth: 'flat', hands: [idleL] }),
      magnifier(98 + 6 * sin(t), 76 + 4 * cos(t)),
    ),
  ),
  an('kairo_science', 2, 'Kairo running an experiment, the flask bubbling', (t) =>
    over(k({ ...hover(t, 1), eyes: 'star', mouth: 'smile', hands: [idleL] }), flask(102, 84, t), [
      circle(94, 98, 9, { fill: C.ivory }),
    ]),
  ),
  an('kairo_welcome', 1, 'Kairo waving The Next Epoch flag in welcome', (t) =>
    over(k({ ...hover(t, 1.5), eyes: 'happy', mouth: 'grin', hands: [idleL] }), flag(104, 98, t), [
      circle(104, 92, 9, { fill: C.ivory }),
    ]),
  ),
  an('kairo_gm', 1, 'Kairo stretching awake as the sun rises behind it', (t) => {
    const s = pulse(t);
    return under(
      [
        path(`M${30 - 4 * s} 116 A${34 + 4 * s} ${34 + 4 * s} 0 0 1 ${98 + 4 * s} 116Z`, {
          fill: C.amber,
          nokey: true,
          opacity: 0.35,
        }),
        path(`M${42 - 2 * s} 116 A${22 + 2 * s} ${22 + 2 * s} 0 0 1 ${86 + 2 * s} 116Z`, {
          fill: C.goldLight,
          nokey: true,
          opacity: 0.55,
        }),
      ],
      k({
        y: -2 * s,
        stretch: 1 + 0.06 * s,
        eyes: s > 0.5 ? 'happy' : 'closed',
        mouth: s > 0.5 ? 'open' : 'smile',
        orbit: t,
        thrust: 0.5,
        hands: [L(18, 50 - 6 * s, 'mitten'), R(110, 50 - 6 * s, 'mitten')],
      }),
    );
  }),
  an('kairo_angry', 3, 'Kairo fuming, steam venting', (t) =>
    over(
      k({
        x: 1.5 * sin(t, 4),
        eyes: 'angry',
        mouth: 'frown',
        screen: mix('#1C1416', '#3A1A1A', pulse(t)),
        eyeColor: '#FF9A8A',
        orbit: t,
        thrust: 0.6,
        hands: [L(26, 90, 'fist'), R(102, 90, 'fist')],
      }),
      [0, 1].map((i) => {
        const q = (t + i / 2) % 1;
        return circle(i ? 108 : 20, 44 - q * 22, 4 + q * 4, {
          fill: C.platinum,
          nokey: true,
          opacity: 0.8 * Math.sin(Math.PI * q),
        });
      }),
    ),
  ),
  an('kairo_notes', 3, 'Kairo taking notes', (t) =>
    over(
      k({ ...hover(t, 0.6), eyes: 'open', look: [-2, 3], mouth: 'flat', hands: [idleL] }),
      [
        rect(84, 82, 26, 32, 3, { fill: C.ivory }),
        ...[90, 96, 102].map((y, i) =>
          path(`M88 ${y} L${88 + 18 * (i === 2 ? 0.15 + 0.85 * pulse(t) : 1)} ${y}`, {
            stroke: C.silver,
            w: 2.2,
            nokey: true,
          }),
        ),
      ],
      [circle(88 + 16 * pulse(t), 104, 8, { fill: C.ivory })],
    ),
  ),
  an('kairo_upload', 2, 'Kairo uploading: data streaming up into its orbit', (t) =>
    over(
      k({ ...hover(t, 1), eyes: 'closed', mouth: 'smile', orbit: t * 2, spark: 1.2 }),
      bits(t, 64).map((b) => g('translate(0 0)', [b])),
    ),
  ),
  an('kairo_glitch', 3, 'Kairo glitching, then snapping back into focus', (t) => {
    // The glitch window wraps the loop boundary so frame(1) ≡ frame(0).
    const on = t < 0.15 || t > 0.85;
    const base = k({
      ...hover(t, 1),
      x: on ? 3 * sin(t, 6) : 0,
      eyes: on ? 'x' : 'open',
      mouth: on ? 'wavy' : 'smile',
      screen: on ? '#16202C' : KAIRO.screen,
    });
    // Offset slices in the glitch window (colour channels drifting apart).
    return on
      ? over(base, [
          rect(30, 54, 34, 5, 1, { fill: C.mind, nokey: true, opacity: 0.8 }),
          rect(64, 72, 30, 4, 1, { fill: KAIRO.eye, nokey: true, opacity: 0.8 }),
          rect(36, 86, 26, 3, 1, { fill: C.alert, nokey: true, opacity: 0.6 }),
        ])
      : base;
  }),
  an('kairo_hug', 2, 'Kairo opening its arms for a hug', (t) => {
    const s = ease(pulse(t));
    return over(
      k({
        ...hover(t, 1),
        eyes: 'happy',
        mouth: 'smile',
        blush: true,
        hands: [
          L(20 + 18 * s, 84 - 6 * s, 'open', -40 + 40 * s),
          R(108 - 18 * s, 84 - 6 * s, 'open', 40 - 40 * s),
        ],
      }),
      [heart(64, 22 - 4 * s, 5 + 2 * s, '#E98BB3', true)],
    );
  }),
  an(
    'kairo_orbit',
    2,
    'Kairo’s spark completing a full orbit',
    (t) =>
      k({
        y: sin(t) * 1.5,
        orbit: t,
        eyes: 'side',
        look: [5 * cos(t), 0],
        mouth: 'none',
        thrust: 0.6,
        spark: 1.2,
      }),
    36,
    50,
  ),
];

/** Galaxy arm colours. */
function i3(a: number): string {
  return a === 0 ? C.mind : a === 120 ? KAIRO.eye : C.goldLight;
}

// ── Second set: community reactions and the topics The Next Epoch talks about ──────

const shades = (y: number): El[] => [
  path(
    `M36 ${y} L92 ${y} L90 ${y + 9} Q84 ${y + 15} 74 ${y + 13} L64 ${y + 6} L54 ${y + 13} Q44 ${y + 15} 38 ${y + 9}Z`,
    { fill: '#0E0E10' },
  ),
  path(`M42 ${y + 3} L50 ${y + 3}`, { stroke: '#FFFFFF', w: 2, nokey: true, opacity: 0.6 }),
];

const specs = (): El[] => [
  circle(54, 64, 9, { stroke: C.gold, w: 3 }),
  circle(74, 64, 9, { stroke: C.gold, w: 3 }),
  path('M63 64 L65 64', { stroke: C.gold, w: 3 }),
];

const mic = (x: number, y: number, rot: number): El =>
  g(`translate(${x} ${y}) rotate(${rot})`, [
    rect(-3, 0, 6, 18, 3, { fill: C.graphite }),
    circle(0, -2, 7, { fill: C.silver }),
  ]);

const book = (x: number, y: number, flip: number): El[] => [
  path(`M${x} ${y + 12} L${x - 22} ${y + 8} L${x - 22} ${y - 12} L${x} ${y - 8}Z`, { fill: C.ivory }),
  path(`M${x} ${y + 12} L${x + 22} ${y + 8} L${x + 22} ${y - 12} L${x} ${y - 8}Z`, { fill: C.ivory }),
  ...[-4, 0, 4].map((dy) =>
    path(`M${x - 18} ${y + dy - 2} L${x - 4} ${y + dy}`, { stroke: C.silver, w: 1.6, nokey: true }),
  ),
  path(
    `M${x} ${y - 8} Q${x + 11 * Math.cos(Math.PI * flip)} ${y - 14} ${x + 22 * Math.cos(Math.PI * flip)} ${y - 12}`,
    { stroke: C.silver, w: 2, nokey: true },
  ),
];

const headphones = (bob: number): El[] => [
  path(`M26 ${62 + bob} Q26 ${24 + bob} 64 ${24 + bob} Q102 ${24 + bob} 102 ${62 + bob}`, {
    stroke: C.graphite,
    w: W.mid,
  }),
  rect(18, 54 + bob, 14, 22, 6, { fill: C.mind }),
  rect(96, 54 + bob, 14, 22, 6, { fill: C.mind }),
];

const partyHat = (sway: number): El[] => [
  g(`rotate(${sway} 64 30)`, [
    poly(
      [
        [52, 34],
        [76, 34],
        [64, 4],
      ],
      { fill: C.mind },
    ),
    path('M57 22 L71 22 M60 14 L68 14', { stroke: C.goldLight, w: 2.6, nokey: true }),
    circle(64, 4, 4, { fill: C.goldLight }),
  ]),
];

const moon = (x: number, y: number, r: number): El[] => [
  circle(x, y, r, { fill: '#E9E3CF' }),
  circle(x - r * 0.35, y - r * 0.2, r * 0.22, { fill: '#CFC7AE', nokey: true }),
  circle(x + r * 0.3, y + r * 0.3, r * 0.15, { fill: '#CFC7AE', nokey: true }),
];

const helixDna = (x: number, y: number, t: number): El[] => {
  const els: El[] = [];
  for (let i = 0; i < 7; i++) {
    const yy = y - 21 + i * 7;
    const ph = TAU * (t + i / 7);
    const a = x + 11 * Math.sin(ph);
    const b = x - 11 * Math.sin(ph);
    els.push(path(`M${a} ${yy} L${b} ${yy}`, { stroke: C.silver, w: 2, nokey: true }));
    els.push(circle(a, yy, 3, { fill: C.bio, nokey: true }), circle(b, yy, 3, { fill: C.mind, nokey: true }));
  }
  return [rect(x - 16, y - 26, 32, 52, 10, { fill: '#1B2430', opacity: 0.0, nokey: true }), ...els];
};

const neuralNet = (t: number): El[] => {
  const nodes: Array<[number, number]> = [
    [14, 26],
    [14, 58],
    [114, 26],
    [114, 58],
    [30, 10],
    [98, 10],
  ];
  const els: El[] = [];
  nodes.forEach(([x, y], i) => {
    const on = pulse((t + i / nodes.length) % 1);
    els.push(path(`M${x} ${y} L64 ${36}`, { stroke: mix('#3A4552', KAIRO.eye, on), w: 2.2, nokey: true }));
  });
  nodes.forEach(([x, y], i) =>
    els.push(circle(x, y, 5, { fill: mix(C.silver, C.goldLight, pulse((t + i / nodes.length) % 1)) })),
  );
  return els;
};

const bug = (x: number, y: number, t: number): El[] => [
  ...[-1, 1].flatMap((s) =>
    [0, 1, 2].map((i) =>
      path(`M${x} ${y - 3 + i * 4} l${s * 9} ${-3 + i * 3 + 2 * sin(t, 4) * (i - 1)}`, {
        stroke: C.graphite,
        w: 2,
      }),
    ),
  ),
  ellipse(x, y + 1, 6.5, 8, { fill: C.alert }),
  circle(x, y - 8, 4, { fill: C.graphite }),
];

const progressBar = (p: number, fillOpacity = 1): El[] => [
  rect(30, 104, 68, 12, 6, { fill: C.graphite }),
  ...(p > 0.02 && fillOpacity > 0.02
    ? [rect(33, 107, Math.max(6, 62 * p), 6, 3, { fill: KAIRO.eye, nokey: true, opacity: fillOpacity })]
    : []),
];

const coin = (x: number, y: number, phase: number): El[] => {
  const w = Math.abs(Math.cos(TAU * phase));
  return [
    ellipse(x, y, 7 * Math.max(0.18, w), 7, { fill: C.gold }),
    ellipse(x, y, 3.5 * Math.max(0.15, w), 3.5, { fill: C.goldLight, nokey: true }),
  ];
};

mascotAnimated.push(
  an('kairo_eyes', 1, 'Kairo side-eyeing the conversation', (t) =>
    k({
      ...hover(t, 0.6),
      eyes: 'side',
      look: [t < 0.25 || t >= 0.75 ? 5 : -5, 0],
      mouth: 'flat',
      hands: [L(46, 104), R(82, 104)],
    }),
  ),
  an('kairo_cool', 1, 'Kairo sliding on sunglasses: based', (t) => {
    const d = ease(clamp(1.6 * (0.5 + 0.5 * cos(t))));
    return over(
      k({
        ...hover(t, 1),
        eyes: 'squint',
        mouth: 'smirk',
        hands: [idleL, R(100, 56 + 10 * (1 - d), 'mitten')],
      }),
      shades(30 + 26 * d),
    );
  }),
  an('kairo_mic_drop', 2, 'Kairo dropping the mic', (t) => {
    // Hold, drop it out of frame, then a fresh mic fades into the hand: frame(1) ≡ frame(0).
    const falling = t >= 0.3 && t < 0.75;
    const f = falling ? (t - 0.3) / 0.45 : 0;
    const back = t >= 0.75 ? clamp((t - 0.75) / 0.2) : 1;
    return over(
      k({ ...hover(t, 0.6), eyes: 'squint', mouth: 'smirk', hands: [idleL, R(104, 66, 'open', 20)] }),
      falling
        ? [mic(104, 74 + 70 * f * f, 160 * f)]
        : back > 0.02
          ? [g(`translate(0 0)`, [mic(104, 74, 0)])].map((m) => fadeEl(back, m))
          : [],
    );
  }),
  an('kairo_spin', 2, 'Kairo doing a full happy spin', (t) =>
    // Starts mid-turn, with swoosh arcs, so the still frame reads as a spin rather than the idle pose.
    over(
      k({
        tilt: 90 + 360 * t,
        eyes: 'happy',
        mouth: 'grin',
        orbit: t,
        thrust: 0.7,
        hands: [L(20, 70), R(108, 70)],
      }),
      [
        path('M14 96 A54 54 0 0 1 30 28', { stroke: C.silver, w: 3, nokey: true, opacity: 0.7 }),
        path('M114 32 A54 54 0 0 1 98 100', { stroke: C.silver, w: 3, nokey: true, opacity: 0.7 }),
      ],
    ),
  ),
  an('kairo_jump', 2, 'Kairo jumping for joy with squash and stretch', (t) => {
    const h = Math.max(0, sin(t));
    const squash = t > 0.5 ? 1 - 0.14 * Math.sin(Math.PI * (t - 0.5) * 2) : 1 + 0.08 * h;
    return k({
      y: 6 - 14 * h,
      stretch: squash,
      eyes: 'happy',
      mouth: 'open',
      orbit: t,
      thrust: 0.4 + 0.6 * h,
      hands: [L(20, 64 - 10 * h), R(108, 64 - 10 * h)],
    });
  }),
  an('kairo_shy', 2, 'Kairo blushing and looking away', (t) =>
    k({
      ...hover(t, 0.8),
      tilt: -6 + 2 * sin(t),
      eyes: 'happy',
      look: [-4, 2],
      mouth: 'smile',
      blush: true,
      hands: [L(54, 100, 'mitten'), R(74, 100, 'mitten')],
    }),
  ),
  an('kairo_pat', 2, 'Kairo getting a head pat', (t) => {
    const p = Math.abs(sin(t, 2));
    return over(
      k({
        y: 2 * p,
        stretch: 1 - 0.05 * p,
        eyes: 'happy',
        mouth: 'smile',
        blush: true,
        orbit: t,
        thrust: 0.5,
      }),
      [g(`translate(0 ${-6 + 6 * p})`, patHand(64, 42))],
    );
  }),
  an('kairo_lurk', 3, 'Kairo lurking in from the side', (t) => {
    const s = ease(t < 0.5 ? t * 2 : 2 - t * 2);
    return k({
      x: 60 - 42 * s,
      eyes: 'side',
      look: [-4, 0],
      mouth: 'none',
      orbit: t,
      thrust: 0.3,
      hands: [L(30, 80)],
    }).map((layer) => [clipRect(2, 0, 124, 128, layer)]);
  }),
  an('kairo_money', 2, 'Kairo with dollar eyes, coins spinning around it', (t) =>
    over(
      k({
        ...hover(t, 1),
        eyes: 'money',
        mouth: 'grin',
        hands: [L(22, 70, 'open', -20), R(106, 70, 'open', 20)],
      }),
      coin(18, 30 + 4 * sin(t), t),
      coin(110, 34 - 4 * sin(t), t + 0.25),
    ),
  ),
  an('kairo_reading', 2, 'Kairo reading the paper, turning a page', (t) =>
    over(
      k({ ...hover(t, 0.6), eyes: 'open', look: [0, 4], mouth: 'flat', hands: 'none' }),
      book(64, 102, pulse(t)),
      [circle(40, 108, 8.5, { fill: C.ivory }), circle(88, 108, 8.5, { fill: C.ivory })],
    ),
  ),
  an('kairo_music', 2, 'Kairo vibing with headphones on', (t) => {
    const b = 2 * Math.abs(sin(t, 2));
    return over(
      k({ y: b, tilt: 4 * sin(t), eyes: 'closed', mouth: 'smile', orbit: t, thrust: 0.5 }),
      headphones(b),
      note(112, 92 - 6 * pulse(t), KAIRO.eye),
    );
  }),
  an('kairo_party', 1, 'Kairo in a party hat with confetti', (t) =>
    under(
      confetti(t),
      over(
        k({
          y: -3 * Math.abs(sin(t, 2)),
          eyes: 'happy',
          mouth: 'grin',
          blush: true,
          orbit: t,
          thrust: 0.7,
          spark: 0,
          hands: [L(18, 60), R(110, 60)],
        }),
        partyHat(6 * sin(t)),
      ),
    ),
  ),
  an('kairo_moon', 1, 'Kairo blasting off to the moon', (t) =>
    under(
      [
        ...moon(104, 22, 14 + 2 * pulse(t)),
        ...[0, 1, 2].map((i) =>
          sparkle(14 + i * 22, 14 + ((i * 17) % 30), 3 + 2 * pulse(t + i / 3), C.goldLight, { nokey: true }),
        ),
      ],
      k({
        x: -2,
        tilt: 18,
        y: 4 + 3 * sin(t, 2),
        eyes: 'star',
        mouth: 'grin',
        orbit: t * 2,
        thrust: 1,
        hands: [L(22, 96), R(98, 50, 'point', 40)],
      }),
    ),
  ),
  an('kairo_space', 2, 'Kairo floating weightless among the stars', (t) =>
    under(
      [0, 1, 2, 3, 4, 5].map((i) =>
        sparkle(
          10 + ((i * 41) % 108),
          12 + ((i * 29) % 100),
          2 + 2.5 * pulse(t + i / 6),
          i % 2 ? C.goldLight : KAIRO.eye,
          { nokey: true },
        ),
      ),
      k({
        x: 4 * sin(t),
        y: 4 * cos(t),
        tilt: 10 * sin(t),
        eyes: 'happy',
        mouth: 'o',
        orbit: t,
        thrust: 0,
        hands: [L(18, 60 + 6 * sin(t)), R(110, 72 - 6 * sin(t))],
      }),
    ),
  ),
  an('kairo_dna', 2, 'Kairo holding a turning DNA helix: longevity', (t) =>
    over(k({ ...hover(t, 0.8), eyes: 'star', mouth: 'smile', hands: [idleL] }), helixDna(106, 72, t), [
      circle(102, 98, 8.5, { fill: C.ivory }),
    ]),
  ),
  an('kairo_brain', 2, 'Kairo holding up a glowing brain', (t) =>
    over(
      k({ ...hover(t, 0.8), eyes: 'wide', mouth: 'open', hands: 'none' }),
      [path(brainPath(42, 90, 44, 30), { fill: mix('#E7B8C8', '#F4D4E0', pulse(t)) })],
      [circle(40, 112, 8.5, { fill: C.ivory }), circle(88, 112, 8.5, { fill: C.ivory })],
    ),
  ),
  an('kairo_neural', 2, 'Kairo at the centre of a firing neural network', (t) =>
    under(neuralNet(t), k({ ...hover(t, 0.8), eyes: 'loading', mouth: 'none', orbit: t * 2 })),
  ),
  an('kairo_debug', 2, 'Kairo debugging: a bug scurrying past the magnifier', (t) =>
    over(
      // Eyes track the bug across, then drift back while it is out of sight; the bug fades at both ends.
      k({
        ...hover(t, 0.6),
        eyes: 'open',
        look: [-4 + 8 * (t < 0.85 ? ease(t / 0.85) : 1 - ease((t - 0.85) / 0.15)), 3],
        mouth: 'flat',
        hands: [idleL],
      }),
      bug(24 + 80 * t, 112, t).map((el) => fadeEl(Math.sin(Math.PI * t), el)),
      magnifier(100, 84),
    ),
  ),
  an('kairo_loading', 3, 'Kairo loading: a progress bar filling and resetting', (t) => {
    // Fill, celebrate, fade the full bar away, start again: frame(1) ≡ frame(0).
    const p = clamp(t * 1.25);
    const done = t >= 0.8 && t < 0.95;
    const fadeOut = t >= 0.9 ? 1 - clamp((t - 0.9) / 0.1) : 1;
    return over(
      k({
        y: -2 * sin(t),
        eyes: done ? 'happy' : 'loading',
        mouth: done ? 'smile' : 'none',
        orbit: t,
        thrust: 0.5,
        hands: [L(20, 78), R(108, 78)],
      }),
      progressBar(p, fadeOut),
    );
  }),
  an('kairo_actually', 2, 'Kairo pushing up its glasses: well, actually', (t) =>
    over(
      k({
        ...hover(t, 0.8),
        eyes: 'squint',
        mouth: 'open',
        hands: [idleL, R(98, 44 + 4 * pulse(t), 'point', -10)],
      }),
      specs(),
    ),
  ),
);

/** Fade a whole element (keyline and paint together). */
function fadeEl(opacity: number, el: El): El {
  return {
    render: (pass) =>
      opacity >= 0.99 ? el.render(pass) : `<g opacity="${opacity.toFixed(2)}">${el.render(pass)}</g>`,
  };
}

/** A cartoon hand reaching down from above (for head pats): a palm with four finger pads. */
function patHand(cx: number, cy: number): El[] {
  const skin = '#E8C9A8';
  return [
    path(`M${cx - 15} ${cy - 18} L${cx + 15} ${cy - 18} L${cx + 15} ${cy - 2} L${cx - 15} ${cy - 2}Z`, {
      fill: skin,
    }),
    ...[-11, -4, 3, 10].map((dx) => rect(cx + dx - 3.5, cy - 6, 7, 13, 3.5, { fill: skin })),
    rect(cx - 16, cy - 30, 32, 13, 4, { fill: C.graphite }),
  ];
}
