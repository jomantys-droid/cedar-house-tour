// The Cedar House, v3: one scroll flies the camera. An image sequence is drawn to one canvas; the page only supplies the scroll length.
import { words, labelsRest, buttons } from './fx.js';
// Rules this file keeps (each was learned the hard way on the owner's iPhone):
//  - the picture layer is sized to the large viewport in CSS and never measured again: Safari's address bar must not change it (the canvas is never resized);
//  - decoded pictures stay under a memory budget (72 MB on a phone), spent around the position, ahead of the scroll first;
//  - the picture follows the scroll with an eased follower and blends the two nearest decoded frames, so every refresh shows a new picture and a flick eases;
//  - text shows at rests only.

let debug = null;
const $ = (s, el = document) => el.querySelector(s);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const doc = document.documentElement;
const motion = doc.classList.contains('js');
const debugOn = new URLSearchParams(location.search).has('debug');
const portrait = matchMedia('(orientation: portrait)');

// ---------------------------------------------------------------- the manifest and the frames
const manifestEl = document.getElementById('manifest');
const manifest = manifestEl && manifestEl.textContent.trim().startsWith('{') ? JSON.parse(manifestEl.textContent) : await fetch('manifest.json').then((r) => r.json()); // inline: one round trip fewer
const CH = manifest.chapters;
// Scroll length of each chapter, in 'chapter units' (a chapter of 210 frames scrolls 1.4 times as far as one of 150, so the picture moves at one rate everywhere).
const W = CH.map((c) => c.weight || 1), B = [0];
W.forEach((w, i) => B.push(B[i] + w));
const TOTAL = B[B.length - 1];
const toG = (P) => { P = clamp(P, 0, TOTAL); let c = 0; while (c < CH.length - 1 && P >= B[c + 1]) c++; return c + (P - B[c]) / W[c]; }; // scroll -> position on the flight: chapter index + progress in it
const yOfG = (G) => { const c = clamp(Math.floor(G), 0, CH.length - 1); return (B[c] + (G - c) * W[c]) * chPx; };
const phone = () => portrait.matches;
// ?scale=0.75 decodes every picture smaller (less to decode and hold: more pictures held, less work per picture, a little softer): for comparing on the phone
const scaleParam = new URLSearchParams(location.search).get('scale');
let SCALE = clamp(Number(scaleParam) || 1, 0.4, 1); // normal pictures; if this phone decodes slowly the page drops to 0.75 by itself (unless ?scale= is given)
// A phone keeps its small budget when it is turned sideways: the budget follows the device, not the orientation.
const isPhone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) <= 600;
const BUDGET = () => (isPhone ? 72e6 : 200e6);
let side = phone() ? 'p' : 'l';
let off = [], total = 0;      // first global index of each chapter, all frames (of the side in use)
let files = [];               // global index -> Blob (arrived)
let bitmaps = new Map();      // global index -> ImageBitmap (decoded)
let busy = new Set();
let depoch = 0;               // a change of side or decode size drops the pictures in flight; the downloads are kept
let fw = 720, fh = 1200;
// One store per side (p = the tall pictures, l = the wide ones): what has arrived, what is in flight, where the scheduler is. A phone that is turned keeps both.
const stores = {};
let st = null;
const orders = (sd) => CH.map((c) => {
  const n = c[sd].n, all = [...Array(n).keys()], seen = new Set();
  const tier = (list) => list.filter((i) => !seen.has(i) && seen.add(i));
  return [tier([0, n - 1]), tier(all.filter((i) => i % 8 === 0)), tier(all.filter((i) => i % 4 === 0)), tier(all.filter((i) => i % 2 === 0)), tier(all)];
});
function mk(sd) {
  const offs = []; let tot = 0;
  for (const c of CH) { offs.push(tot); tot += c[sd].n; }
  return { sd, offs, total: tot, files: new Array(tot), arrived: 0, inflight: new Set(), cursor: CH.map(() => [0, 0, 0, 0, 0]), plan: orders(sd) };
}
const chapterIn = (offs, g) => { let c = CH.length - 1; while (offs[c] > g) c--; return c; };
const chapterOf = (g) => chapterIn(off, g);
const urlOf = (s_, g) => { const c = chapterIn(s_.offs, g); return `c${c + 1}/${s_.sd}/${String(g - s_.offs[c]).padStart(3, '0')}.webp`; };
function layout() {
  st = stores[side] ||= mk(side);
  off = st.offs; total = st.total; files = st.files;
  fw = Math.round(CH[0][side].w * SCALE); fh = Math.round(CH[0][side].h * SCALE);
  for (const b of bitmaps.values()) b.close?.();
  bitmaps = new Map(); busy = new Set(); depoch++;
}
layout();
const maxBitmaps = () => clamp(Math.floor(BUDGET() / (fw * fh * 4)) - 1, 8, 60); // one more is always mid-decode

