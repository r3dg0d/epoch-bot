/**
 * EPOCH icon kit — a tiny vector DSL for the custom emoji collection.
 *
 * Every icon is drawn on a 128×128 grid. Shapes are composed into *layers*; each layer is painted
 * twice: first as an obsidian "keyline" (every shape grown by `W.key` on all sides), then in colour.
 * The keyline is the house style of The Next Epoch emblem (ivory forms edged in obsidian) and is what
 * keeps ivory artwork legible on Discord's light themes as well as its dark ones. Later layers get
 * their own keyline, which cleanly separates badges and overlapping forms.
 */

export const C = {
  ivory: '#F0EEE6',
  obsidian: '#0A0A0A',
  platinum: '#CDD1D6',
  silver: '#9BA2AB',
  graphite: '#4A5058',
  gold: '#C9A45C',
  goldLight: '#E2C98E',
  signal: '#6CB6DA',
  mind: '#A38CE0',
  bio: '#79C495',
  ember: '#E3844C',
  alert: '#DB5F57',
  amber: '#E3B04B',
  ice: '#A9DDEC',
  rust: '#C66A43',
} as const;

/** Stroke weights (px on the 128 grid). */
export const W = { line: 7, mid: 5.5, thin: 4, key: 2.75 } as const;

export type Pass = 'key' | 'paint';

export interface El {
  render(pass: Pass): string;
}

export type Layer = El[];

export interface PaintOpts {
  fill?: string;
  stroke?: string;
  w?: number;
  cap?: 'round' | 'butt' | 'square';
  join?: 'round' | 'miter' | 'bevel';
  dash?: string;
  opacity?: number;
  /** Draw only in the paint pass (details that sit inside an already keylined shape). */
  nokey?: boolean;
  /** Extra keyline width multiplier (default 1). */
  keyScale?: number;
  transform?: string;
  /** Even-odd fill rule (for shapes with holes). */
  evenodd?: boolean;
}

const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, ''));

function attrs(pass: Pass, o: PaintOpts): string | null {
  const a: string[] = [];
  if (pass === 'key') {
    if (o.nokey) return null;
    const k = W.key * (o.keyScale ?? 1);
    const hasStroke = !!o.stroke;
    const width = (hasStroke ? (o.w ?? W.line) : 0) + 2 * k;
    a.push(`fill="${o.fill ? C.obsidian : 'none'}"`);
    a.push(`stroke="${C.obsidian}"`, `stroke-width="${n(width)}"`);
    a.push(`stroke-linecap="${hasStroke ? (o.cap ?? 'round') : 'round'}"`, 'stroke-linejoin="round"');
    if (o.dash && hasStroke) a.push(`stroke-dasharray="${o.dash}"`);
  } else {
    a.push(`fill="${o.fill ?? 'none'}"`);
    if (o.stroke) {
      a.push(`stroke="${o.stroke}"`, `stroke-width="${n(o.w ?? W.line)}"`);
      a.push(`stroke-linecap="${o.cap ?? 'round'}"`, `stroke-linejoin="${o.join ?? 'round'}"`);
      if (o.dash) a.push(`stroke-dasharray="${o.dash}"`);
    }
    if (o.opacity !== undefined) a.push(`opacity="${n(o.opacity)}"`);
  }
  if (o.evenodd) a.push('fill-rule="evenodd"');
  if (o.transform) a.push(`transform="${o.transform}"`);
  return a.join(' ');
}

function shape(tag: string, geom: string, o: PaintOpts): El {
  return {
    render(pass) {
      const a = attrs(pass, o);
      return a === null ? '' : `<${tag} ${geom} ${a}/>`;
    },
  };
}

export const path = (d: string, o: PaintOpts) => shape('path', `d="${d}"`, o);
export const circle = (cx: number, cy: number, r: number, o: PaintOpts) =>
  shape('circle', `cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}"`, o);
export const ellipse = (cx: number, cy: number, rx: number, ry: number, o: PaintOpts) =>
  shape('ellipse', `cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}"`, o);
export const rect = (x: number, y: number, w: number, h: number, r: number, o: PaintOpts) =>
  shape('rect', `x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(r)}"`, o);

/** Stroked polyline through points. */
export const line = (pts: Array<[number, number]>, o: PaintOpts) =>
  path(pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join(' '), o);

/** Closed polygon. */
export const poly = (pts: Array<[number, number]>, o: PaintOpts) =>
  path(pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join(' ') + 'Z', o);

/** A filled dot (common node primitive). */
export const dot = (cx: number, cy: number, r: number, fill: string, o: Omit<PaintOpts, 'fill'> = {}) =>
  circle(cx, cy, r, { ...o, fill });

/** Group children under a transform (applies to both passes). */
export function g(transform: string, children: El[]): El {
  return {
    render(pass) {
      const inner = children.map((c) => c.render(pass)).join('');
      return inner ? `<g transform="${transform}">${inner}</g>` : '';
    },
  };
}

/** Clip children to a rectangle (used for "peeking" compositions). */
let clipSeq = 0;
export function clipRect(x: number, y: number, w: number, h: number, children: El[]): El {
  const id = `c${clipSeq++}`;
  return {
    render(pass) {
      const inner = children.map((c) => c.render(pass)).join('');
      if (!inner) return '';
      return `<clipPath id="${id}${pass}"><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"/></clipPath><g clip-path="url(#${id}${pass})">${inner}</g>`;
    },
  };
}

