// v5: Motion on the film page's interface only (words, labels container, buttons, hand-over). The film engine is not touched:
// app.js tells this file when a beat's words are wanted and whether the picture stands still. Not loaded into use under reduced motion.
import { animate, press, hover } from './motion.js';
const E_ARRIVE = [0.23, 1, 0.32, 1], E_EXIT = [0.42, 0, 1, 1];
const REST = 0.12;

// ---- chapter words: in after 120 ms of rest (600 ms, 40 ms apart, 6 steps at most), out in 260 ms as soon as the next move starts
const items = (b) => [...b.querySelectorAll('.words > *'), ...b.querySelectorAll('.final-actions')];
export function words(b, wanted) {
  if (!!b._want === wanted) return;
  b._want = wanted; const my = (b._tk = (b._tk || 0) + 1);
  if (wanted) {
    const fresh = !b.classList.contains('on'); // not fresh = turned round in the middle of leaving: carry on from where it is
    if (fresh) { b.style.opacity = '0'; items(b).forEach((el) => { el.style.opacity = '0'; }); b.classList.add('on'); }
    animate(b, { opacity: 1 }, { duration: 0.3, ease: E_ARRIVE, delay: REST });
    items(b).forEach((el, i) => {
      const hr = el.tagName === 'HR';
      animate(el, fresh ? { opacity: [0, 1], ...(hr ? { scaleX: [0, 1] } : { y: [14, 0] }) } : { opacity: 1, ...(hr ? { scaleX: 1 } : { y: 0 }) }, { duration: 0.6, ease: E_ARRIVE, delay: REST + Math.min(i, 5) * 0.04 });
    });
    if (b.querySelector('.final-actions')) warm();
  } else {
    items(b).forEach((el) => animate(el, el.tagName === 'HR' ? { opacity: 0 } : { opacity: 0, y: -8 }, { duration: 0.26, ease: E_EXIT }));
    animate(b, { opacity: 0 }, { duration: 0.26, ease: E_EXIT }).then(() => { if (my === b._tk) b.classList.remove('on'); });
  }
}

// ---- film labels: the whole label layer waits for the picture to stand still (200 ms in), and goes as it starts to move (130 ms)
let timer = 0, shown = false;
export function labelsRest(host, still) {
  if (!still) {
    clearTimeout(timer); timer = 0;
    if (shown) { shown = false; animate(host, { opacity: 0 }, { duration: 0.13, ease: E_EXIT }); }
  } else if (!shown && !timer) timer = setTimeout(() => { timer = 0; shown = true; animate(host, { opacity: 1 }, { duration: 0.2, ease: E_ARRIVE }); }, REST * 1000);
}

// ---- buttons: press and spring back; a 2 px lift under a mouse
const SPRING = { type: 'spring', stiffness: 520, damping: 18 };
export function buttons() {
  const els = [...document.querySelectorAll('.book, .ghost, .solid, #strip button, [role="tab"]')], can = matchMedia('(hover: hover)').matches;
  press(els, (el) => { animate(el, { scale: 0.94 }, { duration: 0.08 }); return () => animate(el, { scale: 1 }, SPRING); });
  if (can) hover(els, (el) => { animate(el, { y: -2 }, { duration: 0.2, ease: E_ARRIVE }); return () => animate(el, { y: 0 }, { duration: 0.2, ease: E_ARRIVE }); });
  document.querySelectorAll('a[href="../anatomy-v5/"]').forEach((a) => ['pointerenter', 'touchstart', 'focus'].forEach((e) => a.addEventListener(e, warm, { passive: true })));
}

// ---- hand-over to the explorer: fetch its page, code and first model ahead of the click (not with Data Saver)
let warmed = false;
export async function warm() {
  if (warmed || navigator.connection?.saveData) return;
  warmed = true;
  const base = new URL('../anatomy-v5/', location.href), get = (u) => fetch(new URL(u, base), { priority: 'low' }).then((r) => (r.ok ? r : Promise.reject(r.status)));
  try {
    const html = await (await get('./')).text(), js = html.match(/src="(\.\/assets\/[^"]+\.js)"/)?.[1];
    for (const u of [js, 'explode_web.json', 'models/cedar_existing.glb']) if (u) get(u).then((r) => r.arrayBuffer()).catch(() => {});
  } catch { /* the link still works without it */ }
}
