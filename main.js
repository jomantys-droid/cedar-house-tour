// Turns the stacked pictures into a scroll tour: each still drifts and zooms while you scroll and
// the next one fades in over it. Only transform and opacity change, so phones keep up.
const FADE = 0.38; // part of one scene's scroll spent cross-fading into the next
const doc = document.documentElement;
const sections = [...document.querySelectorAll('.scene')];
const dots = [...document.querySelectorAll('#dots button')];
const end = document.getElementById('end');
const hint = document.getElementById('hint');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const portrait = matchMedia('(orientation: portrait)');
// The plan drawing is laid out in the first clip picture's own frame, which differs between the two shapes.
const planView = () => { const v = document.querySelector('.plan svg'); if (v?.dataset.land) v.setAttribute('viewBox', portrait.matches ? v.dataset.port : v.dataset.land); };
planView();
portrait.addEventListener('change', planView);

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t) => t * t * (3 - 2 * t);

// ---- Clips: rendered camera moves. Move i runs from scene i's picture to scene i+1's. -------------------------------
// Position p is counted in scenes. Scene k rests at p = k + 0.22; move i plays while p goes from i + 0.22 to i + 1.22.
const coarse = matchMedia('(pointer: coarse)');
const BUDGET = () => (coarse.matches ? 72e6 : 200e6); // bytes of decoded pictures ALL clips together may hold (a phone browser gives the page far less than a gigabyte; a laptop has room)
const ramp = (p, [a, b]) => clamp((p - a) / (b - a));
const REEL = document.getElementById('reel');
const clips = []; // in move order: clips[i] is move i
let drawQueued = false;
// a picture finished decoding: draw it with the next screen frame (the loop that runs during a move does that anyway), never an extra draw per picture
const wantDraw = () => { if (!running && !drawQueued) { drawQueued = true; requestAnimationFrame(() => { drawQueued = false; draw(); }); } };
let busyNow = 0;
const MAX_BUSY = 4; // pictures being decoded at once (a phone has few cores to spare)
const framesAllowed = () => {
  const b = clips.map((c) => c.bitmaps?.values().next().value).find(Boolean);
  const px = b ? b.width * b.height * 4 : portrait.matches ? 720 * 1200 * 4 : 1280 * 800 * 4;
  return clamp(Math.floor(BUDGET() / px) - 1, 8, 60); // one picture is always in the middle of decoding: it counts against the budget too
};
function makeClip(el, spec) {
  const [name, land, port] = spec.split(':');
  const canvas = document.createElement('canvas');
  canvas.className = 'clip';
  canvas.setAttribute('aria-hidden', 'true');
  REEL.append(canvas);
  const clip = { index: clips.length, name, counts: { land: Number(land), port: Number(port) }, count: 0, canvas, side: '', ready: false, key: '', position: '', at: 0, ep: 0, files: [], bitmaps: new Map(), busy: new Set(), tiers: [[], [], [], []], cursor: [0, 0, 0, 0], inflight: new Set(), nfiles: 0, fails: 0 };
  clips.push(clip);
  return clip;
}

