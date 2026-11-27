/**
 * Rasterisation and encoding for the emoji pipeline.
 *  - SVG → RGBA via resvg (Rust, deterministic, no system dependencies beyond libc).
 *  - RGBA → PNG with a small built-in encoder (adaptive row filters + zlib level 9), so output bytes
 *    are reproducible and independent of any image library's defaults.
 *  - RGBA frames → GIF via gifenc, with a single global palette (no palette flicker between frames)
 *    and 1-bit transparency matted against obsidian: every icon's outer edge is an obsidian keyline,
 *    so the GIF's hard alpha edge lands on a pixel that is obsidian anyway.
 */
import { createRequire } from 'node:module';
import { crc32, deflateSync } from 'node:zlib';

const require = createRequire(import.meta.url);

interface ResvgRendered {
  width: number;
  height: number;
  pixels: Buffer;
}
interface ResvgCtor {
  new (
    svg: string | Buffer,
    opts?: {
      fitTo?: { mode: 'width'; value: number };
      font?: { loadSystemFonts?: boolean; fontFiles?: string[]; defaultFontFamily?: string };
      shapeRendering?: number;
      background?: string;
    },
  ): { render(): ResvgRendered };
}
interface GifEncoderInstance {
  writeFrame(
    index: Uint8Array,
    w: number,
    h: number,
    opts: {
      palette?: number[][];
      delay?: number;
      transparent?: boolean;
      transparentIndex?: number;
      dispose?: number;
      repeat?: number;
    },
  ): void;
  finish(): void;
  bytes(): Uint8Array;
}
interface GifEnc {
  GIFEncoder(this: void): GifEncoderInstance;
  quantize(
    this: void,
    rgba: Uint8Array,
    maxColors: number,
    opts?: { format?: 'rgb565' | 'rgb444' | 'rgba4444'; oneBitAlpha?: boolean | number },
  ): number[][];
  applyPalette(
    this: void,
    rgba: Uint8Array,
    palette: number[][],
    format?: 'rgb565' | 'rgb444' | 'rgba4444',
  ): Uint8Array;
}

let resvg: ResvgCtor | null = null;
function Resvg(): ResvgCtor {
  resvg ??= (require('@resvg/resvg-js') as { Resvg: ResvgCtor }).Resvg;
  return resvg;
}

export interface Raster {
  width: number;
  height: number;
  /** Straight (non-premultiplied) RGBA. */
  rgba: Uint8Array;
}

export interface RenderOptions {
  /** Font files for SVGs that contain text (contact sheets only; emojis contain no text). */
  fontFiles?: string[];
}

/** Render an SVG document to straight RGBA at `size` pixels wide. */
export function renderSvg(svg: string, size = 128, opts: RenderOptions = {}): Raster {
  const R = Resvg();
  const r = new R(svg, {
    fitTo: { mode: 'width', value: size },
    font: {
      loadSystemFonts: false,
      ...(opts.fontFiles?.length ? { fontFiles: opts.fontFiles } : {}),
    },
  }).render();
  const px = new Uint8Array(r.pixels);
  // resvg/tiny-skia returns premultiplied alpha; PNG and GIF need straight alpha.
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]!;
    if (a === 0 || a === 255) continue;
    px[i] = Math.min(255, Math.round((px[i]! * 255) / a));
    px[i + 1] = Math.min(255, Math.round((px[i + 1]! * 255) / a));
    px[i + 2] = Math.min(255, Math.round((px[i + 2]! * 255) / a));
  }
  return { width: r.width, height: r.height, rgba: px };
}

