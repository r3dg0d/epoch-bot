/**
 * Kairo — The Next Epoch's mascot. A small hovering companion: an ivory bean-shaped shell with a dark
 * face screen, two detached mitten hands, receiver fins, and a tilted gold orbit ring around its head
 * (the Epoch ring) with a spark of intelligence riding above it.
 *
 * Everything here is a parametric rig drawn with the emoji kit, so every expression, pose and
 * animation shares exact proportions. Coordinates are on the kit's 128 grid; `kairo()` returns layers
 * (back ring → body → face → front ring → hands → props) ready for `toSvg`.
 */
import { C, W, circle, ellipse, g, path, poly, rect, smoothClosed, type El, type Layer } from './kit.js';

export const KAIRO = {
  /** Face screen colour: a deep blue-black so the eyes read as light, not paint. */
  screen: '#141A22',
  eye: '#8FE3F2',
  eyeDim: '#4F9DB4',
  blush: '#A38CE0',
  ring: C.gold,
  ringLight: C.goldLight,
  spark: C.goldLight,
  thrust: '#6CB6DA',
} as const;

export type EyeKind =
  | 'open'
  | 'happy'
  | 'closed'
  | 'wide'
  | 'star'
  | 'heart'
  | 'wink'
  | 'angry'
  | 'sad'
  | 'x'
  | 'spiral'
  | 'squint'
  | 'side'
  | 'up'
  | 'loading'
  | 'dot'
  | 'money'
  | 'skeptical';

export type MouthKind =
  'none' | 'smile' | 'grin' | 'open' | 'o' | 'flat' | 'frown' | 'wavy' | 'smirk' | 'cat';

export type HandKind = 'mitten' | 'fist' | 'thumb' | 'thumbDown' | 'point' | 'open' | 'peace';

export interface Hand {
  x: number;
  y: number;
  kind: HandKind;
  /** Degrees; 0 = fingers up. */
  rot?: number;
  /** Mirror for the left hand. */
  flip?: boolean;
}

export interface KairoPose {
  x?: number;
  y?: number;
  /** Whole-body rotation in degrees (around the body centre). */
  tilt?: number;
  scale?: number;
  /** Squash/stretch: >1 taller, <1 wider. */
  stretch?: number;
  eyes: EyeKind;
  mouth?: MouthKind;
  blush?: boolean;
  /** Eye offset on the screen (look direction), in px. */
  look?: [number, number];
  /** Hands in body space (before the body transform); omit for the idle pose. */
  hands?: Hand[] | 'none';
  /** Ring rotation phase 0..1 (moves the glint and the spark round the orbit). */
  orbit?: number;
  /** Ring tilt in degrees (default -10). */
  ringTilt?: number;
  /** Spark above the ring: 0 hides it, 1 normal, >1 brighter/bigger. */
  spark?: number;
  /** Thruster glow under the body, 0..1. */
  thrust?: number;
  /** Screen colour override (e.g. overheating red). */
  screen?: string;
  /** Eye colour override. */
  eyeColor?: string;
  /** Eye openness 0..1 for blinks (multiplies vertical size of open/wide eyes). */
  blink?: number;
}

// Body geometry (body space; centre of the shell is BX, BY).
const BX = 64;
const BY = 70;
const SCREEN = { cx: 64, cy: 66, rx: 27, ry: 19 };
const RING = { cx: 64, cy: 30, rx: 44, ry: 12 };

const bodyPath = smoothClosed(
  [
    [64, 26],
    [88, 34],
    [99, 58],
    [96, 86],
    [82, 104],
    [64, 109],
    [46, 104],
    [32, 86],
    [29, 58],
    [40, 34],
  ],
  0.9,
);