// ---- Delivery: what to download, in what order ---------------------------------------------------------------------
// A slow link (a phone through a relay) cannot carry 100 pictures per move, so each clip comes in four tiers: every eighth frame (the whole move at an
// eighth of the weight: rough but it moves), every fourth, every second, and the rest (full smoothness, only on a fast link).
// The first and last frame of a clip come first: they are the two places the picture stands still. One scheduler serves all clips, nearest the
// picture first. While a move plays it slows to two downloads at a time and brings only the coarse frames of the clips ahead.
function initClip(clip) {
  const side = portrait.matches ? 'port' : 'land';
  if (clip.side === side) return;
  clip.bitmaps.forEach((b) => b.close?.());
  clip.ep++;
  const n = clip.counts[side];
  Object.assign(clip, { side, count: n, ready: false, key: '', at: 0, files: [], bitmaps: new Map(), busy: new Set(), inflight: new Set(), cursor: [0, 0, 0, 0], nfiles: 0, fails: 0 });
  const all = [...Array(n).keys()];
  clip.tiers = [
    [0, n - 1, ...all.filter((i) => i % 8 === 0 && i && i !== n - 1)], // every eighth: a rough move, at an eighth of the weight
    all.filter((i) => i % 4 === 0 && i % 8 !== 0 && i !== n - 1), // every fourth
    all.filter((i) => i % 2 === 0 && i % 4 !== 0 && i !== n - 1), // every second
    all.filter((i) => i % 2 === 1 && i !== n - 1), // the rest: full smoothness
  ];
  pump();
}
const linkLog = []; // [finish time, bytes] of recent downloads
const linkSpeed = () => { // bytes per second over the last few seconds; Infinity when there is no evidence of a slow link
  const t = performance.now(), recent = linkLog.filter((e) => t - e[0] < 4000);
  if (recent.length < 4) return linkLog.length < 4 ? Infinity : 0;
  const span = Math.max(500, t - Math.min(...recent.map((e) => e[2])));
  return recent.reduce((n, e) => n + e[1], 0) / (span / 1000);
};
const fastLink = () => linkSpeed() > 1.8e6; // about 14 Mbit/s and better
let fetching = 0;
const FETCH_MAX = 6;
const centre = () => (move ? rk : Math.round(now - 0.22));
function nextFetch() {
  const k = centre();
  let best = null;
  for (const c of clips) {
    if (!c.side) continue;
    for (let t = 0; t < 4; t++) {
      const list = c.tiers[t];
      while (c.cursor[t] < list.length && (c.files[list[c.cursor[t]]] || c.inflight.has(list[c.cursor[t]]))) c.cursor[t]++;
      if (c.cursor[t] >= list.length) continue;
      const dist = c.index >= k ? c.index - k : k - 1 - c.index + 0.5; // the clip ahead, then the one just played (the way back), then further out
      if (dist > [8, 5, 4, 2.5][t] || (t === 3 && !fastLink() && dist > 1.5)) break; // the odd frames (half a clip) come for the move ahead and the one behind on any link: without them a move has only every second picture, ~17 a second, and the blend cannot hide that
      if (move && (t > 0 || dist > 2.5)) break; // while a move plays the link only brings the coarse frames of the next clips, two at a time
      const pri = dist + t * 1.6 + (t === 3 && !fastLink() ? -2.4 : 0); // on a slow link the move you are in comes whole before the far clips' finer frames, but after the coarse frames nearby
      if (!best || pri < best.pri) best = { c, t, pri };
      break;
    }
  }
  return best;
}
function pump() {
  while (fetching < (move ? 2 : FETCH_MAX) && !reduced.matches) {
    const job = nextFetch();
    if (!job) return;
    const { c, t } = job, i = c.tiers[t][c.cursor[t]++];
    c.inflight.add(i); fetching++;
    const ep = c.ep, started = performance.now();
    const url = `images/clip/${c.name}-${c.side}/${String(i).padStart(3, '0')}.webp`;
    // As a plain file on disk fetch is not allowed, so fall back to image elements there.
    const get = location.protocol === 'file:' || !window.createImageBitmap
      ? new Promise((ok, no) => { const img = new Image(); img.onload = () => ok([img, 0]); img.onerror = no; img.src = url; })
      : fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(r))).then((b) => [b, b.size]);
    get.then(([f, bytes]) => {
      if (ep !== c.ep) return;
      linkLog.push([performance.now(), bytes, started]); if (linkLog.length > 60) linkLog.shift();
      c.files[i] = f; c.nfiles++;
      if (!c.ready && c.files[0] && c.files[c.count - 1]) { c.ready = true; tryPending(); }
      warm(); wantDraw();
    }).catch(() => { if (ep === c.ep && ++c.fails < 6) setTimeout(() => { c.cursor[t] = 0; pump(); }, 1500); }).finally(() => { if (ep === c.ep) c.inflight.delete(i); fetching--; pump(); });
  }
}

