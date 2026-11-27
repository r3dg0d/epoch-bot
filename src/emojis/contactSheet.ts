/**
 * Contact sheets for reviewing the collection: every emoji at full size on Discord's dark theme,
 * plus the sizes Discord actually displays (48 px jumbo, 22 px inline, 16 px reactions) on both the
 * dark and light themes.
 */
import { encodePng, renderSvg, type Raster } from './renderer.js';

export interface SheetItem {
  name: string;
  png: Buffer;
  note?: string;
}

const DARK = '#313338';
const LIGHT = '#FFFFFF';

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function contactSheetSvg(
  title: string,
  items: SheetItem[],
  columns = 6,
): { svg: string; width: number } {
  const cw = 214;
  const ch = 196;
  const head = 54;
  const rows = Math.ceil(items.length / columns);
  const width = cw * columns + 16;
  const height = head + rows * ch + 12;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="#1E1F22"/>`,
    `<text x="16" y="36" font-family="DejaVu Sans, sans-serif" font-size="22" font-weight="bold" fill="#F0EEE6">${esc(title)}</text>`,
  ];
  items.forEach((it, i) => {
    const x = 8 + (i % columns) * cw;
    const y = head + Math.floor(i / columns) * ch;
    const uri = `data:image/png;base64,${it.png.toString('base64')}`;
    parts.push(
      `<rect x="${x}" y="${y}" width="${cw - 8}" height="${ch - 8}" rx="8" fill="${DARK}"/>`,
      `<image x="${x + 6}" y="${y + 6}" width="128" height="128" xlink:href="${uri}"/>`,
      // Light-theme strip
      `<rect x="${x + 140}" y="${y + 6}" width="60" height="128" rx="6" fill="${LIGHT}"/>`,
      `<image x="${x + 146}" y="${y + 10}" width="48" height="48" xlink:href="${uri}"/>`,
      `<image x="${x + 159}" y="${y + 66}" width="22" height="22" xlink:href="${uri}"/>`,
      `<image x="${x + 162}" y="${y + 100}" width="16" height="16" xlink:href="${uri}"/>`,
      // Dark-theme small sizes under the main tile
      `<image x="${x + 8}" y="${y + 140}" width="22" height="22" xlink:href="${uri}"/>`,
      `<image x="${x + 36}" y="${y + 143}" width="16" height="16" xlink:href="${uri}"/>`,
      `<text x="${x + 60}" y="${y + 156}" font-family="DejaVu Sans Mono, monospace" font-size="13" fill="#DBDEE1">:${esc(it.name)}:</text>`,
    );
    if (it.note)
      parts.push(
        `<text x="${x + 8}" y="${y + 180}" font-family="DejaVu Sans, sans-serif" font-size="11" fill="#E3B04B">${esc(it.note)}</text>`,
      );
  });
  parts.push('</svg>');
  return { svg: parts.join(''), width };
}

export function contactSheetPng(
  title: string,
  items: SheetItem[],
  opts: { columns?: number; fontFiles?: string[] } = {},
): Buffer {
  const { svg, width } = contactSheetSvg(title, items, opts.columns);
  return encodePng(renderSvg(svg, width, { fontFiles: opts.fontFiles ?? [] }));
}

/** One row per animation: 8 evenly spaced frames on Discord's dark theme. */
export function animationStripPng(
  title: string,
  items: Array<{ name: string; frames: Raster[]; bytes: number }>,
  opts: { fontFiles?: string[] } = {},
): Buffer {
  const per = 8;
  const tile = 104;
  const head = 54;
  const rowH = tile + 34;
  const width = 16 + per * (tile + 6) + 10;
  const height = head + items.length * rowH + 10;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="#1E1F22"/>`,
    `<text x="16" y="36" font-family="DejaVu Sans, sans-serif" font-size="22" font-weight="bold" fill="#F0EEE6">${esc(title)}</text>`,
  ];
  items.forEach((it, r) => {
    const y = head + r * rowH;
    parts.push(
      `<text x="16" y="${y + 16}" font-family="DejaVu Sans Mono, monospace" font-size="13" fill="#DBDEE1">:${esc(it.name)}: · ${it.frames.length} frames · ${(it.bytes / 1024).toFixed(1)} KiB</text>`,
    );
    for (let k = 0; k < per; k++) {
      const f = it.frames[Math.floor((k * it.frames.length) / per)]!;
      const uri = `data:image/png;base64,${encodePng(f).toString('base64')}`;
      const x = 16 + k * (tile + 6);
      parts.push(
        `<rect x="${x}" y="${y + 24}" width="${tile}" height="${tile}" rx="6" fill="${DARK}"/>`,
        `<image x="${x + 4}" y="${y + 28}" width="${tile - 8}" height="${tile - 8}" xlink:href="${uri}"/>`,
      );
    }
  });
  parts.push('</svg>');
  return encodePng(renderSvg(parts.join(''), width, { fontFiles: opts.fontFiles ?? [] }));
}
