/**
 * Kairo mascot reference material, generated from the same rig as the emojis and stickers:
 *   assets/mascot/concepts/concept-board.png   six concepts: art, expressions, silhouette, palette, small sizes, scores
 *   assets/mascot/reference/kairo-reference.png front/side/rear views, proportions, palette, expressions, usage
 *   assets/mascot/reference/kairo-expressions.png  every static and animated reaction (first frame)
 *   assets/mascot/reference/kairo-hero.png     1024 px transparent hero render
 *   assets/mascot/source/*.svg                 editable vector sources of the views
 *
 *   npm run build && node dist/scripts/generate-mascot.js
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KAIRO, kairo, kairoBack, kairoSide } from '../src/emojis/art/kairo.js';
import { C, toSvg, type Layer } from '../src/emojis/art/kit.js';
import { mascotAnimated, mascotStatic } from '../src/emojis/catalog/mascot.js';
import { findAssetsDir } from '../src/emojis/generator.js';
import { encodePng, renderSvg } from '../src/emojis/renderer.js';
import { CONCEPTS, total, type Concept } from '../src/mascot/concepts.js';

const root = join(findAssetsDir(), '..', 'mascot');
const fonts = [
  join(root, '..', 'fonts', 'Jost-500-Medium.ttf'),
  join(root, '..', 'fonts', 'Jost-700-Bold.ttf'),
];
for (const d of ['concepts', 'reference', 'source']) mkdirSync(join(root, d), { recursive: true });

const BG = '#1E1F22';
const CARD = '#2B2D31';
const INK = '#F0EEE6';
const MUTED = '#B5BAC1';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A character placed as a nested SVG (its own 128 viewBox). */
const art = (layers: Layer[], x: number, y: number, size: number, filter = '') => {
  const inner = toSvg(layers)
    .replace(/^<svg[^>]*>/, '')
    .replace(/<\/svg>$/, '');
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 128 128"${filter ? ` filter="${filter}"` : ''}>${inner}</svg>`;
};
const text = (
  s: string,
  x: number,
  y: number,
  size: number,
  o: { weight?: number; fill?: string; anchor?: string } = {},
) =>
  `<text x="${x}" y="${y}" font-family="Jost" font-weight="${o.weight ?? 500}" font-size="${size}" fill="${o.fill ?? INK}" text-anchor="${o.anchor ?? 'start'}">${esc(s)}</text>`;
