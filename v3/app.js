// The Cedar House, v3: one scroll flies the camera. An image sequence is drawn to one canvas; the page only supplies the scroll length.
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
const phone = () => portrait.matches;
// ?scale=0.75 decodes every picture smaller (less to decode and hold: more pictures held, less work per picture, a little softer): for comparing on the phone
const SCALE = clamp(Number(new URLSearchParams(location.search).get('scale')) || 1, 0.4, 1);
const BUDGET = () => (phone() ? 72e6 : 200e6);
let side = phone() ? 'p' : 'l';
let off = [], total = 0;      // first global index of each chapter, all frames
let arrived = 0;
let files = [];               // global index -> Blob (arrived)
let bitmaps = new Map();      // global index -> ImageBitmap (decoded)
let busy = new Set();
let epoch = 0;
let fw = 720, fh = 1200;
const url = (g) => { const c = chapterOf(g); return `c${c + 1}/${side}/${String(g - off[c]).padStart(3, '0')}.webp`; };
function chapterOf(g) { let c = CH.length - 1; while (off[c] > g) c--; return c; }
function layout() {
  off = []; total = 0;
  for (const c of CH) { off.push(total); total += c[side].n; }
  fw = Math.round(CH[0][side].w * SCALE); fh = Math.round(CH[0][side].h * SCALE);
  arrived = 0; files = new Array(total); bitmaps = new Map(); busy = new Set(); epoch++;
}
layout();
const maxBitmaps = () => clamp(Math.floor(BUDGET() / (fw * fh * 4)) - 1, 8, 60); // one more is always mid-decode

// ---------------------------------------------------------------- state shared with the debug overlay
const S = { f: 0, target: 0, G: 0, drawn: 0, key: '', draws: 0, loaded: 0, firstStill: 0, firstDraw: 0, decodes: [], fails: 0, lastFail: '', held: [], drawMs: [], stale: 0, lastScroll: 0, scrollY: 0 };
window.__flight = S;

