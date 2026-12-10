// Room and part labels over the grey film (v3.5). Data: labels.json (scripts/labels35.py from labels_v15.json): per label, every 2nd film frame, the anchor
// in the square picture (x, y), already smoothed along the film, and v = visible (on screen and not behind geometry), smoothed so it fades instead of switching.
// Each refresh: film frame -> interpolate -> square coords -> the crop the page shows (phone: middle 56.25% of the width; desktop: middle 56.25% of the height)
// -> the covered stage -> a translate (sub-pixel, no rounding: no jitter). Opacity follows v and the screen edge, then a short time smoothing so a flick
// never flashes a label. Only transform and opacity change. A label is a dot, a thin leader and a word; nothing here takes pointer events.
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export async function makeLabels(host) {
  const j = await fetch('labels.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!j) return null;
  const n = j.labels[j.names[0]].length / 3, per = j.per, f0 = j.frame0, f1 = f0 + (n - 1) * per;
  const els = j.names.map((nm) => {
    const e = document.createElement('div'); e.className = 'lab'; e.innerHTML = '<i></i><b></b><span></span>'; e.lastChild.textContent = nm.replace('/', ' / ');
    e.style.opacity = '0'; e.hidden = true; host.append(e); return { nm, e, a: 0, d: j.labels[nm], x: -9999, y: -9999, o: '0' };
  });
  let lastT = 0;
  return {
    // film: continuous film frame; side: 'p' | 'l'; time: ms (performance.now)
    update(film, side, time, avoid) {
      const dt = clamp((time - lastT) / 1000, 0.001, 0.1); lastT = time;
      const W = host.clientWidth, H = host.clientHeight; if (!W || !H) return false;
      let fading = false;
      const inRange = film >= f0 - 40 && film <= f1 + 40;
      const u = clamp((film - f0) / per, 0, n - 1), i = Math.min(n - 2, Math.floor(u)), t = u - i;
      const asp = side === 'p' ? 9 / 16 : 16 / 9, scale = Math.max(W / asp, H);
      for (const L of els) {
        let target = 0, X = L.x, Y = L.y;
        if (inRange) {
          const d = L.d, a = i * 3, b = a + 3;
          const x = (d[a] + (d[b] - d[a]) * t) / 1e4, y = (d[a + 1] + (d[b + 1] - d[a + 1]) * t) / 1e4, v = (d[a + 2] + (d[b + 2] - d[a + 2]) * t) / 100;
          const cx = side === 'p' ? (x - 0.21875) / 0.5625 : x, cy = side === 'p' ? y : (y - 0.21875) / 0.5625;
          X = W / 2 + (cx - 0.5) * asp * scale; Y = H / 2 + (cy - 0.5) * scale;
          // fade near the edges of what the screen shows (a label never sits half cut off), and keep clear of the header and the chapter strip
          const mx = 28, top = 70, bot = 110;
          const tw = (L.w ||= L.e.lastChild.getBoundingClientRect().width + 14 || 110), edge = Math.min(clamp((X - mx) / 40), clamp((W - mx - tw - X) / 50), clamp((Y - top) / 40), clamp((H - bot - Y) / 60));
          target = v * edge;
          // keep clear of the chapter's words while they show: a label whose dot, leader or word would sit under them fades out (avoid = [{l,t,r,b}], k = how much the words show)
          if (avoid && avoid.k > 0.01) for (const r of avoid.rects) { const dx = Math.max(r.l - 10 - X, 0, X - (r.r + 90)), dy = Math.max(r.t - 8 - Y, 0, Y - (r.b + 40)); const near = 1 - clamp(Math.hypot(dx, dy) / 30); target *= 1 - avoid.k * near; }
          if (film < f0 || film > f1) target *= clamp(1 - Math.abs(film - clamp(film, f0, f1)) / 40);
        }
        L.a += (target - L.a) * (1 - Math.exp(-dt / 0.14));
        if (Math.abs(L.a - target) < 0.004) L.a = target; else fading = true;
        const show = L.a > 0.01;
        if (L.e.hidden === show) L.e.hidden = !show;
        if (show) {
          const tr = `translate3d(${X.toFixed(2)}px, ${Y.toFixed(2)}px, 0)`; if (tr !== L.tr) { L.tr = tr; L.e.style.transform = tr; }
          const o = L.a.toFixed(3); if (o !== L.o) { L.o = o; L.e.style.opacity = o; }
        } else if (L.o !== '0') { L.o = '0'; L.e.style.opacity = '0'; }
      }
      return fading; // true while any label is still fading: the page keeps refreshing
    },
    names: j.names,
  };
}