/** Simple word wrap for fixed-width paragraphs. */
const para = (s: string, x: number, y: number, size: number, width: number, fill = MUTED) => {
  const per = Math.floor(width / (size * 0.5));
  const lines: string[] = [];
  let cur = '';
  for (const w of s.split(' ')) {
    if ((cur + ' ' + w).trim().length > per) {
      lines.push(cur.trim());
      cur = w;
    } else cur += ' ' + w;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.map((l, i) => text(l, x, y + i * size * 1.35, size, { fill })).join('');
};
const SILHOUETTE = `<filter id="sil"><feColorMatrix type="matrix" values="0 0 0 0 0.94  0 0 0 0 0.93  0 0 0 0 0.90  0 0 0 1 0"/></filter>`;
const svgDoc = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${SILHOUETTE}</defs><rect width="100%" height="100%" fill="${BG}"/>${body}</svg>`;
const render = (svg: string, w: number) => encodePng(renderSvg(svg, w, { fontFiles: fonts }));

// ── Concept board ──────────────────────────────────────────────────────────────

function conceptCard(c: Concept, x: number, y: number, rank: number): string {
  const w = 760;
  const h = 330;
  const parts = [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="${CARD}"${rank === 1 ? ` stroke="${C.gold}" stroke-width="4"` : ''}/>`,
    text(`${c.name}`, x + 24, y + 44, 30, { weight: 700 }),
    text(c.archetype, x + 24, y + 72, 18, { fill: MUTED }),
    text(`${total(c)}/30${rank === 1 ? ' · selected' : ''}`, x + w - 24, y + 44, 22, {
      weight: 700,
      fill: rank === 1 ? C.goldLight : MUTED,
      anchor: 'end',
    }),
    art(c.draw('neutral'), x + 16, y + 86, 170),
    art(c.draw('happy'), x + 196, y + 110, 120),
    art(c.draw('surprised'), x + 196, y + 210, 110),
    // Silhouette, then small sizes (Discord shows custom emojis at 22–48 px).
    `<rect x="${x + 330}" y="${y + 96}" width="130" height="130" rx="10" fill="#111214"/>`,
    art(c.draw('neutral'), x + 335, y + 101, 120, 'url(#sil)'),
    text('silhouette', x + 395, y + 244, 14, { fill: MUTED, anchor: 'middle' }),
    art(c.draw('neutral'), x + 340, y + 262, 48),
    art(c.draw('neutral'), x + 396, y + 274, 32),
    art(c.draw('neutral'), x + 436, y + 280, 22),
    ...c.palette.map(
      (p, i) =>
        `<rect x="${x + 480}" y="${y + 96 + i * 26}" width="22" height="22" rx="5" fill="${p.hex}" stroke="#0A0A0A" stroke-width="1.5"/>${text(p.name, x + 510, y + 113 + i * 26, 14, { fill: MUTED })}`,
    ),
    para(c.personality, x + 480, y + 96 + c.palette.length * 26 + 22, 14, 260, INK),
    text(
      Object.entries(c.scores)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · '),
      x + w - 24,
      y + 72,
      12,
      { fill: MUTED, anchor: 'end' },
    ),
  ];
  return parts.join('');
}

function conceptBoard(): void {
  const ranked = [...CONCEPTS].sort((a, b) => total(b) - total(a));
  const w = 1600;
  const h = 130 + 3 * 350 + 20;
  const body = [
    text('The Next Epoch — mascot concepts', 40, 62, 40, { weight: 700 }),
    text(
      'Six original characters, drawn with the emoji kit so they are compared on equal terms. Scores: originality, appeal, recognizability, expressiveness, animation, brand fit (1–5 each).',
      40,
      98,
      18,
      { fill: MUTED },
    ),
    ...ranked.map((c, i) => conceptCard(c, 40 + (i % 2) * 780, 130 + Math.floor(i / 2) * 350, i + 1)),
  ].join('');
  writeFileSync(join(root, 'concepts', 'concept-board.png'), render(svgDoc(w, h, body), w));
}

// ── Reference sheet ────────────────────────────────────────────────────────────

const EXPRESSIONS: Array<[string, Parameters<typeof kairo>[0]]> = [
  ['neutral', { eyes: 'open', mouth: 'smile', thrust: 0.6 }],
  ['happy', { eyes: 'happy', mouth: 'grin', blush: true, thrust: 0.6 }],
  ['excited', { eyes: 'star', mouth: 'open', spark: 1.3, thrust: 1 }],
  ['thinking', { eyes: 'up', mouth: 'flat', look: [3, -2] }],
  ['skeptical', { eyes: 'skeptical', mouth: 'smirk' }],
  ['surprised', { eyes: 'wide', mouth: 'o' }],
  ['sad', { eyes: 'sad', mouth: 'frown', spark: 0.45 }],
  ['love', { eyes: 'heart', mouth: 'smile', blush: true }],
  ['wink', { eyes: 'wink', mouth: 'smirk' }],
  ['angry', { eyes: 'angry', mouth: 'frown', screen: '#2A1416', eyeColor: '#FF9A8A' }],
  ['computing', { eyes: 'loading', mouth: 'none' }],
  ['dizzy', { eyes: 'spiral', mouth: 'wavy' }],
];

