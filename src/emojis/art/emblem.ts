import { C, W, fmt, type El } from './kit.js';

/**
 * The Next Epoch emblem, vectorised from the community's original artwork
 * (EPOCH.png / EPOCH_Insignia.png, 2048×2048) with potrace — not a redrawing.
 * Coordinates are potrace units (0.1 px, y axis flipped), i.e. original px = (x/10, 2048 − y/10).
 */
export const EMBLEM_PATH =
  'M11292 19110 c-1 -25 -7 -108 -12 -185 -5 -77 -16 -250 -25 -385 -8 -135 -22 -335 -30 -445 -8 -110 -36 -477 -61 -815 -81 -1095 -130 -1719 -135 -1724 -3 -3 -43 -1 -90 4 -500 56 -1206 22 -1779 -86 -1520 -285 -2875 -1123 -3914 -2420 -1180 -1473 -1636 -3370 -1241 -5155 390 -1755 1602 -3341 3250 -4250 1146 -632 2466 -884 3735 -713 905 122 1706 403 2482 870 2244 1351 3438 4023 2918 6529 -118 566 -342 1189 -597 1660 -74 136 -235 406 -240 402 -1 -2 22 -53 51 -113 587 -1188 804 -2550 610 -3824 -265 -1739 -1317 -3414 -2747 -4375 l-146 -98 -92 32 c-539 188 -893 669 -993 1348 -34 225 -36 369 -37 2207 -1 1013 -4 1906 -8 1986 l-6 145 -8 -155 c-17 -339 -38 -675 -53 -865 -60 -781 -185 -1104 -648 -1685 l-156 -195 0 -1857 c0 -1760 -1 -1857 -17 -1862 -63 -19 -463 -77 -628 -91 -38 -3 -91 -8 -117 -11 l-48 -6 0 739 c0 724 5 882 35 1173 67 631 239 1172 502 1575 71 109 200 280 233 310 l20 18 0 4303 c0 2367 3 4305 8 4307 10 6 291 -37 444 -67 516 -103 1110 -309 1544 -537 154 -80 136 -62 -35 36 -531 304 -1228 558 -1791 655 -36 6 -89 15 -117 21 l-53 10 -3 1817 c-1 999 -3 1797 -5 1772z m-269 -3680 c2 -3 1 -59 -4 -125 -22 -332 -55 -1009 -79 -1595 -11 -278 -22 -554 -25 -615 -3 -60 -10 -212 -15 -337 -30 -675 -39 -849 -90 -1738 -92 -1578 -149 -2339 -216 -2900 -197 -1648 -788 -2827 -1800 -3592 -412 -311 -928 -574 -1366 -697 l-77 -22 -83 52 c-1326 830 -2344 2103 -2822 3530 -527 1571 -311 3331 596 4847 1070 1789 3095 3035 5168 3181 85 6 173 13 195 15 61 5 613 2 618 -4z';

/** Bounding box of the emblem in original pixels. */
export const EMBLEM_BOX = { x: 386, y: 133, w: 1265, h: 1627 } as const;
/** Ring centre and outer radius in original pixels (for placing companions). */
export const EMBLEM_RING = { cx: 1018, cy: 1128, r: 632 } as const;

export interface EmblemPlacement {
  /** Scale (original px → grid px) and translation. */
  s: number;
  tx: number;
  ty: number;
  /** Map an original-pixel point to the 128 grid. */
  map(x: number, y: number): [number, number];
}

/** Fit the emblem's bounding box into a box on the 128 grid. */
export function placeEmblem(bx: number, by: number, bw: number, bh: number): EmblemPlacement {
  const s = Math.min(bw / EMBLEM_BOX.w, bh / EMBLEM_BOX.h);
  const tx = bx + (bw - EMBLEM_BOX.w * s) / 2 - EMBLEM_BOX.x * s;
  const ty = by + (bh - EMBLEM_BOX.h * s) / 2 - EMBLEM_BOX.y * s;
  return { s, tx, ty, map: (x, y) => [tx + x * s, ty + y * s] };
}

/** The emblem as an icon element. */
export function emblem(
  p: EmblemPlacement,
  color: string = C.ivory,
  opts: { keyScale?: number; nokey?: boolean } = {},
): El {
  const t = `translate(${fmt(p.tx)} ${fmt(p.ty)}) scale(${p.s.toFixed(5)}) translate(0 2048) scale(0.1 -0.1)`;
  const unit = p.s * 0.1;
  const k = (2 * W.key * (opts.keyScale ?? 1)) / unit;
  return {
    render(pass) {
      if (pass === 'key') {
        if (opts.nokey) return '';
        return `<path d="${EMBLEM_PATH}" transform="${t}" fill="${C.obsidian}" stroke="${C.obsidian}" stroke-width="${fmt(k)}" stroke-linejoin="round"/>`;
      }
      return `<path d="${EMBLEM_PATH}" transform="${t}" fill="${color}"/>`;
    },
  };
}