// ---- Decoding: what each clip should hold decoded, in the order it is needed -----------------------------------------
// One budget for all clips together, in whole pictures, spent where the picture goes next: during a move on the frames just ahead (counting only
// frames that have arrived, so a sparse move still sees far ahead), at rest on the first frames of the next move and the last frames of the one
// that arrived (the way back).
let planKey = '', planMemo = [];
function plan() {
  const total = framesAllowed();
  const atNow = move ? clips[move.a].at : -1;
  const arrived = clips.reduce((n, c) => n + c.nfiles, 0);
  const key = `${total}|${arrived}|${move ? `${move.a}/${move.dir}/${atNow}` : `r${rk}/${restEnd}/${Math.abs(now - rest(rk)) < 1e-3 ? 1 : `f${spec(now).ci}/${clips[spec(now).ci]?.at}`}`}|${clips.map((c) => c.count).join()}`;
  if (key === planKey) return planMemo;
  planKey = key;
  return (planMemo = buildPlan(total));
}
function buildPlan(total) {
  const out = [];
  // the next `slots` frames that exist (have arrived) from `from` in direction dir, as a range
  const add = (clip, from, slots, dir, behind = 0) => {
    if (!clip?.count) return;
    const have = (i) => !!clip.files[i];
    const ahead = [], back = [];
    for (let i = from; i >= 0 && i < clip.count && ahead.length < slots; i += dir) if (have(i)) ahead.push(i);
    for (let i = from - dir; i >= 0 && i < clip.count && back.length < behind; i -= dir) if (have(i)) back.push(i);
    const all = [...ahead, ...back];
    if (!all.length) return;
    out.push({ clip, lo: Math.min(...all), hi: Math.max(...all), order: ahead.concat(back) });
  };
  if (move) {
    const c = clips[move.a];
    add(c, c.at, total - 3, move.dir, 3);
  } else if (Math.abs(now - rest(rk)) < 1e-3) {
    const h = Math.floor((total - 2) / 2);
    if (clips[rk]?.count) add(clips[rk], 0, h, 1);
    if (rk >= 1 && clips[rk - 1]?.count) add(clips[rk - 1], clips[rk - 1].count - 1, h, -1);
  } else {
    const sp = spec(now), c = clips[sp.ci];
    if (c?.count) { add(c, c.at, Math.floor(total / 2), c.at > c.count / 2 ? -1 : 1, Math.floor(total / 2) - 1); }
  }
  return out;
}
function warm() {
  if (!clips.length) return;
  const specs = plan();
  for (const c of clips) {
    const sp = specs.find((x) => x.clip === c);
    for (const [i, b] of c.bitmaps) if (!sp || i < sp.lo || i > sp.hi) { b.close?.(); c.bitmaps.delete(i); }
  }
  for (const { clip, order } of specs) {
    for (const i of order) {
      if (busyNow >= MAX_BUSY) return;
      if (!clip.files[i] || clip.bitmaps.has(i) || clip.busy.has(i)) continue;
      if (!(clip.files[i] instanceof Blob)) { clip.bitmaps.set(i, clip.files[i]); continue; }
      clip.busy.add(i); busyNow++;
      const ep = clip.ep;
      createImageBitmap(clip.files[i]).then((b) => {
        busyNow--; clip.busy.delete(i);
        const sp = plan().find((x) => x.clip === clip);
        if (ep !== clip.ep || !sp || i < sp.lo || i > sp.hi) return b.close(); // let go of what is no longer wanted (and of anything that finished after the clip was reset)
        clip.bitmaps.set(i, b);
        wantDraw();
        warm();
      }, () => { busyNow--; clip.busy.delete(i); });
    }
  }
}
// Draw the picture at time `exact`: the nearest decoded frame before it and the nearest after it, the second with its share as opacity, so the
// move glides whatever the rhythm of the screen and whichever frames have arrived (a slow link brings every fourth first: the blend then spans four).
// Returns false when nothing near that moment is decoded.
function drawClip(clip, exact, position) {
  const st = (window.clipStats ??= { draws: 0, missing: 0, far: 0, ms: 0, worst: 0 });
  exact = clamp(exact, 0, clip.count - 1);
  clip.at = Math.round(exact);
  let lo = -1, hi = -1;
  for (let d = 0; d <= 12 && lo < 0; d++) if (clip.bitmaps.has(Math.floor(exact) - d)) lo = Math.floor(exact) - d;
  for (let d = 1; d <= 12 && hi < 0; d++) if (clip.bitmaps.has(Math.floor(exact) + d)) hi = Math.floor(exact) + d;
  if (lo < 0 && hi < 0) return false;
  if (lo < 0) { lo = hi; hi = -1; st.missing++; }
  if (hi >= 0 && lo === Math.floor(exact) && exact === lo) hi = -1; // exactly on a frame
  const frac = hi < 0 ? 0 : Math.round(clamp((exact - lo) / (hi - lo), 0, 1) * 16) / 16;
  const a = clip.bitmaps.get(lo), b = frac > 0 ? clip.bitmaps.get(hi) : undefined;
  const key = frac > 0 ? `${lo}:${hi}:${frac}` : `${lo}`;
  if (clip.position !== position) clip.canvas.style.objectPosition = clip.position = position;
  if (clip.key === key && clip.canvas.dataset.on === '1') return true;
  clip.key = key;
  if (clip.canvas.width !== a.width || clip.canvas.height !== a.height) Object.assign(clip.canvas, { width: a.width, height: a.height });
  const t0 = performance.now();
  const c = clip.canvas.getContext('2d', { alpha: false });
  c.globalAlpha = 1; c.drawImage(a, 0, 0);
  if (b) { c.globalAlpha = frac; c.drawImage(b, 0, 0); c.globalAlpha = 1; }
  clip.canvas.dataset.frame = lo; clip.canvas.dataset.key = key;
  clip.canvas.dataset.pos = (frac > 0 ? lo + frac * (hi - lo) : lo).toFixed(3);
  const took = performance.now() - t0;
  st.draws++; st.ms += took; st.worst = Math.max(st.worst, took);
  return true;
}