// ---------------------------------------------------------------- delivery: what to download next
// Per chapter: the two rest frames first, then every 8th, 4th, 2nd, and the odd ones. Nearest chapter first. Before the first scroll only the landing's
// share is fetched (about 2.8 MB); the rest is fetched as you go.
const LANDING_CAP = 2.3e6; // plus what is in flight when it is reached: under 3 MB
let started = false, inflight = new Set(), fetching = 0, cursor = [];
const orders = () => CH.map((c) => {
  const n = c[side].n, all = [...Array(n).keys()], seen = new Set(), out = [];
  const tier = (list) => list.filter((i) => !seen.has(i) && seen.add(i));
  return [tier([0, n - 1]), tier(all.filter((i) => i % 8 === 0)), tier(all.filter((i) => i % 4 === 0)), tier(all.filter((i) => i % 2 === 0)), tier(all)];
});
let plan = orders();
cursor = CH.map(() => [0, 0, 0, 0, 0]);
const curChapter = () => clamp(Math.floor(S.G + 0.0001), 0, CH.length - 1);
function nextFetch() {
  const k = curChapter();
  let best = null;
  CH.forEach((c, ci) => {
    for (let t = 0; t < 5; t++) {
      const list = plan[ci][t];
      while (cursor[ci][t] < list.length && (files[off[ci] + list[cursor[ci][t]]] || inflight.has(off[ci] + list[cursor[ci][t]]))) cursor[ci][t]++;
      if (cursor[ci][t] >= list.length) continue;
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
    const job = nextFetch();
    if (!job) return;
    const { ci, t } = job, i = plan[ci][t][cursor[ci][t]++], g = off[ci] + i, ep = epoch;
    inflight.add(g); fetching++;
    fetch(url(g)).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then((b) => {
      if (ep !== epoch) return;
      S.loaded += b.size; files[g] = b; arrived++;
      want(); wake();
    }).catch(() => { if (ep === epoch) cursor[ci][t] = 0; }).finally(() => { if (ep === epoch) inflight.delete(g); fetching--; setTimeout(pump, 0); });
  }
}

// ---------------------------------------------------------------- decoding: a window of pictures around the position, ahead of the scroll first
let dir = 1, wantKey = '', wanted = [];
function window_() {
  const cap = maxBitmaps(), pos = Math.round(S.f);
  const key = `${pos}|${dir}|${cap}|${arrived}`;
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
function want() {
  const w = window_(), set = new Set(w);
  for (const [g, b] of bitmaps) if (!set.has(g)) { b.close?.(); bitmaps.delete(g); }
  for (const g of w) {
    if (busy.size >= 3) break;
    if (bitmaps.has(g) || busy.has(g)) continue;
    busy.add(g);
    const ep = epoch, t0 = performance.now();
    createImageBitmap(files[g], SCALE < 1 ? { resizeWidth: fw, resizeHeight: fh, resizeQuality: 'medium' } : undefined).then((b) => {
      busy.delete(g);
      S.scale = SCALE; S.decodes.push(performance.now() - t0); if (S.decodes.length > 400) S.decodes.shift();
      if (ep !== epoch || !wanted.includes(g)) return b.close();
      bitmaps.set(g, b);
      want(); wake();
    }, (e) => { busy.delete(g); S.fails++; S.lastFail = String(e && (e.name || e.message) || e); });
  }
}

// ---------------------------------------------------------------- drawing
const reel = $('#reel'), reel2 = $('#reel2'), still = $('#still');
const ctx = motion ? reel.getContext('2d', { alpha: false }) : null, ctx2 = motion ? reel2.getContext('2d', { alpha: false }) : null;
let idA = -1, idB = -1, opB = '0';
function sizeCanvases() { reel.width = reel2.width = fw; reel.height = reel2.height = fh; idA = idB = -1; } // set once; never again unless the screen turns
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
  const key = `${lo}:${hi}:${frac}`;
  S.drawn = hi < 0 ? lo : lo + frac * (hi - lo);
  if (key === S.key) return true;
  S.key = key;
  const t0 = performance.now();
  let drew = false;
  if (idA !== lo) { ctx.drawImage(bitmaps.get(lo), 0, 0); idA = lo; drew = true; }
  if (hi >= 0 && idB !== hi) { ctx2.drawImage(bitmaps.get(hi), 0, 0); idB = hi; drew = true; }
  const o = hi < 0 ? '0' : frac.toFixed(3);
  if (o !== opB) { reel2.style.opacity = opB = o; }
  if (drew) { S.draws++; S.drawMs.push(performance.now() - t0); if (S.drawMs.length > 600) S.drawMs.shift(); }
  if (!S.firstDraw) { S.firstDraw = performance.now(); doc.classList.add('reel-on'); }
  return true;
}

// ---------------------------------------------------------------- the scroll
let chPx = 1;
const track = $('#track'), stage = $('#stage');
function measure() { chPx = (track.offsetHeight - stage.offsetHeight) / CH.length; }
// Position on the timeline: chapter c plays while G goes c .. c+1, and its last fifth is a rest (the picture holds, its words show).
const REST = 0.8;
const ease = (x) => x * x * x * (x * (x * 6 - 15) + 10); // smootherstep: speed 0 at both ends
function frameAt(G) {
  const g = clamp(G, 0, CH.length), c = g <= 0 ? 0 : clamp(Math.ceil(g - 0.002) - 1, 0, CH.length - 1), u = g - c; // an exact whole number is the END of the chapter before (its rest)
  const n = CH[c][side].n;
  return off[c] + (n - 1) * ease(clamp(u / REST));
}
let snap = false, last = 0, running = false, runUntil = 0;
const TAU = 0.085, MAXV = 100; // follower time constant (s); the most pictures a second a flick may play
const barDone = [];
function tick(time) {
  running = false;
  const dt = clamp((time - last) / 1000, 0.001, 0.05) || 0.016;
  last = time;
  const y = scrollY;
  if (y !== S.scrollY) { S.scrollY = y; S.lastScroll = time; }
  S.G = clamp(y / chPx, 0, CH.length);
  const tg = frameAt(S.G);
  S.target = tg;
  if (snap) { S.f = tg; snap = false; } else {
    const diff = tg - S.f;
    if (diff) dir = diff > 0 ? 1 : -1;
    // never run ahead of the decoded pictures: the aim stops at the last decoded one in the direction of travel (gaps up to 8 are bridged by the blend)
    let aim = tg;
    if (Math.abs(diff) > 0.5) {
      let reach = Math.round(S.f), gap = 0;
      for (let d = Math.round(S.f) + dir; d >= 0 && d < total && gap <= 8; d += dir) { if (bitmaps.has(d)) { reach = d; gap = 0; } else gap++; if ((d - tg) * dir >= 0) break; }
      aim = dir > 0 ? Math.min(tg, reach) : Math.max(tg, reach);
    }
    let step = (aim - S.f) * (1 - Math.exp(-dt / TAU));
    const cap = MAXV * dt; step = clamp(step, -cap, cap);
    S.f = Math.abs(aim - S.f) < 0.002 ? aim : S.f + step;
    // The end of one chapter and the start of the next are a cut, not a blend: the follower crosses the gap in one step instead of creeping over it.
    const fl = Math.floor(S.f), c = chapterOf(clamp(fl, 0, total - 1)), end = off[c] + CH[c][side].n - 1;
    if (S.f > end && c < CH.length - 1 && S.f < off[c + 1]) { S.f = dir > 0 ? off[c + 1] : end; S.cut = true; }
  }
  if (motion) { want(); const t0 = performance.now(); draw(S.f); S.drawCall = performance.now() - t0; if (S.held.length < 60000) S.held.push(bitmaps.size); }
  ui(time);
  if (debug) debug.frame(time);
  const moving = Math.abs(S.target - S.f) > 0.002 || time - S.lastScroll < 160 || busy.size || (debug && debug.recording());
  if (moving) { running = true; requestAnimationFrame(tick); }
}
function wake() { if (running || !motion) return; running = true; last = performance.now(); requestAnimationFrame(tick); }
addEventListener('scroll', () => { if (!started && scrollY > 4) { started = true; pump(); } wake(); }, { passive: true });
addEventListener('touchstart', () => { if (!started) { started = true; pump(); } }, { passive: true });
// Only a change of width (a turn of the phone) is re-measured: the address bar changes the height, and the picture must not notice.
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; measure(); wake(); });
portrait.addEventListener('change', () => { if ((phone() ? 'p' : 'l') === side) return; side = phone() ? 'p' : 'l'; layout(); plan = orders(); cursor = CH.map(() => [0, 0, 0, 0, 0]); sizeCanvases(); S.key = ''; measure(); pump(); wake(); });

