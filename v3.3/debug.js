// ?debug=1: measures the scroll on the device and exports plain text. Pick a run name, press Start, scroll, press Stop. Three runs make a report.
// Counts: refreshes while scrolling, refreshes where the picture should have moved but no new picture was drawn, the biggest jump (in pictures)
// per refresh, how many times the picture changed size or position, how long a picture takes to decode, what was loaded and when the first picture came.
export function initDebug(S, info) {
  const box = document.createElement('div');
  box.id = 'dbg';
  box.style.cssText = 'position:fixed;z-index:99;left:6px;right:6px;bottom:6px;max-height:46vh;overflow:auto;background:rgba(0,0,0,.82);color:#cfe;font:11px/1.35 ui-monospace,Menlo,monospace;padding:6px;border-radius:4px;touch-action:pan-y';
  box.innerHTML = `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
    <select id="dbg-net" style="font-size:13px;padding:6px;background:#234;color:#fff"><option value="">network?</option><option>Wi-Fi</option><option>5G</option><option>4G</option><option>other</option></select>
    <select id="dbg-name" style="font-size:13px;padding:6px;background:#234;color:#fff"><option>slow scroll</option><option>normal scroll</option><option>fast flick</option><option>address bar</option></select>
    <button id="dbg-go" style="font-size:13px;padding:6px 10px;background:#234;color:#fff;border:1px solid #6a8">Start</button>
    <button id="dbg-copy" style="font-size:13px;padding:6px 10px;background:#234;color:#fff;border:1px solid #6a8">Copy report</button>
    <button id="dbg-share" style="font-size:13px;padding:6px 10px;background:#234;color:#fff;border:1px solid #6a8">Share</button>
    <button id="dbg-hide" style="font-size:13px;padding:6px 10px;background:#234;color:#fff;border:1px solid #6a8">Hide</button></div><pre id="dbg-out" style="white-space:pre-wrap;margin:6px 0 0;user-select:text;-webkit-user-select:text"></pre>`;
  document.body.append(box);
  const out = box.querySelector('#dbg-out');
  const netEl = box.querySelector('#dbg-net'); netEl.value = sessionStorage.getItem('dbg-net') || ''; netEl.onchange = () => { sessionStorage.setItem('dbg-net', netEl.value); show(); };
  const blend = new URLSearchParams(location.search).get('blend') === '0' ? 'OFF (nearest picture only)' : 'on';
  const runs = [];
  let cum = null; // cumulative camera path per frame (metres, degrees) from B1's camera data, if the build has it
  fetch('steps.json').then((r) => (r.ok ? r.json() : null)).then((j) => { cum = j; }).catch(() => {});
  const at = (arr, g) => { const i = Math.max(0, Math.min(arr.length - 1, Math.floor(g))), j = Math.min(arr.length - 1, i + 1); return arr[i] + (arr[j] - arr[i]) * (g - i); };
  let run = null, prev = null, lastBox = null, barH = innerHeight, rect0 = null;
  const reelEl = () => document.querySelector('.reel');
  const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * f))] : 0; };
  const run_cam = (r) => (r.stepM.length ? `CAMERA STEP per refresh (B1's path): median ${q(r.stepM, .5).toFixed(3)} m / ${q(r.stepD, .5).toFixed(2)} deg, p95 ${q(r.stepM, .95).toFixed(3)} m / ${q(r.stepD, .95).toFixed(2)} deg, biggest ${Math.max(...r.stepM).toFixed(3)} m / ${Math.max(...r.stepD).toFixed(2)} deg (x60 = m/s: median ${(q(r.stepM, .5) * 60).toFixed(1)}, p95 ${(q(r.stepM, .95) * 60).toFixed(1)}; the film peaks at 4.4 m/s outside, 0.8 indoors, and turns at most 12 deg/s = 0.2 deg per refresh)` : 'camera step: no steps.json in this build');
  const text = () => {
    const mb = (S.loaded / 1e6).toFixed(2);
    const L = window.__landing || {};
    const head = [`Cedar v3 debug · ${new Date().toISOString()}`, `network (typed by owner): ${netEl.value || 'NOT SET'} · blend: ${blend} · decode scale: ${S.scale || 1}${S.scaleAuto ? ` (checked at the start: decode p95 ${S.scaleAuto.toFixed(0)} ms${S.scale < 1 ? ', so the page chose the smaller size' : ''})` : ''}`,
      `LANDING PICTURE: decoded and ready ${L.decoded ? L.decoded.toFixed(0) : 'n/a'} ms · first paint ${L.paint ? L.paint.toFixed(0) : 'n/a'} ms (both from the start of the page load)`, `screen ${innerWidth}x${innerHeight} dpr ${devicePixelRatio} · ${navigator.userAgent}`,
      `loaded ${mb} MB so far · first flight frame drawn on the canvas ${S.firstDraw ? S.firstDraw.toFixed(0) : 'n/a'} ms after page start`,
      `decode time per picture: median ${q(S.decodes, .5).toFixed(1)} ms, p95 ${q(S.decodes, .95).toFixed(1)} ms, max ${Math.max(0, ...S.decodes).toFixed(1)} ms (${S.decodes.length} pictures)`,
      `decoded pictures held ${JSON.stringify(info())}; decode failures ${S.fails} ${S.lastFail}`,
      S.turns.length ? `TURNS of the phone (${S.turns.length}): ${S.turns.map((t) => `${t.from}->${t.to} frame ${t.before} -> ${t.after}, first new picture after ${t.ms} ms`).join(' | ')}` : 'turns of the phone: none yet'];
    const body = runs.concat(run ? [run] : []).map((r) => [
      `-- ${r.name}: ${(r.ms / 1000).toFixed(1)} s`,
      `refreshes while scrolling: ${r.refreshes}; picture should have moved but no new picture drawn: ${r.noNew} (${r.refreshes ? (100 * r.noNew / r.refreshes).toFixed(1) : 0}%)`,
      `new picture on ${r.moving ? (100 * (r.moving - r.noNew) / r.moving).toFixed(1) : 100}% of ${r.moving} refreshes that should move`,
      `biggest jump per refresh: ${r.maxJump.toFixed(2)} pictures (that refresh took ${r.maxAt.toFixed(0)} ms); biggest per 16.7 ms: ${r.maxNorm.toFixed(2)}; median ${q(r.jumps, .5).toFixed(2)}; p95 ${q(r.jumps, .95).toFixed(2)}; in MASTER frames (B1's own, 24 a second): median ${q(r.jumpsM, .5).toFixed(2)}, p95 ${q(r.jumpsM, .95).toFixed(2)}, biggest ${Math.max(0, ...r.jumpsM).toFixed(2)}`,
      run_cam(r),
      `picture size/position changes: ${r.sizeChanges}; window height changes seen: ${r.barChanges}; refreshes over 25 ms: ${r.slow}`,
      `late refreshes (>25 ms): ${r.slow} = ${r.refreshes ? (100 * r.slow / r.refreshes).toFixed(1) : 0}% of ${r.refreshes}; drawing time per changed picture: median ${q(r.dm, .5).toFixed(1)} ms, p95 ${q(r.dm, .95).toFixed(1)}, max ${Math.max(0, ...r.dm).toFixed(1)} ms (${r.dm.length} drawings)`,
      `decoded pictures held during the run: min ${Math.min(...(r.hd.length ? r.hd : [0]))}, median ${q(r.hd, .5)}, of ${info().cap}; decode median ${q(r.dc, .5).toFixed(1)} ms, p95 ${q(r.dc, .95).toFixed(1)}, max ${Math.max(0, ...r.dc).toFixed(1)} ms`,
      ...(S.glRenderer !== undefined ? [`motion blend: ${S.glRenderer ? 'WebGL (' + S.glRenderer + ')' : 'no WebGL: cross-fade'}${S.flowOff ? ' SWITCHED OFF: ' + S.flowOff : ''}; ${S.flowDraws} warped drawings in all, each median ${q(S.flowMs, .5).toFixed(2)} ms, p95 ${q(S.flowMs, .95).toFixed(2)} ms ${new URLSearchParams(location.search).get('flowsync') === '1' ? '(waits for the GPU)' : '(CPU side only; add ?flowsync=1 to wait for the GPU)'}; flow maps loaded ${(S.flowBytes / 1e6).toFixed(2)} MB`] : []),
      `from ${r.loadedFrom.toFixed(2)} to ${(S.loaded / 1e6).toFixed(2)} MB loaded`].join('\n'));
    return `${head.join('\n')}\n${body.join('\n')}`;
  };
  const show = () => { out.textContent = text(); };
  const go = box.querySelector('#dbg-go');
  go.onclick = () => {
    if (run) { run.ms = performance.now() - run.t0; run.dm = S.drawMs.slice(-Math.min(600, S.drawMs.length)); run.dc = S.decodes.slice(run.dc0 < S.decodes.length ? run.dc0 : 0); run.hd = S.held.slice(run.h0); runs.push(run); run = null; go.textContent = 'Start'; show(); return; }
    run = { dm0: S.drawMs.length, dc0: S.decodes.length, h0: S.held.length, dm: [], dc: [], hd: [], name: box.querySelector('#dbg-name').value, t0: performance.now(), refreshes: 0, moving: 0, noNew: 0, stepM: [], stepD: [], maxJump: 0, maxAt: 0, maxNorm: 0, jumps: [], jumpsM: [], sizeChanges: 0, barChanges: 0, slow: 0, loadedFrom: S.loaded / 1e6, ms: 0 };
    prev = null; rect0 = null; go.textContent = 'Stop'; window.dispatchEvent(new Event('scroll'));
  };
  box.querySelector('#dbg-copy').onclick = async () => { show(); try { await navigator.clipboard.writeText(text()); } catch { const r = document.createRange(); r.selectNodeContents(out); getSelection().removeAllRanges(); getSelection().addRange(r); } };
  box.querySelector('#dbg-share').onclick = () => { show(); navigator.share?.({ title: 'Cedar v3 debug', text: text() }).catch(() => {}); };
  box.querySelector('#dbg-hide').onclick = () => { box.style.display = 'none'; };
  show();
  setInterval(() => { if (!run) show(); }, 1500);
  return {
    recording: () => !!run,
    frame(time) {
      if (!run) return;
      const scrolling = time - S.lastScroll < 160;
      if ((run.n = (run.n || 0) + 1) % 8 === 1) { const r = reelEl().getBoundingClientRect(), b = `${r.left}|${r.top}|${r.width}|${r.height}`; if (rect0 && b !== rect0) run.sizeChanges++; rect0 = b; } // sampled: a layout read on every refresh would itself cost time
      if (innerHeight !== barH) { run.barChanges++; barH = innerHeight; }
      if (prev) {
        const dt = time - prev.time;
        if (scrolling || Math.abs(S.target - prev.f) > 0.02) {
          run.refreshes++;
          if (dt > 25) run.slow++;
          const jump = S.cut ? 0 : Math.abs(S.drawn - prev.drawn); // a cut between chapters is a cut, not a jump
          // the picture should move when the target is away from where it was drawn, or the scroll moved and we are not at a rest
          const shouldMove = Math.abs(S.target - prev.drawn) > 0.05;
          if (shouldMove) { run.moving++; if (jump < 1e-6) run.noNew++; }
          if (cum && !S.cut) { const a = S.mf(S.drawn), b = S.mf(prev.drawn); run.stepM.push(Math.abs(at(cum.m, a) - at(cum.m, b))); run.stepD.push(Math.abs(at(cum.d, a) - at(cum.d, b))); }
          run.jumps.push(jump); run.jumpsM.push(S.cut ? 0 : Math.abs(S.mf(S.drawn) - S.mf(prev.drawn))); if (jump > run.maxJump) { run.maxJump = jump; run.maxAt = dt; } run.maxNorm = Math.max(run.maxNorm, jump * 16.7 / Math.max(dt, 8));
        }
      }
      S.cut = false;
      prev = { time, f: S.f, drawn: S.drawn };
    },
  };
}