const scenes = sections.map((el) => {
  const d = el.dataset;
  const list = (s) => s.split(' ').map(Number);
  return {
    el,
    id: el.id,
    kind: d.kind,
    figure: el.querySelector('figure'),
    frame: el.querySelector('.frame'),
    img: el.querySelector('img'),
    words: el.querySelector('figcaption'),
    land: list(d.land), port: list(d.port), zoom: list(d.zoom), pan: list(d.pan || '0 0'),
    relief: Number(d.depth ?? 1),
    clip: d.clip ? makeClip(el, d.clip) : null,
    shown: false,
    last: {},
  };
});

const bar = document.querySelector('#bar i');
let gl = null;
let step = 1; // scroll distance of one scene, px
let view = [innerWidth, innerHeight];
let target = 0;
let now = 0;
let mid = 0;
let active = -1;
let running = false;
let stamp = 0;

function measure() {
  step = sections[1].offsetTop - sections[0].offsetTop;
  gl?.resize();
  view = [scenes[0].figure.clientWidth, scenes[0].figure.clientHeight];
  // The zoom turns about a point of the picture; find where that point sits on this screen,
  // allowing for the part of the picture that "cover" crops away.
  const tall = portrait.matches;
  const shape = tall ? 0.6 : 1.6;
  const [w, h] = view;
  const iw = w / h > shape ? w : h * shape;
  const ih = iw / shape;
  for (const s of scenes) {
    const [fx, fy] = tall ? s.port : s.land;
    // Keep the focus in view when the sides are cropped.
    const left = clamp(fx * iw - w / 2, 0, iw - w);
    const top = clamp(fy * ih - h / 2, 0, ih - h);
    if (!s.img) continue;
    s.img.style.objectPosition = `${iw > w ? (left / (iw - w)) * 100 : 50}% ${ih > h ? (top / (ih - h)) * 100 : 50}%`;
    s.frame.style.transformOrigin = `${clamp((fx * iw - left) / w) * 100}% ${clamp((fy * ih - top) / h) * 100}%`;
    s.last = {};
  }
}

const scrolled = () => clamp((scrollY - sections[0].offsetTop) / step, 0, scenes.length - 0.001);
const read = () => { target = govern(scrolled()); };

function set(s, key, el, prop, value) {
  if (s.last[key] === value) return;
  s.last[key] = value;
  el.style[prop] = value;
}

