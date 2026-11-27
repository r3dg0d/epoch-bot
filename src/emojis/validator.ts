/**
 * Asset validation: Discord upload constraints, visual consistency (transparency, padding, size),
 * animation safety (no flashing), and near-duplicate detection.
 */
import { gifInfo, pngInfo, type Raster } from './renderer.js';

/** Discord emoji constraints (docs: "the 128x128 emoji image"; "maximum file size of 256 KiB"). */
export const DISCORD_EMOJI = {
  size: 128,
  maxBytes: 256 * 1024,
  name: /^[A-Za-z0-9_]{2,32}$/,
} as const;

export interface Issue {
  name: string;
  level: 'error' | 'warning';
  message: string;
}

export function validateName(name: string): string | null {
  if (!DISCORD_EMOJI.name.test(name))
    return `"${name}" is not a valid emoji name (2–32 characters: letters, digits, underscores).`;
  return null;
}

export interface RasterStats {
  /** Content bounding box (alpha ≥ 32). */
  bbox: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Fraction of pixels with alpha ≥ 128. */
  coverage: number;
  /** Mean luminance of opaque pixels, 0..1. */
  luminance: number;
  cornersTransparent: boolean;
}

export function rasterStats(r: Raster): RasterStats {
  const { width: w, height: h, rgba } = r;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  let opaque = 0;
  let lum = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = rgba[i + 3]!;
      if (a >= 32) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      if (a >= 128) {
        opaque++;
        lum += (0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!) / 255;
      }
    }
  const corner = (x: number, y: number) => rgba[(y * w + x) * 4 + 3] === 0;
  return {
    bbox: x1 >= 0 ? { x0, y0, x1, y1 } : null,
    coverage: opaque / (w * h),
    luminance: opaque ? lum / opaque : 0,
    cornersTransparent: corner(0, 0) && corner(w - 1, 0) && corner(0, h - 1) && corner(w - 1, h - 1),
  };
}

/** Validate a rendered static emoji (its raster and encoded PNG). */
export function validateStatic(name: string, raster: Raster, png: Buffer): Issue[] {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ name, level: 'error', message });
  const warn = (message: string) => issues.push({ name, level: 'warning', message });
  const nameErr = validateName(name);
  if (nameErr) err(nameErr);
  const info = pngInfo(png);
  if (!info) err('not a PNG');
  else {
    if (info.width !== DISCORD_EMOJI.size || info.height !== DISCORD_EMOJI.size)
      err(`dimensions ${info.width}×${info.height}, expected 128×128`);
    if (info.colorType !== 6 || info.bitDepth !== 8) err('PNG is not 8-bit RGBA (no alpha channel)');
  }
  if (png.length > DISCORD_EMOJI.maxBytes) err(`${png.length} bytes exceeds Discord's 256 KiB limit`);
  checkComposition(raster, warn, err);
  return issues;
}

function checkComposition(raster: Raster, warn: (m: string) => void, err: (m: string) => void) {
  const s = rasterStats(raster);
  if (!s.cornersTransparent) err('background is not transparent (corner pixels are opaque)');
  if (!s.bbox) {
    err('image is empty');
    return;
  }
  const { x0, y0, x1, y1 } = s.bbox;
  if (x0 < 2 || y0 < 2 || x1 > 125 || y1 > 125)
    warn(`artwork breaks the 2 px safe margin (bbox ${x0},${y0}–${x1},${y1})`);
  const span = Math.max(x1 - x0, y1 - y0) + 1;
  if (span < 84) warn(`artwork is small for its canvas (largest dimension ${span}px; others use ~100–120px)`);
  if (s.coverage < 0.06)
    warn(`very little ink (${(s.coverage * 100).toFixed(1)}% coverage) — may vanish at 22px`);
  if (s.coverage > 0.85) warn(`nearly solid (${(s.coverage * 100).toFixed(1)}% coverage)`);
}

export interface AnimationSafety {
  /** Largest mean luminance change between consecutive frames (0..1). */
  maxStep: number;
  /** Count of "flash" transitions (luminance swing > 0.1 of opposite sign) per second. */
  flashesPerSecond: number;
}