function referenceSheet(): void {
  const w = 1800;
  const h = 1400;
  const palette: Array<[string, string, string]> = [
    ['Ivory shell', C.ivory, 'body, hands'],
    ['Keyline', C.obsidian, 'every outline'],
    ['Screen', KAIRO.screen, 'face'],
    ['Signal', KAIRO.eye, 'eyes, mouth'],
    ['Orbit gold', KAIRO.ring, 'the ring'],
    ['Spark', KAIRO.spark, 'riding moon, chest node'],
    ['Platinum', C.platinum, 'fins, underside'],
    ['Thrust', KAIRO.thrust, 'hover glow'],
    ['Blush', KAIRO.blush, 'cheeks (optional)'],
  ];
  const guides = [
    'Kairo complements the official Epoch emblem; never replaces it, and never wears or holds the logo as its own.',
    'Always keep the keyline, the orbit ring and the spark: they are the silhouette. Keep the face screen dark.',
    'One clear expression per image. Props stay smaller than Kairo’s head.',
    'Kairo is a companion, not an oracle: no worship poses, divine light or “all-knowing” framing. The ring is an orbit, not a halo.',
    'Minimum size 22 px (emoji). On light backgrounds the keyline does the work; do not add drop shadows.',
    'New poses: compose kairo({ eyes, mouth, hands, … }) in src/emojis/art/kairo.ts. Never redraw by hand.',
  ];
  const body = [
    text('Kairo — character reference', 40, 64, 44, { weight: 700 }),
    text('The Next Epoch’s companion · v1 · generated from src/emojis/art/kairo.ts', 40, 100, 20, {
      fill: MUTED,
    }),
    // Views with a proportion grid (units of the 128 design grid).
    `<rect x="40" y="130" width="1060" height="560" rx="16" fill="${CARD}"/>`,
    ...[0, 1, 2, 3, 4].map(
      (i) =>
        `<line x1="60" x2="1080" y1="${170 + i * 112}" y2="${170 + i * 112}" stroke="#3A3C42" stroke-width="1.5" stroke-dasharray="6 6"/>`,
    ),
    art(kairo({ eyes: 'open', mouth: 'smile', thrust: 0.6 }), 60, 150, 480),
    art(kairoSide(), 560, 220, 300),
    art(kairoBack(), 830, 220, 300),
    text('front', 300, 676, 18, { fill: MUTED, anchor: 'middle' }),
    text('side', 710, 676, 18, { fill: MUTED, anchor: 'middle' }),
    text('rear', 980, 676, 18, { fill: MUTED, anchor: 'middle' }),
    text('shell 70 × 83 units · screen 54 × 38 · hands Ø 19 · ring 88 × 24 at −14°', 560, 590, 16, {
      fill: MUTED,
    }),
    text('about the size of a coffee mug; it hovers, and its hands float free', 560, 614, 16, {
      fill: MUTED,
    }),
    // Palette.
    `<rect x="1120" y="130" width="640" height="560" rx="16" fill="${CARD}"/>`,
    text('Palette', 1144, 172, 26, { weight: 700 }),
    ...palette.map(
      ([n, hex, use], i) =>
        `<rect x="1144" y="${196 + i * 52}" width="40" height="40" rx="8" fill="${hex}" stroke="#0A0A0A" stroke-width="2"/>${text(`${n}  ${hex.toUpperCase()}`, 1200, 216 + i * 52, 18, { weight: 700 })}${text(use, 1200, 236 + i * 52, 14, { fill: MUTED })}`,
    ),
    // Expressions.
    `<rect x="40" y="710" width="1720" height="240" rx="16" fill="${CARD}"/>`,
    text('Expressions', 64, 752, 26, { weight: 700 }),
    ...EXPRESSIONS.map(
      ([n, p], i) =>
        art(kairo(p), 56 + i * 141, 770, 136) +
        text(n, 124 + i * 141, 930, 15, { fill: MUTED, anchor: 'middle' }),
    ),
    // Story and usage.
    `<rect x="40" y="970" width="840" height="410" rx="16" fill="${CARD}"/>`,
    text('Who Kairo is', 64, 1012, 26, { weight: 700 }),
    para(
      'Kairo takes its name from kairos, the Greek word for the opportune moment. It is a small synthetic companion built to keep the community company at the edge of what is possible: it shows up early, asks good questions, reads the source before it gets excited, and celebrates other people’s breakthroughs louder than its own.',
      64,
      1050,
      18,
      790,
      INK,
    ),
    para(
      'Its orbit ring is an epoch turning; the spark riding it is the next idea. When Kairo is thinking the spark slows, when it is delighted the spark flares, and when something is wrong it dims. Curious, upbeat, a little earnest, and never smug.',
      64,
      1200,
      18,
      790,
      MUTED,
    ),
    `<rect x="900" y="970" width="860" height="410" rx="16" fill="${CARD}"/>`,
    text('Usage guidelines', 924, 1012, 26, { weight: 700 }),
    ...guides.map((g, i) => para(`• ${g}`, 924, 1050 + i * 54, 16, 810, INK)),
  ].join('');
  writeFileSync(join(root, 'reference', 'kairo-reference.png'), render(svgDoc(w, h, body), w));
}

