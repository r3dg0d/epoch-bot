import { emblem, placeEmblem } from '../art/emblem.js';
import { C, W, circle, g, line, ngon, path } from '../art/kit.js';
import { check, cornerBadge, graph } from '../art/glyphs.js';
import { st, type StaticDef } from './types.js';

/** Emblem placement used by the "emblem + modifier" variants (leaves the bottom-right free). */
const MOD = () => placeEmblem(2, 2, 100, 108);

export const branding: StaticDef[] = [
  st('epoch', 'branding', 1, 'The official Next Epoch emblem: ivory on its obsidian field', () => {
    const p = placeEmblem(30, 14, 68, 98);
    return [
      [circle(64, 64, 60, { fill: C.obsidian, stroke: C.platinum, w: 3.5 })],
      [emblem(p, C.ivory, { nokey: true })],
    ];
  }),
  st('epoch_ivory', 'branding', 1, 'The emblem alone in warm ivory, for use on any background', () => [
    [emblem(placeEmblem(6, 3, 116, 122), C.ivory)],
  ]),
  st('epoch_gold', 'branding', 2, 'The emblem in restrained gold, for distinctions and milestones', () => [
    [emblem(placeEmblem(6, 3, 116, 122), C.gold)],
  ]),
  st('epoch_founder', 'branding', 2, 'The emblem crowned: founders and founding members', () => {
    const p = placeEmblem(14, 18, 106, 106);
    // Crown sits over the upper-left of the ring, tilted like a worn crown.
    const crown = [
      path('M0 30 L-2 6 L11 18 L20 0 L29 18 L42 6 L40 30 Z', { fill: C.gold }),
      path('M2 30 H38', { stroke: C.goldLight, w: 3, nokey: true }),
      circle(20, 22, 3.2, { fill: C.ivory, nokey: true }),
    ];
    return [[emblem(p, C.ivory)], [g('translate(6 4) rotate(-14 20 15)', crown)]];
  }),
  st(
    'epoch_verified',
    'branding',
    1,
    'The emblem with a verification seal: verified members and facts',
    () => [
      [emblem(MOD(), C.ivory)],
      cornerBadge(C.bio, [check(99, 99, 26, C.obsidian, { nokey: true, w: 6.5 })]),
    ],
  ),
  st('epoch_intelligence', 'branding', 2, 'The emblem joined to a neural lattice: EPOCH Intelligence', () => {
    const nodes = ngon(99, 99, 13, 3, 0).concat([[99, 99]]);
    return [
      [emblem(MOD(), C.ivory)],
      cornerBadge(C.obsidian, [
        circle(99, 99, 25, { stroke: C.signal, w: 4, nokey: true }),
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
            r: 4.2,
            w: 2.6,
            hub: 3,
            hubColor: C.ivory,
            nokey: true,
          },
        ),
      ]),
    ];
  }),
  st(
    'epoch_ascension',
    'branding',
    3,
    'The emblem with ascending chevrons rising out of the open ring',
    () => {
      const p = placeEmblem(0, 10, 100, 114);
      const ch = (y: number, c: string) =>
        line(
          [
            [86, y + 12],
            [102, y],
            [118, y + 12],
          ],
          { stroke: c, w: W.line },
        );
      return [[emblem(p, C.ivory)], [ch(48, C.gold), ch(30, C.goldLight), ch(12, C.ivory)]];
    },
  ),
  st('epoch_infinity', 'branding', 3, 'The emblem sealed with an infinity loop: the long future', () => [
    [emblem(MOD(), C.ivory)],
    cornerBadge(C.obsidian, [
      circle(99, 99, 25, { stroke: C.gold, w: 4, nokey: true }),
      path(infinityPath(99, 99, 17, 9), { stroke: C.goldLight, w: 4.5, nokey: true }),
    ]),
  ]),
];

/** Lemniscate centred at (cx, cy) with half-width a and half-height b. */
export function infinityPath(cx: number, cy: number, a: number, b: number): string {
  return (
    `M${cx} ${cy} C${cx + a * 0.35} ${cy - b * 1.3} ${cx + a} ${cy - b * 1.3} ${cx + a} ${cy} ` +
    `C${cx + a} ${cy + b * 1.3} ${cx + a * 0.35} ${cy + b * 1.3} ${cx} ${cy} ` +
    `C${cx - a * 0.35} ${cy - b * 1.3} ${cx - a} ${cy - b * 1.3} ${cx - a} ${cy} ` +
    `C${cx - a} ${cy + b * 1.3} ${cx - a * 0.35} ${cy + b * 1.3} ${cx} ${cy} Z`
  );
}