/** Luminance of a frame composited on Discord's dark background (#313338). */
function frameLuminance(r: Raster): number {
  const bg = [0x31, 0x33, 0x38];
  let sum = 0;
  const n = r.width * r.height;
  for (let i = 0; i < r.rgba.length; i += 4) {
    const a = r.rgba[i + 3]! / 255;
    const px = [0, 1, 2].map((c) => r.rgba[i + c]! * a + bg[c]! * (1 - a));
    sum += (0.2126 * px[0]! + 0.7152 * px[1]! + 0.0722 * px[2]!) / 255;
  }
  return sum / n;
}

export function animationSafety(frames: Raster[], delayMs: number): AnimationSafety {
  const lum = frames.map(frameLuminance);
  let maxStep = 0;
  const swings: number[] = [];
  for (let i = 0; i < lum.length; i++) {
    const d = lum[(i + 1) % lum.length]! - lum[i]!; // includes the loop seam
    maxStep = Math.max(maxStep, Math.abs(d));
    swings.push(d);
  }
  // A flash is a pair of opposing luminance changes each larger than 10% (WCAG general flash threshold).
  let flashes = 0;
  for (let i = 0; i < swings.length; i++) {
    const a = swings[i]!;
    const b = swings[(i + 1) % swings.length]!;
    if (Math.abs(a) > 0.1 && Math.abs(b) > 0.1 && Math.sign(a) !== Math.sign(b)) flashes++;
  }
  const seconds = (frames.length * delayMs) / 1000;
  return { maxStep, flashesPerSecond: flashes / seconds };
}

/** Validate an animated emoji (its rendered frames and encoded GIF). */
export function validateAnimated(name: string, frames: Raster[], gif: Buffer, delayMs: number): Issue[] {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ name, level: 'error', message });
  const warn = (message: string) => issues.push({ name, level: 'warning', message });
  const nameErr = validateName(name);
  if (nameErr) err(nameErr);
  const info = gifInfo(gif);
  if (!info) err('not a GIF');
  else {
    if (info.width !== 128 || info.height !== 128)
      err(`dimensions ${info.width}×${info.height}, expected 128×128`);
    if (info.frames !== frames.length) err(`GIF has ${info.frames} frames, expected ${frames.length}`);
    if (info.delays.some((d) => d < 20))
      err('frame delay below 20 ms (browsers clamp; animation would misbehave)');
  }
  if (gif.length > DISCORD_EMOJI.maxBytes) err(`${gif.length} bytes exceeds Discord's 256 KiB limit`);
  const safety = animationSafety(frames, delayMs);
  if (safety.flashesPerSecond >= 3)
    err(`flashing: ${safety.flashesPerSecond.toFixed(1)} flashes/s (limit < 3)`);
  if (safety.maxStep > 0.05)
    warn(`abrupt luminance change between frames (${(safety.maxStep * 100).toFixed(1)}%)`);
  if (frames[0]) checkComposition(frames[0], warn, err);
  return issues;
}

// ── Near-duplicate detection ──────────────────────────────────────────────────

/** Compact visual signature: 16×16 grid of (alpha, luminance, chroma) averages. */
export function signature(r: Raster, grid = 16): Float32Array {
  const out = new Float32Array(grid * grid * 4);
  const cell = r.width / grid;
  for (let gy = 0; gy < grid; gy++)
    for (let gx = 0; gx < grid; gx++) {
      let a = 0;
      let l = 0;
      let cr = 0;
      let cb = 0;
      let n = 0;
      for (let y = Math.floor(gy * cell); y < Math.floor((gy + 1) * cell); y++)
        for (let x = Math.floor(gx * cell); x < Math.floor((gx + 1) * cell); x++) {
          const i = (y * r.width + x) * 4;
          const al = r.rgba[i + 3]! / 255;
          const R = (r.rgba[i]! / 255) * al;
          const G = (r.rgba[i + 1]! / 255) * al;
          const B = (r.rgba[i + 2]! / 255) * al;
          a += al;
          l += 0.2126 * R + 0.7152 * G + 0.0722 * B;
          cr += R - G;
          cb += B - G;
          n++;
        }
      const o = (gy * grid + gx) * 4;
      out[o] = a / n;
      out[o + 1] = l / n;
      out[o + 2] = cr / n;
      out[o + 3] = cb / n;
    }
  return out;
}

