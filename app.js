/* Trading Results - the website (plan 2026-12-02). Everything under data/ and inbox/ is encrypted (crypto.js); the
   password on the login page unlocks the key. Pages: New days, Strategies, a version's trades, one trade (real + reviewed
   charts, steps, "would Ilan take it?"), change a strategy, Paper. Writes (answers, notes, run requests, Sync now) go to
   the GitHub repo with the token kept encrypted in data/token.enc. */
(function () {
'use strict';
const C = window.DTHCrypto;
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#888';
const store = {get(k, d) {try {const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v)} catch (e) {return d}},
               set(k, v) {try {localStorage.setItem(k, JSON.stringify(v))} catch (e) {}},
               del(k) {try {localStorage.removeItem(k); sessionStorage.removeItem(k)} catch (e) {}}};
const NYT = t => new Date(t * 1000).toLocaleTimeString('en-GB', {timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit'});
const hm = s => s ? String(s).slice(11, 16) : '';
const rcls = r => r > 0.05 ? 'W' : r < -0.05 ? 'L' : 'E';
const rtxt = r => r == null ? '' : (Math.abs(r) < 0.005 ? '0.00' : (r > 0 ? '+' : '') + Number(r).toFixed(2)) + 'R';
const side = d => d === 'bull' ? 'LONG' : 'SHORT';
const KIND = {ifvg: 'IFVG', choch: 'CHoCH', ilan_choch: 'Ilan CHoCH'};

/* ------------------------------------------------------------------ where am I (repo for the GitHub API) */
const REPO = (() => {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return m && seg ? `${m[1]}/${seg}` : (store.get('dth_repo', '') || 'MaorMosheShalom/dth-site');
})();
const GH = 'https://api.github.com';

/* ------------------------------------------------------------------ key, files */
let KEY = null, TOKEN = null, STATUS = {}, INDEX = null;
const cache = {};
async function fetchBuf(path, bust) {
  const r = await fetch(path + (bust ? `?v=${encodeURIComponent(bust)}` : ''), {cache: bust ? 'default' : 'no-store'});
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.arrayBuffer();
}
async function load(path) {
  if (cache[path]) return cache[path];
  const p = (async () => C.openJson(KEY, await fetchBuf(path, STATUS.published)))();
  cache[path] = p;
  try {return await p} catch (e) {delete cache[path]; throw e}
}
async function keyfile() {                         // always the newest lock (?t= skips GitHub's 10-minute cache)
  const r = await fetch('key.json?t=' + Date.now(), {cache: 'no-store'});
  if (!r.ok) throw new Error('could not load the password lock (key.json): ' + r.status);
  return r.json();
}
async function login(pw, remember) {
  const kf = await keyfile();
  let raw;
  try {raw = await C.unlock(pw, kf)}
  catch (e) {
    if (e && e.name === 'OperationError') {const w = new Error('wrong password'); w.wrong = true; throw w}
    throw e;                                         // anything else is a real problem, shown as it is
  }
  try {(remember ? localStorage : sessionStorage).setItem('dth_key', C.b64e(raw))} catch (e) {/* private mode: this visit only */}
  return raw;
}
function savedKey() {try {return localStorage.getItem('dth_key') || sessionStorage.getItem('dth_key')} catch (e) {return null}}

/* ------------------------------------------------------------------ GitHub writes (inbox, Sync now) */
async function gh(method, path, body) {
  const r = await fetch(GH + path, {method, headers: Object.assign({Accept: 'application/vnd.github+json'},
    TOKEN ? {Authorization: 'Bearer ' + TOKEN} : {}), body: body ? JSON.stringify(body) : undefined});
  if (!r.ok && r.status !== 204) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r.status === 204 ? null : r.json();
}
let INBOX = null;
async function inbox(force) {
  if (INBOX && !force) return INBOX;
  INBOX = [];
  try {
    const list = await gh('GET', `/repos/${REPO}/contents/inbox`);
    const files = (list || []).filter(f => f.name.endsWith('.enc'));
    const got = await Promise.all(files.map(async f => {
      try {return await C.openJson(KEY, await (await fetch(f.download_url, {cache: 'no-store'})).arrayBuffer())} catch (e) {return null}
    }));
    INBOX = got.filter(Boolean);
  } catch (e) {/* no inbox yet / offline */}
  INBOX = INBOX.concat(store.get('dth_pending', []));
  return INBOX;
}
async function send(item) {
  item.id = item.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  item.time = new Date().toISOString().slice(0, 19);
  item.by = item.by || 'site';
  if (!TOKEN) {
    const p = store.get('dth_pending', []); p.push(item); store.set('dth_pending', p);
    return 'kept on this device - saving to the site needs the one-time token step (WEBSITE_SETUP.md)';
  }
  const enc = await C.sealJson(KEY, item);
  await gh('PUT', `/repos/${REPO}/contents/inbox/${item.time.replace(/[:T]/g, '-')}_${item.id}.enc`,
           {message: `inbox ${item.kind}`, content: C.b64e(enc)});
  return 'saved';
}
async function flushPending() {
  if (!TOKEN) return;
  const p = store.get('dth_pending', []); if (!p.length) return;
  const left = [];
  for (const it of p) {try {const enc = await C.sealJson(KEY, it);
    await gh('PUT', `/repos/${REPO}/contents/inbox/${it.time.replace(/[:T]/g, '-')}_${it.id}.enc`, {message: `inbox ${it.kind}`, content: C.b64e(enc)})}
    catch (e) {left.push(it)}}
  store.set('dth_pending', left);
}

/* ------------------------------------------------------------------ Sync now */
async function syncStatus() {
  const box = $('#syncMsg');
  try {
    const j = await gh('GET', `/repos/${REPO}/actions/runs?per_page=1`);
    const r = (j.workflow_runs || [])[0];
    const pub = STATUS.published ? `data ${STATUS.published.slice(0, 16).replace('T', ' ')} UTC` : '';
    box.textContent = r ? `${r.status === 'completed' ? (r.conclusion || 'done') : r.status} · ${pub}` : pub;
    if (r && r.status !== 'completed') setTimeout(syncStatus, 20000);
  } catch (e) {box.textContent = STATUS.published ? `data ${STATUS.published.slice(0, 16).replace('T', ' ')} UTC` : ''}
}
async function syncNow() {
  const b = $('#syncBtn'), box = $('#syncMsg');
  if (!TOKEN) {box.textContent = 'Sync needs the one-time token step (WEBSITE_SETUP.md)'; return}
  b.disabled = true;
  try {await flushPending(); await gh('POST', `/repos/${REPO}/actions/workflows/worker.yml/dispatches`, {ref: 'main'});
    box.textContent = 'started - the cloud is updating (a few minutes)'; setTimeout(syncStatus, 8000)}
  catch (e) {box.textContent = e.message}
  b.disabled = false;
}

/* ------------------------------------------------------------------ candles (month files, 1m -> any timeframe) */
async function month(ym) {
  try {return await load(`data/m/${ym}.enc`)} catch (e) {return null}
}
const ymOf = t => new Date(t * 1000).toLocaleDateString('en-CA', {timeZone: 'America/New_York'}).slice(0, 7);
function monthsBetween(t0, t1) {                     // every YYYY-MM (New York) from t0 to t1
  const a = ymOf(t0), b = ymOf(t1), out = [];
  let [y, m] = a.split('-').map(Number);
  for (let k = 0; k < 240; k++) {
    const ym = `${y}-${String(m).padStart(2, '0')}`; out.push(ym);
    if (ym >= b) break; m++; if (m > 12) {m = 1; y++}
  }
  return out;
}
async function bars(sym, t0, t1, tf) {
  const out = [];
  for (const ym of monthsBetween(t0, t1)) {
    const m = await month(ym); if (!m || !m[sym]) continue;
    const s = m[sym];
    for (let i = 0; i < s.t.length; i++) if (s.t[i] >= t0 && s.t[i] < t1)
      out.push({time: s.t[i], open: s.o[i] / 4, high: s.h[i] / 4, low: s.l[i] / 4, close: s.c[i] / 4});
  }
  if (tf <= 1) return out;
  const step = tf * 60, agg = [];
  for (const b of out) {
    const k = Math.floor(b.time / step) * step, last = agg[agg.length - 1];
    if (last && last.time === k) {last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close}
    else agg.push({time: k, open: b.open, high: b.high, low: b.low, close: b.close});
  }
  return agg;
}
/* history per timeframe: days loaded before the SMT at first (more loads when you drag to the left edge) */
const HIST = {1: 2, 2: 3, 3: 5, 5: 7, 15: 20, 60: 60};
const nyMin = t => {const p = new Date(t * 1000).toLocaleTimeString('en-GB', {timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false}).split(':');
  return (+p[0] % 24) * 60 + +p[1]};
function sessionEnd(t) {                             // 17:00 New York of the trading day that holds t
  const m = nyMin(t);
  return t + ((m < 1020 ? 1020 : 1440 + 1020) - m) * 60 - (t % 60);
}

/* ------------------------------------------------------------------ shapes on the chart (from the hub) */
class Shapes {
  constructor(times) {this.items = []; this.times = times || []; this.showText = true}
  attached(p) {this.chart = p.chart; this.series = p.series; this.req = p.requestUpdate}
  detached() {}
  set(items, showText) {this.items = items; this.showText = showText; this.req && this.req()}
  updateAllViews() {}
  x(t) {
    const T = this.times; if (!T.length || t == null) return null;
    let lo = 0, hi = T.length - 1;
    if (t <= T[0]) return this.chart.timeScale().logicalToCoordinate(0);
    if (t >= T[hi]) return this.chart.timeScale().logicalToCoordinate(hi + (t - T[hi]) / Math.max(60, (T[hi] - T[hi - 1]) || 60));
    while (hi - lo > 1) {const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m}
    return this.chart.timeScale().logicalToCoordinate(lo + (t - T[lo]) / (T[hi] - T[lo]));
  }
  paneViews() {
    const self = this;
    return [{zOrder: () => 'top', renderer: () => ({draw: target => target.useBitmapCoordinateSpace(sc => {
      const ctx = sc.context, h = sc.horizontalPixelRatio, v = sc.verticalPixelRatio;
      ctx.font = `${11 * v}px system-ui,Segoe UI,Arial`;
      for (const it of self.items) {
        const x1 = self.x(it.t1), x2 = self.x(it.t2 == null ? it.t1 : it.t2);
        const y1 = self.series.priceToCoordinate(it.p1), y2 = self.series.priceToCoordinate(it.p2 == null ? it.p1 : it.p2);
        if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
        ctx.strokeStyle = it.color; ctx.fillStyle = it.color; ctx.lineWidth = Math.max(1, 1.5 * h);
        if (it.kind === 'box') {
          ctx.globalAlpha = 0.16; ctx.fillRect(x1 * h, Math.min(y1, y2) * v, (x2 - x1) * h, Math.abs(y2 - y1) * v);
          ctx.globalAlpha = 0.9; ctx.strokeRect(x1 * h, Math.min(y1, y2) * v, (x2 - x1) * h, Math.abs(y2 - y1) * v);
        } else {
          ctx.globalAlpha = 0.95; ctx.setLineDash(it.layer === 'gaps' || it.layer === 'fib' ? [4 * h, 3 * h] : []);
          ctx.beginPath(); ctx.moveTo(x1 * h, y1 * v); ctx.lineTo(x2 * h, y2 * v); ctx.stroke(); ctx.setLineDash([]);
        }
        if (self.showText && it.text) {ctx.globalAlpha = 1; ctx.fillText(it.text, x1 * h + 3 * h, Math.min(y1, y2) * v - 4 * v)}
        ctx.globalAlpha = 1;
      }
    })})}];
  }
}

/* ------------------------------------------------------------------ one trade chart: drag = move, Shift+drag = zoom */
const LAYERS = [['bias', 'Bias'], ['aoi', 'Area of interest'], ['smt15', '15m SMT'], ['smt1m', '1m SMT'], ['leg', 'Leg'],
  ['gaps', 'Gaps'], ['ifvg', 'IFVG'], ['choch', 'CHoCH'], ['fib', 'Fib'], ['trade', 'Entry / stop / TP'], ['labels', 'Labels']];
async function tradeChart(host, trade, tf) {
  tf = tf || store.get('dth_tf', 1);
  const step = tf * 60, chunk = (HIST[tf] || 2) * 86400;
  const t0 = Math.floor((Date.parse(trade.smt_time || trade.entry_time) / 1000 - chunk) / step) * step;
  const t1 = Math.ceil(sessionEnd(Date.parse(trade.exit_time || trade.entry_time) / 1000) / step) * step;
  const tExit = Date.parse(trade.exit_time || trade.entry_time) / 1000 + 20 * 60;
  const other = trade.symbol === 'NQ' ? 'ES' : 'NQ';
  const L = Object.assign(Object.fromEntries(LAYERS.map(l => [l[0], true])), store.get('dth_layers', {}));
  host.innerHTML = `<div class="row small"><label>Timeframe <select class="tf" style="width:auto">${[1, 2, 3, 5, 15, 60].map(t =>
      `<option value="${t}" ${t == tf ? 'selected' : ''}>${t < 60 ? t + 'm' : '1H'}</option>`).join('')}</select></label>
      <span class="mute">drag = move (drag right for older candles) · Shift+drag = zoom · double-click = back to the trade</span></div>
    <div class="layers">${LAYERS.map(l => `<label><input type="checkbox" data-l="${l[0]}" ${L[l[0]] ? 'checked' : ''}> ${l[1]}</label>`).join('')}</div>
    <div class="chartbox c1" style="height:340px"><div class="zoombox"></div></div>
    <div class="small mute" style="margin-top:4px">${other} (the other index)</div>
    <div class="chartbox c2" style="height:170px"><div class="zoombox"></div></div>`;
  const [a, b] = await Promise.all([bars(trade.symbol, t0, t1, tf), bars(other, t0, t1, tf)]);
  if (!a.length) {$('.c1', host).innerHTML = '<p class="mute" style="padding:10px">No candles for this day on the site yet.</p>'; return}
  const charts = [make($('.c1', host), a, trade.symbol), make($('.c2', host), b, other)];
  let lock = false;
  charts.forEach((c, i) => c.chart.timeScale().subscribeVisibleLogicalRangeChange(rg => {
    if (lock || !rg || !charts[1 - i]) return; lock = true;
    try {const tr = c.chart.timeScale().getVisibleRange(); if (tr) charts[1 - i].chart.timeScale().setVisibleRange(tr)} catch (e) {}
    lock = false;
  }));
  // opening view: the trade, with at least ~80 candles of the chosen timeframe before the exit
  const tSmt = Date.parse(trade.smt_time || trade.entry_time) / 1000, tOut = Date.parse(trade.exit_time || trade.entry_time) / 1000;
  const home = () => {try {charts[0].chart.timeScale().setVisibleRange({from: Math.min(tSmt - 45 * 60, tOut - 80 * step),
    to: Math.max(tExit, tOut + 6 * step)})} catch (e) {charts[0].chart.timeScale().fitContent()}};
  home();
  // older candles: when the view comes near the left edge, load the chunk before it (both indexes), keep the view still
  let start = t0, busy = false, empty = 0;
  charts[0].chart.timeScale().subscribeVisibleLogicalRangeChange(async rg => {
    if (!rg || busy || empty >= 12 || rg.from > 30) return;
    busy = true;
    try {
      const from = start - chunk;
      const [na, nb] = await Promise.all([bars(trade.symbol, from, start, tf), bars(other, from, start, tf)]);
      start = from;
      if (!na.length) {empty++; return}
      empty = 0; lock = true;
      [[charts[0], na], [charts[1], nb]].forEach(([c, add]) => {
        if (!add.length) return;
        const r = c.chart.timeScale().getVisibleLogicalRange();
        c.candles = add.concat(c.candles); c.series.setData(c.candles); c.shapes.times = c.candles.map(x => x.time);
        if (r) c.chart.timeScale().setVisibleLogicalRange({from: r.from + add.length, to: r.to + add.length});
      });
      lock = false; draw();
    } catch (e) {lock = false} finally {busy = false}
  });
  const draw = () => {
    const LL = Object.assign(Object.fromEntries(LAYERS.map(l => [l[0], true])), store.get('dth_layers', {}));
    for (const c of charts) {
      const items = allDrawings(trade).filter(d => d.sym === c.sym && LL[d.layer]);
      c.shapes.set(items.filter(d => ['box', 'seg', 'line'].includes(d.kind)), LL.labels !== false);
      const T = c.candles.map(x => x.time);
      const snap = t => {let k = 0; for (let i = 0; i < T.length; i++) {if (T[i] <= t) k = i; else break} return T[k]};
      const marks = items.filter(d => d.kind === 'marker' && d.t1 && T.length).map(d => ({time: snap(d.t1), color: d.color,
        position: d.pos === 'above' ? 'aboveBar' : 'belowBar', shape: d.shape || 'circle', text: LL.labels !== false ? d.text : ''}));
      marks.sort((x, y) => x.time - y.time); c.series.setMarkers(marks);
    }
  };
  draw();
  $$('input[data-l]', host).forEach(cb => cb.onchange = () => {const s = store.get('dth_layers', {}); s[cb.dataset.l] = cb.checked; store.set('dth_layers', s); draw()});
  $('.tf', host).onchange = e => {store.set('dth_tf', +e.target.value); tradeChart(host, trade, +e.target.value)};
  charts.forEach(c => c.node.addEventListener('dblclick', home));
  window.dispatchEvent(new CustomEvent('dth-chart', {detail: charts}));   // lets a local test move the chart

  function make(node, candles, sym) {
    const chart = LightweightCharts.createChart(node, {autoSize: true,
      layout: {background: {type: 'solid', color: 'transparent'}, textColor: css('--ink')},
      grid: {vertLines: {color: css('--line')}, horzLines: {color: css('--line')}}, rightPriceScale: {borderColor: css('--line')},
      handleScroll: {mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false},
      handleScale: {mouseWheel: false, pinch: true, axisPressedMouseMove: false, axisDoubleClickReset: true},
      localization: {timeFormatter: t => new Date(t * 1000).toLocaleDateString('en-GB', {timeZone: 'America/New_York', weekday: 'short', day: '2-digit', month: 'short'}) + ' ' + NYT(t) + ' NY', priceFormatter: p => p.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})},
      timeScale: {timeVisible: true, secondsVisible: false, borderColor: css('--line'),
        tickMarkFormatter: (t, type) => type < 3 ? new Date(t * 1000).toLocaleDateString('en-GB', {timeZone: 'America/New_York', day: '2-digit', month: 'short'}) : NYT(t)}});
    const series = chart.addCandlestickSeries({upColor: '#16a34a', downColor: '#dc2626', borderVisible: false, wickUpColor: '#16a34a', wickDownColor: '#dc2626'});
    series.setData(candles);
    const shapes = new Shapes(candles.map(c => c.time)); series.attachPrimitive(shapes);
    shiftZoom(node, chart);
    return {chart, series, shapes, candles, sym, node};
  }
}
function shiftZoom(node, chart) {                    // Shift + drag = zoom to the dragged range; plain drag only moves
  const box = $('.zoombox', node); let x0 = null;
  node.addEventListener('mousedown', e => {
    if (!e.shiftKey) return;
    chart.applyOptions({handleScroll: {pressedMouseMove: false}});
    x0 = e.offsetX; box.style.left = x0 + 'px'; box.style.width = '0px'; box.style.display = 'block';
  }, true);
  node.addEventListener('mousemove', e => {if (x0 == null) return; const x = e.offsetX;
    box.style.left = Math.min(x0, x) + 'px'; box.style.width = Math.abs(x - x0) + 'px'});
  const end = e => {
    if (x0 == null) return;
    const x1 = e.offsetX, ts = chart.timeScale(); box.style.display = 'none';
    if (Math.abs(x1 - x0) > 8) {const l0 = ts.coordinateToLogical(Math.min(x0, x1)), l1 = ts.coordinateToLogical(Math.max(x0, x1));
      if (l0 != null && l1 != null) ts.setVisibleLogicalRange({from: l0, to: l1})}
    x0 = null; chart.applyOptions({handleScroll: {pressedMouseMove: true}});
  };
  node.addEventListener('mouseup', end); node.addEventListener('mouseleave', end);
}
function allDrawings(t) {                         // the engine's drawings; entry / stop / target / exit added when missing
  const d = t.drawings || [];
  return d.some(x => x.layer === 'trade') ? d : d.concat(basic(t));
}
function basic(t) {                                  // drawings when a version has none: entry / stop / target / exit
  const e = Date.parse(t.entry_time) / 1000, x = Date.parse(t.exit_time || t.entry_time) / 1000;
  const seg = (p, color, text) => ({layer: 'trade', kind: 'seg', sym: t.symbol, t1: e, t2: x, p1: p, p2: p, color, text});
  return [seg(t.entry, '#111827', 'entry ' + t.entry), seg(t.stop, '#dc2626', 'stop ' + t.stop), seg(t.tp, '#16a34a', 'target ' + t.tp),
    {layer: 'trade', kind: 'marker', sym: t.symbol, t1: x, color: '#111827', pos: 'above', shape: 'circle', text: 'exit ' + (t.exit != null ? t.exit : '')}];
}

/* ------------------------------------------------------------------ pages */
const view = () => $('#view');
function navOn(id) {$$('.top nav a').forEach(a => a.classList.toggle('on', a.dataset.nav === id))}
function stratOf(sid) {return INDEX.strategies.find(s => s.id === sid)}
function verOf(vkey) {for (const s of INDEX.strategies) for (const v of s.versions) if (v.key === vkey) return [s, v]; return [null, null]}
function reviewsFor(sref) {return (REVIEWS || []).filter(r => r.ref === sref).concat((INBOX || []).filter(r => r.ref === sref))}
let REVIEWS = null;
const sref = (sid, vkey, row) => `${sid}@${vkey}#${row}`;

/* Day by day (2026-12-10, user: "see if the strategies would take any trade for the day - if the other PC downloaded
   more than 1 day, show all the days it fetched"): every trading day in the data, newest first, with the data check of
   that day and, per strategy (newest version), its trades / no trade / not run yet. */
let DAYS_ALL = false;
function dayCell(d, sym) {
  const x = d[sym]; if (!x) return `<span class="pill L">${sym}: no data</span>`;
  const ok = x.rth_missing <= 5 && x.vol_pct >= 95;
  return `<span class="pill ${ok ? 'W' : 'L'}" title="1-minute bars that day / with a volume / 09:30-16:00 minutes missing">${sym} ${x.bars} bars · volume ${x.vol_pct}% · ${x.rth_missing ? x.rth_missing + ' min missing' : 'no gaps'}${x.early_close ? ' · early close (holiday)' : x.closed ? '' : ' · not closed yet'}</span>`;
}
function daysHtml(loaded) {
  const days = (INDEX.days || []).slice().reverse(), show = DAYS_ALL ? days : days.slice(0, 7), dl = INDEX.download || {};
  const head = dl.run ? `<p class="small">Last download: <b>${esc(String(dl.run).slice(0, 16).replace('T', ' '))} UTC</b>${dl.machine ? ' on ' + esc(dl.machine) : ''} · ${esc(dl.markets_ok)} markets OK${(dl.failures || []).length ? ` · <span class="pill L">${dl.failures.length} failed</span>` : ''}${(dl.warnings || []).length ? ` · <span class="pill L">${dl.warnings.length} warnings</span>` : ''}</p>${(dl.failures || []).concat(dl.warnings || []).map(f => `<p class="small mute">${esc(f)}</p>`).join('')}` : '';
  const rows = show.map(d => {
    const per = loaded.map(({s, v, vf}) => {
      const ts = vf.trades.filter(t => t.date === d.date);
      const cell = d.date > v.to ? '<span class="mute">not run yet</span>' : d.date < v.from ? '<span class="mute">-</span>'
        : ts.length ? ts.map(t => `<a href="#/t/${v.key}/${t.row}">${hm(t.entry_time)} ${esc(t.symbol)} ${side(t.direction)} <span class="pill ${rcls(t.R)}">${rtxt(t.R)}</span></a>`).join('<br>')
        : '<span class="mute">no trade</span>';
      return `<tr><td>${esc(s.title)} <span class="mute small">v${v.version}</span></td><td>${cell}</td></tr>`;
    }).join('');
    const wd = new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-GB', {weekday: 'short', timeZone: 'UTC'});
    return `<div class="card"><h2>${wd} ${esc(d.date)}</h2><p class="row small">${dayCell(d, 'ES')} ${dayCell(d, 'NQ')}</p><div class="scroll"><table class="t">${per}</table></div></div>`;
  }).join('');
  const more = days.length > show.length ? `<button class="btn ghost small" id="moredays">Show all ${days.length} days</button>` : '';
  return `<div class="card"><h2>Day by day</h2><p class="small mute">Every day in the data, newest first: did each strategy take a trade? Green data = 1-minute bars with volume and no gaps in 09:30-16:00 New York.</p>${head}</div>${rows}${more}`;
}

async function pageNew() {
  navOn('new');
  const blocks = [], loaded = [];
  for (const s of INDEX.strategies) {
    const v = s.versions[s.versions.length - 1]; if (!v) continue;
    let vf; try {vf = await load(`data/v/${v.key}.enc`)} catch (e) {continue}
    loaded.push({s, v, vf});
    const last = vf.trades.slice(-8).reverse();
    blocks.push(`<div class="card"><h2>${esc(s.title)} <span class="pill">v${v.version}</span></h2><p class="small mute">${esc(v.label)} · data to ${esc(v.to)}</p>
      <div class="scroll"><table class="t"><tr><th>date</th><th>time</th><th></th><th>entry</th><th>result</th><th>you</th></tr>${last.map(t => {
        const rv = reviewsFor(sref(s.id, v.key, t.row)); const ans = rv.find(r => r.kind === 'answer');
        return `<tr class="click" data-go="#/t/${v.key}/${t.row}"><td>${esc(t.date)}</td><td>${hm(t.entry_time)}</td><td>${esc(t.symbol)} ${side(t.direction)}</td>
          <td>${esc(KIND[t.entry_kind] || t.entry_kind || '')}</td><td><span class="pill ${rcls(t.R)}">${rtxt(t.R)}</span></td>
          <td>${ans ? esc(ans.take) : '<span class="mute">not answered</span>'}${rv.some(r => r.alt_ref) ? ' <span class="pill rev">REVIEWED</span>' : ''}</td></tr>`}).join('')}</table></div>
      <div class="row" style="margin-top:8px"><a class="btn ghost small" href="#/v/${v.key}">All trades of this version</a><a class="btn ghost small" href="#/s/${s.id}">All versions</a></div></div>`);
  }
  view().innerHTML = daysHtml(loaded) + `<div class="card"><h2>Newest trades</h2><p class="small mute">The newest trades of each strategy's newest version. Open one to see the chart and answer "would Ilan take it?".</p></div>` + blocks.join('');
  const mb = $('#moredays'); if (mb) mb.onclick = () => {DAYS_ALL = true; pageNew()};
  bindGo();
}
function yearsBars(py) {
  const ys = ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026'], mx = Math.max(1, ...ys.map(y => Math.abs(py[y] || 0)));
  return `<div class="years">${ys.map(y => {const v = py[y] || 0; return `<div class="yb"><div class="yv" style="height:${Math.round(40 * Math.abs(v) / mx)}px;background:${v > 0 ? 'var(--good)' : 'var(--bad)'}"></div><b>${v > 0 ? '+' : ''}${v.toFixed(1)}</b><span class="mute">${y}</span></div>`}).join('')}</div>`;
}
function pageStrategies() {
  navOn('strategies');
  view().innerHTML = INDEX.strategies.map(s => {const v = s.versions[s.versions.length - 1] || {}; const a = v.all || {};
    return `<div class="card"><div class="tradehead"><h2>${esc(s.title)}</h2><div class="row"><a class="btn small" href="#/s/${s.id}">Versions (${s.versions.length})</a>
      <a class="btn ghost small" href="#/edit/${s.id}">Change settings</a></div></div><p class="small mute">${esc(s.status)}${s.base ? ' · based on ' + esc(s.base) : ''}</p>
      ${v.version ? `<p class="small">Newest: v${v.version} ${esc(v.label)} · ${esc((v.summary || {}).trades)} trades · avg ${esc(a.mean_R)}R · ${esc(a.years_pos)}/8 years + · <b>${esc((v.summary || {}).verdict_all || '')}</b></p>${yearsBars(a.per_year || {})}` : '<p class="mute">not run yet</p>'}</div>`}).join('');
}
function pageStrategy(sid) {
  navOn('strategies');
  const s = stratOf(sid); if (!s) return notFound();
  view().innerHTML = `<div class="card"><div class="tradehead"><h2>${esc(s.title)}</h2><a class="btn ghost small" href="#/edit/${s.id}">Change settings</a></div>
    <p class="small mute">All data 2019-2026. Pass = every year positive, t ≥ 2, PF ≥ 1.1, positive with double costs.</p>
    <div class="scroll"><table class="t"><tr><th>v</th><th>what changed</th><th>trades</th><th>win</th><th>loss</th><th>avg R</th><th>years +</th><th>verdict</th></tr>
    ${s.versions.slice().reverse().map(v => {const m = v.summary || {}, a = v.all || {};
      return `<tr class="click" data-go="#/v/${v.key}"><td>v${v.version}</td><td style="white-space:normal;min-width:200px">${esc(v.label)}</td><td>${esc(m.trades)}</td><td>${esc(m.win_pct)}%</td><td>${esc(m.loss_pct)}%</td>
        <td class="${(a.mean_R || 0) > 0 ? 'pos' : 'neg'}">${esc(a.mean_R)}</td><td>${esc(a.years_pos)}/8</td><td><b>${esc(m.verdict_all || '')}</b></td></tr>`}).join('')}</table></div></div>`;
  bindGo();
}
async function pageVersion(vkey) {
  navOn('strategies');
  const [s, v] = verOf(vkey); if (!v) return notFound();
  view().innerHTML = '<p class="mute">loading…</p>';
  const vf = await load(`data/v/${vkey}.enc`);
  const f = store.get('dth_filter', {res: '', kind: '', rev: ''});
  const paint = () => {
    const rows = vf.trades.filter(t => (!f.res || rcls(t.R) === f.res) && (!f.kind || t.entry_kind === f.kind) &&
      (!f.rev || reviewsFor(sref(s.id, vkey, t.row)).length)).slice().reverse();
    $('#vt').innerHTML = `<tr><th>date</th><th>time</th><th></th><th>entry</th><th>result</th><th></th></tr>` + rows.map(t => {const rv = reviewsFor(sref(s.id, vkey, t.row));
      return `<tr class="click" data-go="#/t/${vkey}/${t.row}"><td>${esc(t.date)}</td><td>${hm(t.entry_time)}</td><td>${esc(t.symbol)} ${side(t.direction)}</td><td>${esc(KIND[t.entry_kind] || t.entry_kind || '')}</td>
        <td><span class="pill ${rcls(t.R)}">${rtxt(t.R)} ${esc(t.outcome)}</span></td><td>${rv.some(r => r.alt_ref) ? '<span class="pill rev">REVIEWED</span>' : rv.length ? '<span class="pill">answered</span>' : ''}</td></tr>`}).join('');
    $('#vn').textContent = `${rows.length} of ${vf.trades.length} trades`; bindGo();
  };
  const m = v.summary || {}, a = v.all || {};
  view().innerHTML = `<div class="card"><p class="small"><a href="#/s/${s.id}">← ${esc(s.title)}</a></p><h2>v${v.version} · ${esc(v.label)}</h2>
    <div class="kv"><div><span>trades</span><b>${esc(m.trades)}</b></div><div><span>win / loss</span><b>${esc(m.win_pct)}% / ${esc(m.loss_pct)}%</b></div>
    <div><span>avg R after costs</span><b>${esc(a.mean_R)}</b></div><div><span>years +</span><b>${esc(a.years_pos)}/8</b></div><div><span>verdict</span><b>${esc(m.verdict_all || '')}</b></div></div>
    ${yearsBars(a.per_year || {})}</div>
    <div class="card"><div class="row"><select id="f_res" style="width:auto"><option value="">all results</option><option value="W">wins</option><option value="L">losses</option><option value="E">break-even</option></select>
    <select id="f_kind" style="width:auto"><option value="">all entries</option><option value="ifvg">IFVG</option><option value="choch">CHoCH</option><option value="ilan_choch">Ilan CHoCH</option></select>
    <select id="f_rev" style="width:auto"><option value="">all trades</option><option value="1">reviewed / answered</option></select><span class="small mute" id="vn"></span></div>
    <div class="scroll"><table class="t" id="vt"></table></div></div>`;
  $('#f_res').value = f.res; $('#f_kind').value = f.kind; $('#f_rev').value = f.rev;
  ['res', 'kind', 'rev'].forEach(k => $('#f_' + k).onchange = e => {f[k] = e.target.value; store.set('dth_filter', f); paint()});
  paint();
}
async function pageTrade(vkey, row) {
  navOn('strategies');
  const [s, v] = verOf(vkey); if (!v) return notFound();
  const vf = await load(`data/v/${vkey}.enc`);
  const i = vf.trades.findIndex(t => t.row === row), t = vf.trades[i]; if (!t) return notFound();
  const prev = vf.trades[i - 1], next = vf.trades[i + 1];
  const me = sref(s.id, vkey, row), rv = reviewsFor(me), alt = rv.find(r => r.alt_ref);
  view().innerHTML = `<div class="card"><div class="tradehead"><a class="small" href="#/v/${vkey}">← ${esc(s.title)} v${v.version}</a>
      <div class="navbtns"><a class="btn ghost small" ${prev ? `href="#/t/${vkey}/${prev.row}"` : 'disabled'}>← Previous</a><a class="btn ghost small" ${next ? `href="#/t/${vkey}/${next.row}"` : 'disabled'}>Next →</a></div></div>
    <h2 style="margin-top:8px">${esc(t.date)} · ${esc(t.symbol)} ${side(t.direction)} · ${hm(t.entry_time)} NY ${alt ? '<span class="pill rev">REVIEWED</span>' : ''}</h2>
    <p class="small"><b>REAL trade (what the strategy did):</b> <span class="pill ${rcls(t.R)}">${rtxt(t.R)} ${esc(t.outcome)}</span> · ${esc(KIND[t.entry_kind] || t.entry_kind || '')} entry ${esc(t.entry)} · stop ${esc(t.stop)} · target ${esc(t.tp)} · exit ${esc(t.exit)} at ${hm(t.exit_time)}</p>
    <div id="ch1"></div></div>
    ${alt ? `<div class="card"><h2>REVIEWED trade <span class="pill rev">${esc(alt.by || 'review')}</span></h2><div id="altInfo" class="small mute">loading…</div><div id="ch2"></div></div>` : ''}
    <div class="card"><h3>Step by step</h3><ol class="steps">${(t.steps || []).map(x => `<li><b>${esc(x.time || '')}</b> ${esc(x.en)}<div class="he small mute">${esc(x.he || '')}</div></li>`).join('') || '<li class="mute">no steps stored for this version</li>'}</ol></div>
    <div class="card"><h3>Would Ilan take this trade? <span class="he" style="display:inline">· אילן היה לוקח?</span></h3>
      <div class="take"><button class="btn ghost small" data-take="yes">Yes</button><button class="btn ghost small" data-take="no">No</button><button class="btn ghost small" data-take="not sure">Not sure</button></div>
      <textarea id="ans" placeholder="Why? (Enter saves · Shift+Enter = new line)"></textarea><p class="small mute" id="ansMsg"></p>
      <div class="answers">${rv.map(r => `<div class="a"><span class="pill">${esc(r.kind === 'answer' ? 'Ilan: ' + (r.take || '') : r.by || r.kind)}</span> <span class="mute small">${esc(String(r.time || '').replace('T', ' ').slice(0, 16))}</span>\n${esc(r.text || '')}</div>`).join('') || '<p class="mute small">No answers yet.</p>'}</div></div>`;
  let take = null;
  $$('[data-take]').forEach(b => b.onclick = () => {take = b.dataset.take; $$('[data-take]').forEach(x => x.classList.toggle('on', x === b))});
  $('#ans').addEventListener('keydown', async e => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault();
    const text = $('#ans').value.trim(); if (!text && !take) {$('#ansMsg').textContent = 'pick Yes / No / Not sure or write why'; return}
    $('#ansMsg').textContent = 'saving…';
    try {const msg = await send({kind: 'answer', ref: me, version_key: vkey, sid: s.id, row, take: take || '', text});
      $('#ansMsg').textContent = msg; $('#ans').value = ''; await inbox(true); pageTrade(vkey, row)}
    catch (err) {$('#ansMsg').textContent = err.message}
  });
  let sx = null; view().ontouchstart = e => {sx = e.touches[0].clientX}; view().ontouchend = e => {
    if (sx == null || e.target.closest('.chartbox')) return; const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (dx > 90 && prev) location.hash = `#/t/${vkey}/${prev.row}`; if (dx < -90 && next) location.hash = `#/t/${vkey}/${next.row}`};
  await tradeChart($('#ch1'), t);
  if (alt) {
    const [asid, rest] = alt.alt_ref.split('@'), [akey, arow] = rest.split('#');
    try {const af = await load(`data/v/${akey}.enc`), at = af.trades.find(x => x.row === +arow), [, av] = verOf(akey);
      $('#altInfo').innerHTML = `<b>${esc(av ? 'v' + av.version + ' ' + av.label : akey)}</b><br>${esc(at.date)} ${hm(at.entry_time)} NY · <span class="pill ${rcls(at.R)}">${rtxt(at.R)} ${esc(at.outcome)}</span> · ${esc(KIND[at.entry_kind] || at.entry_kind || '')} entry ${esc(at.entry)} · stop ${esc(at.stop)} · target ${esc(at.tp)} · exit ${esc(at.exit)} at ${hm(at.exit_time)}`;
      await tradeChart($('#ch2'), at)} catch (e) {$('#altInfo').textContent = 'the reviewed trade is not on the site yet'}
  }
}
function pageEdit(sid) {
  navOn('strategies');
  const s = stratOf(sid); if (!s) return notFound();
  const q = INDEX.quick || [];
  const field = ([k, n, t]) => {const cur = s.settings[k];
    let inp;
    if (t === 'bool') inp = `<select data-k="${k}"><option value="">(keep: ${esc(cur)})</option><option value="true">yes</option><option value="false">no</option></select>`;
    else if (t === 'num') inp = `<input type="text" data-k="${k}" placeholder="(keep: ${esc(cur)})">`;
    else inp = `<select data-k="${k}"><option value="">(keep: ${esc(cur)})</option>${t.map(o => `<option value='"${o}"'>${esc(o)}</option>`).join('')}</select>`;
    return `<label class="small">${esc(n)} <code>${k}</code>${inp}</label>`};
  view().innerHTML = `<div class="card"><p class="small"><a href="#/s/${s.id}">← ${esc(s.title)}</a></p><h2>Change ${esc(s.title)}</h2>
    <p class="small mute">Every change becomes a NEW version that runs on all the data in the cloud (about 30-40 minutes). The old versions stay.</p>
    <div class="grid">${q.filter(x => x[0] in s.settings).map(field).join('')}</div>
    <label class="small">Other settings, one per line: <code>name = value</code><textarea id="extra"></textarea></label>
    <label class="small">Name of this version<input type="text" id="label" placeholder="e.g. no break-even, NQ only"></label>
    <div class="row" style="margin-top:8px"><button class="btn" id="runBtn">Run as a new version</button><span class="small mute" id="runMsg"></span></div></div>
    <div class="card"><h3>Waiting / running</h3><div id="runs" class="small mute">loading…</div></div>`;
  $('#runBtn').onclick = async () => {
    const set = {};
    $$('[data-k]').forEach(e => {if (e.value !== '') {try {set[e.dataset.k] = JSON.parse(e.value)} catch (x) {set[e.dataset.k] = e.value}}});
    $('#extra').value.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {const i = l.indexOf('='); if (i > 0) {const v = l.slice(i + 1).trim(); try {set[l.slice(0, i).trim()] = JSON.parse(v)} catch (x) {set[l.slice(0, i).trim()] = v}}});
    if (!Object.keys(set).length) {$('#runMsg').textContent = 'change at least one setting'; return}
    try {$('#runMsg').textContent = await send({kind: 'run', sid, set, label: $('#label').value || Object.entries(set).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')});
      if (TOKEN) {try {await gh('POST', `/repos/${REPO}/actions/workflows/worker.yml/dispatches`, {ref: 'main'}); $('#runMsg').textContent += ' · the cloud worker was started'} catch (e) {}}
      await inbox(true); runs()} catch (e) {$('#runMsg').textContent = e.message}
  };
  const runs = async () => {const ib = await inbox(); const r = ib.filter(x => x.kind === 'run' && x.sid === sid);
    $('#runs').innerHTML = r.length ? r.map(x => `<div>${esc(x.time)} · ${esc(x.label)} · ${esc((INDEX.jobs || {})[x.id] || 'waiting for the cloud worker')}</div>`).join('') : 'nothing waiting'};
  runs();
}
async function pagePaper() {
  navOn('paper');
  let p; try {p = await load('data/paper.enc')} catch (e) {p = {cases: []}}
  view().innerHTML = (p.note ? `<div class="banner">${esc(p.note)}</div>` : '') + (p.cases || []).filter(c => c.state).map(c => {const s = c.state;
    return `<div class="card"><h2>${esc(c.label)} ${c.main ? '<span class="pill">main</span>' : ''}</h2><div class="kv"><div><span>balance</span><b>${esc(s.balance)}</b></div><div><span>phase</span><b>${esc(s.phase)}</b></div><div><span>last day</span><b>${esc(s.last_day)}</b></div></div>
      <div class="scroll"><table class="t"><tr><th>date</th><th>sym</th><th>setup</th><th></th><th>$</th><th>why out</th></tr>${(s.trades || []).slice(-20).reverse().map(t => `<tr><td>${esc(t.date)}</td><td>${esc(t.sym)}</td><td>${esc(t.setup)}</td><td>${t.side > 0 ? '▲' : '▼'}</td><td class="${t.usd > 0 ? 'pos' : 'neg'}">${esc(t.usd)}</td><td>${esc(t.reason)}</td></tr>`).join('')}</table></div></div>`}).join('') || '<div class="card mute">No paper trading data on the site yet.</div>';
}
function notFound() {view().innerHTML = '<div class="card">Not found. <a href="#/new">Back</a></div>'}
function bindGo() {$$('[data-go]').forEach(r => r.onclick = () => {location.hash = r.dataset.go})}

async function route() {
  const h = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (h[0] === 'strategies') pageStrategies();
    else if (h[0] === 's') pageStrategy(h[1]);
    else if (h[0] === 'v') await pageVersion(h[1]);
    else if (h[0] === 't') await pageTrade(h[1], +h[2]);
    else if (h[0] === 'edit') pageEdit(h[1]);
    else if (h[0] === 'paper') await pagePaper();
    else await pageNew();
    window.scrollTo(0, 0);
  } catch (e) {view().innerHTML = `<div class="card bad">${esc(e.message)}</div>`}
}

