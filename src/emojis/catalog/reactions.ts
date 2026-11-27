import {
  brainFolds,
  brainPath,
  check,
  doc,
  magnifier,
  numeral,
  palm,
  sparkle,
  starPath,
  synth,
  synthFace,
  synthShell,
  thumb,
  type SynthOpts,
} from '../art/glyphs.js';
import {
  C,
  W,
  circle,
  clipRect,
  dot,
  g,
  line,
  paintOnly,
  path,
  poly,
  rect,
  type El,
  type Layer,
} from '../art/kit.js';
import { galaxy } from './science.js';
import { figure } from './transhumanism.js';
import { st, type StaticDef } from './types.js';

const synthLayers = (o: SynthOpts): Layer[] => [synth(o)];

/** Small flame shape with its base at (cx, base). */
export const flame = (
  cx: number,
  base: number,
  h: number,
  outer: string = C.ember,
  inner: string = C.goldLight,
): El[] => [
  path(
    `M${cx} ${base - h} Q${cx + h * 0.55} ${base - h * 0.45} ${cx + h * 0.36} ${base - h * 0.12} Q${cx + h * 0.24} ${base} ${cx} ${base} Q${cx - h * 0.24} ${base} ${cx - h * 0.36} ${base - h * 0.12} Q${cx - h * 0.55} ${base - h * 0.45} ${cx} ${base - h} Z`,
    { fill: outer },
  ),
  path(
    `M${cx} ${base - h * 0.55} Q${cx + h * 0.26} ${base - h * 0.25} ${cx + h * 0.16} ${base - h * 0.08} Q${cx + h * 0.1} ${base} ${cx} ${base} Q${cx - h * 0.1} ${base} ${cx - h * 0.16} ${base - h * 0.08} Q${cx - h * 0.26} ${base - h * 0.25} ${cx} ${base - h * 0.55} Z`,
    { fill: inner, nokey: true },
  ),
];

/** Tear drop at (x, y). */
const tear = (x: number, y: number, s = 1) =>
  path(`M${x} ${y - 9 * s} Q${x + 7 * s} ${y} ${x} ${y + 5 * s} Q${x - 7 * s} ${y} ${x} ${y - 9 * s} Z`, {
    fill: C.ice,
  });

/** Two-line year mark (e.g. 20 / 30). */
function yearMark(top: string, bottom: string, accent: string): Layer[] {
  const s = 1.25;
  const rowW = 36 * s + 26 * s;
  const x = (128 - rowW) / 2;
  return [
    [
      ...numeral(top, x, 8, s, C.platinum, 8),
      line(
        [
          [22, 64],
          [106, 64],
        ],
        { stroke: C.silver, w: 3 },
      ),
    ],
    numeral(bottom, x, 72, s, accent, 9),
  ];
}