// ── PNG ───────────────────────────────────────────────────────────────────────

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Encode straight RGBA as an optimised 8-bit RGBA PNG (fully transparent pixels zeroed). */
export function encodePng(r: Raster): Buffer {
  const { width: w, height: h } = r;
  const src = Uint8Array.from(r.rgba);
  // Zero the colour of fully transparent pixels: invisible, and compresses far better.
  for (let i = 0; i < src.length; i += 4) if (src[i + 3] === 0) src[i] = src[i + 1] = src[i + 2] = 0;
  const stride = w * 4;
  const out = Buffer.alloc((stride + 1) * h);
  const cand = Array.from({ length: 5 }, () => Buffer.alloc(stride));
  for (let y = 0; y < h; y++) {
    const row = y * stride;
    const prev = y > 0 ? row - stride : -1;
    let best = 0;
    let bestScore = Infinity;
    for (let f = 0; f < 5; f++) {
      const c = cand[f]!;
      let score = 0;
      for (let x = 0; x < stride; x++) {
        const v = src[row + x]!;
        const a = x >= 4 ? src[row + x - 4]! : 0;
        const b = prev >= 0 ? src[prev + x]! : 0;
        const cc = prev >= 0 && x >= 4 ? src[prev + x - 4]! : 0;
        const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, cc);
        const d = (v - pred) & 0xff;
        c[x] = d;
        score += d < 128 ? d : 256 - d;
      }
      if (score < bestScore) {
        bestScore = score;
        best = f;
      }
    }
    out[y * (stride + 1)] = best;
    cand[best]!.copy(out, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(out, { level: 9, memLevel: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const svgToPng = (svg: string, size = 128, opts: RenderOptions = {}) =>
  encodePng(renderSvg(svg, size, opts));

// ── GIF ───────────────────────────────────────────────────────────────────────

const MATTE = [10, 10, 10]; // obsidian
const ALPHA_CUTOFF = 72;

/** Flatten partial alpha against the obsidian matte; returns RGBA with alpha 0 or 255. */
export function matteFrame(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a < ALPHA_CUTOFF) continue; // stays fully transparent (zeros)
    const t = a / 255;
    out[i] = Math.round(rgba[i]! * t + MATTE[0]! * (1 - t));
    out[i + 1] = Math.round(rgba[i + 1]! * t + MATTE[1]! * (1 - t));
    out[i + 2] = Math.round(rgba[i + 2]! * t + MATTE[2]! * (1 - t));
    out[i + 3] = 255;
  }
  return out;
}

/** Encode frames as a looping GIF with a shared palette and 1-bit transparency. */
export function encodeGif(frames: Raster[], delayMs: number, maxColors = 128): Buffer {
  const { GIFEncoder, quantize, applyPalette } = require('gifenc') as GifEnc;
  if (!frames.length) throw new Error('no frames');
  const { width: w, height: h } = frames[0]!;
  const matted = frames.map((f) => matteFrame(f.rgba));
  // One palette for the whole animation (quantised over every frame).
  const all = new Uint8Array(matted.reduce((a, f) => a + f.length, 0));
  let off = 0;
  for (const f of matted) {
    all.set(f, off);
    off += f.length;
  }
  const palette = quantize(all, maxColors, { format: 'rgba4444', oneBitAlpha: true });
  let transparentIndex = palette.findIndex((c) => c[3] === 0);
  if (transparentIndex < 0) {
    palette.push([0, 0, 0, 0]);
    transparentIndex = palette.length - 1;
  }
  const enc = GIFEncoder();
  matted.forEach((f, i) => {
    const index = applyPalette(f, palette, 'rgba4444');
    enc.writeFrame(index, w, h, {
      ...(i === 0 ? { palette, repeat: 0 } : {}),
      delay: delayMs,
      transparent: true,
      transparentIndex,
      dispose: 2,
    });
  });
  enc.finish();
  return Buffer.from(enc.bytes());
}

// ── Decoding helpers (validation) ───────────────────────────────────────────────

/** Read PNG header facts without a full decoder. */
export function pngInfo(
  buf: Buffer,
): { width: number; height: number; colorType: number; bitDepth: number } | null {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR')
    return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24]!,
    colorType: buf[25]!,
  };
}

/** Read GIF facts: logical size and number of image frames, frame delays (ms). */
export function gifInfo(
  buf: Buffer,
): { width: number; height: number; frames: number; delays: number[] } | null {
  if (buf.length < 13 || !/^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  let p = 13;
  const packed = buf[10]!;
  if (packed & 0x80) p += 3 * (1 << ((packed & 7) + 1));
  let frames = 0;
  const delays: number[] = [];
  let pendingDelay = 0;
  const skipBlocks = () => {
    while (p < buf.length) {
      const len = buf[p++]!;
      if (len === 0) return;
      p += len;
    }
  };
  while (p < buf.length) {
    const b = buf[p++]!;
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[p++]!;
      if (label === 0xf9) pendingDelay = buf.readUInt16LE(p + 2) * 10;
      skipBlocks();
    } else if (b === 0x2c) {
      const ipacked = buf[p + 8]!;
      p += 9;
      if (ipacked & 0x80) p += 3 * (1 << ((ipacked & 7) + 1));
      p += 1; // LZW min code size
      skipBlocks();
      frames++;
      delays.push(pendingDelay);
    } else return null;
  }
  return { width, height, frames, delays };
}