// ---------------------------------------------------------------- state shared with the debug overlay
const S = { f: 0, target: 0, G: 0, drawn: 0, key: '', draws: 0, loaded: 0, firstStill: 0, firstDraw: 0, decodes: [], fails: 0, lastFail: '', held: [], drawMs: [], stale: 0, lastScroll: 0, scrollY: 0, turns: [], flowDraws: 0, flowMs: [], flowBytes: 0, flowOn: false };
window.__flight = S;
S.yOfG = (G) => yOfG(G);

// ---------------------------------------------------------------- delivery: what to download next
// First the pictures right at the position (after a turn or a jump they are what is missing), then per chapter: the two rest frames, every 8th, 4th,
// 2nd, and the odd ones, the nearest chapter first. Before the first scroll only the landing's share is fetched (under 3 MB); the rest is fetched as you go.
// A phone that holds everything for its own side then fetches the coarse frames (rest frames and every 8th) of the other side too, so that turning it
// has something to show at once.
const LANDING_CAP = 2.3e6; // plus what is in flight when it is reached: under 3 MB
let started = false, fetching = 0;
const curChapter = () => clamp(Math.floor(S.G + 0.0001), 0, CH.length - 1);
function nextFetch(s_, maxTier) {
  const k = curChapter();
  if (s_ === st) {
    const at = Math.round(S.f);
    for (const d of [0, 1, -1, 2, -2, 3, -3]) { const g = at + d; if (g >= 0 && g < s_.total && !s_.files[g] && !s_.inflight.has(g)) return { g, ci: chapterIn(s_.offs, g), t: -1, pri: -1 }; }
  }
  let best = null;
  CH.forEach((c, ci) => {
    for (let t = 0; t <= maxTier; t++) {
      const list = s_.plan[ci][t];
      while (s_.cursor[ci][t] < list.length && (s_.files[s_.offs[ci] + list[s_.cursor[ci][t]]] || s_.inflight.has(s_.offs[ci] + list[s_.cursor[ci][t]]))) s_.cursor[ci][t]++;
      if (s_.cursor[ci][t] >= list.length) continue;
      const dist = ci >= k ? ci - k : k - ci + 0.6;
      const pri = dist * 1.5 + t;
      if (!best || pri < best.pri) best = { ci, t, pri };
      break;
    }
  });
  return best;
}
function pump() {
  while (fetching < 6) {
    if (!started && S.loaded >= LANDING_CAP) return;
    let sj = st, job = nextFetch(st, 4);
    if (!job && isPhone && started && fetching < 3) { sj = stores[side === 'p' ? 'l' : 'p'] ||= mk(side === 'p' ? 'l' : 'p'); job = nextFetch(sj, 1); }
    if (!job) return;
    const { ci, t } = job, g = job.g ?? sj.offs[ci] + sj.plan[ci][t][sj.cursor[ci][t]++];
    sj.inflight.add(g); fetching++;
    fetch(urlOf(sj, g)).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then((b) => {
      S.loaded += b.size; sj.files[g] = b; sj.arrived++;
      if (sj === st) { want(); wake(); }
    }).catch(() => { if (t >= 0) sj.cursor[ci][t] = 0; }).finally(() => { sj.inflight.delete(g); fetching--; setTimeout(pump, 0); });
  }
}