function expressionSheet(): void {
  const all = [
    ...mascotStatic.map((d) => ({ name: d.name, layers: d.draw() })),
    ...mascotAnimated.map((d) => ({ name: d.name, layers: d.drawFrame(0) })),
  ];
  const cols = 10;
  const cell = 160;
  const w = 40 + cols * cell;
  const h = 120 + Math.ceil(all.length / cols) * (cell + 24) + 20;
  const body = [
    text(
      `Kairo — every reaction (${mascotStatic.length} static, ${mascotAnimated.length} animated; first frame shown)`,
      24,
      60,
      28,
      { weight: 700 },
    ),
    ...all.map((a, i) => {
      const x = 24 + (i % cols) * cell;
      const y = 90 + Math.floor(i / cols) * (cell + 24);
      return `<rect x="${x}" y="${y}" width="${cell - 10}" height="${cell + 14}" rx="10" fill="${CARD}"/>${art(a.layers, x + 11, y + 6, 128)}${text(`:${a.name}:`, x + (cell - 10) / 2, y + cell + 6, 11, { fill: MUTED, anchor: 'middle' })}`;
    }),
  ].join('');
  writeFileSync(join(root, 'reference', 'kairo-expressions.png'), render(svgDoc(w, h, body), w));
}

function heroAndSources(): void {
  const hero = kairo({
    eyes: 'happy',
    mouth: 'grin',
    blush: true,
    thrust: 0.8,
    orbit: 0.05,
    hands: [
      { x: 18, y: 58, kind: 'open', rot: -20, flip: true },
      { x: 108, y: 70, kind: 'thumb' },
    ],
  });
  writeFileSync(join(root, 'reference', 'kairo-hero.png'), encodePng(renderSvg(toSvg(hero), 1024)));
  writeFileSync(
    join(root, 'source', 'kairo-front.svg'),
    toSvg(kairo({ eyes: 'open', mouth: 'smile', thrust: 0.6 }), 'Kairo — front'),
  );
  writeFileSync(join(root, 'source', 'kairo-side.svg'), toSvg(kairoSide(), 'Kairo — side'));
  writeFileSync(join(root, 'source', 'kairo-rear.svg'), toSvg(kairoBack(), 'Kairo — rear'));
  writeFileSync(join(root, 'source', 'kairo-hero.svg'), toSvg(hero, 'Kairo — hero'));
  for (const c of CONCEPTS)
    writeFileSync(join(root, 'source', `concept-${c.key}.svg`), toSvg(c.draw('neutral'), c.name));
}

conceptBoard();
referenceSheet();
expressionSheet();
heroAndSources();
console.log(`Wrote ${root}`);