// Which clip, at what time, the picture is at position p. At a rest the clip that just arrived stands on its own last frame
// (restEnd), or after a move back the clip that was played backwards on its first.
let restEnd = false;
function spec(p) {
  const x = p - 0.22, k = Math.round(x), last = clips.length - 1;
  if (Math.abs(x - k) < 1e-4) {
    if (k <= 0) return { ci: 0, t: 0 };
    if (k > last) return { ci: last, t: 1 };
    return restEnd ? { ci: k - 1, t: 1 } : { ci: k, t: 0 };
  }
  const ci = clamp(Math.floor(x), 0, last);
  return { ci, t: clamp(x - ci, 0, 1) };
}
let reelOn = false, shownCi = -1;
// Show the clip's picture. Once the reel shows the right clip it never falls back to a still: if the wanted frame is not decoded yet, the last one stays.
// If the reel shows a different clip (a jump to a scene whose pictures have not arrived), the scene's own still shows until they do.
function drawReel(p) {
  if (reduced.matches || !clips.length) return false;
  const { ci, t } = spec(p), c = clips[ci];
  if (!c?.ready) return reelOn && shownCi === ci;
  const at = (img) => (img?.style.objectPosition || '50% 50%').split(' ').map(parseFloat);
  const a = at(scenes[ci].img), b = at(scenes[ci + 1]?.img);
  const pos = a.map((v, n) => `${(v + (b[n] - v) * ease(t)).toFixed(2)}%`).join(' ');
  if (drawClip(c, t * (c.count - 1), pos)) {
    for (const o of clips) {
      const on = o === c ? '1' : '0';
      if (o.canvas.dataset.on !== on) {
        o.canvas.dataset.on = on; o.canvas.style.opacity = on;
        if (on === '0' && o.canvas.width > 1) { o.canvas.width = o.canvas.height = 1; o.key = ''; } // a clip that is not showing gives its picture memory back (a phone has little)
      }
    }
    shownCi = ci;
    if (!reelOn) { reelOn = true; REEL.style.visibility = 'visible'; doc.classList.add('reel-on'); }
    warm();
    return true;
  }
  warm();
  return reelOn && shownCi === ci;
}
function draw() {
  const p = now;
  const directed = drawReel(p);
  if (!directed && reelOn) { reelOn = false; REEL.style.visibility = 'hidden'; doc.classList.remove('reel-on'); }
  if (!reduced.matches) clips.forEach(initClip);
  scenes.forEach((s, i) => {
    const near = Math.abs(i - p) < 2.2;
    // Pictures load when their scene is two away.
    if (near && !s.shown) {
      s.shown = true;
      s.figure.classList.add('near');
      if (s.img) {
        s.img.loading = 'eager';
        if (!directed) s.img.decode?.().catch(() => {}); // a still that is not going to be shown is not worth decoding (memory)
      }
    }
    if (directed) {
      // The clip is the picture; the scene only brings its words, which arrive as the camera comes to rest and leave as it sets off.
      const inn = i === 0 ? 1 : ease(ramp(p, [i + 0.1, i + 0.22]));
      const out = i === scenes.length - 1 ? 1 : 1 - ease(ramp(p, [i + 0.32, i + 0.5]));
      const w = inn * out;
      set(s, 'v', s.figure, 'visibility', s.shown && w > 0.002 ? 'visible' : 'hidden');
      set(s, 'o', s.figure, 'opacity', w.toFixed(3));
      set(s, 'fr', s.frame, 'visibility', 'hidden');
      set(s, 'wo', s.words, 'opacity', '1');
      set(s, 'wt', s.words, 'transform', `translate3d(0, ${((1 - inn) * 24 - (1 - out) * 18).toFixed(1)}px, 0)`);
      return;
    }
    set(s, 'fr', s.frame, 'visibility', 'visible');
    // Without a clip (it is still loading, or motion is reduced) the stills carry the scene: each one fades in over the last.
    const start = i - FADE;
    const covered = i < scenes.length - 1 && p >= i + 1;
    const visible = !covered && p > start - 0.001 && s.shown;
    set(s, 'v', s.figure, 'visibility', visible ? 'visible' : 'hidden');
    if (!visible) return;
    const t = i === 0 ? 1 : clamp((p - start) / FADE);
    let fade = ease(t);
    // The plan sheet lies under the first picture and thins away as the street appears.
    if (s.kind === 'plan') fade = 1 - ease(clamp((p - (1 - FADE)) / FADE));
    if (s.kind === 'plan') s.figure.style.setProperty('--drawn', clamp(0.35 + p * 1.5).toFixed(3));
    const next = scenes[i + 1];
    // With the depth stage the pictures live underneath, so a leaving scene must hand its shading over, not stack it.
    let leaving = 0;
    if (gl && s.kind === 'photo' && next?.kind === 'photo') leaving = ease(clamp((p - (i + 1 - FADE)) / FADE));
    set(s, 'o', s.figure, 'opacity', (fade * (1 - leaving)).toFixed(3));
    const u = clamp((p - (i === 0 ? 0 : start)) / (i === 0 ? 1 : 1 + FADE));
    if (!reduced.matches) {
      // Walking speed: gentle at first, quicker as the next doorway comes.
      const k = s.clip?.ready ? 0 : u * u * 0.45 + u * 0.55; // a ready clip carries the camera: its still stays still
      const zoom = s.zoom[0] + (s.zoom[1] - s.zoom[0]) * k;
      if (!(gl && s.kind === 'photo')) set(s, 't', s.frame, 'transform', `translate3d(${(s.pan[0] * k).toFixed(3)}%, ${(s.pan[1] * k).toFixed(3)}%, 0) scale(${zoom.toFixed(4)})`);
    } else set(s, 't', s.frame, 'transform', 'none');
    // Words arrive after the picture and leave before the next one.
    const inn = i === 0 ? 1 : ease(clamp((p - (i - 0.1)) / 0.3));
    const out = i === scenes.length - 1 ? 1 : 1 - ease(clamp((p - (i + 0.45)) / 0.17));
    const w = inn * out;
    set(s, 'wo', s.words, 'opacity', w.toFixed(3));
    set(s, 'wt', s.words, 'transform', reduced.matches ? 'none' : `translate3d(0, ${((1 - inn) * 24 - (1 - out) * 18).toFixed(1)}px, 0)`);
  });

  if (gl && !directed) {
    scenes.forEach((s, i) => { if (p > i - 0.7 && p < i + 0.12) gl.warm(scenes, [i, i + 1, i + 2]); });
    gl.draw(scenes, p, FADE);
  }
  bar.style.transform = `scaleX(${clamp(p / (scenes.length - 1)).toFixed(4)})`;

  const current = clamp(Math.floor(p + FADE / 2), 0, scenes.length - 1);
  if (current !== active) {
    active = current;
    document.body.classList.toggle('pale', scenes[current].kind !== 'photo');
    dots.forEach((d, i) => (i === current ? d.setAttribute('aria-current', 'step') : d.removeAttribute('aria-current')));
  }
  const done = p > scenes.length - 1 + 0.18;
  end.classList.toggle('on', done);
  end.inert = !done;
  hint.classList.toggle('gone', p > 0.3 || rk > 0 || !!move);
}

