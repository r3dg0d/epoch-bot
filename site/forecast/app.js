/* The Next Epoch forecast explorer. No dependencies, no tracking. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const year = document.body.dataset.year;
const base = `/${year}/`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pc = (p) => `${Math.round(p * 1000) / 10}%`;
const LABEL = {
  pending: 'Pending',
  under_review: 'Under review',
  yes: 'Resolved YES',
  no: 'Resolved NO',
  ambiguous: 'Ambiguous',
  void: 'Void',
};
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const date = (d) =>
  new Date(d).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: typeof d === 'string' ? 'UTC' : 'America/Los_Angeles',
  });
const https = (u) => (/^https:\/\//.test(u ?? '') ? u : '#');

let D, S, byId, cats;
const key = (p) => p.id.slice(0, 3);
const status = (p) => S.predictions[p.id]?.status ?? 'pending';

async function load() {
  const get = async (f) => {
    const r = await fetch(base + f);
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    return r.json();
  };
  try {
    [D, S] = await Promise.all([get('data.json'), get('tracker.json').catch(() => ({ predictions: {} }))]);
  } catch {
    $('#list').innerHTML =
      '<div class="empty"><p>The predictions could not be loaded. Check your connection.</p><button class="btn" onclick="location.reload()">Try again</button></div>';
    return;
  }
  byId = new Map(D.predictions.map((p) => [p.id, p]));
  cats = new Map(D.categories.map((c) => [c.key, c.name]));
  for (const p of D.predictions)
    p.text = [p.id, p.title, p.statement, p.explanation, p.author, cats.get(p.category), ...p.tags]
      .join(' ')
      .toLowerCase();
  const st = D.predictions.map(status);
  const pending = st.filter((s) => s === 'pending' || s === 'under_review').length;
  $('[data-n=resolved]').textContent = st.length - pending;
  $('[data-n=pending]').textContent = pending;
  featured();
  restore();
  render();
  charts();
  network();
}

// ── Cards ────────────────────────────────────────────────────────────────
function card(p, h = 'h3') {
  const s = status(p);
  return `<article class="card ${key(p)}" data-id="${p.id}"><button type="button" aria-expanded="false"><span class="cat"><span>${esc(cats.get(p.category))}</span><span>${p.id}</span></span><${h}>${esc(p.title)}</${h}><span><span class="p"><b>${pc(p.probability)}</b><span>${esc(p.confidence)}</span></span><span class="meter" style="display:block"><i style="width:${p.probability * 100}%"></i></span><span class="by"><span class="who">${esc(p.author)}</span><span class="st st-${s}">${LABEL[s]}</span></span></span></button></article>`;
}
function full(p) {
  const t = S.predictions[p.id];
  const last = t?.history?.at(-1);
  const src = p.sources.map((k) => D.sources[k]).filter(Boolean);
  const list = (xs) => `<ul>${xs.join('')}</ul>`;
  return `<div class="full ${key(p)}"><blockquote>${esc(p.statement)}</blockquote>${
    last && last.status !== 'pending'
      ? `<div class="outcome"><b class="st-${last.status}">${LABEL[last.status]}</b> · ${date(last.at)}<p>${esc(last.reason)}</p>${last.source ? `<a href="${esc(https(last.source))}" rel="noopener">Source</a>` : ''}</div>`
      : ''
  }<div class="cols"><div class="stack"><div><h4>In plain words</h4><p>${esc(p.explanation)}</p></div><div><h4>How it resolves</h4><p>${esc(p.criteria)}</p></div>${
    src.length
      ? `<div><h4>Where the answer will be checked</h4><p>${src.map((x) => (x.url ? `<a href="${esc(https(x.url))}" rel="noopener">${esc(x.name)}</a>` : esc(x.name))).join(' · ')}</p></div>`
      : ''
  }${p.lateData ? '<p class="note">The data for this one may be published after the deadline, so the answer can arrive in early ' + (Number(year) + 1) + '.</p>' : ''}</div><div class="stack"><dl class="fact"><div><dt>Forecast by</dt><dd>${esc(p.author)}</dd></div><div><dt>Probability</dt><dd>${pc(p.probability)} · ${esc(p.confidence)}</dd></div><div><dt>Deadline</dt><dd>${date(p.deadline)}</dd></div><div><dt>Status</dt><dd class="st-${status(p)}">${LABEL[status(p)]}</dd></div></dl>${
    p.related.length
      ? `<div><h4>Related predictions</h4>${list(p.related.map((r) => `<li><a href="${base}${r.id}/">${esc(byId.get(r.id).title)}</a> <span class="note">${pc(byId.get(r.id).probability)}, ${esc(byId.get(r.id).author)}</span></li>`))}</div>`
      : ''
  }${t?.evidence?.length ? `<div><h4>Evidence</h4>${list(t.evidence.map((v) => `<li><a href="${esc(https(v.url))}" rel="noopener">${esc(v.title)}</a></li>`))}</div>` : ''}${
    t?.community
      ? `<div><h4>Community</h4><p>Median ${pc(t.community.median)} from ${t.community.n} members</p></div>`
      : ''
  }${t?.history?.length > 1 ? `<div><h4>History</h4>${list(t.history.map((x) => `<li>${date(x.at)}: ${LABEL[x.status]}. ${esc(x.reason)}</li>`))}</div>` : ''}<div class="actions"><button type="button" class="btn small" data-copy="${p.id}">Copy link</button><a class="btn small" href="${base}${p.id}/">Open page</a></div></div></div></div>`;
}
function toggle(el, open = !el.classList.contains('open')) {
  const btn = $('button', el);
  if (open) for (const o of $$('.card.open', el.parentNode)) if (o !== el) toggle(o, false);
  el.classList.toggle('open', open);
  btn.setAttribute('aria-expanded', open);
  $('.full', el)?.remove();
  if (open) {
    el.insertAdjacentHTML('beforeend', full(byId.get(el.dataset.id)));
    const r = el.getBoundingClientRect();
    if (r.top < 180 || r.top > innerHeight * 0.6)
      scrollTo({ top: scrollY + r.top - 210, behavior: calm ? 'auto' : 'smooth' });
  }
}
function featured() {
  const ids = D.highlights;
  const mix = ids
    .filter((i) => i.startsWith('VIN'))
    .flatMap((v, k) => [v, ids.filter((i) => i.startsWith('PAL'))[k]])
    .filter(Boolean);
  const rest = ids.filter((i) => !mix.includes(i));
  const all = [...mix, ...rest];
  const box = $('#feat');
  box.innerHTML = all
    .slice(0, 9)
    .map((i) => card(byId.get(i)))
    .join('');
  const more = Object.assign(document.createElement('button'), {
    className: 'btn',
    textContent: `Show ${all.length - 9} more highlights`,
    type: 'button',
  });
  more.style.marginTop = '20px';
  more.onclick = () => {
    box.insertAdjacentHTML(
      'beforeend',
      all
        .slice(9)
        .map((i) => card(byId.get(i)))
        .join(''),
    );
    more.remove();
    $('button', box.children[9]).focus();
  };
  box.after(more);
}

// ── Explorer ─────────────────────────────────────────────────────────────
const F = ['q', 'category', 'founder', 'status', 'sort', 'min', 'max'];
const el = Object.fromEntries(F.map((f) => [f, $(`#${f}`)]));
const dflt = { min: '0', max: '100' };
function restore() {
  const u = new URLSearchParams(location.search);
  for (const f of F) if (u.has(f)) el[f].value = u.get(f);
}
function render() {
  let lo = Number(el.min.value),
    hi = Number(el.max.value);
  if (lo > hi) [lo, hi] = [hi, lo];
  $('#rng').textContent = `${lo}–${hi}%`;
  const ws = el.q.value.toLowerCase().split(/\s+/).filter(Boolean);
  const out = D.predictions.filter(
    (p) =>
      ws.every((w) => p.text.includes(w)) &&
      (!el.category.value || p.category === el.category.value) &&
      (!el.founder.value || key(p) === el.founder.value) &&
      (!el.status.value || status(p) === el.status.value) &&
      p.probability * 100 >= lo &&
      p.probability * 100 <= hi,
  );
  const cmp = {
    high: (a, b) => b.probability - a.probability,
    low: (a, b) => a.probability - b.probability,
    even: (a, b) => Math.abs(a.probability - 0.5) - Math.abs(b.probability - 0.5),
    author: (a, b) => b.author.localeCompare(a.author),
    deadline: (a, b) => a.deadline.localeCompare(b.deadline),
  }[el.sort.value];
  if (cmp) out.sort(cmp);
  $('#count').textContent = `${out.length} of ${D.predictions.length} predictions`;
  $('#list').innerHTML = out.length
    ? out.map((p) => card(p)).join('')
    : '<div class="empty"><p>No predictions match. Try fewer filters or a shorter search.</p><button type="button" class="btn" data-clear>Clear filters</button></div>';
  const u = new URLSearchParams();
  for (const f of F) if (el[f].value !== (dflt[f] ?? '')) u.set(f, el[f].value);
  history.replaceState(null, '', `${location.pathname}${u.size ? `?${u}` : ''}${location.hash}`);
}
function clear() {
  for (const f of F) el[f].value = dflt[f] ?? '';
  render();
  el.q.focus();
}
let wait;
for (const f of F)
  el[f]?.addEventListener('input', () => {
    clearTimeout(wait);
    wait = setTimeout(render, f === 'q' ? 110 : 0);
  });

document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('button, [data-cat]');
  if (!t || (!D && !t.dataset.copy)) return;
  if (t.dataset.copy) {
    const url = `${location.origin}${base}${t.dataset.copy}/`;
    try {
      await navigator.clipboard.writeText(url);
      t.textContent = 'Link copied';
    } catch {
      prompt('Copy this link', url);
    }
    setTimeout(() => (t.textContent = 'Copy link'), 1800);
  } else if ('random' in t.dataset)
    location.href = `${base}${D.predictions[Math.floor(Math.random() * D.predictions.length)].id}/`;
  else if (t.id === 'clear' || 'clear' in t.dataset) clear();
  else if (t.dataset.cat) {
    el.category.value = t.dataset.cat;
    render();
    $('#explore').scrollIntoView();
  } else if (t.parentNode.classList?.contains('card')) toggle(t.parentNode);
});

// ── Countdown ────────────────────────────────────────────────────────────
function clock() {
  const c = $('#clock');
  if (!c) return;
  const s = Math.max(0, Math.floor((Number(document.body.dataset.end) - Date.now()) / 1000));
  const u = (n, l) => `${n}<small>${l}</small>`;
  c.innerHTML = s
    ? u(Math.floor(s / 86400), 'days') +
      u(String(Math.floor(s / 3600) % 24).padStart(2, '0'), 'h') +
      u(String(Math.floor(s / 60) % 60).padStart(2, '0'), 'min') +
      u(String(s % 60).padStart(2, '0'), 's')
    : 'The year is over';
}

// ── Tooltip ──────────────────────────────────────────────────────────────
const tip = $('#tip');
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.style.opacity = 1;
  const r = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(innerWidth - r.width - 8, x + 14))}px`;
  tip.style.top = `${y + r.height + 24 > innerHeight ? y - r.height - 12 : y + 16}px`;
}
const hideTip = () => tip && (tip.style.opacity = 0);
document.addEventListener('pointermove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (t) showTip(t.dataset.tip, e.clientX, e.clientY);
  else if (e.target.id !== 'net') hideTip();
});
document.addEventListener('focusin', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (t) {
    const r = t.getBoundingClientRect();
    showTip(t.dataset.tip, r.left, r.bottom);
  } else hideTip();
});

// ── Network: one point per prediction ────────────────────────────────────
function network() {
  const cv = $('#net');
  const g = cv.getContext('2d');
  let seed = 2027;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const nrm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd());
  const n = D.categories.length;
  const order = [...D.categories].sort(
    (a, b) =>
      D.predictions.filter((p) => p.category === b.key).length -
      D.predictions.filter((p) => p.category === a.key).length,
  );
  const ctr = Object.fromEntries(
    order.map((c, i) => {
      const y = 1 - (2 * (i + 0.5)) / n,
        q = Math.sqrt(1 - y * y),
        a = i * 2.39996;
      return [c.key, [Math.cos(a) * q, y * 0.86, Math.sin(a) * q]];
    }),
  );
  const N = D.predictions.map((p) => {
    const v = ctr[p.category].map((x) => x + nrm() * 0.32);
    const l = Math.hypot(...v),
      r = 1.1 + 0.14 * nrm();
    return { p, v: v.map((x) => (x / l) * r), vin: key(p) === 'VIN' };
  });
  const idx = new Map(N.map((x, i) => [x.p.id, i]));
  const E = [];
  N.forEach((x, i) => {
    for (const r of x.p.related) {
      const j = idx.get(r.id);
      if (j > i) E.push([i, j]);
    }
  });
  let W,
    H,
    dpr,
    yaw = 0.4,
    pitch = 0.28,
    drag = null,
    hover = -1,
    moved = 0,
    visible = true;
  const glowV = glow('92 225 255');
  const glowP = glow('168 147 255');
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = cv.clientWidth;
    H = cv.clientHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
    draw();
  };
  function draw() {
    const wide = W > 860,
      cx = wide ? W * 0.68 : W * 0.55,
      cy = wide ? H * 0.4 : H * 0.27,
      R = wide ? Math.min(W * 0.27, H * 0.3) : Math.min(W * 0.44, H * 0.25);
    const sy = Math.sin(yaw),
      cyw = Math.cos(yaw),
      sp = Math.sin(pitch),
      cp = Math.cos(pitch);
    for (const x of N) {
      const [a, b, c] = x.v;
      const X = a * cyw + c * sy,
        z = -a * sy + c * cyw;
      const Y = b * cp - z * sp,
        Z = b * sp + z * cp;
      const k = 3.4 / (3.4 - Z);
      x.x = cx + X * R * k;
      x.y = cy - Y * R * k;
      x.k = k;
      x.z = Z;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    g.lineWidth = 0.8;
    for (const [i, j] of E) {
      const a = N[i],
        b = N[j],
        hot = i === hover || j === hover;
      g.strokeStyle = a.vin || b.vin ? '#23c3ea' : '#8b6cff';
      g.globalAlpha = hot ? 0.95 : Math.max(0.05, 0.17 + 0.13 * (a.z + b.z));
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }
    N.forEach((x, i) => {
      const r = (1.1 + 2.5 * x.p.probability) * x.k * (i === hover ? 2 : 1);
      g.fillStyle = x.vin ? '#5ce1ff' : '#a893ff';
      g.globalAlpha = Math.max(0.12, Math.min(1, 0.55 + 0.42 * x.z));
      g.beginPath();
      g.arc(x.x, x.y, r, 0, 7);
      g.fill();
      g.globalAlpha *= 0.55;
      g.drawImage(x.vin ? glowV : glowP, x.x - r * 6, x.y - r * 6, r * 12, r * 12);
    });
    g.globalAlpha = 1;
  }
  function glow(rgb) {
    const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
    const q = c.getContext('2d');
    const f = q.createRadialGradient(32, 32, 0, 32, 32, 32);
    f.addColorStop(0, `rgb(${rgb} / 0.6)`);
    f.addColorStop(0.35, `rgb(${rgb} / 0.14)`);
    f.addColorStop(1, `rgb(${rgb} / 0)`);
    q.fillStyle = f;
    q.fillRect(0, 0, 64, 64);
    return c;
  }
  const near = (e) => {
    const b = cv.getBoundingClientRect(),
      x = e.clientX - b.left,
      y = e.clientY - b.top;
    let m = 15,
      k = -1;
    N.forEach((q, i) => {
      const d = Math.hypot(q.x - x, q.y - y) - q.z * 3;
      if (q.z > -0.3 && d < m) {
        m = d;
        k = i;
      }
    });
    return k;
  };
  cv.addEventListener('pointerdown', (e) => {
    drag = [e.clientX, e.clientY];
    moved = 0;
  });
  addEventListener('pointerup', () => (drag = null));
  cv.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag[0],
        dy = e.clientY - drag[1];
      moved += Math.abs(dx) + Math.abs(dy);
      yaw += dx * 0.005;
      pitch = Math.max(-1, Math.min(1, pitch + dy * 0.004));
      drag = [e.clientX, e.clientY];
      draw();
    }
    hover = near(e);
    cv.style.cursor = hover >= 0 ? 'pointer' : 'grab';
    if (hover >= 0) {
      const p = N[hover].p;
      showTip(
        `<b>${esc(p.title)}</b><span>${pc(p.probability)} · ${esc(p.author)}</span>`,
        e.clientX,
        e.clientY,
      );
    } else hideTip();
    if (calm) draw();
  });
  cv.addEventListener('pointerleave', () => {
    hover = -1;
    hideTip();
  });
  cv.addEventListener('click', (e) => {
    const k = near(e);
    if (k >= 0 && moved < 6) location.href = `${base}${N[k].p.id}/`;
  });
  new ResizeObserver(size).observe(cv);
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(cv);
  let last = 0;
  const loop = (t) => {
    if (visible && !document.hidden) {
      if (!drag && hover < 0) yaw += Math.min(50, t - last) * 0.00007;
      draw();
    }
    last = t;
    requestAnimationFrame(loop);
  };
  if (!calm) requestAnimationFrame(loop);
}

// ── Charts ───────────────────────────────────────────────────────────────
function charts() {
  const box = $('#figs');
  const P = D.predictions;
  const legend =
    '<div class="legend"><span class="who VIN">Vincent</span><span class="who PAL">Palantir</span></div>';
  const table = (head, rows) =>
    `<details><summary>Show as a table</summary><table><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></details>`;
  const fig = (title, sub, body, wide) =>
    box.insertAdjacentHTML(
      'beforeend',
      `<figure class="${wide ? 'wide' : ''}"><figcaption><b>${title}</b><span>${sub}</span></figcaption>${body}</figure>`,
    );
  const settled = P.filter((p) => ['yes', 'no'].includes(status(p))).map((p) => ({
    p,
    o: status(p) === 'yes' ? 1 : 0,
    at: S.predictions[p.id].history.at(-1).occurredAt ?? S.predictions[p.id].history.at(-1).at,
  }));

  // Distribution: two small multiples, because the lists differ sixfold in size
  const bins = (k) =>
    Array.from(
      { length: 10 },
      (_, b) =>
        P.filter((p) => key(p) === k && Math.min(9, Math.floor(p.probability * 10 + 1e-9)) === b).length,
    );
  const bv = bins('VIN'),
    bp = bins('PAL');
  const hist = (h, k, name) => {
    const top = Math.max(...h),
      W = 520,
      H = 122,
      bw = W / 10;
    return `<svg viewBox="0 0 ${W} ${H + 40}" role="img" aria-label="${name}: number of predictions in each ten-point band"><text class="v" x="0" y="12">${name}</text>${h
      .map((v, i) => {
        const hh = (v / top) * (H - 40);
        return `<g data-tip="<b>${v} prediction${v === 1 ? '' : 's'}</b><span>${name}, ${i * 10}–${i * 10 + 10}%</span>"><rect class="hit" x="${i * bw}" y="16" width="${bw}" height="${H - 16}"/><path class="m" fill="var(--${k})" d="M${i * bw + 1} ${H}v${-Math.max(0, hh - 4)}q0-${Math.min(4, hh)} 4-${Math.min(4, hh)}h${bw - 10}q4 0 4 ${Math.min(4, hh)}v${Math.max(0, hh - 4)}z"/>${v === top ? `<text class="v" x="${i * bw + bw / 2}" y="${H - hh - 6}" text-anchor="middle">${v}</text>` : ''}</g>`;
      })
      .join(
        '',
      )}<line x1="0" x2="${W}" y1="${H + 0.5}" y2="${H + 0.5}" stroke="var(--line2)"/>${[0, 50, 100].map((v) => `<text x="${(v / 100) * W}" y="${H + 20}" text-anchor="${v === 0 ? 'start' : v === 100 ? 'end' : 'middle'}">${v}%</text>`).join('')}</svg>`;
  };
  fig(
    'How confident were they?',
    'Predictions in each ten-point band. The two scales differ.',
    hist(bv, 'vin', 'Vincent') +
      hist(bp, 'pal', 'Palantir') +
      table(
        ['Band', 'Vincent', 'Palantir'],
        bv.map((v, i) => [`${i * 10}–${i * 10 + 10}%`, v, bp[i]]),
      ),
  );

  // Categories. On a phone the label sits above its bar and the drawing keeps its real size.
  const narrow = innerWidth < 700;
  const inner = Math.max(260, box.clientWidth - 46);
  const cs = D.categories
    .map((c) => ({
      ...c,
      v: P.filter((p) => p.category === c.key && key(p) === 'VIN').length,
      q: P.filter((p) => p.category === c.key && key(p) === 'PAL').length,
    }))
    .sort((a, b) => b.v + b.q - a.v - a.q);
  const most = cs[0].v + cs[0].q;
  const rowH = narrow ? 44 : 27;
  const x0 = narrow ? 0 : 262;
  const catW = narrow ? inner : 560;
  const barY = narrow ? 22 : 6;
  const w = (n) => (n / most) * (catW - x0 - 34);
  const catRow = (c, i) => {
    const y = i * rowH;
    const label = narrow
      ? `<text x="0" y="${y + 15}">${esc(c.name)}</text>`
      : `<text x="${x0 - 12}" y="${y + 18}" text-anchor="end">${esc(c.name)}</text>`;
    const bar = (x, n, k) =>
      n
        ? `<rect class="m" x="${x}" y="${y + barY}" width="${w(n)}" height="15" rx="2" fill="var(--${k})"/>`
        : '';
    return `<g data-cat="${c.key}" tabindex="0" role="button" aria-label="${esc(c.name)}, ${c.v + c.q} predictions" style="cursor:pointer" data-tip="<b>${esc(c.name)}</b><span>Vincent ${c.v} · Palantir ${c.q}</span>"><rect class="hit" y="${y}" width="${catW}" height="${rowH}"/>${label}${bar(x0, c.v, 'vin')}${bar(x0 + w(c.v) + (c.v ? 2 : 0), c.q, 'pal')}<text class="v" x="${x0 + w(c.v + c.q) + 9}" y="${y + barY + 12}">${c.v + c.q}</text></g>`;
  };
  fig(
    'What did they think about?',
    'Predictions per topic. Choose one to filter the list.',
    `${legend}<svg viewBox="0 0 ${catW} ${cs.length * rowH}">${cs.map(catRow).join('')}</svg>`,
  );

  // Timeline
  const months = Array.from({ length: 12 }, (_, m) => ({
    m,
    due: P.filter((p) => Number(p.deadline.slice(5, 7)) === m + 1),
    done: settled.filter((s) => {
      const d = new Date(s.at);
      return d.getUTCFullYear() === Number(year) && d.getUTCMonth() === m;
    }),
  }));
  const mn = (m) => new Date(Date.UTC(2027, m)).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const TW = narrow ? inner : 1100;
  const tw = TW / 12;
  const per = narrow ? 2 : 6;
  const step = narrow ? 12 : 13;
  const rows = Math.max(
    3,
    ...months.map((x) => Math.ceil((x.done.length + (x.m < 11 ? x.due.length : 0)) / per)),
  );
  const floor = rows * step + 12;
  const month = ({ m, due, done }) => {
    const open = m === 11 ? [] : due.filter((p) => !done.some((s) => s.p === p));
    const dots = [...done.map((s) => [s.p, 1]), ...open.map((p) => [p, 0])];
    const dot = ([p, full], i) => {
      const paint = full
        ? `fill="var(--${key(p).toLowerCase()})"`
        : `fill="none" stroke-width="2" stroke="var(--${key(p).toLowerCase()})"`;
      return `<circle class="m" cx="${m * tw + 7 + (i % per) * step}" cy="${floor - 12 - Math.floor(i / per) * step}" r="${narrow ? 4 : 4.5}" ${paint}/>`;
    };
    return `<g data-tip="<b>${mn(m)} ${year}</b><span>${due.length} deadline${due.length === 1 ? '' : 's'} · ${done.length} settled</span>"><rect class="hit" x="${m * tw}" width="${tw}" height="${floor + 30}"/>${dots.map(dot).join('')}<text x="${m * tw + 2}" y="${floor + 22}">${narrow ? mn(m)[0] : mn(m)}</text></g>`;
  };
  const late = P.filter((p) => p.deadline === `${year}-12-31`).length;
  fig(
    'When will we know?',
    `${late} of ${P.length} questions stay open until December 31. A filled dot is a settled prediction, an outlined one an earlier deadline.`,
    `<svg viewBox="0 0 ${TW} ${floor + 32}" role="img" aria-label="Deadlines and outcomes by month"><line x1="0" x2="${TW}" y1="${floor}" y2="${floor}" stroke="var(--line2)"/>${months.map(month).join('')}</svg>${legend}`,
    true,
  );

  // Calibration
  const C = 330,
    m0 = 38,
    pos = (v) => m0 + v * (C - m0 - 10),
    py = (v) => C - 30 - v * (C - 44);
  const bands = ['VIN', 'PAL'].flatMap((k) =>
    Array.from({ length: 5 }, (_, b) => {
      const r = settled.filter((s) => key(s.p) === k && Math.min(4, Math.floor(s.p.probability * 5)) === b);
      return r.length
        ? {
            k,
            n: r.length,
            x: r.reduce((a, s) => a + s.p.probability, 0) / r.length,
            y: r.reduce((a, s) => a + s.o, 0) / r.length,
          }
        : null;
    }).filter(Boolean),
  );
  fig(
    'Do 70% forecasts happen 70% of the time?',
    settled.length
      ? 'Each dot is a 20-point band. On the line is perfect.'
      : 'Nothing has been settled yet. Dots will appear here as outcomes are verified; on the line is perfect.',
    `<svg class="sq" viewBox="0 0 ${C + 90} ${C}" role="img" aria-label="Calibration chart">${[0, 0.5, 1].map((v) => `<line x1="${pos(0)}" x2="${pos(1)}" y1="${py(v)}" y2="${py(v)}" stroke="var(--line)"/><text x="${m0 - 8}" y="${py(v) + 4}" text-anchor="end">${v * 100}%</text><text x="${pos(v)}" y="${C - 8}" text-anchor="middle">${v * 100}%</text>`).join('')}<line x1="${pos(0)}" y1="${py(0)}" x2="${pos(1)}" y2="${py(1)}" stroke="var(--ink3)" stroke-dasharray="4 5"/><text x="${pos(1) + 8}" y="${py(1) + 4}">perfect</text>${bands.map((b) => `<g data-tip="<b>${b.k === 'VIN' ? 'Vincent' : 'Palantir'}</b><span>Said ${pc(b.x)}, happened ${pc(b.y)} (${b.n} settled)</span>"><circle class="m" cx="${pos(b.x)}" cy="${py(b.y)}" r="${5 + Math.min(6, Math.sqrt(b.n))}" fill="var(--${b.k.toLowerCase()})" stroke="var(--surface)" stroke-width="2"/></g>`).join('')}</svg>${settled.length ? legend : ''}`,
  );

  // Accuracy over time
  const AW = 420,
    AH = 330,
    runs = ['VIN', 'PAL'].map((k) => {
      const r = settled.filter((s) => key(s.p) === k).sort((a, b) => a.at - b.at);
      let t = 0;
      return { k, pts: r.map((s, i) => ((t += (s.p.probability - s.o) ** 2), { x: s.at, y: t / (i + 1) })) };
    });
  const t0 = Date.UTC(year, 0, 1),
    t1 = Date.UTC(Number(year) + 1, 1, 1),
    ax = (t) => 38 + (Math.max(0, t - t0) / (t1 - t0)) * (AW - 48),
    ay = (v) => 14 + (1 - Math.min(0.5, v) / 0.5) * (AH - 44);
  const score = (r) => (r.pts.length ? r.pts.at(-1).y.toFixed(3) : 'no score yet');
  fig(
    'Who is getting it right?',
    settled.length
      ? `Average Brier score so far, lower is better. Vincent ${score(runs[0])}, Palantir ${score(runs[1])}.`
      : 'Average Brier score over the year, lower is better. The lines start with the first verified outcome.',
    `<svg class="sq" viewBox="0 0 ${AW} ${AH}" role="img" aria-label="Average Brier score over time">${[0, 0.25, 0.5].map((v) => `<line x1="38" x2="${AW - 10}" y1="${ay(v)}" y2="${ay(v)}" stroke="var(--${v === 0.25 ? 'ink3' : 'line'})" ${v === 0.25 ? 'stroke-dasharray="4 5"' : ''}/><text x="30" y="${ay(v) + 4}" text-anchor="end">${v}</text>`).join('')}<text x="${AW - 10}" y="${ay(0.25) - 7}" text-anchor="end">always saying 50%</text>${[0, 3, 6, 9].map((m) => `<text x="${ax(Date.UTC(year, m, 1))}" y="${AH - 8}">${mn(m)}</text>`).join('')}${runs.map((r) => (r.pts.length ? `<path fill="none" stroke="var(--${r.k.toLowerCase()})" stroke-width="2" d="${r.pts.map((p, i) => `${i ? 'L' : 'M'}${ax(p.x).toFixed(1)} ${ay(p.y).toFixed(1)}`).join('')}"/><circle cx="${ax(r.pts.at(-1).x)}" cy="${ay(r.pts.at(-1).y)}" r="5" fill="var(--${r.k.toLowerCase()})" stroke="var(--surface)" stroke-width="2"/>` : '')).join('')}</svg>${settled.length ? legend : ''}`,
  );
  box.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.cat) {
      e.preventDefault();
      e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
  });
}

if ($('#list')) {
  clock();
  setInterval(clock, 1000);
  load();
} else {
  // A single prediction page is complete without scripts; this adds the live status and full details.
  Promise.all([
    fetch(`${base}data.json`).then((r) => r.json()),
    fetch(`${base}tracker.json`)
      .then((r) => r.json())
      .catch(() => ({ predictions: {} })),
  ]).then(
    ([d, s]) => {
      D = d;
      S = s;
      byId = new Map(D.predictions.map((p) => [p.id, p]));
      cats = new Map(D.categories.map((c) => [c.key, c.name]));
      const m = $('[data-page]');
      $('.full', m).outerHTML = full(byId.get(m.dataset.page));
      $$('.full a.btn', m).forEach((a) => a.remove());
    },
    () => {},
  );
}