/**
 * Distance between two signatures: the mean of the most different 10% of grid cells. Family members
 * (the Synth reactions, the EIN status tiles) share most of their silhouette by design and differ in
 * a key region (eyes, glyph); this metric measures that region, so they count as distinct, while a
 * genuinely redundant design (tiny shift or tint) differs only slightly everywhere and is flagged.
 */
export function signatureDistance(a: Float32Array, b: Float32Array): number {
  const cells = a.length / 4;
  const diffs: number[] = [];
  for (let c = 0; c < cells; c++) {
    let d = 0;
    for (let k = 0; k < 4; k++) d += Math.abs(a[c * 4 + k]! - b[c * 4 + k]!);
    diffs.push(d);
  }
  diffs.sort((x, y) => y - x);
  const top = Math.max(1, Math.round(cells * 0.1));
  let s = 0;
  for (let i = 0; i < top; i++) s += diffs[i]!;
  return s / top;
}

/** Below this distance two emojis are considered visually indistinguishable. */
export const DUPLICATE_THRESHOLD = 0.12;

/** Signatures of a raster translated by up to ±2 px (translation-tolerant comparison). */
export function shiftedSignatures(r: Raster, max = 2): Float32Array[] {
  const out: Float32Array[] = [];
  for (let dy = -max; dy <= max; dy++)
    for (let dx = -max; dx <= max; dx++) {
      const s = new Uint8Array(r.rgba.length);
      for (let y = 0; y < r.height; y++) {
        const sy = y - dy;
        if (sy < 0 || sy >= r.height) continue;
        for (let x = 0; x < r.width; x++) {
          const sx = x - dx;
          if (sx < 0 || sx >= r.width) continue;
          const di = (y * r.width + x) * 4;
          const si = (sy * r.width + sx) * 4;
          s[di] = r.rgba[si]!;
          s[di + 1] = r.rgba[si + 1]!;
          s[di + 2] = r.rgba[si + 2]!;
          s[di + 3] = r.rgba[si + 3]!;
        }
      }
      out.push(signature({ width: r.width, height: r.height, rgba: s }));
    }
  return out;
}

/** Smallest distance between `a` and any small translation of the other image. */
export function minShiftDistance(a: Float32Array, bShifts: Float32Array[]): number {
  let best = Infinity;
  for (const b of bShifts) best = Math.min(best, signatureDistance(a, b));
  return best;
}

export function findNearDuplicates(
  items: Array<{ name: string; sig: Float32Array; hash: string; shifts?: Float32Array[] }>,
  threshold = DUPLICATE_THRESHOLD,
): Array<{ a: string; b: string; distance: number; identical: boolean }> {
  const out: Array<{ a: string; b: string; distance: number; identical: boolean }> = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const A = items[i]!;
      const B = items[j]!;
      const identical = A.hash === B.hash;
      const distance = B.shifts ? minShiftDistance(A.sig, B.shifts) : signatureDistance(A.sig, B.sig);
      if (identical || distance < threshold) out.push({ a: A.name, b: B.name, distance, identical });
    }
  return out;
}

/** The closest pairs (for the generation report, even when none cross the threshold). */
export function nearestPairs(items: Array<{ name: string; sig: Float32Array }>, k = 5) {
  const pairs: Array<{ a: string; b: string; distance: number }> = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      pairs.push({
        a: items[i]!.name,
        b: items[j]!.name,
        distance: signatureDistance(items[i]!.sig, items[j]!.sig),
      });
  return pairs.sort((x, y) => x.distance - y.distance).slice(0, k);
}