const SOFT = 0.055; // seconds; each of the two follow stages outside the clips
const WEIGHT = 0.2; // seconds; inside a clip the picture has weight: a damped spring with this time constant (was 0.11 s of plain smoothing)
const FASTEST = 1.3; // scenes per second through a clip, so a flick still shows the walk
const GLIDE = 3; // scenes per second at most, outside the clips
const NEAR = 1.5; // the weight carries a push across scene boundaries; only a jump further than this (dots, skip, bar) is quick
const DAMP = 1; // critical: no swing past the end. (0.8 overshot ~1.5% and the picture visibly bounced back) // a little under critical: the end of a glide eases in and may overshoot by about 1.5% before it settles, no hard stop
let vel = 0, tVel = 0, lastTarget = target;
let quick = false; // a jump from the dots or skip: plain quick follow until it arrives, whatever distance the smooth scroll has covered so far
addEventListener('wheel', () => (quick = false), { passive: true });
addEventListener('touchstart', () => (quick = false), { passive: true });
const LEAD = 0.15; // seconds of the scroll's own speed the picture aims ahead by: a spring alone trails a steady scroll by 2 x WEIGHT, this takes most of that out
function tick(time) {
  // A frame's time can be a little earlier than the stamp taken when it was asked for.
  const dt = Math.min(0.05, Math.max(0, (time - stamp) / 1000)) || 0.016;
  stamp = time;
  if (move) {
    // The director plays the move on its own: one eased glide, whatever the finger does meanwhile. Its clock runs at full speed while the
    // pictures just ahead are decoded and eases down when they are not (a slow phone decoder then slows the glide a little, it never
    // freezes and jumps): speed follows how many frames ahead of the one on screen are ready.
    const c = clips[move.a], n = c.count;
    const cur = clamp(now - (move.a + 0.22), 0, 1) * (n - 1);
    const from = move.dir > 0 ? Math.floor(cur) : Math.ceil(cur);
    const need = Math.min(9, (move.dir > 0 ? n - 1 - from : from) + 1);
    // how far ahead, in frames, is there something decoded? Gaps up to 8 between decoded frames do not matter (the blend spans them): a link
    // that has brought only every fourth frame still gives a move.
    let lead = 0, gap = 0;
    for (let d = 0; d <= need + 8 && lead < need; d++) {
      const j = from + move.dir * d;
      if (j < 0 || j >= n) break;
      if (c.bitmaps.has(j)) { lead = d + 1; gap = 0; } else if (++gap > 8) break;
    }
    const goal = need <= 1 ? 1 : clamp((lead - 1) / (need - 1), 0, 1);
    move.spd += (goal - move.spd) * Math.min(1, dt / (goal < move.spd ? 0.12 : 0.6));
    showWait(move.spd < 0.3 && goal < 0.3); // the pictures have not arrived: say so
    move.el += dt * 1000 * move.spd;
    const u = clamp(move.el / move.ms);
    now = mid = target = lastTarget = move.from + (move.to - move.from) * smoother(u);
    vel = tVel = 0;
    if (u >= 1) endMove();
  } else if (!reduced.matches && !quick && Math.abs(target - now) < NEAR) {
    // Weight: critically damped spring. The push (the finger, or its fling) sets the picture moving, it carries on
    // after the push eases and slows to a stop by friction instead of stopping with the scroll.
    const w = 1 / WEIGHT;
    // the speed the scroll is going at (smoothed a little), so the picture aims a little ahead of it while it moves
    tVel += ((target - lastTarget) / dt - tVel) * Math.min(1, dt / 0.07);
    const goal = clamp(target + clamp(tVel, -FASTEST, FASTEST) * LEAD, 0, scenes.length - 0.001);
    vel += ((goal - now) * w * w - 2 * DAMP * w * vel) * dt;
    const cap = GLIDE;
    vel = clamp(vel, -cap, cap);
    // The aim-ahead is dropped when the scroll stops: never let that carry the picture past where the scroll rests and swing it back.
    if (Math.abs(tVel) < 0.15 && (now - target) * vel > 0) vel *= Math.exp(-dt / 0.03);
    now = clamp(now + vel * dt, 0, scenes.length - 0.001);
    if (Math.abs(tVel) < 0.15 && (now - target) * vel > 0) { now = target; vel = 0; } // already braked above; this only closes the last hair
    mid = now;
  } else {
    vel = 0; // far jumps (dots, skip, scroll bar) and everything outside the clips: quick, plain
    // Two soft followers in a row: the picture sets off and settles gently, also when the finger lets go.
    const k = 1 - Math.exp(-dt / SOFT);
    mid += (target - mid) * k;
    now += (mid - now) * k;
  }
  lastTarget = target;
  if (Math.abs(target - now) < 0.0004 && Math.abs(vel) < 0.002 && Math.abs(target - mid) < 0.0004) { now = mid = target; vel = 0; quick = false; }
  running = false; // so one failed frame can never stop all the later ones
  draw();
  if (now !== target || vel || move) { running = true; requestAnimationFrame(tick); }
  markRest(!running);
}
let restMark = null;
const markRest = (on) => { if (restMark !== on) document.documentElement.toggleAttribute('data-rest', (restMark = on)); }; // for tests: the picture has come to rest
function wake() {
  read();
  markRest(false);
  if (running) return;
  running = true;
  stamp = performance.now();
  requestAnimationFrame(tick);
}