// ---------------------------------------------------------------- decoding: a window of pictures around the position, ahead of the scroll first
let dir = 1, wantKey = '', wanted = [];
function window_() {
  const cap = maxBitmaps(), pos = Math.round(S.f);
  const key = `${pos}|${dir}|${cap}|${st.arrived}`;
  if (key === wantKey) return wanted;
  wantKey = key;
  const ahead = Math.round(cap * 0.7), behind = cap - ahead - 1; // the whole budget, mostly ahead of the finger
  const out = [];
  if (files[pos]) out.push(pos);
  // walk outwards counting only frames that have arrived: a sparse set still sees far
  for (let d = pos + dir, n = 0; n < ahead && d >= 0 && d < total; d += dir) if (files[d]) { out.push(d); n++; }
  for (let d = pos - dir, n = 0; n < behind && d >= 0 && d < total; d -= dir) if (files[d]) { out.push(d); n++; }
  return (wanted = out);
}
// A phone that takes long to decode (p95 over 30 ms in the first seconds) gets smaller pictures: less to decode, upload and hold.
let speedChecked = !!scaleParam;
function checkSpeed() {
  if (speedChecked || S.decodes.length < 10) return;
  speedChecked = true;
  const d = S.decodes.slice(2, 10).sort((a, b) => a - b), p95 = d[Math.floor(d.length * 0.95)];
  S.scaleAuto = p95;
  if (p95 > 30) { SCALE = 0.75; S.scale = SCALE; applyScale(); }
}
function applyScale() {
  fw = Math.round(CH[0][side].w * SCALE); fh = Math.round(CH[0][side].h * SCALE);
  for (const b of bitmaps.values()) b.close?.();
  bitmaps = new Map(); busy = new Set(); depoch++; // the arrived files stay; pictures in flight are dropped
  wantKey = ''; S.key = ''; sizeCanvases(true);
  want(); wake();
}
function want() {
  const w = window_(), set = new Set(w);
  for (const [g, b] of bitmaps) if (!set.has(g)) { b.close?.(); bitmaps.delete(g); }
  for (const g of w) {
    if (busy.size >= 3) break;
    if (bitmaps.has(g) || busy.has(g)) continue;
    busy.add(g);
    const ep = depoch, t0 = performance.now();
    createImageBitmap(files[g], SCALE < 1 ? { resizeWidth: fw, resizeHeight: fh, resizeQuality: 'medium' } : undefined).then((b) => {
      busy.delete(g);
      S.scale = SCALE; S.decodes.push(performance.now() - t0); checkSpeed(); if (S.decodes.length > 400) S.decodes.shift();
      if (ep !== depoch || !wanted.includes(g)) return b.close();
      bitmaps.set(g, b);
      want(); wake();
    }, (e) => { busy.delete(g); S.fails++; S.lastFail = String(e && (e.name || e.message) || e); });
  }
}