/** Raw SVG markup for each pass (escape hatch for traced artwork). */
export const raw = (paint: string, key = ''): El => ({ render: (p) => (p === 'key' ? key : paint) });

/** Strip the keyline pass from elements (details drawn on top of an already keylined form). */
export const paintOnly = (els: El[]): El[] =>
  els.map((e) => ({ render: (p: Pass) => (p === 'key' ? '' : e.render(p)) }));

/**
 * Safe area: icons are drawn on the full 128 grid and then scaled uniformly into a 4 px margin, so
 * every emoji has the same padding and no keyline touches the canvas edge.
 */
export const SAFE_SCALE = 0.93;

/** Serialise layers to a standalone SVG document. */
export function toSvg(layers: Layer[], title?: string): string {
  clipSeq = 0;
  const body = layers
    .map((layer) => {
      const key = layer.map((e) => e.render('key')).join('');
      const paint = layer.map((e) => e.render('paint')).join('');
      return (key ? `<g>${key}</g>` : '') + `<g>${paint}</g>`;
    })
    .join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">` +
    (title ? `<title>${title}</title>` : '') +
    `<g transform="translate(64 64) scale(${SAFE_SCALE}) translate(-64 -64)">` +
    body +
    `</g></svg>`
  );
}

// ── Geometry helpers ──────────────────────────────────────────────────────────

export const rad = (deg: number) => (deg * Math.PI) / 180;

/** Point on a circle; angle 0 = up, clockwise (compass convention). */
export function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  return [cx + r * Math.sin(rad(deg)), cy - r * Math.cos(rad(deg))];
}

/** SVG arc path from angle a to b (compass degrees, clockwise). */
export function arc(cx: number, cy: number, r: number, a: number, b: number): string {
  const [x1, y1] = polar(cx, cy, r, a);
  const [x2, y2] = polar(cx, cy, r, b);
  const sweep = (((b - a) % 360) + 360) % 360;
  return `M${n(x1)} ${n(y1)} A${n(r)} ${n(r)} 0 ${sweep > 180 ? 1 : 0} 1 ${n(x2)} ${n(y2)}`;
}

/** Regular polygon points (first vertex at `rot` degrees, compass convention). */
export function ngon(cx: number, cy: number, r: number, sides: number, rot = 0): Array<[number, number]> {
  return Array.from({ length: sides }, (_, i) => polar(cx, cy, r, rot + (360 / sides) * i));
}

/** Rounded polygon path (corner radius `cr`). */
export function roundedPoly(pts: Array<[number, number]>, cr: number): string {
  const L = pts.length;
  let d = '';
  for (let i = 0; i < L; i++) {
    const p0 = pts[(i - 1 + L) % L]!;
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % L]!;
    const v1 = [p0[0] - p1[0], p0[1] - p1[1]];
    const v2 = [p2[0] - p1[0], p2[1] - p1[1]];
    const l1 = Math.hypot(v1[0]!, v1[1]!);
    const l2 = Math.hypot(v2[0]!, v2[1]!);
    const r = Math.min(cr, l1 / 2, l2 / 2);
    const a: [number, number] = [p1[0] + (v1[0]! / l1) * r, p1[1] + (v1[1]! / l1) * r];
    const b: [number, number] = [p1[0] + (v2[0]! / l2) * r, p1[1] + (v2[1]! / l2) * r];
    d += `${i ? 'L' : 'M'}${n(a[0])} ${n(a[1])} Q${n(p1[0])} ${n(p1[1])} ${n(b[0])} ${n(b[1])} `;
  }
  return d + 'Z';
}

/** Smooth closed curve through points (Catmull-Rom → cubic Bézier). */
export function smoothClosed(pts: Array<[number, number]>, tension = 1): string {
  const L = pts.length;
  let d = `M${n(pts[0]![0])} ${n(pts[0]![1])} `;
  for (let i = 0; i < L; i++) {
    const p0 = pts[(i - 1 + L) % L]!;
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % L]!;
    const p3 = pts[(i + 2) % L]!;
    const c1 = [p1[0] + ((p2[0] - p0[0]) / 6) * tension, p1[1] + ((p2[1] - p0[1]) / 6) * tension];
    const c2 = [p2[0] - ((p3[0] - p1[0]) / 6) * tension, p2[1] - ((p3[1] - p1[1]) / 6) * tension];
    d += `C${n(c1[0]!)} ${n(c1[1]!)} ${n(c2[0]!)} ${n(c2[1]!)} ${n(p2[0])} ${n(p2[1])} `;
  }
  return d + 'Z';
}

/** Smooth open curve through points. */
export function smoothOpen(pts: Array<[number, number]>): string {
  let d = `M${n(pts[0]![0])} ${n(pts[0]![1])} `;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${n(c1[0]!)} ${n(c1[1]!)} ${n(c2[0]!)} ${n(c2[1]!)} ${n(p2[0])} ${n(p2[1])} `;
  }
  return d;
}

export const fmt = n;