/* ------------------------------------------------------------------ start */
async function start(raw) {
  KEY = await C.importKey(raw);
  try {STATUS = await (await fetch('data/status.json', {cache: 'no-store'})).json()} catch (e) {STATUS = {}}
  INDEX = await load('data/index.enc');
  try {REVIEWS = await load('data/reviews.enc')} catch (e) {REVIEWS = []}
  try {TOKEN = new TextDecoder().decode(await C.openSealed(KEY, await fetchBuf('data/token.enc', STATUS.published)))} catch (e) {TOKEN = null}
  $('#login').hidden = true; $('#app').hidden = false;
  $('#syncBtn').onclick = syncNow;
  $('#logout').onclick = () => {store.del('dth_key'); location.reload()};
  await inbox(); flushPending(); syncStatus();
  window.addEventListener('hashchange', route); route();
}
const browser = () => (navigator.userAgent.match(/(Edg|EdgA|CriOS|FxiOS|SamsungBrowser|Chrome|Firefox|Version)\/[\d.]+/) || [''])[0] +
  (/iPhone|iPad/.test(navigator.userAgent) ? ' iOS' : /Android/.test(navigator.userAgent) ? ' Android' : '');
$('#loginForm').onsubmit = async e => {
  e.preventDefault(); const msg = $('#loginMsg'); msg.textContent = 'checking…';
  let raw;
  try {raw = await login($('#pw').value, $('#remember').checked)}
  catch (err) {msg.textContent = err.wrong ? 'Wrong password (the lock does not open with what was typed - tap the eye to see it).'
      : `Could not log in: ${err.name || ''} ${err.message || err} (${browser()})`; return}
  try {await start(raw)}
  catch (err) {msg.textContent = `Password OK, but loading the data failed: ${err.name || ''} ${err.message || err} (${browser()})`}
};
$('#eye').onclick = () => {const p = $('#pw'); p.type = p.type === 'password' ? 'text' : 'password'};
keyfile().then(kf => {if (kf.changed) $('#pwChanged').textContent = 'Password last changed: ' +
  new Date(kf.changed).toLocaleString('en-GB', {dateStyle: 'medium', timeStyle: 'short'})}).catch(() => {});
const k = savedKey();
if (k) start(C.b64d(k)).catch(e => {store.del('dth_key'); $('#loginMsg').textContent = 'Please log in again (' + (e && e.message || e) + ')'});
})();