// ---------------------------------------------------------------- drawing
const stageEl = $('#stage');
let reel = $('#reel'), reel2 = $('#reel2'), ctx = null, ctx2 = null, oldPair = null;
// ---- motion-aware blend (v3.3 test): chapters with flow maps (manifest chapter.flow) blend by warping along the flow in a WebGL canvas above the pair; ?flow=0 turns it off
const flowParam = new URLSearchParams(location.search).get('flow');   // 0: off; force: on and never drops back; default: on, drops back to the cross-fade if refreshes run late
const FLOW_ANY = flowParam !== '0' && CH.some((c) => c.flow); // every chapter with flow maps blends along them
let flowLate = [];
const flowSync = new URLSearchParams(location.search).get('flowsync') === '1';
let fb = null, glc = null, glOK = null; // glOK: null = not tried, true = on, false = off for good (no WebGL, or the refreshes ran late)
if (FLOW_ANY) { try { fb = (await import('./flowblend.js')).makeFlowBlend(); } catch { fb = null; } }
const flowFiles = {}, flowStarted = {}, flowBmps = new Map(), flowBusy = new Set(); // keyed by side + chapter, e.g. 'p2'
async function flowFetch(sd, c) {
  const sc = sd + c; flowStarted[sc] = true; flowFiles[sc] = [];
  const n = CH[c].flow[sd].n; let next = 0;
  const worker = async () => { while (next < n) { const k = next++; try { const r = await fetch(`c${c + 1}/f${sd}/${String(k).padStart(3, '0')}.webp`); const b = await r.blob(); S.flowBytes += b.size; flowFiles[sc][k] = b; } catch { /* a missing map: that pair cross-fades */ } } };
  await Promise.all([worker(), worker(), worker()]);
}
let glFailed = false;
function ensureGL() {
  if (glc || glFailed || !fb) return !!glc;
  const c = document.createElement('canvas'); c.className = 'reel gl'; c.setAttribute('aria-hidden', 'true'); c.style.display = 'none'; c.width = fw; c.height = fh;
  if (fb.attach(c)) { glc = c; stageEl.insertBefore(glc, reel2.nextSibling); glOK = true; } else glFailed = true;
  S.glRenderer = fb.renderer;
  return !!glc;
}
function flowLoad(c, k) { // is the flow map of pair k of chapter c decoded? asks for it and the next ones; null until it is
  const sc = side + c;
  if (!flowStarted[sc]) flowFetch(side, c);
  // the next chapter's maps start loading when this one is past half way
  const nc = c + dir; if (nc >= 0 && nc < CH.length && CH[nc].flow && !flowStarted[side + nc] && (dir > 0 ? k > CH[c].flow[side].n / 2 : k < CH[c].flow[side].n / 2)) flowFetch(side, nc);
  const key = (kk) => `${sc}:${kk}`;
  for (let i = 0; i <= 12; i++) {
    const kk = k + i * dir; if (kk < 0 || kk >= CH[c].flow[side].n) break;
    if (!flowBmps.has(key(kk)) && flowFiles[sc][kk] && !flowBusy.has(key(kk))) {
      flowBusy.add(key(kk));
      createImageBitmap(flowFiles[sc][kk], { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then((bm) => { flowBmps.set(key(kk), bm); flowBusy.delete(key(kk)); }, () => flowBusy.delete(key(kk)));
    }
  }
  for (const [kk, bm] of flowBmps) { const [a, b] = kk.split(':'); if (a !== sc || Math.abs(Number(b) - k) > 40) { bm.close(); flowBmps.delete(kk); } }
  return flowBmps.get(key(k)) || null;
}
const still = $('#still');
reel.classList.add('reel'); reel2.classList.add('reel', 'b');
let idA = -1, idB = -1, opB = '0';
// The canvases are sized once. When the screen turns (or the decode size changes) a NEW pair is made and the old pair stays on screen, showing the last
// picture, until the new pair has drawn its first one: a turn never shows a blank.
function sizeCanvases(fresh) {
  if (fresh && reel) {
    if (oldPair) oldPair.forEach((c) => c.remove());
    oldPair = [reel, reel2, glc].filter(Boolean);
    reel = document.createElement('canvas'); reel2 = document.createElement('canvas');
    reel.className = 'reel'; reel2.className = 'reel b';
    reel.setAttribute('aria-hidden', 'true'); reel2.setAttribute('aria-hidden', 'true');
    stageEl.insertBefore(reel, oldPair[0].nextSibling); stageEl.insertBefore(reel2, reel.nextSibling);
    opB = '0';
  }
  reel.width = reel2.width = fw; reel.height = reel2.height = fh; idA = idB = -1;
  glc = null; // the WebGL canvas is made when a picture of the flow chapter first needs it (ensureGL), so the other chapters and a turn there do not pay for it
  if (motion) { ctx = reel.getContext('2d', { alpha: false }); ctx2 = reel2.getContext('2d', { alpha: false }); }
}
sizeCanvases();
// The two pictures a moment is blended from: the nearest decoded ones before and after it, in the SAME chapter. Never across a cut (the end of one
// chapter and the start of the next are different shots) and never after a jump to another chapter. ?blend=0 turns the blend off (nearest picture only).
const blendOn = new URLSearchParams(location.search).get('blend') !== '0';
function nearest(f) {
  let lo = -1, hi = -1;
  const fl = Math.floor(f), c = chapterOf(Math.min(total - 1, Math.max(0, fl))), first = off[c], end = off[c] + CH[c][side].n - 1;
  for (let d = 0; d <= 14 && lo < 0; d++) if (fl - d >= first && bitmaps.has(fl - d)) lo = fl - d;
  for (let d = (f === fl ? 0 : 1); d <= 14 && hi < 0; d++) if (fl + d <= end && bitmaps.has(fl + d)) hi = fl + d;
  return [lo, hi];
}
// The lower picture is drawn on canvas 1, the upper on canvas 2, and the blend is canvas 2's opacity: the compositor mixes them, so a refresh that
// stays between the same two pictures costs the page one style change, not two full-size drawings. A drawing happens only when a picture changes.
function draw(f) {
  let [lo, hi] = nearest(f);
  if (lo < 0 && hi < 0) { S.stale++; return false; }
  if (lo < 0) lo = hi;
  if (hi < 0 || hi === lo) hi = -1;
  let frac = hi < 0 ? 0 : Math.round(clamp((f - lo) / (hi - lo)) * 128) / 128;
  if (!blendOn && hi >= 0) { if (frac >= 0.5) lo = hi; hi = -1; frac = 0; }
  let useFlow = false, fbm = null, fk = 0, fc = -1;
  if (fb && glOK !== false && hi === lo + 1 && frac > 0 && frac < 1 && CH[fc = chapterOf(lo)].flow && ensureGL()) { fk = lo - off[fc]; fbm = flowLoad(fc, fk); useFlow = !!fbm; }
  const key = `${lo}:${hi}:${frac}:${useFlow ? 1 : 0}`;
  S.drawn = hi < 0 ? lo : lo + frac * (hi - lo);
  if (key === S.key) return true;
  S.key = key;
  const t0 = performance.now();
  let drew = false;
  if (useFlow) {
    const fl = CH[fc].flow, c = CH[fc][side];
    useFlow = fb.render(lo, bitmaps.get(lo), hi, bitmaps.get(hi), fc * 1e4 + fk + (side === 'p' ? 0 : 1e6), fbm, frac, c.w, c.h, fl.vmax, flowSync);
    if (useFlow) { glc.style.display = ''; drew = true; S.flowDraws++; S.flowMs.push(performance.now() - t0); if (S.flowMs.length > 600) S.flowMs.shift(); }
  }
  S.flowOn = useFlow;
  if (!useFlow) {
    if (idA !== lo) { ctx.drawImage(bitmaps.get(lo), 0, 0); idA = lo; drew = true; }
    if (hi >= 0 && idB !== hi) { ctx2.drawImage(bitmaps.get(hi), 0, 0); idB = hi; drew = true; }
    const o = hi < 0 ? '0' : frac.toFixed(3);
    if (o !== opB) { reel2.style.opacity = opB = o; }
    if (glc && glc.style.display !== 'none') glc.style.display = 'none';
  }
  if (drew) { S.draws++; S.drawMs.push(performance.now() - t0); if (S.drawMs.length > 600) S.drawMs.shift(); }
  if (oldPair) { oldPair.forEach((c) => c.remove()); oldPair = null; }
  if (S.turn) { const t = S.turn; S.turn = null; S.turns.push({ from: t.from, to: t.to, before: +t.before.toFixed(1), after: +S.f.toFixed(1), ms: Math.round(performance.now() - t.t0) }); }
  if (!S.firstDraw) { S.firstDraw = performance.now(); doc.classList.add('reel-on'); }
  return true;
}

// ---------------------------------------------------------------- the scroll
let chPx = 1;
const track = $('#track'), stage = $('#stage');
// ?ch=N: screens of scroll per chapter (default 5, was 3.8). More screens = a gentler picture speed (one swipe plays fewer frames).
const chParam = Number(new URLSearchParams(location.search).get('ch'));
if (chParam >= 1 && chParam <= 30) doc.style.setProperty('--ch', `${chParam * 100}${CSS.supports('height', '100lvh') ? 'lvh' : 'vh'}`);
track.style.height = `calc(var(--ch) * ${TOTAL} + 100vh)`; track.style.height = `calc(var(--ch) * ${TOTAL} + 100lvh)`;
function measure() { chPx = (track.offsetHeight - stage.offsetHeight) / TOTAL; }
// Position on the timeline: chapter c plays while G goes c .. c+1, and its last fifth is a rest (the picture holds, its words show).
const REST = 0.8;
const PACE = new URLSearchParams(location.search).get('pace') !== '0'; // ?pace=0: pictures at an even rate (before v3.4)
// Pace (v3.4): each chapter's measured motion per picture (manifest chapter.motion, mean 1, from the film by optical flow) is smoothed
// over ?ps pictures and floored at ?pf, so the visible motion per scroll is even but the picture rate never runs away in near-still parts.
{ const q = new URLSearchParams(location.search), pf = Number(q.get('pf') || 0.15), ps = Number(q.get('ps') || 3); // chosen by motion-qc 2026-12-06 (doorway: held 8% -> 0, max jump 4.8% -> 0.8%)
  for (const c of CH) { if (!c.motion) continue; const mo = c.motion, k = Math.max(1, ps | 0), sm = mo.map((_, i) => { let a = 0, n = 0; for (let j = Math.max(0, i - (k >> 1)); j <= Math.min(mo.length - 1, i + (k >> 1)); j++) { a += mo[j]; n++; } return Math.max(pf, a / n); });
    const cum = [0]; for (const x of sm) cum.push(cum.at(-1) + x); c.pace = cum.map((x) => x / cum.at(-1)); } }
const ease = (x) => x * x * x * (x * (x * 6 - 15) + 10); // smootherstep: speed 0 at both ends
function frameAt(G) {
  const g = clamp(G, 0, CH.length), c = g <= 0 ? 0 : clamp(Math.ceil(g - 0.002) - 1, 0, CH.length - 1), u = g - c; // an exact whole number is the END of the chapter before (its rest)
  const n = CH[c][side].n, x = ease(clamp(u / REST)), pace = PACE && CH[c].pace;
  if (!pace || pace.length !== n) return off[c] + (n - 1) * x;
  // constant visual speed: pace[k] = share of the chapter's measured motion done by picture k; find where x falls
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pace[mid] <= x) lo = mid; else hi = mid; }
  const span = pace[hi] - pace[lo];
  return off[c] + lo + (span > 0 ? clamp((x - pace[lo]) / span) : 0);
}
let snap = false, last = 0, running = false, runUntil = 0;
// The picture follows the scroll at a limited speed: CAP pictures a second at most (default 36 = 1.5 x the film's own 24, under 1 picture per refresh at 60 Hz,
// so no picture is skipped), speeding up and braking at ACCEL x CAP pictures/s^2 along v = sqrt(2 A d): it stops ON the target in about 0.1-0.25 s (no long exponential crawl).
// ?cap=N (6-200) for comparing; the old follower was exponential (0.085 s) with a cap of 100.
const capParam = Number(new URLSearchParams(location.search).get('cap'));
const qs = new URLSearchParams(location.search), FEEL_OLD = qs.get('feel') === 'old';
// ?st=S: the spring's settle time in seconds (0.05-1, default 0.16): lower = lighter and quicker, higher = heavier and floatier. ?feel=old = the braking follower of v3.1-v3.3.
const stParam = Number(qs.get('st')), SMOOTH = stParam >= 0.05 && stParam <= 1 ? stParam : 0.16;
const CAP = capParam >= 6 && capParam <= 200 ? capParam : (FEEL_OLD ? 36 : 60), ACCEL = 4; // 60: the feel the owner approved ("Better"); cap 40 measured no different // CAP counts MASTER frames a second: a chapter with in-between pictures (step 2) moves 2 x CAP pictures a second
S.cap = CAP;
const stepAt = (f) => CH[chapterOf(clamp(Math.floor(f), 0, total - 1))].step || 1; // pictures per master frame at picture f
// picture position -> master frame position on B1's camera path (continuous): crop.json and steps.json are indexed by master frame
// v3.5: the 'master frame' is the film frame (48 fps) of the grey film: chapter.film0 = film frame of the chapter's first picture, chapter.fper = film frames per picture
const mf = (f) => { const c = chapterOf(clamp(Math.floor(f), 0, total - 1)); return (CH[c].film0 || 0) + (f - off[c]) * (CH[c].fper || 1); };
S.mf = mf;
let vel = 0, labels = null, labelsBusy = false;
const barDone = [];
let lastTarget = 0;
function tick(time) {
  running = false;
  const dt = clamp((time - last) / 1000, 0.001, 0.05) || 0.016;
  last = time;
  const y = scrollY;
  if (y !== S.scrollY) { S.scrollY = y; S.lastScroll = time; }
  S.G = toG(y / chPx);
  if (innerWidth === width) S.goodG = S.G; // the position on the flight as long as the window width is the one we measured for
  const tg = S.force != null ? S.force : frameAt(S.G); // S.force: a test hook (a picture position to hold)
  S.target = tg;
  if (snap || S.force != null) { S.f = tg; vel = 0; snap = false; } else {
    const diff = tg - S.f;
    if (diff) dir = diff > 0 ? 1 : -1;
    // never run ahead of the decoded pictures: the aim stops at the last decoded one in the direction of travel (gaps up to 8 are bridged by the blend)
    let aim = tg;
    if (Math.abs(diff) > 0.5) {
      let reach = Math.round(S.f), gap = 0;
      for (let d = Math.round(S.f) + dir; d >= 0 && d < total && gap <= 8; d += dir) { if (bitmaps.has(d)) { reach = d; gap = 0; } else gap++; if ((d - tg) * dir >= 0) break; }
      aim = dir > 0 ? Math.min(tg, reach) : Math.max(tg, reach);
    }
    const cp = CAP * stepAt(S.f), d = aim - S.f, ad = Math.abs(d);
    if (FEEL_OLD) {
      const A = cp * ACCEL, vd = Math.min(cp, Math.sqrt(2 * A * ad)) * Math.sign(d); // the fastest speed from which the picture can still stop on the aim
      vel += clamp(vd - vel, -A * dt, A * dt);
      const nf = S.f + vel * dt;
      if (ad < 0.003 || (nf - aim) * (S.f - aim) < 0) { S.f = aim; vel = 0; } else S.f = nf; // arrives on the aim: no crossing, no chatter
    } else {
      // A critically damped spring (smooth damp): it picks up and settles softly, with no hard stop at the end. The distance it
      // chases is limited to cp * SMOOTH, so the speed stays near cp pictures a second at most.
      const w = 2 / SMOOTH, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const ch = clamp(S.f - aim, -cp * SMOOTH, cp * SMOOTH), to = S.f - ch, t = (vel + w * ch) * dt;
      vel = (vel - w * t) * e;
      let nf = to + (ch + t) * e;
      if ((aim - S.f > 0) === (nf > aim)) { nf = aim; vel = 0; } // never crosses the aim
      if (Math.abs(nf - aim) < 0.002 && Math.abs(vel) < 0.05) { nf = aim; vel = 0; }
      S.f = nf;
    }
    // The end of one chapter and the start of the next are a cut, not a blend: the follower crosses the gap in one step instead of creeping over it.
    const fl = Math.floor(S.f), c = chapterOf(clamp(fl, 0, total - 1)), end = off[c] + CH[c][side].n - 1;
    if (S.f > end && c < CH.length - 1 && S.f < off[c + 1]) { S.f = dir > 0 ? off[c + 1] : end; S.cut = true; vel = 0; }
  }
  if (S.flowOn && flowParam !== 'force') { // the warp is a luxury: if the refreshes it takes part in run late, the page goes back to the cross-fade for good
    flowLate.push(dt > 0.025 ? 1 : 0);
    if (flowLate.length >= 90) { const late = flowLate.reduce((a, b) => a + b, 0) / 90; flowLate = []; if (late > 0.3) { glOK = false; S.flowOff = `refreshes ran late (${Math.round(late * 100)}% over 25 ms)`; } }
  }
  if (motion) { want(); const t0 = performance.now(); draw(S.f); S.drawCall = performance.now() - t0; if (S.held.length < 60000) S.held.push(bitmaps.size); }
  crop();
  ui(time);
  if (labels) labelsBusy = labels.update(mf(S.drawn), side, time, wordsAvoid());
  if (motion) { labelsRest($('#labels'), Math.abs(S.target - S.f) < 0.3 && Math.abs(S.target - lastTarget) < 0.15); lastTarget = S.target; }
  if (debug) debug.frame(time);
  const moving = Math.abs(S.target - S.f) > 0.002 || labelsBusy || time - S.lastScroll < 160 || busy.size || (debug && debug.recording());
  if (moving) { running = true; requestAnimationFrame(tick); }
}
function wake() { if (running || !motion) return; running = true; last = performance.now(); requestAnimationFrame(tick); }
addEventListener('scroll', () => { if (!started && scrollY > 4) { started = true; pump(); } wake(); }, { passive: true });
addEventListener('touchstart', () => { if (!started) { started = true; pump(); } }, { passive: true });
// Only a change of width (a turn of the phone) is acted on: the address bar changes the height, and the picture must not notice.
// A turn keeps the exact frame and the same place on the flight (the page length is in screen heights, so the scroll position is set again),
// changes the pictures to the other side's, and keeps the old picture on screen until the first new one is drawn. Each turn is logged for the debug report.
let width = innerWidth;
function onTurn() {
  const G0 = S.goodG ?? S.G, newSide = phone() ? 'p' : 'l';
  if (innerWidth === width && newSide === side) return;
  width = innerWidth;
  measure();
  if (newSide !== side) {
    S.turn = { t0: performance.now(), before: S.f, from: side, to: newSide };
    side = newSide; layout(); wantKey = ''; S.key = ''; sizeCanvases(true);
  }
  scrollTo(0, yOfG(G0));
  pump(); want(); wake();
}
addEventListener('resize', onTurn);
portrait.addEventListener('change', onTurn);