// ---- The director --------------------------------------------------------------------------------------
// The picture does not follow the finger inside a move: that showed every wobble of the finger as shake and lag.
// Each scene has a resting point (rest(k)) where the picture stands dead still. A small dead zone around it
// swallows finger jitter. Once the scroll leaves the dead zone, the whole move plays by itself at a fixed
// eased pace (gentle start, glide, soft stop, no overshoot) and the picture holds on that move's own last frame.
const MOVE_MS = 3400; // one move, scene to scene (the camera part)
const DEAD = 0.06; // scenes of scroll (about 90 px) the finger may stray from a rest before a move starts
const COOL = 500; // ms after a move in which more scrolling (momentum, a trackpad's tail) is ignored
const FAR = 1.5; // scrolled this far from the rest: a jump (scroll bar, address bar link), not a move
const lastK = scenes.length - 1;
const rest = (k) => k + 0.22;
const scrollFor = (p) => sections[0].offsetTop + p * step;
const smoother = (u) => u * u * (3 - 2 * u); // soft start and soft stop; gets going sooner than smootherstep and peaks lower (1.5x the average speed, not 1.9x)
let rk = 0; // the rest the picture stands at (or is moving to)
let move = null;
let coolUntil = 0, snapTimer = 0;
const moveReady = (j) => !reduced.matches && !!scenes[j]?.clip?.ready;
function startMove(k) {
  if (move || k === rk) return;
  const a = Math.min(k, rk); // the move index: clip a runs from rest a to rest a + 1
  if (!moveReady(a)) return;
  // forward: the clip starts on its own first frame; back: it plays on from its own last frame (it is the one that arrived)
  showWait(false);
  restEnd = k < rk;
  move = { a, dir: k > rk ? 1 : -1, from: rest(rk), to: rest(k), ms: MOVE_MS, el: 0, spd: 1 };
  rk = k;
  quick = false;
  clearTimeout(snapTimer);
  running = false;
  wake();
}
function endMove() {
  restEnd = move.dir > 0; // forward: stand on the move's own last frame; back: on its first
  move = null;
  showWait(false);
  now = mid = target = rest(rk);
  coolUntil = performance.now() + COOL;
  coolMax = performance.now() + 2500;
  scrollTo(0, scrollFor(rest(rk)));
  setTimeout(reanchor, COOL + 30);
  pump(); // the link is free again
}
// A touch screen keeps scrolling by itself after the finger lifts (iOS especially, and scrollTo does not stop it): while the page is still
// moving, it is not the reader asking for another move. Wait until it has stopped, then put it back on the rest.
let coolMax = 0;
function reanchor() {
  if (move) return;
  const t = performance.now();
  if (t < coolUntil && t < coolMax) { setTimeout(reanchor, Math.min(300, coolUntil - t) + 30); return; }
  coolUntil = 0;
  scrollTo(0, scrollFor(rest(rk)));
  read();
  wake();
}
addEventListener('scroll', () => { const t = performance.now(); if (t < coolUntil && t < coolMax) coolUntil = Math.max(coolUntil, t + 180); }, { passive: true });
// a push asked for a move whose pictures have not arrived: it waits (with a note) and plays as soon as they have
let pending = null;
const waitEl = document.getElementById('wait');
const showWait = (on) => { if (waitEl && waitEl.hidden === on) waitEl.hidden = !on; };
function tryPending() {
  if (pending === null || move) return;
  const k = pending;
  if (moveReady(Math.min(k, rk))) { pending = null; showWait(false); startMove(k); }
}
// A jump: wait until the scroll is still, then take the nearest rest and stand there.
function snap() {
  if (move) return;
  rk = clamp(Math.round(scrolled() - 0.22), 0, lastK);
  restEnd = rk > 0;
  quick = true;
  scrollTo(0, scrollFor(rest(rk)));
  read();
  wake();
}
function govern(s) {
  if (move) return target;
  if (reduced.matches) return s;
  if (performance.now() < coolUntil) return rest(rk);
  const d = s - rest(rk);
  if (Math.abs(d) >= FAR) { clearTimeout(snapTimer); snapTimer = setTimeout(snap, 200); return s; }
  if (Math.abs(d) < DEAD || (rk === 0 && d < 0)) { if (pending !== null) { pending = null; showWait(false); } return rest(rk); }
  const to = rk + (d > 0 ? 1 : -1);
  if (to >= 0 && to <= lastK && moveReady(Math.min(rk, to))) { pending = null; startMove(to); return target; }
  if (to >= 0 && to <= lastK && !reduced.matches && clips[Math.min(rk, to)]?.side) { pending = to; showWait(true); return rest(rk); }
  return s; // no move to play (the end card, or the clip is not loaded yet): the picture follows the scroll
}
// the scroll bar, the address bar or the dots: let the picture settle where the scroll ends
addEventListener('scroll', () => { if (!move && Math.abs(scrolled() - rest(rk)) >= FAR) { clearTimeout(snapTimer); snapTimer = setTimeout(snap, 200); } }, { passive: true });
const goTo = (i, smooth = true) => {
  if (move) return;
  const k = clamp(i, 0, lastK);
  if (Math.abs(k - rk) === 1 && moveReady(Math.min(k, rk))) return startMove(k);
  clearTimeout(snapTimer);
  quick = Math.abs(k - rk) > 1;
  rk = k;
  restEnd = k > 0;
  coolUntil = 0;
  scrollTo({ top: scrollFor(k === lastK && !smooth ? k + 0.45 : rest(k)), behavior: 'auto' });
  read();
  wake();
};
dots.forEach((d, i) => d.addEventListener('click', () => goTo(i)));
document.getElementById('again').addEventListener('click', () => scrollTo({ top: 0, behavior: reduced.matches ? 'auto' : 'smooth' }));
document.getElementById('skip').addEventListener('click', (e) => {
  e.preventDefault();
  goTo(scenes.length - 1, false);
  end.querySelector('a')?.focus({ preventScroll: true });
});