// ---------------------------------------------------------------- words, progress, chapter strip
const beats = [...document.querySelectorAll('.beat')];
const names = ['', 'Drawn first', 'The view', 'Living', 'The whole house'];
const line = $('#line i'), nameEl = $('#name'), strip = $('#strip');
beats[4]?.setAttribute('data-tone', 'light');
let shownName = '', lastTone = '', current = -1;
function ui() {
  if (!motion) return;
  const G = S.G, still_ = clamp(1 - Math.abs(S.target - S.f) / 2.5); // words only when the picture stands still
  beats.forEach((b, i) => {
    let o;
    if (i === 0) o = 1 - smooth(0.004, 0.05, G);
    else { const c = i - 1; o = smooth(c + 0.8, c + 0.9, G) * (i < CH.length ? 1 - smooth(c + 1.0, c + 1.015, G) : 1); }
    o *= still_;
    const os = o.toFixed(2);
    if (b._o !== os) { b._o = os; b.style.opacity = os; }
    const on = o > 0.01;
    if (b.classList.contains('on') !== on) b.classList.toggle('on', on);
  });
  const lt = `scaleX(${(G / CH.length).toFixed(4)})`;
  if (lt !== line._t) { line._t = lt; line.style.transform = lt; }
  const idx = G < 0.04 ? 0 : clamp(Math.ceil(G - 0.0001), 1, CH.length);
  if (idx !== current) {
    current = idx;
    [...strip.children].forEach((b, i) => (i === idx ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
  }
  const nm = names[idx] || '';
  if (nm !== shownName) { shownName = nm; nameEl.textContent = nm; }
  const tone = G >= 3 ? 'dark' : 'light';
  if (tone !== lastTone) { lastTone = tone; document.body.dataset.tone = tone; }
}
if (motion) {
  for (let i = 0; i <= CH.length; i++) {
    const b = document.createElement('button');
    b.type = 'button'; b.style.backgroundImage = `url(thumbs/${i}.webp)`;
    b.setAttribute('aria-label', i === 0 ? 'Landing' : names[i]);
    b.addEventListener('click', () => { started = true; pump(); snap = true; scrollTo(0, i * chPx); wake(); });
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
if (debugOn) { const m = await import('./debug.js'); debug = m.initDebug(S, () => ({ side, bitmaps: bitmaps.size, cap: maxBitmaps(), chPx })); }
measure();
if (motion) { pump(); want(); wake(); }
