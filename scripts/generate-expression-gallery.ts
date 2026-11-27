/**
 * Build the local expression gallery: assets/expressions-gallery.html.
 * A single self-contained page (no network, no hosting) that previews every custom emoji, sticker,
 * animated sticker and soundboard sound with search, category filters, audio playback, waveforms,
 * durations, sizes, recommended priorities and — when a database path is given — installation status.
 *
 *   node dist/scripts/generate-expression-gallery.js [--db /var/lib/epoch/epoch.db --guild <id>]
 *
 * Only public asset metadata is embedded; no tokens, IDs of members or other private server data.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { findAssetsDir } from '../src/emojis/generator.js';

const argv = process.argv.slice(2);
const arg = (k: string) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const assets = join(findAssetsDir(), '..');

interface Item {
  type: 'emoji' | 'sticker' | 'animated' | 'sound';
  slug: string;
  name: string;
  description: string;
  category: string;
  priority: number;
  src: string;
  preview?: string;
  bytes: number;
  duration?: number;
  lufs?: number;
  text?: string | null;
  emoji?: string | null;
  installed: boolean;
}

const status = new Map<string, boolean>();
const dbPath = arg('--db');
const guild = arg('--guild');
if (dbPath && guild && existsSync(dbPath)) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  for (const r of db
    .prepare("SELECT name FROM emoji_registry WHERE scope = ? AND status = 'installed'")
    .all(guild) as Array<{ name: string }>)
    status.set(`emoji:${r.name}`, true);
  try {
    for (const r of db
      .prepare("SELECT kind, slug FROM expression_registry WHERE guild_id = ? AND status = 'installed'")
      .all(guild) as Array<{ kind: string; slug: string }>)
      status.set(`${r.kind}:${r.slug}`, true);
  } catch {
    /* pre-migration database */
  }
  db.close();
}

const items: Item[] = [];
const em = JSON.parse(readFileSync(join(assets, 'emojis', 'manifest.json'), 'utf8')) as {
  emojis: Array<{
    name: string;
    description: string;
    category: string;
    animated: boolean;
    assetPath: string;
    bytes: number;
    priority: number;
  }>;
};
for (const e of em.emojis)
  items.push({
    type: 'emoji',
    slug: e.name,
    name: `:${e.name}:`,
    description: e.description,
    category: e.category,
    priority: e.priority,
    src: `emojis/${e.assetPath}`,
    bytes: e.bytes,
    installed: !!status.get(`emoji:${e.name}`),
  });

const sm = JSON.parse(readFileSync(join(assets, 'stickers', 'manifest.json'), 'utf8')) as {
  stickers: Array<{
    slug: string;
    name: string;
    description: string;
    category: string;
    priority: number;
    file: string;
    bytes: number;
    animated: boolean;
    durationMs?: number;
    emoji: string | null;
  }>;
};
for (const s of sm.stickers)
  items.push({
    type: s.animated ? 'animated' : 'sticker',
    slug: s.slug,
    name: s.name,
    description: s.description,
    category: s.category,
    priority: s.priority,
    src: `stickers/${s.file}`,
    bytes: s.bytes,
    ...(s.durationMs ? { duration: s.durationMs / 1000 } : {}),
    emoji: s.emoji,
    installed: !!status.get(`sticker:${s.slug}`),
  });

const am = JSON.parse(readFileSync(join(assets, 'soundboard', 'manifest.json'), 'utf8')) as {
  sounds: Array<{
    slug: string;
    name: string;
    description: string;
    category: string;
    priority: number;
    file: string;
    preview: string;
    bytes: number;
    duration: number;
    lufs: number;
    text: string | null;
    emoji: string | null;
  }>;
};
for (const s of am.sounds)
  items.push({
    type: 'sound',
    slug: s.slug,
    name: s.name,
    description: s.description,
    category: s.category,
    priority: s.priority,
    src: `soundboard/${s.file}`,
    preview: `soundboard/${s.preview}`,
    bytes: s.bytes,
    duration: s.duration,
    lufs: s.lufs,
    text: s.text,
    emoji: s.emoji,
    installed: !!status.get(`sound:${s.slug}`),
  });