/** An elliptical arc path from angle a to b (degrees, 0 = right, clockwise in screen space). */
function ringArc(a: number, b: number, tilt: number): string {
  const pts: string[] = [];
  const steps = 28;
  const t = (tilt * Math.PI) / 180;
  for (let i = 0; i <= steps; i++) {
    const ang = ((a + ((b - a) * i) / steps) * Math.PI) / 180;
    const ex = RING.rx * Math.cos(ang);
    const ey = RING.ry * Math.sin(ang);
    const x = RING.cx + ex * Math.cos(t) - ey * Math.sin(t);
    const y = RING.cy + ex * Math.sin(t) + ey * Math.cos(t);
    pts.push(`${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return pts.join(' ');
}

function ringPoint(deg: number, tilt: number): [number, number] {
  const ang = (deg * Math.PI) / 180;
  const t = (tilt * Math.PI) / 180;
  const ex = RING.rx * Math.cos(ang);
  const ey = RING.ry * Math.sin(ang);
  return [RING.cx + ex * Math.cos(t) - ey * Math.sin(t), RING.cy + ex * Math.sin(t) + ey * Math.cos(t)];
}

/** A four-point sparkle. */
export function sparkle(cx: number, cy: number, r: number, fill: string, o: { nokey?: boolean } = {}): El {
  const k = r * 0.32;
  const d = `M${cx} ${cy - r} Q${cx + k} ${cy - k} ${cx + r} ${cy} Q${cx + k} ${cy + k} ${cx} ${cy + r} Q${cx - k} ${cy + k} ${cx - r} ${cy} Q${cx - k} ${cy - k} ${cx} ${cy - r}Z`;
  return path(d, { fill, ...(o.nokey ? { nokey: true } : {}) });
}

function heartPath(cx: number, cy: number, s: number): string {
  return `M${cx} ${cy + s * 0.9} C${cx - s * 1.6} ${cy - s * 0.1} ${cx - s * 0.9} ${cy - s * 1.3} ${cx} ${cy - s * 0.45} C${cx + s * 0.9} ${cy - s * 1.3} ${cx + s * 1.6} ${cy - s * 0.1} ${cx} ${cy + s * 0.9}Z`;
}

function eye(kind: EyeKind, x: number, y: number, side: -1 | 1, col: string, blink: number): El[] {
  const o = { nokey: true } as const;
  const s = { stroke: col, w: 4.2, nokey: true } as const;
  switch (kind) {
    case 'open':
      return [rect(x - 4, y - 7 * blink, 8, Math.max(1.6, 14 * blink), 4, { fill: col, ...o })];
    case 'wide':
      return [
        circle(x, y, 7.2 * Math.max(0.25, blink), { fill: col, ...o }),
        circle(x + 2, y - 2.4, 2, { fill: C.ivory, ...o }),
      ];
    case 'dot':
      return [circle(x, y, 3.2, { fill: col, ...o })];
    case 'happy':
      return [path(`M${x - 6} ${y + 3} Q${x} ${y - 7} ${x + 6} ${y + 3}`, s)];
    case 'closed':
      return [path(`M${x - 6} ${y} Q${x} ${y + 4} ${x + 6} ${y}`, s)];
    case 'squint':
      return [path(`M${x - 6} ${y} L${x + 6} ${y}`, s)];
    case 'wink':
      return side === -1
        ? [rect(x - 4, y - 7, 8, 14, 4, { fill: col, ...o })]
        : [path(`M${x - 6} ${y + 2} Q${x} ${y - 6} ${x + 6} ${y + 2}`, s)];
    case 'angry': {
      // Slanted tops, lower toward the nose.
      const inner = side === -1 ? x + 6 : x - 6;
      const outer = side === -1 ? x - 6 : x + 6;
      return [
        poly(
          [
            [outer, y - 6],
            [inner, y - 2],
            [inner, y + 5],
            [outer, y + 5],
          ],
          { fill: col, ...o },
        ),
      ];
    }
    case 'sad':
      return [
        rect(x - 4, y - 4, 8, 11, 4, { fill: col, ...o }),
        path(`M${x - 7} ${y - 8 + (side === -1 ? 3 : 0)} L${x + 7} ${y - 8 + (side === -1 ? 0 : 3)}`, {
          stroke: col,
          w: 2.6,
          nokey: true,
        }),
      ];
    case 'skeptical':
      return side === -1
        ? [
            rect(x - 4, y - 3, 8, 8, 3, { fill: col, ...o }),
            path(`M${x - 7} ${y - 7} L${x + 7} ${y - 6}`, { stroke: col, w: 2.6, nokey: true }),
          ]
        : [
            rect(x - 4, y - 7, 8, 13, 4, { fill: col, ...o }),
            path(`M${x - 7} ${y - 13} L${x + 6} ${y - 10}`, { stroke: col, w: 2.6, nokey: true }),
          ];
    case 'x':
      return [
        path(`M${x - 5} ${y - 5} L${x + 5} ${y + 5} M${x + 5} ${y - 5} L${x - 5} ${y + 5}`, {
          stroke: col,
          w: 3.6,
          nokey: true,
        }),
      ];
    case 'spiral':
      return [
        path(`M${x} ${y} m0 -1.5 a1.5 1.5 0 1 1 -1.5 1.5 a3.5 3.5 0 1 1 3.5 3.5 a5.5 5.5 0 1 1 -5.5 -5.5`, {
          stroke: col,
          w: 2.2,
          nokey: true,
        }),
      ];
    case 'star':
      return [sparkle(x, y, 8.5, C.goldLight, o)];
    case 'heart':
      return [path(heartPath(x, y, 6.4), { fill: '#E98BB3', ...o })];
    case 'side':
      return [rect(x - 1, y - 6, 7, 12, 3.5, { fill: col, ...o })];
    case 'up':
      return [rect(x - 4, y - 9, 8, 11, 4, { fill: col, ...o })];
    case 'loading':
      return [path(`M${x + 5.5} ${y} A5.5 5.5 0 1 1 ${x} ${y - 5.5}`, { stroke: col, w: 2.8, nokey: true })];
    case 'money':
      return [
        path(
          `M${x + 3.5} ${y - 4} Q${x - 5} ${y - 6} ${x - 4} ${y - 1} Q${x} ${y + 1.5} ${x + 4} ${y + 1.5} Q${x + 5} ${y + 6} ${x - 4} ${y + 4.5} M${x} ${y - 7.5} L${x} ${y + 7.5}`,
          {
            stroke: C.goldLight,
            w: 2.4,
            nokey: true,
          },
        ),
      ];
  }
}

function mouth(kind: MouthKind, x: number, y: number, col: string): El[] {
  const s = { stroke: col, w: 3, nokey: true } as const;
  switch (kind) {
    case 'none':
      return [];
    case 'smile':
      return [path(`M${x - 5} ${y - 1} Q${x} ${y + 4} ${x + 5} ${y - 1}`, s)];
    case 'grin':
      return [
        path(
          `M${x - 7} ${y - 2} L${x + 7} ${y - 2} Q${x + 6} ${y + 6} ${x} ${y + 6} Q${x - 6} ${y + 6} ${x - 7} ${y - 2}Z`,
          { fill: col, nokey: true },
        ),
      ];
    case 'open':
      return [ellipse(x, y + 1, 4.5, 4, { fill: col, nokey: true })];
    case 'o':
      return [circle(x, y + 1, 2.6, { stroke: col, w: 2.2, nokey: true })];
    case 'flat':
      return [path(`M${x - 5} ${y} L${x + 5} ${y}`, s)];
    case 'frown':
      return [path(`M${x - 5} ${y + 2} Q${x} ${y - 3} ${x + 5} ${y + 2}`, s)];
    case 'wavy':
      return [path(`M${x - 7} ${y} q1.75 -2.5 3.5 0 t3.5 0 t3.5 0 t3.5 0`, { ...s, w: 2.4 })];
    case 'smirk':
      return [path(`M${x - 5} ${y + 1} Q${x + 2} ${y + 2} ${x + 6} ${y - 3}`, s)];
    case 'cat':
      return [
        path(`M${x - 6} ${y - 1} Q${x - 3} ${y + 3} ${x} ${y - 1} Q${x + 3} ${y + 3} ${x + 6} ${y - 1}`, {
          ...s,
          w: 2.4,
        }),
      ];
  }
}

/** A mitten hand drawn around (0,0), fingers up. */
function handShape(kind: HandKind): El[] {
  const fill = C.ivory;
  switch (kind) {
    case 'mitten':
    case 'fist':
      return [circle(0, 0, kind === 'fist' ? 9 : 9.5, { fill })];
    case 'open':
      return [
        path(
          smoothClosed([
            [-8, 6],
            [-9, -4],
            [-5, -11],
            [2, -12],
            [8, -6],
            [9, 4],
            [2, 9],
          ]),
          { fill },
        ),
        path('M-3 -10 L-3 -2 M2 -11 L2 -3', { stroke: C.silver, w: 1.6, nokey: true }),
      ];
    case 'thumb':
    case 'thumbDown':
      return [
        rect(-8, -14, 9, 15, 4.5, { fill }),
        circle(1, 4, 9, { fill }),
        path('M-1 -1 L7 -1 M-1 4 L8 4', { stroke: C.silver, w: 1.6, nokey: true }),
      ];
    case 'point':
      return [rect(-3, -17, 7, 16, 3.5, { fill }), circle(0, 2, 8.5, { fill })];
    case 'peace':
      return [
        rect(-7, -17, 6.5, 16, 3.2, { fill }),
        rect(0.5, -17, 6.5, 16, 3.2, { fill }),
        circle(0, 2, 8.5, { fill }),
      ];
  }
}

function drawHand(h: Hand): El {
  const rot = (h.rot ?? 0) + (h.kind === 'thumbDown' ? 180 : 0);
  return g(`translate(${h.x} ${h.y}) rotate(${rot}) scale(${h.flip ? -1 : 1} 1)`, handShape(h.kind));
}

export const IDLE_HANDS: Hand[] = [
  { x: 24, y: 84, kind: 'mitten', flip: true },
  { x: 104, y: 84, kind: 'mitten' },
];

/** Full figure: returns kit layers. Body space is 128×128, centred on the shell. */
export function kairo(p: KairoPose): Layer[] {
  const tilt = p.tilt ?? 0;
  const scale = p.scale ?? 1;
  const st = p.stretch ?? 1;
  const tx = p.x ?? 0;
  const ty = p.y ?? 0;
  const xf = `translate(${tx} ${ty}) translate(${BX} ${BY}) rotate(${tilt}) scale(${scale / Math.sqrt(st)} ${scale * Math.sqrt(st)}) translate(${-BX} ${-BY})`;
  const ringTilt = p.ringTilt ?? -14;
  const orbit = p.orbit ?? 0;
  const spark = p.spark ?? 1;
  const screen = p.screen ?? KAIRO.screen;
  const eyeCol = p.eyeColor ?? KAIRO.eye;
  const blink = p.blink ?? 1;
  const [lx, ly] = p.look ?? [0, 0];

  // Ring: back half (behind the head) and front half; a glint travels round with the orbit phase.
  const back = path(ringArc(180, 360, ringTilt), { stroke: KAIRO.ring, w: W.thin, keyScale: 0.8 });
  const front = path(ringArc(0, 180, ringTilt), { stroke: KAIRO.ring, w: W.thin, keyScale: 0.8 });
  // The spark is a small moon riding the orbit: in front of the body on the near half, behind it on
  // the far half. orbit = 0 puts it at the front right.
  const sparkDeg = (orbit * 360 + 28) % 360;
  const sparkFront = sparkDeg < 180;
  const [sx, sy] = ringPoint(sparkDeg, ringTilt);

  const thrust = p.thrust ?? 0;
  const thrustEls: El[] =
    thrust > 0.02
      ? [
          path(`M${64 - 7} 108 Q64 ${114 + 8 * thrust} ${64 + 7} 108Z`, {
            fill: KAIRO.thrust,
            opacity: 0.5 + 0.4 * thrust,
            nokey: true,
          }),
          path(`M${64 - 3.5} 108 Q64 ${111 + 4 * thrust} ${64 + 3.5} 108Z`, { fill: C.ice, nokey: true }),
        ]
      : [];

  const body: El[] = [
    // Receiver fins.
    rect(23, 52, 9, 20, 4.5, { fill: C.platinum }),
    rect(96, 52, 9, 20, 4.5, { fill: C.platinum }),
    path(bodyPath, { fill: C.ivory }),
  ];
  const shell: El[] = [
    // Soft underside shade and a highlight, painted inside the keylined shell.
    path(`M38 92 Q64 112 90 92 Q86 104 64 108 Q42 104 38 92Z`, { fill: C.platinum, nokey: true }),
    path('M44 38 Q52 31 62 30', { stroke: '#FFFFFF', w: 3, nokey: true, opacity: 0.9 }),
    // Chest seam with the small Epoch node.
    circle(64, 96, 3.2, { fill: KAIRO.ringLight, nokey: true }),
  ];
  const face: El[] = [
    ellipse(SCREEN.cx, SCREEN.cy, SCREEN.rx, SCREEN.ry, { fill: screen }),
    path(
      `M${SCREEN.cx - 19} ${SCREEN.cy - 12} Q${SCREEN.cx - 10} ${SCREEN.cy - 18} ${SCREEN.cx} ${SCREEN.cy - 18.5}`,
      {
        stroke: '#FFFFFF',
        w: 1.8,
        opacity: 0.18,
        nokey: true,
      },
    ),
    ...eye(p.eyes, SCREEN.cx - 10 + lx, SCREEN.cy - 2 + ly, -1, eyeCol, blink),
    ...eye(p.eyes, SCREEN.cx + 10 + lx, SCREEN.cy - 2 + ly, 1, eyeCol, blink),
    ...mouth(p.mouth ?? 'none', SCREEN.cx + lx * 0.6, SCREEN.cy + 10 + ly * 0.6, eyeCol),
    ...(p.blush
      ? [
          ellipse(SCREEN.cx - 19, SCREEN.cy + 7, 4, 2.4, { fill: KAIRO.blush, opacity: 0.85, nokey: true }),
          ellipse(SCREEN.cx + 19, SCREEN.cy + 7, 4, 2.4, { fill: KAIRO.blush, opacity: 0.85, nokey: true }),
        ]
      : []),
  ];
  const sparkEls: El[] = spark > 0.02 ? [sparkle(sx, sy, 7 * Math.min(1.6, spark), KAIRO.spark)] : [];

  const hands = p.hands === 'none' ? [] : (p.hands ?? IDLE_HANDS);
  const wrap = (els: El[]) => [g(xf, els)];
  return [
    wrap([back]),
    wrap(sparkFront ? [] : sparkEls),
    wrap([...thrustEls, ...body]),
    wrap([...shell, ...face]),
    wrap([front]),
    wrap(sparkFront ? sparkEls : []),
    wrap(hands.map(drawHand)),
  ];
}

/** Side view (for the reference sheet): the shell in profile, ring seen nearly edge-on. */
export function kairoSide(): Layer[] {
  // Profile facing right: the shell is a little shallower than it is wide, the screen wraps the front.
  const shellSide = smoothClosed(
    [
      [62, 26],
      [82, 34],
      [93, 58],
      [90, 86],
      [76, 104],
      [60, 109],
      [44, 101],
      [36, 80],
      [37, 54],
      [46, 34],
    ],
    0.9,
  );
  return [
    [path('M22 37 L106 25', { stroke: KAIRO.ring, w: W.thin, keyScale: 0.8 })],
    [path(shellSide, { fill: C.ivory }), rect(46, 54, 10, 22, 5, { fill: C.platinum })],
    [
      path('M80 48 Q96 66 86 86 Q78 80 77 66Z', { fill: KAIRO.screen, nokey: true }),
      rect(84, 58, 4, 12, 2, { fill: KAIRO.eye, nokey: true }),
      path('M42 92 Q62 110 84 94 Q76 106 60 108 Q46 104 42 92Z', { fill: C.platinum, nokey: true }),
    ],
    [sparkle(100, 31, 7, KAIRO.spark)],
    [circle(80, 96, 9.5, { fill: C.ivory })],
  ];
}

/** Rear view (for the reference sheet): no screen; a vent and the ring's far side in front. */
export function kairoBack(): Layer[] {
  return [
    [path(ringArc(0, 180, 14), { stroke: KAIRO.ring, w: W.thin, keyScale: 0.8 })],
    [
      rect(23, 52, 9, 20, 4.5, { fill: C.platinum }),
      rect(96, 52, 9, 20, 4.5, { fill: C.platinum }),
      path(bodyPath, { fill: C.ivory }),
    ],
    [
      rect(50, 58, 28, 4, 2, { fill: C.silver, nokey: true }),
      rect(50, 66, 28, 4, 2, { fill: C.silver, nokey: true }),
      rect(50, 74, 28, 4, 2, { fill: C.silver, nokey: true }),
      circle(64, 93, 3.4, { fill: KAIRO.ringLight, nokey: true }),
    ],
    [path(ringArc(180, 360, 14), { stroke: KAIRO.ring, w: W.thin, keyScale: 0.8 })],
    [sparkle(...ringPoint(150, 14), 7, KAIRO.spark)],
    [circle(24, 84, 9.5, { fill: C.ivory }), circle(104, 84, 9.5, { fill: C.ivory })],
  ];
}
