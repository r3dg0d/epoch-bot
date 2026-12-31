/**
 * Build the public forecast explorer (static files, no server).
 *   node dist/scripts/build-forecast-site.js --out <dir> --media <dir> [--tracker <file>]
 * --tracker is the output of `epoch-admin annual export`. Without it every prediction shows as Pending.
 */
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { currentEdition, endOfDay, founderKey, type Prediction } from '../src/annual/data.js';
import { findAssetsDir } from '../src/emojis/generator.js';

const DISCORD = 'https://discord.gg/HMUdxYkcFN';
const opt = (f: string) => {
  const i = process.argv.indexOf(f);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const out = resolve(opt('--out') ?? 'dist-site');
const root = join(findAssetsDir(), '..', '..');
const e = currentEdition();
const src = join(root, 'site', 'forecast');
const data = join(root, 'forecasts', String(e.year));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pc = (p: number) => `${Math.round(p * 1000) / 10}%`;
const dir = join(out, String(e.year));
const write = (path: string, body: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
};

rmSync(dir, { recursive: true, force: true });
mkdirSync(join(out, 'assets'), { recursive: true });
cpSync(join(src, 'assets'), join(out, 'assets'), { recursive: true });
const css = readFileSync(join(src, 'style.css'), 'utf8');
const js = readFileSync(join(src, 'app.js'), 'utf8');
write(join(out, 'assets/style.css'), css);
write(join(out, 'assets/app.js'), js);
const v = createHash('sha256').update(css).update(js).digest('hex').slice(0, 10);

const sources = JSON.parse(readFileSync(join(data, 'sources.json'), 'utf8')) as Record<string, unknown>;
const { byId: _byId, categoryNames: _names, ...edition } = e;
write(join(dir, 'data.json'), JSON.stringify({ ...edition, sources }));
for (const f of ['baseline.json', 'baseline.sha256']) cpSync(join(data, f), join(dir, f));
const tracker = opt('--tracker');
const state = tracker
  ? (JSON.parse(readFileSync(tracker, 'utf8')) as {
      year: number;
      baselineSha256: string;
      predictions: object;
    })
  : { year: e.year, baselineSha256: e.baselineSha256, predictions: {} };
if (state.year !== e.year || state.baselineSha256 !== e.baselineSha256)
  throw new Error('That tracker export belongs to a different edition.');
write(join(dir, 'tracker.json'), JSON.stringify(state));
const media = opt('--media');
if (media) cpSync(resolve(media), join(dir, 'media'), { recursive: true });

const mean = (xs: Prediction[]) => xs.reduce((a, p) => a + p.probability, 0) / xs.length;
const founders = [...e.founders]
  .sort((a, b) => a.count - b.count)
  .map((f) => {
    const own = e.predictions.filter((p) => founderKey(p) === f.key);
    const top = own.reduce((a, b) => (b.probability > a.probability ? b : a));
    const low = own.reduce((a, b) => (b.probability < a.probability ? b : a));
    const a = (p: Prediction) => `<a href="/${e.year}/${p.id}/">${esc(p.title)}</a> (${pc(p.probability)})`;
    return `<div class="founder ${f.key}"><h3>${esc(f.name)}</h3><div class="big">${f.count}</div><p>${esc(f.focus)}. Average probability ${pc(mean(own))}.</p><p>Most confident: ${a(top)}. Least likely: ${a(low)}.</p>${f.premise ? `<p class="note">${esc(f.premise)}</p>` : ''}</div>`;
  })
  .join('');
const comparisons = e.comparisons
  .map(
    (c) =>
      `<div><h3>${esc(c.theme)}<small>${c.kind === 'agree' ? 'They lean the same way' : 'They see it differently'}</small></h3><div><div class="track">${c.ids
        .map((id) => {
          const p = e.byId.get(id)!;
          // Labels of close neighbours lean apart so they stay readable on a phone.
          const near = c.ids
            .map((x) => e.byId.get(x)!)
            .find((q) => q !== p && Math.abs(q.probability - p.probability) < 0.12);
          const lean = near ? (p.probability < near.probability ? ' lo' : ' hi') : '';
          return `<a class="${founderKey(p)}${lean}" style="left:${p.probability * 100}%" data-l="${pc(p.probability)}" href="/${e.year}/${id}/" data-tip="<b>${esc(esc(p.title))}</b><span>${esc(p.author)}</span>" aria-label="${esc(p.author)}, ${pc(p.probability)}: ${esc(p.title)}"></a>`;
        })
        .join('')}</div><p>${esc(c.note)}</p></div></div>`,
  )
  .join('');
const vars: Record<string, string> = {
  year: String(e.year),
  prev: String(e.year - 1),
  total: String(e.predictions.length),
  site: e.site,
  v,
  end: String(endOfDay(`${e.year}-12-31`, e.timezone)),
  sha: e.baselineSha256,
  discord: DISCORD,
  founders,
  comparisons,
  categoryOptions: e.categories.map((c) => `<option value="${c.key}">${esc(c.name)}</option>`).join(''),
  founderOptions: e.founders.map((f) => `<option value="${f.key}">${esc(f.name)}</option>`).join(''),
  links: e.predictions
    .map((p) => `<li><a href="/${e.year}/${p.id}/">${p.id}: ${esc(p.title)}</a></li>`)
    .join(''),
};
write(
  join(dir, 'index.html'),
  readFileSync(join(src, 'index.html'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    const x = vars[k];
    if (x === undefined) throw new Error(`Unknown placeholder ${k}`);
    return x;
  }),
);

const shell = (title: string, description: string, path: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(description)}"><link rel="canonical" href="${e.site}${path}"><meta property="og:type" content="article"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${e.site}${path}"><meta property="og:image" content="${e.site}/${e.year}/media/card.jpg"><meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#05070b"><link rel="icon" href="/assets/logo.png"><link rel="stylesheet" href="/assets/style.css?v=${v}"><script type="module" src="/assets/app.js?v=${v}"></script></head><body data-year="${e.year}"><nav aria-label="Main"><a class="brand" href="/${e.year}/"><img src="/assets/logo.png" alt="" width="32" height="32">The Next Epoch</a><a href="/${e.year}/#explore">All ${e.predictions.length}</a><a href="${DISCORD}">Discord</a></nav>${body}<footer><span>The Next Epoch · ${e.title}. A personal forecast, not an established fact.</span><span>Original record: SHA-256 <code>${e.baselineSha256}</code></span></footer></body></html>`;
e.predictions.forEach((p, i) => {
  const at = (k: number) => e.predictions[(i + k + e.predictions.length) % e.predictions.length]!;
  const path = `/${e.year}/${p.id}/`;
  write(
    join(dir, p.id, 'index.html'),
    shell(
      `${pc(p.probability)}: ${p.title} · ${e.title}`,
      `${p.author} gives this a ${pc(p.probability)} chance. ${p.explanation}`,
      path,
      `<main><section class="page ${founderKey(p)}" data-page="${p.id}"><p class="note"><a href="/${e.year}/?category=${p.category}#explore">${esc(e.categoryNames.get(p.category)!)}</a> · ${p.id}</p><h1>${esc(p.title)}</h1><div class="p"><b>${pc(p.probability)}</b><span>${esc(p.confidence)}, according to ${esc(p.author)}</span></div><div class="meter"><i style="width:${p.probability * 100}%"></i></div><div class="full"><blockquote>${esc(p.statement)}</blockquote><p>${esc(p.explanation)}</p><p>${esc(p.criteria)}</p><p>Deadline: ${p.deadline}</p></div><div class="pn"><a href="/${e.year}/${at(-1).id}/">← ${at(-1).id}</a><a href="/${e.year}/#explore">All predictions</a><a href="/${e.year}/${at(1).id}/">${at(1).id} →</a></div></section></main>`,
    ),
  );
});
write(
  join(out, '404.html'),
  shell(
    'Not found · The Next Epoch',
    'This page does not exist.',
    '/',
    `<main><section class="page"><h1>That page isn’t here</h1><p>Prediction addresses look like <code>/${e.year}/VIN-005/</code>.</p><p style="margin-top:24px"><a class="btn main" href="/${e.year}/#explore">See all ${e.predictions.length} predictions</a></p></section></main>`,
  ),
);
write(join(out, '_redirects'), `/ /${e.year}/ 302\n/forecast/* /:splat 301\n`);
write(
  join(out, '_headers'),
  `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
/assets/*
  Cache-Control: public, max-age=604800
/${e.year}/media/*
  Cache-Control: public, max-age=86400
/${e.year}/tracker.json
  Cache-Control: public, max-age=300
`,
);
write(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${e.site}/sitemap.xml\n`);
write(
  join(out, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', ...e.predictions.map((p) => `${p.id}/`)].map((x) => `<url><loc>${e.site}/${e.year}/${x}</loc></url>`).join('')}</urlset>`,
);
console.log(`${e.predictions.length} predictions → ${out}`);