doc.classList.add('js');
// Real depth: each picture has a map of distances, so near things move faster than far ones.
const startDepth = () => {
  gl?.stop();
  gl = reduced.matches ? null : window.createDepthStage?.(document.getElementById('stage'), () => {
    for (const s of scenes) s.last = {};
    draw();
  }, () => {
    gl = null;
    doc.classList.remove('gl');
    for (const s of scenes) s.last = {};
    draw();
  });
  doc.classList.toggle('gl', !!gl);
};
startDepth();
const stepTo = (d) => goTo(clamp(active + d, 0, scenes.length - 1));
document.getElementById('prev').addEventListener('click', () => stepTo(-1));
document.getElementById('nextb').addEventListener('click', () => stepTo(1));
const book = document.getElementById('book');
if (book.showModal) {
  for (const a of document.querySelectorAll('[data-book]')) a.addEventListener('click', (e) => { e.preventDefault(); book.showModal(); });
  book.addEventListener('close', () => {
    if (book.returnValue !== 'send') return;
    const f = new FormData(document.getElementById('book-form'));
    const body = `Name: ${f.get('name')}\nPreferred date: ${f.get('date') || 'any'}\n\n${f.get('message')}`;
    location.href = `mailto:${document.getElementById('book-form').dataset.email}?subject=${encodeURIComponent('Viewing request')}&body=${encodeURIComponent(body)}`;
  });
}
measure();
read();
now = mid = target;
draw();
markRest(true);
addEventListener('scroll', wake, { passive: true });
let width = innerWidth;
const relayout = (event) => {
  // A phone's address bar sliding away resizes the window in mid-swipe: measure again, but never snap.
  if (event?.type === 'resize' && innerWidth === width) { measure(); wake(); draw(); return; }
  width = innerWidth;
  const at = target;
  measure();
  read();
  if (Math.abs(target - at) > 0.4) scrollTo(0, sections[0].offsetTop + at * step);
  read();
  now = mid = target;
  draw();
};
addEventListener('resize', relayout);
portrait.addEventListener('change', relayout);
reduced.addEventListener('change', () => { startDepth(); relayout(); });
addEventListener('load', () => draw());
