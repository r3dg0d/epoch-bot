/**
 * Animated PNG encoder for stickers.
 *
 * Discord stickers accept APNG up to 512 KiB at 320×320. Full RGBA frames are far too large, so frames
 * share one quantised palette *with alpha* (PNG colour type 3 + tRNS keeps smooth anti-aliased edges,
 * unlike GIF's 1-bit transparency), and every frame after the first is cropped to the rectangle that
 * changed since the previous frame (dispose NONE, blend SOURCE). Output is deterministic.
 */
import { createRequire } from 'node:module';
import { crc32, deflateSync } from 'node:zlib';
import type { Raster } from '../emojis/renderer.js';

const require = createRequire(import.meta.url);
interface GifEnc {
  quantize(
    this: void,
    rgba: Uint8Array,
    maxColors: number,
    opts?: { format?: 'rgba4444' | 'rgb565' },
  ): number[][];
  applyPalette(this: void, rgba: Uint8Array, palette: number[][], format?: 'rgba4444' | 'rgb565'): Uint8Array;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

function indexedRows(idx: Uint8Array, w: number, x0: number, y0: number, cw: number, ch: number): Buffer {
  const out = Buffer.alloc((cw + 1) * ch);
  for (let y = 0; y < ch; y++) {
    out[y * (cw + 1)] = 0; // filter: none (best for palette data)
    const src = (y0 + y) * w + x0;
    for (let x = 0; x < cw; x++) out[y * (cw + 1) + 1 + x] = idx[src + x]!;
  }
  return deflateSync(out, { level: 9 });
}

export interface ApngOptions {
  delayMs: number;
  /** 0 = loop forever. */
  plays?: number;
  maxColors?: number;
}

export function encodeApng(frames: Raster[], o: ApngOptions): Buffer {
  if (!frames.length) throw new Error('no frames');
  const { quantize, applyPalette } = require('gifenc') as GifEnc;
  const { width: w, height: h } = frames[0]!;
  // Zero colour under fully transparent pixels so they map to one palette entry.
  const clean = frames.map((f) => {
    const c = Uint8Array.from(f.rgba);
    for (let i = 0; i < c.length; i += 4) if (c[i + 3]! < 4) c[i] = c[i + 1] = c[i + 2] = c[i + 3] = 0;
    return c;
  });
  // Palette from a subsample of every frame (keeps quantisation fast and stable).
  const step = Math.max(1, Math.floor(clean.length / 12));
  const sample = clean.filter((_, i) => i % step === 0);
  const all = new Uint8Array(sample.reduce((a, f) => a + f.length, 0));
  let off = 0;
  for (const f of sample) {
    all.set(f, off);
    off += f.length;
  }
  const palette = quantize(all, Math.min(256, o.maxColors ?? 256), { format: 'rgba4444' });
  if (!palette.some((c) => c[3] === 0)) palette[palette.length - 1] = [0, 0, 0, 0];
  const idx = clean.map((f) => applyPalette(f, palette, 'rgba4444'));

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 3; // indexed colour
  const plte = Buffer.from(palette.flatMap((c) => [c[0]!, c[1]!, c[2]!]));
  const trns = Buffer.from(palette.map((c) => c[3] ?? 255));
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length, 0);
  actl.writeUInt32BE(o.plays ?? 0, 4);

  const parts: Buffer[] = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('acTL', actl),
    chunk('PLTE', plte),
    chunk('tRNS', trns),
  ];
  let seq = 0;
  const delay = Math.max(1, Math.round(o.delayMs / 10)); // centiseconds
  for (let f = 0; f < idx.length; f++) {
    let [x0, y0, x1, y1] = [0, 0, w - 1, h - 1];
    if (f > 0) {
      const a = idx[f]!;
      const b = idx[f - 1]!;
      x0 = w;
      y0 = h;
      x1 = -1;
      y1 = -1;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if (a[y * w + x] !== b[y * w + x]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
      if (x1 < 0) [x0, y0, x1, y1] = [0, 0, 0, 0]; // identical frame: 1-px update
    }
    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    const fctl = Buffer.alloc(26);
    fctl.writeUInt32BE(seq++, 0);
    fctl.writeUInt32BE(cw, 4);
    fctl.writeUInt32BE(ch, 8);
    fctl.writeUInt32BE(x0, 12);
    fctl.writeUInt32BE(y0, 16);
    fctl.writeUInt16BE(delay, 20);
    fctl.writeUInt16BE(100, 22);
    fctl[24] = 0; // dispose: none
    fctl[25] = 0; // blend: source (region fully replaced)
    parts.push(chunk('fcTL', fctl));
    const data = indexedRows(idx[f]!, w, x0, y0, cw, ch);
    if (f === 0) parts.push(chunk('IDAT', data));
    else {
      const sn = Buffer.alloc(4);
      sn.writeUInt32BE(seq++, 0);
      parts.push(chunk('fdAT', Buffer.concat([sn, data])));
    }
  }
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** Parse APNG structure (validation): frame count, plays, size, colour type. */
export function apngInfo(buf: Buffer): {
  width: number;
  height: number;
  frames: number;
  plays: number;
  colorType: number;
  animated: boolean;
} | null {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let p = 8;
  let info = { width: 0, height: 0, frames: 1, plays: 0, colorType: 0, animated: false };
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    if (type === 'IHDR')
      info = {
        ...info,
        width: buf.readUInt32BE(p + 8),
        height: buf.readUInt32BE(p + 12),
        colorType: buf[p + 17]!,
      };
    if (type === 'acTL')
      info = { ...info, frames: buf.readUInt32BE(p + 8), plays: buf.readUInt32BE(p + 12), animated: true };
    p += 12 + len;
  }
  return info;
}