export const reactions: StaticDef[] = [
  st('based', 'reactions', 1, 'Based: a confident Synth behind dark visors', () =>
    synthLayers({ eyes: 'shades', mouth: 'smirk' }),
  ),
  st('big_brain', 'reactions', 1, 'Big brain: an exaggerated, glowing intellect', () => [
    [path(brainPath(4, 12, 120, 100), { fill: C.ivory }), ...brainFolds(4, 12, 120, 100, C.mind, 5)],
    [sparkle(112, 14, 12, C.goldLight), sparkle(14, 18, 8, C.goldLight), sparkle(118, 104, 8, C.goldLight)],
  ]),
  st('galaxy_brain', 'reactions', 2, 'Galaxy brain: a mind containing a miniature galaxy', () => [
    [path(brainPath(4, 12, 120, 100), { fill: C.obsidian, stroke: C.mind, w: W.mid })],
    [
      ...paintOnly(galaxy(64, 60, 30, C.signal)),
      dot(30, 50, 3, C.ivory, { nokey: true }),
      dot(96, 40, 2.5, C.goldLight, { nokey: true }),
      dot(92, 86, 3, C.ivory, { nokey: true }),
      dot(40, 84, 2.5, C.goldLight, { nokey: true }),
    ],
  ]),
  st('accelerate', 'reactions', 1, 'Accelerate: rapidly ascending arrows', () => {
    const chev = (y: number, c: string) =>
      line(
        [
          [22, y + 28],
          [64, y],
          [106, y + 28],
        ],
        { stroke: c, w: 12 },
      );
    return [
      [
        line(
          [
            [34, 116],
            [34, 104],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
        line(
          [
            [64, 122],
            [64, 104],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
        line(
          [
            [94, 116],
            [94, 104],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
      ],
      [chev(68, C.ember)],
      [chev(40, C.gold)],
      [chev(12, C.goldLight)],
    ];
  }),
  st('we_are_so_back', 'reactions', 1, 'We are so back: a triumphant figure in the light', () => {
    const rays: El[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i * 30 * Math.PI) / 180;
      rays.push(
        line(
          [
            [64 + 38 * Math.sin(a), 62 - 38 * Math.cos(a)],
            [64 + 54 * Math.sin(a), 62 - 54 * Math.cos(a)],
          ],
          { stroke: i % 2 ? C.goldLight : C.gold, w: W.thin },
        ),
      );
    }
    return [
      rays,
      figure(64, 12, 110, C.ivory, 'up'),
      [sparkle(20, 22, 9, C.goldLight), sparkle(108, 22, 9, C.goldLight)],
    ];
  }),
  st('its_over', 'reactions', 1, "It's over: a deflated, powered-down Synth", () => [
    [
      ...synthShell({ antenna: 38 }),
      ...synthFace({ eyes: 'flat', mouth: 'frown', eyeColor: C.silver, visor: '#1C1F24' }),
    ],
    [tear(100, 34, 1.1)],
  ]),
  st('let_it_cook', 'reactions', 1, 'Let it cook: a processor running hot', () => {
    const pins: El[] = [];
    for (const x of [36, 52, 68, 84])
      pins.push(
        line(
          [
            [x + 4, 104],
            [x + 4, 120],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
      );
    for (const y of [78, 94]) {
      pins.push(
        line(
          [
            [10, y],
            [22, y],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
      );
      pins.push(
        line(
          [
            [106, y],
            [118, y],
          ],
          { stroke: C.platinum, w: W.thin },
        ),
      );
    }
    return [
      [...pins, rect(20, 66, 88, 42, 8, { fill: C.obsidian, stroke: C.platinum, w: W.mid })],
      [rect(42, 76, 44, 22, 4, { fill: C.ember, nokey: true })],
      [...flame(64, 70, 66), ...flame(34, 70, 36), ...flame(94, 70, 40)],
    ];
  }),
  st('copium', 'reactions', 1, 'Copium: a futuristic respirator, deeply inhaled', () => [
    [
      path('M96 72 Q118 74 116 96 V112', { stroke: C.silver, w: W.line }),
      rect(98, 92, 26, 32, 8, { fill: C.signal }),
      rect(104, 86, 14, 8, 2, { fill: C.platinum }),
    ],
    [
      line(
        [
          [10, 44],
          [30, 52],
        ],
        { stroke: C.graphite, w: W.mid },
      ),
      line(
        [
          [98, 44],
          [80, 52],
        ],
        { stroke: C.graphite, w: W.mid },
      ),
      path('M34 34 H76 Q90 34 92 50 L96 82 Q98 102 78 104 H32 Q12 102 14 82 L18 50 Q20 34 34 34 Z', {
        fill: C.ivory,
      }),
      path('M40 46 H70 Q78 46 80 56 L82 78 Q82 90 72 92 H38 Q28 90 28 78 L30 56 Q32 46 40 46 Z', {
        fill: C.platinum,
        nokey: true,
      }),
      circle(55, 70, 11, { fill: C.graphite, nokey: true }),
      ...[64, 70, 76].map((y) =>
        line(
          [
            [48, y],
            [62, y],
          ],
          { stroke: C.silver, w: 2.5, nokey: true },
        ),
      ),
    ],
  ]),
  st('hopium', 'reactions', 1, 'Hopium: a glowing capsule of optimism', () => [
    [
      g('rotate(-40 64 64)', [
        path('M64 20 H76 Q100 20 100 44 V64 H28 V44 Q28 20 52 20 Z', { fill: C.gold }),
        path('M28 64 H100 V84 Q100 108 76 108 H52 Q28 108 28 84 Z', { fill: C.ivory }),
        path('M40 34 Q44 28 52 28', { stroke: C.goldLight, w: 4, nokey: true }),
      ]),
    ],
    [sparkle(108, 22, 13, C.goldLight), sparkle(20, 104, 10, C.goldLight), sparkle(104, 100, 7, C.ivory)],
  ]),
  st('thinking_si', 'reactions', 2, 'Thinking: a Synth deep in thought', () => [
    synth({ eyes: 'up', mouth: 'wavy' }),
    [
      rect(78, 96, 34, 24, 9, { fill: C.platinum }),
      rect(80, 80, 11, 24, 5.5, { fill: C.platinum }),
      line(
        [
          [92, 104],
          [110, 104],
        ],
        { stroke: C.graphite, w: 3, nokey: true },
      ),
    ],
  ]),
  st('si_laugh', 'reactions', 2, 'A Synth laughing out loud', () => [
    synth({ eyes: 'happy', mouth: 'open' }),
    [tear(12, 50, 0.9), tear(116, 50, 0.9)],
  ]),
  st('si_sad', 'reactions', 2, 'A sad Synth', () => [
    synth({ eyes: 'sad', mouth: 'frown', antenna: 18 }),
    [tear(44, 92, 1)],
  ]),
  st('si_shocked', 'reactions', 2, 'A shocked Synth', () => [
    [
      line(
        [
          [30, 22],
          [22, 10],
        ],
        { stroke: C.goldLight, w: W.thin },
      ),
      line(
        [
          [98, 22],
          [106, 10],
        ],
        { stroke: C.goldLight, w: W.thin },
      ),
      line(
        [
          [16, 36],
          [4, 30],
        ],
        { stroke: C.goldLight, w: W.thin },
      ),
      line(
        [
          [112, 36],
          [124, 30],
        ],
        { stroke: C.goldLight, w: W.thin },
      ),
    ],
    synth({ eyes: 'wide', mouth: 'o' }),
  ]),
  st('si_facepalm', 'reactions', 2, 'A Synth facepalming', () => [
    synth({ eyes: 'closed', mouth: 'frown' }),
    palm(30, 32, 1.05, C.platinum, -18),
  ]),
  st('si_peek', 'reactions', 2, 'A Synth peeking around the corner', () => [
    [
      clipRect(30, 0, 98, 128, [
        g('translate(26 8)', [...synthShell(), ...synthFace({ eyes: 'side', mouth: 'none' })]),
      ]),
    ],
    [
      rect(4, 4, 28, 120, 6, { fill: C.graphite }),
      line(
        [
          [32, 8],
          [32, 120],
        ],
        { stroke: C.silver, w: 3, nokey: true },
      ),
    ],
    [rect(24, 70, 18, 10, 5, { fill: C.platinum }), rect(24, 82, 18, 10, 5, { fill: C.platinum })],
  ]),
  st('si_approve', 'reactions', 1, 'A Synth giving its approval', () => [
    [g('translate(-8 0)', synth({ eyes: 'happy', mouth: 'smile' }))],
    thumb(80, 70, 1.05),
  ]),
  st('si_disapprove', 'reactions', 2, 'A Synth expressing disapproval', () => [
    [g('translate(-8 0)', synth({ eyes: 'angry', mouth: 'frown', eyeColor: C.alert }))],
    thumb(80, 72, 1.05, true),
  ]),
  st('touch_grass', 'reactions', 2, 'Touch grass: a robotic hand meeting the living world', () => {
    const blades: Array<[number, number, number]> = [
      [14, 30, -6],
      [28, 42, 4],
      [42, 26, -4],
      [56, 36, 6],
      [74, 44, -6],
      [90, 30, 4],
      [104, 40, -4],
      [116, 26, 6],
    ];
    return [
      [
        ...blades.map(([x, h, lean]) =>
          poly(
            [
              [x - 6, 122],
              [x + 6, 122],
              [x + lean, 122 - h],
            ],
            { fill: C.bio },
          ),
        ),
      ],
      [
        g('rotate(-28 70 60)', [
          rect(62, 2, 26, 28, 6, { fill: C.silver }),
          rect(56, 24, 38, 34, 11, { fill: C.platinum }),
          rect(60, 52, 10, 40, 5, { fill: C.platinum }),
          line(
            [
              [62, 32],
              [90, 32],
            ],
            { stroke: C.graphite, w: 3, nokey: true },
          ),
          dot(75, 42, 4.5, C.signal, { nokey: true }),
        ]),
      ],
      [sparkle(80, 96, 9, C.goldLight)],
    ];
  }),
  st(
    'trust_the_science',
    'reactions',
    2,
    'Trust the science: a Synth scientist examining the evidence',
    () => [
      [g('translate(-6 -4)', synth({ eyes: 'goggles', mouth: 'smile' }))],
      magnifier(98, 96, 17, { rim: C.gold, lens: C.ice }),
    ],
  ),
  st('source_please', 'reactions', 1, 'Source please: show me the link', () => [
    [...magnifier(56, 54, 42, { rim: C.amber, lens: C.obsidian })],
    [
      g('rotate(-45 56 54)', [
        rect(26, 44, 34, 20, 10, { stroke: C.ivory, w: W.mid, nokey: true }),
        rect(52, 44, 34, 20, 10, { stroke: C.ivory, w: W.mid, nokey: true }),
      ]),
    ],
  ]),
  st('citation_needed', 'reactions', 2, 'Citation needed: a claim without a source', () => [
    doc(12, 6, 78, 104, { lines: 5 }),
    [
      circle(99, 99, 25, { fill: C.amber }),
      path('M91 92 Q91 83 99 83 Q107 83 107 91 Q107 96 99 99 V103', {
        stroke: C.obsidian,
        w: 5,
        nokey: true,
      }),
      dot(99, 112, 3.2, C.obsidian, { nokey: true }),
    ],
  ]),
  st('speculation', 'reactions', 3, 'Speculation: an uncertain thought, still forming', () => [
    [circle(18, 112, 6, { fill: C.platinum }), circle(32, 98, 9, { fill: C.platinum })],
    [
      path(
        'M38 84 Q20 84 20 66 Q20 50 36 48 Q38 26 60 26 Q74 26 80 36 Q90 28 102 34 Q118 42 114 58 Q124 70 112 82 Q102 92 88 86 Q78 94 62 90 Q50 94 38 84 Z',
        { fill: C.ivory },
      ),
      path('M40 58 Q48 50 56 58 T72 58 T88 58 T100 56', { stroke: C.mind, w: 5, nokey: true }),
      path('M48 72 Q56 66 64 72 T80 72 T92 70', { stroke: C.silver, w: 4, nokey: true }),
    ],
  ]),
  st('confirmed', 'reactions', 1, 'Confirmed: a premium geometric seal', () => [
    [path(starPath(64, 64, 60, 52, 12), { fill: C.gold })],
    [
      circle(64, 64, 42, { fill: C.goldLight, nokey: true }),
      check(64, 66, 52, C.obsidian, { nokey: true, w: 11 }),
    ],
  ]),
  st('hype', 'reactions', 1, 'Hype: an excited Synth with stars in its eyes', () => [
    [
      sparkle(14, 26, 11, C.goldLight),
      sparkle(114, 22, 9, C.goldLight),
      sparkle(118, 118, 7, C.goldLight),
      sparkle(10, 116, 7, C.goldLight),
    ],
    synth({ eyes: 'stars', mouth: 'grin' }),
  ]),
  st('2030', 'reactions', 3, 'The year 2030 in futuristic numerals', () => yearMark('20', '30', C.signal)),
  st('2050', 'reactions', 3, 'The year 2050 in futuristic numerals', () => yearMark('20', '50', C.gold)),
  st('2100', 'reactions', 3, 'The year 2100 in futuristic numerals', () => yearMark('21', '00', C.mind)),
];