// ---------------------------------------------------------------- optional crop positions from the 3D side (crop.json: { sideways_y: [one number per frame, master pixels] })
// A wide screen that is wider than the 16:9 frame (a phone turned sideways, 2.17:1) shows a strip through the middle of the picture; the strip may be
// moved up or down by this many pixels of the 1920x1920 master (limited by what the 16:9 frame holds: +-97 px for a 2.17:1 strip).
let cropY = null;
if (manifest.crop) fetch('crop.json').then((r) => r.json()).then((j) => { cropY = j.sideways_y || null; wake(); }).catch(() => {});
let cropPos = '';
function crop() {
  const wide = side === 'l' && stageEl.clientWidth / stageEl.clientHeight > 16 / 9;
  let pos = '50% 50%';
  if (cropY && wide) {
    const visible = 1920 * stageEl.clientHeight / stageEl.clientWidth, slack = 1080 - visible; // master pixels of the 16:9 frame that the strip does not show
    const m = mf(S.f), i = clamp(Math.floor(m), 0, cropY.length - 1), j = Math.min(cropY.length - 1, i + 1), sy = cropY[i] + (cropY[j] - cropY[i]) * (m - Math.floor(m));
    pos = `50% ${clamp(50 + (sy / slack) * 100, 0, 100).toFixed(1)}%`;
  }
  if (pos !== cropPos) { cropPos = pos; for (const c of stageEl.querySelectorAll('canvas, img')) c.style.objectPosition = pos; }
}