const counts = {
  emoji: items.filter((i) => i.type === 'emoji').length,
  sticker: items.filter((i) => i.type === 'sticker').length,
  animated: items.filter((i) => i.type === 'animated').length,
  sound: items.filter((i) => i.type === 'sound').length,
};

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Expression Gallery — The Next Epoch</title>
<style>
@font-face{font-family:Jost;src:url(fonts/Jost-700-Bold.ttf);font-weight:700}
@font-face{font-family:Jost;src:url(fonts/Jost-500-Medium.ttf);font-weight:500}
:root{--bg:#0A0A0A;--panel:#151516;--line:#2a2a2c;--ivory:#F0EEE6;--muted:#a9a69c;--gold:#C9A45C;--signal:#6CB6DA;--ok:#79C495}
:root[data-theme="light"]{--bg:#F0EEE6;--panel:#ffffff;--line:#dcd8cc;--ivory:#0A0A0A;--muted:#5d5a52;--gold:#9a7a36;--signal:#2e7fa6;--ok:#2f8a55}
@media (prefers-color-scheme: light){:root:not([data-theme="dark"]){--bg:#F0EEE6;--panel:#ffffff;--line:#dcd8cc;--ivory:#0A0A0A;--muted:#5d5a52;--gold:#9a7a36;--signal:#2e7fa6;--ok:#2f8a55}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ivory);font:15px/1.45 Jost,system-ui,sans-serif}
header{padding:28px 20px 8px;max-width:1280px;margin:auto}h1{font-size:28px;letter-spacing:.14em;margin:0}h1 span{color:var(--gold)}
.sub{color:var(--muted);margin:4px 0 16px}
.controls{position:sticky;top:0;z-index:2;background:var(--bg);padding:10px 20px;max-width:1280px;margin:auto;display:flex;flex-wrap:wrap;gap:8px;border-bottom:1px solid var(--line)}
input,select,button{font:inherit;background:var(--panel);color:var(--ivory);border:1px solid var(--line);border-radius:999px;padding:7px 14px}
button.on{border-color:var(--gold);color:var(--gold)}input{flex:1 1 220px}
main{max-width:1280px;margin:auto;padding:16px 20px 60px;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:6px;min-width:0}
.thumb{aspect-ratio:1;border-radius:10px;display:grid;place-items:center;background:linear-gradient(90deg,#313338 50%,#F2F3F5 50%)}
.thumb img{width:86%;height:86%;object-fit:contain}.thumb.emoji img{width:46%;height:46%}
.sound .thumb{aspect-ratio:auto;background:#0A0A0A;padding:10px;gap:8px}.sound .thumb img{width:100%;height:56px;object-fit:fill}
.name{font-weight:700;overflow-wrap:anywhere}.desc{color:var(--muted);font-size:13px}
.meta{display:flex;flex-wrap:wrap;gap:6px;font-size:12px;color:var(--muted)}.pill{border:1px solid var(--line);border-radius:999px;padding:1px 8px}
.p1{color:var(--gold);border-color:var(--gold)}.inst{color:var(--ok);border-color:var(--ok)}
.play{border-radius:999px;cursor:pointer;width:100%}
footer{color:var(--muted);text-align:center;padding:30px;font-size:13px}
</style></head><body>
<header><h1>THE NEXT <span>EPOCH</span> — EXPRESSIONS</h1>
<p class="sub">${counts.emoji} custom emojis · ${counts.sticker} stickers · ${counts.animated} animated stickers · ${counts.sound} soundboard sounds${status.size ? ' · installation status from the server registry' : ''}. Sounds are normalised to −18 LUFS; nothing here plays automatically.</p></header>
<div class="controls" role="search">
<input id="q" type="search" placeholder="Search names, descriptions, categories…" aria-label="Search">
<span id="types"></span>
<select id="cat" aria-label="Category"><option value="">All categories</option></select>
<select id="pri" aria-label="Priority"><option value="">All priorities</option><option value="1">P1 · essential</option><option value="2">P2 · standard</option><option value="3">P3 · complete</option></select>
<button id="theme" title="Toggle theme">◐</button>
</div>
<main id="grid"></main>
<footer>Generated by scripts/generate-expression-gallery.ts · original artwork and audio for The Next Epoch · voice: Kokoro-82M, fictional blended voice</footer>
<script>
const ITEMS = ${JSON.stringify(items)};
const TYPES = [['all','All'],['emoji','Emojis'],['sticker','Stickers'],['animated','Animated'],['sound','Sounds']];
let type = 'all';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const kb = (b) => (b / 1024).toFixed(1) + ' KiB';
for (const [v, l] of TYPES) { const b = document.createElement('button'); b.textContent = l; b.dataset.t = v; b.onclick = () => { type = v; render(); }; $('types').appendChild(b); }
for (const c of [...new Set(ITEMS.map((i) => i.category))].sort()) { const o = document.createElement('option'); o.value = c; o.textContent = c; $('cat').appendChild(o); }
let audio = null;
function play(btn, src) {
  if (audio) { audio.pause(); document.querySelectorAll('.play').forEach((b) => (b.textContent = '▶ Play')); if (audio.dataset.src === src) { audio = null; return; } }
  audio = new Audio(src); audio.dataset.src = src; btn.textContent = '■ Stop'; audio.onended = () => { btn.textContent = '▶ Play'; audio = null; }; audio.play();
}
function render() {
  const q = $('q').value.toLowerCase(), cat = $('cat').value, pri = $('pri').value;
  document.querySelectorAll('#types button').forEach((b) => b.classList.toggle('on', b.dataset.t === type));
  const list = ITEMS.filter((i) => (type === 'all' || i.type === type) && (!cat || i.category === cat) && (!pri || String(i.priority) === pri) && (!q || (i.name + ' ' + i.description + ' ' + i.category + ' ' + (i.text || '')).toLowerCase().includes(q)));
  $('grid').innerHTML = list.map((i) => {
    const meta = '<div class="meta"><span class="pill">' + esc(i.type) + '</span><span class="pill ' + (i.priority === 1 ? 'p1' : '') + '">P' + i.priority + '</span><span class="pill">' + kb(i.bytes) + '</span>' + (i.duration ? '<span class="pill">' + i.duration.toFixed(2) + ' s</span>' : '') + (i.lufs ? '<span class="pill">' + i.lufs + ' LUFS</span>' : '') + (i.installed ? '<span class="pill inst">installed</span>' : '') + '</div>';
    if (i.type === 'sound') return '<article class="card sound"><div class="thumb"><img loading="lazy" src="' + esc(i.preview) + '" alt="Waveform of ' + esc(i.name) + '"><button class="play" data-src="' + esc(i.src) + '">▶ Play</button></div><div class="name">' + esc(i.name) + '</div><div class="desc">' + esc(i.description) + '</div>' + meta + '</article>';
    return '<article class="card"><div class="thumb ' + (i.type === 'emoji' ? 'emoji' : '') + '"><img loading="lazy" src="' + esc(i.src) + '" alt="' + esc(i.name) + '"></div><div class="name">' + esc(i.name) + '</div><div class="desc">' + esc(i.description) + '</div>' + meta + '</article>';
  }).join('') || '<p>No matches.</p>';
  document.querySelectorAll('.play').forEach((b) => (b.onclick = () => play(b, b.dataset.src)));
}
for (const id of ['q', 'cat', 'pri']) $(id).addEventListener('input', render);
$('theme').onclick = () => { const r = document.documentElement; r.dataset.theme = r.dataset.theme === 'light' ? 'dark' : 'light'; };
render();
</script></body></html>
`;
const out = join(assets, 'expressions-gallery.html');
writeFileSync(out, html);
console.log(`Wrote ${out} (${items.length} assets)`);
