/**
 * Render EPOCH's original explore illustrations from code.
 *   npm run build && node dist/scripts/generate-explore-art.js
 * Each scene is hand-written SVG, rendered with resvg and encoded as WebP with ImageMagick (`magick`).
 * The two painted covers (harbor-grid, futurama) are not generated here.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { findAssetsDir } from '../src/emojis/generator.js';

const W = 1200;
const H = 630;

/** Deterministic pseudo-random numbers so re-rendering produces identical art. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

const svg = (body: string, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>${body}</svg>`;

const sky = (id: string, top: string, bottom: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;

function stars(seed: number, count: number, maxY: number) {
  const r = rng(seed);
  return Array.from({ length: count }, () => {
    const x = r() * W;
    const y = r() * maxY;
    const size = 0.6 + r() * 1.6;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${size.toFixed(2)}" fill="#fff" opacity="${(0.35 + r() * 0.6).toFixed(2)}"/>`;
  }).join('');
}

function skyline(seed: number, base: number, color: string, minH: number, maxH: number, windows?: string) {
  const r = rng(seed);
  let x = -20;
  let out = '';
  while (x < W + 20) {
    const w = 40 + r() * 70;
    const h = minH + r() * (maxH - minH);
    out += `<rect x="${x.toFixed(0)}" y="${(base - h).toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" fill="${color}"/>`;
    if (windows)
      for (let wy = base - h + 14; wy < base - 12; wy += 22)
        for (let wx = x + 8; wx < x + w - 10; wx += 16)
          if (r() > 0.55)
            out += `<rect x="${wx.toFixed(0)}" y="${wy.toFixed(0)}" width="7" height="10" fill="${windows}" opacity="0.8"/>`;
    x += w + 4;
  }
  return out;
}

const scenes: Record<string, string> = {
  // Future Fork · The Thirsting City: a reservoir with exposed bathtub rings.
  reservoir: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     <circle cx="930" cy="140" r="70" fill="#ffd98a" opacity="0.9"/>
     <path d="M0 260 L220 200 L420 250 L640 190 L860 240 L1060 200 L1200 230 L1200 630 L0 630Z" fill="#c98a5a"/>
     <path d="M0 300 C200 290 300 330 600 330 C900 330 1000 290 1200 300 L1200 630 L0 630Z" fill="#b27448"/>
     ${[0, 1, 2, 3, 4]
       .map(
         (i) =>
           `<path d="M${120 + i * 40} ${340 + i * 34} C400 ${350 + i * 34} 800 ${350 + i * 34} ${1080 - i * 40} ${340 + i * 34}" stroke="#e8c9a0" stroke-width="5" fill="none" opacity="${0.9 - i * 0.12}"/>`,
       )
       .join('')}
     <path d="M300 520 C450 480 750 480 900 520 C820 580 380 580 300 520Z" fill="url(#w)"/>
     <rect x="80" y="300" width="70" height="250" fill="#8d8d8d"/><rect x="60" y="290" width="110" height="18" fill="#6f6f6f"/>
     <text x="1110" y="380" fill="#fff4e0" font-family="DejaVu Sans" font-size="20" text-anchor="end" opacity="0.9">full</text>
     <text x="960" y="520" fill="#fff4e0" font-family="DejaVu Sans" font-size="20" text-anchor="end" opacity="0.9">today</text>`,
    `${sky('s', '#f6b26b', '#fce5cd')}<linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4fa3c7"/><stop offset="1" stop-color="#1f5f80"/></linearGradient>`,
  ),
  // Future Fork · The Heat Island: a shaded street beside an unshaded one.
  heatisland: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     <circle cx="600" cy="110" r="80" fill="#fff3c4"/>
     ${skyline(7, 470, '#b5543a', 120, 300, '#ffd8a8')}
     <rect x="0" y="470" width="${W}" height="160" fill="#7a3b2e"/>
     <rect x="0" y="540" width="600" height="90" fill="#3e6b3a"/>
     ${[60, 190, 320, 450].map((x) => `<rect x="${x + 24}" y="470" width="12" height="80" fill="#5b3a1f"/><circle cx="${x + 30}" cy="450" r="62" fill="#2f7a3a"/><circle cx="${x + 5}" cy="470" r="40" fill="#3d9147"/>`).join('')}
     ${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M${680 + i * 85} 600 q15 -30 0 -60 q-15 -30 0 -60" stroke="#ffe0b0" stroke-width="4" fill="none" opacity="0.55"/>`).join('')}
     <line x1="600" y1="470" x2="600" y2="630" stroke="#f2e6d0" stroke-width="4" stroke-dasharray="14 12"/>`,
    sky('s', '#ff7b3a', '#ffd27f'),
  ),
  // Future Fork · The Rising Waterfront: wall, marsh and stilt homes against a surge.
  waterfront: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     ${skyline(11, 360, '#45576b', 60, 200, '#ffe9a8')}
     <rect x="0" y="360" width="460" height="40" fill="#5d6b78"/>
     <rect x="440" y="300" width="26" height="140" fill="#9aa5ad"/>
     <path d="M466 390 C560 380 620 400 720 392 L720 440 L466 440Z" fill="#6f8f4e"/>
     ${[500, 540, 580, 620, 660, 700].map((x) => `<path d="M${x} 392 l6 -26 l6 26" stroke="#9bc46a" stroke-width="4" fill="none"/>`).join('')}
     ${[780, 900, 1020].map((x) => `<rect x="${x}" y="300" width="90" height="60" fill="#c9a26b"/><path d="M${x - 8} 300 l53 -40 l53 40Z" fill="#8a5a3c"/><rect x="${x + 10}" y="360" width="8" height="70" fill="#6b4b33"/><rect x="${x + 72}" y="360" width="8" height="70" fill="#6b4b33"/>`).join('')}
     <path d="M0 440 C150 410 300 460 450 430 C600 400 750 450 900 425 C1050 400 1150 440 1200 430 L1200 630 L0 630Z" fill="#2c6e8f"/>
     <path d="M0 480 C200 455 400 500 600 470 C800 445 1000 495 1200 470 L1200 630 L0 630Z" fill="#1d4f69"/>`,
    sky('s', '#4a5d74', '#a8b8c8'),
  ),
  // Future Fork · The Night Sky Agreement: an observatory under streaked stars.
  nightsky: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     ${stars(23, 260, 470)}
     ${[0, 1, 2, 3, 4].map((i) => `<line x1="${80 + i * 160}" y1="${40 + i * 30}" x2="${520 + i * 160}" y2="${220 + i * 40}" stroke="#cfe3ff" stroke-width="2.2" opacity="0.75"/>`).join('')}
     <path d="M0 520 L260 430 L460 480 L700 400 L940 470 L1200 420 L1200 630 L0 630Z" fill="#141a2b"/>
     <rect x="690" y="330" width="120" height="80" fill="#c8ccd6"/>
     <path d="M690 330 A60 60 0 0 1 810 330Z" fill="#e2e5ec"/>
     <rect x="742" y="272" width="16" height="60" fill="#141a2b" transform="rotate(25 750 330)"/>`,
    sky('s', '#05070f', '#1d2a4a'),
  ),
  // Museum · Cities: a two-speed moving platform at a 1900 fair (imagined).
  movingwalk: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     ${skyline(31, 330, '#c9b28f', 80, 200)}
     <path d="M520 330 L560 120 L640 120 L680 330Z" fill="#b89b6f"/>
     <rect x="0" y="330" width="${W}" height="300" fill="#e7d7b8"/>
     <rect x="0" y="390" width="${W}" height="36" fill="#7b5c3e"/>
     <rect x="0" y="426" width="${W}" height="44" fill="#9a7650"/>
     ${Array.from({ length: 24 }, (_, i) => `<rect x="${i * 52}" y="426" width="4" height="44" fill="#6b4f34"/>`).join('')}
     ${Array.from({ length: 13 }, (_, i) => `<rect x="${i * 96 + 30}" y="470" width="14" height="160" fill="#5d4630"/>`).join('')}
     ${[140, 420, 760, 1010].map((x, i) => `<circle cx="${x}" cy="${i % 2 ? 340 : 370}" r="11" fill="#3a2f28"/><rect x="${x - 10}" y="${i % 2 ? 351 : 381}" width="20" height="${i % 2 ? 75 : 45}" fill="#3a2f28"/>`).join('')}
     <path d="M240 455 l60 0 l-12 -8 m12 8 l-12 8" stroke="#fff6e0" stroke-width="4" fill="none"/>
     <path d="M840 455 l90 0 l-12 -8 m12 8 l-12 8" stroke="#fff6e0" stroke-width="4" fill="none"/>`,
    sky('s', '#d9b98a', '#f4e6c8'),
  ),
  // Museum · Home: a push-button kitchen of tomorrow (imagined).
  kitchen: svg(
    `<rect width="${W}" height="${H}" fill="#f6d6d0"/>
     <rect x="0" y="430" width="${W}" height="200" fill="#e9b7ad"/>
     <rect x="120" y="250" width="960" height="200" rx="16" fill="#f8f4ee"/>
     <rect x="120" y="230" width="960" height="30" rx="10" fill="#7fc8c2"/>
     ${[180, 380, 580, 780].map((x) => `<rect x="${x}" y="290" width="160" height="120" rx="10" fill="#e6ede9"/><circle cx="${x + 140}" cy="310" r="8" fill="#ef8a7a"/>`).join('')}
     <rect x="900" y="80" width="140" height="150" rx="12" fill="#f8f4ee"/>
     ${[0, 1, 2, 3, 4, 5].map((i) => `<circle cx="${930 + (i % 3) * 40}" cy="${120 + Math.floor(i / 3) * 50}" r="12" fill="${['#ef8a7a', '#7fc8c2', '#f2c14e'][i % 3]}"/>`).join('')}
     <path d="M160 120 Q300 40 440 120" stroke="#7fc8c2" stroke-width="10" fill="none"/>
     <ellipse cx="300" cy="200" rx="90" ry="24" fill="#f2c14e" opacity="0.6"/>`,
  ),
  // Museum · Communication: a memex desk with twin reading screens (imagined).
  memex: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     <rect x="200" y="360" width="800" height="200" fill="#6b4a30"/>
     <rect x="180" y="340" width="840" height="30" fill="#8a6240"/>
     <rect x="300" y="140" width="260" height="190" rx="10" fill="#1b2430"/>
     <rect x="640" y="140" width="260" height="190" rx="10" fill="#1b2430"/>
     <rect x="316" y="156" width="228" height="158" fill="#e7f2d9"/>
     <rect x="656" y="156" width="228" height="158" fill="#e7f2d9"/>
     ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="332" y="${172 + i * 20}" width="${170 - (i % 3) * 30}" height="8" fill="#7a8f6a"/><rect x="672" y="${172 + i * 20}" width="${180 - (i % 2) * 40}" height="8" fill="#7a8f6a"/>`).join('')}
     <path d="M500 240 C560 200 620 280 690 232" stroke="#d95f3b" stroke-width="5" fill="none"/>
     <circle cx="500" cy="240" r="7" fill="#d95f3b"/><circle cx="690" cy="232" r="7" fill="#d95f3b"/>
     ${[260, 300, 340, 860, 900, 940].map((x) => `<circle cx="${x}" cy="400" r="12" fill="#c9a36a"/>`).join('')}
     <rect x="520" y="380" width="160" height="80" rx="6" fill="#4d3522"/>`,
    sky('s', '#2f3e46', '#52796f'),
  ),
  // Museum · Space: a rotating wheel station above Earth (imagined).
  wheel: svg(
    `<rect width="${W}" height="${H}" fill="#04060d"/>
     ${stars(41, 200, H)}
     <circle cx="600" cy="1100" r="620" fill="#1d4e89"/>
     <circle cx="600" cy="1100" r="620" fill="none" stroke="#7fb3ff" stroke-width="10" opacity="0.5"/>
     <g transform="translate(600 250) rotate(-12)">
       <ellipse rx="300" ry="110" fill="none" stroke="#d8dde6" stroke-width="34"/>
       <ellipse rx="300" ry="110" fill="none" stroke="#9aa4b4" stroke-width="10"/>
       ${[0, 60, 120].map((a) => `<line x1="${(-290 * Math.cos((a * Math.PI) / 180)).toFixed(1)}" y1="${(-106 * Math.sin((a * Math.PI) / 180)).toFixed(1)}" x2="${(290 * Math.cos((a * Math.PI) / 180)).toFixed(1)}" y2="${(106 * Math.sin((a * Math.PI) / 180)).toFixed(1)}" stroke="#b7bfcc" stroke-width="8"/>`).join('')}
       <ellipse rx="44" ry="30" fill="#e8ebf0"/>
     </g>
     <path d="M200 80 A420 160 0 0 1 1000 80" stroke="#ffffff" stroke-width="2" fill="none" opacity="0.25" stroke-dasharray="8 10"/>`,
  ),
  // Museum · Transport: small driverless pods on an elevated guideway (imagined).
  pods: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     ${skyline(53, 470, '#a7b6a1', 80, 220)}
     <rect x="0" y="470" width="${W}" height="160" fill="#8fa287"/>
     <path d="M-20 360 C300 340 600 330 1220 300" stroke="#e8e8e2" stroke-width="26" fill="none"/>
     ${[100, 350, 600, 850, 1100].map((x) => `<rect x="${x}" y="${355 - x * 0.045}" width="18" height="${140 + x * 0.045}" fill="#d0d0c8"/>`).join('')}
     ${[220, 690].map((x) => `<g transform="translate(${x} ${300 - x * 0.04}) rotate(-2)"><rect width="150" height="66" rx="26" fill="#f0a63c"/><rect x="18" y="12" width="114" height="26" rx="10" fill="#2f3b3f"/></g>`).join('')}`,
    sky('s', '#cfe8e0', '#eef6f1'),
  ),
  // Museum · Energy & environment: a geodesic dome over a city (imagined).
  dome: svg(
    `<rect width="${W}" height="${H}" fill="url(#s)"/>
     ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<path d="M${-50 + i * 180} 90 l40 -10 l40 10" stroke="#ffffff" stroke-width="3" fill="none" opacity="0.7"/>`).join('')}
     ${skyline(61, 500, '#5d6f80', 90, 300, '#ffe9b0')}
     <rect x="0" y="500" width="${W}" height="130" fill="#3b4a56"/>
     <path d="M100 500 A500 420 0 0 1 1100 500" fill="#bfe3f5" opacity="0.22"/>
     ${Array.from({ length: 9 }, (_, i) => {
       const a = (Math.PI * (i + 1)) / 10;
       return `<line x1="600" y1="80" x2="${(600 - 500 * Math.cos(a)).toFixed(1)}" y2="${(500 - 420 * Math.sin(a) * 0.05).toFixed(1)}" stroke="#e6f6ff" stroke-width="2" opacity="0.6"/>`;
     }).join('')}
     ${[160, 260, 360].map((r) => `<path d="M${600 - r * 1.25} ${500 - (420 - r) * 0.2} A${r * 1.25} ${r} 0 0 1 ${600 + r * 1.25} ${500 - (420 - r) * 0.2}" stroke="#e6f6ff" stroke-width="2" fill="none" opacity="0.55"/>`).join('')}
     <path d="M100 500 A500 420 0 0 1 1100 500" stroke="#e6f6ff" stroke-width="5" fill="none"/>`,
    sky('s', '#8fb8d8', '#dbeaf4'),
  ),
};

const out = join(findAssetsDir(), '..', 'explore');
const tmp = mkdtempSync(join(tmpdir(), 'epoch-art-'));
try {
  for (const [name, source] of Object.entries(scenes)) {
    const png = new Resvg(source, { font: { loadSystemFonts: true } }).render().asPng();
    const pngPath = join(tmp, `${name}.png`);
    writeFileSync(pngPath, png);
    execFileSync('magick', [
      pngPath,
      '-quality',
      '82',
      '-define',
      'webp:method=6',
      join(out, `${name}.webp`),
    ]);
    console.log(`wrote ${name}.webp`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