// ---------------------------------------------------------------- words, progress, chapter strip
const beats = [...document.querySelectorAll('.beat')];
const names = ['', 'Drawn first', 'Living', 'Kitchen', 'The stair', 'Bedroom', 'Upper floor', 'Layer by layer', 'The whole house'];
const line = $('#line i'), nameEl = $('#name'), strip = $('#strip');
beats.forEach((b, i) => b.setAttribute('data-tone', (i === 0 ? manifest.landingTone : CH[i - 1]?.tone) || 'dark')); // 'light' = a bright picture: ink words on a light scrim
const toneOf = (idx) => (idx === 0 ? manifest.landingTone : CH[idx - 1]?.tone) || 'dark';
let shownName = '', lastTone = '', current = -1, avoidKey = '', avoidRects = [];
// where the words of the beat at the rest are (the labels keep clear of them); measured when the beat or the window width changes
function wordsAvoid() {
  const b = beats[current]; if (!b) return null;
  const key = `${current}:${innerWidth}x${innerHeight}`;
  if (key !== avoidKey) { avoidKey = key; avoidRects = [...b.querySelectorAll('.words, .final-actions')].map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }); }
  return { rects: avoidRects, k: Number(b._o || 0) };
}
function ui() {
  if (!motion) return;
  const G = S.G;
  beats.forEach((b, i) => {
    let o;
    if (i === 0) o = 1 - smooth(0.004, 0.05, G);
    else { const c = i - 1; o = smooth(c + 0.8, c + 0.9, G) * (i < CH.length ? 1 - smooth(c + 1.0, c + 1.015, G) : 1); }
    const wanted = o > 0.5 && Math.abs(S.target - S.f) < (b._want ? 2 : 0.8); // v5: at the rest, with the picture standing still
    b._o = wanted ? '1' : '0';
    words(b, wanted);
  });
  const lt = `scaleX(${(G / CH.length).toFixed(4)})`;
  if (lt !== line._t) { line._t = lt; line.style.transform = lt; }
  const idx = G < 0.04 ? 0 : clamp(Math.ceil(G - 0.004), 1, CH.length);
  if (idx !== current) {
    current = idx;
    [...strip.children].forEach((b, i) => (i === idx ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
  }
  const at = idx === 0 ? 'landing' : 'flight';
  if (document.body.dataset.at !== at) document.body.dataset.at = at; // the sideways phone shows the chapter strip on the landing only
  const nm = names[idx] || '';
  if (nm !== shownName) { shownName = nm; nameEl.textContent = nm; }
  const tone = toneOf(idx) === 'light' ? 'dark' : 'light'; // the header's ink: dark on a bright picture
  if (tone !== lastTone) { lastTone = tone; document.body.dataset.tone = tone; }
}
if (motion) {
  for (let i = 0; i <= CH.length; i++) {
    const b = document.createElement('button');
    b.type = 'button'; b.style.backgroundImage = `url(thumbs/${i}.webp)`;
    b.setAttribute('aria-label', i === 0 ? 'Landing' : names[i]);
    b.addEventListener('click', () => { started = true; pump(); snap = true; scrollTo(0, B[i] * chPx); wake(); });
    strip.append(b);
  }
}

// ---------------------------------------------------------------- the rooms row and the dialogs
const photoDlg = $('#photo');
const showPhoto = (id, name) => { $('#photo-img').src = `rooms/${id}-${side}.webp`; $('#photo-img').alt = `${name}, a rendering of the model.`; $('#photo-name').textContent = name; if (!photoDlg.open) photoDlg.showModal(); };
const row = $('#row');
for (const r of manifest.rooms) {
  const li = document.createElement('li');
  li.innerHTML = `<button type="button"><img src="rooms/${r.id}-${side}.webp" alt="${r.name}, a rendering of the model." loading="lazy" decoding="async"><span>${r.name}</span></button>`;
  li.firstChild.addEventListener('click', () => showPhoto(r.id, r.name));
  row.append(li);
}
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
const bookDlg = $('#book'), form = $('#book-form');
document.querySelectorAll('[data-book]').forEach((b) => b.addEventListener('click', () => { $('.thanks', form).hidden = true; bookDlg.showModal(); }));
form.addEventListener('submit', (e) => { if (e.submitter?.value === 'send') { e.preventDefault(); $('.thanks', form).hidden = false; form.reset(); } });
document.querySelectorAll('[data-plans]').forEach((b) => b.addEventListener('click', async () => { const m = await import('./plans-sheet.js'); m.openPlans(showPhoto); }));

// ---------------------------------------------------------------- start
if (motion && manifest.labels) import('./labels.js').then((m) => m.makeLabels($('#labels'))).then((l) => { labels = l; wake(); }).catch(() => {});
if (debugOn) { const m = await import('./debug.js'); debug = m.initDebug(S, () => ({ side, bitmaps: bitmaps.size, cap: maxBitmaps(), chPx })); }
measure();
if (motion) { pump(); want(); wake(); }

// With the keyboard open the visible area is the visual viewport, not the window: the form is sized to it and the field being typed in is brought into view.
const vv = window.visualViewport;
if (vv) {
  const setVV = () => { doc.style.setProperty('--vvh', `${vv.height}px`); doc.style.setProperty('--vvt', `${vv.offsetTop}px`); };
  vv.addEventListener('resize', setVV); vv.addEventListener('scroll', setVV); setVV();
}
form.addEventListener('focusin', (e) => { setTimeout(() => e.target.scrollIntoView?.({ block: 'center', behavior: 'smooth' }), 250); });

if (motion) buttons(); // v5: after the chapter strip and the rooms row exist
