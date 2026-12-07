// The floor-plan sheet: Ground / First tabs, pinch to zoom, drag to move, tap a room to see its photo.
import { GROUND_BODY, VIEW, ROOMS } from './plans.js';
const $ = (s) => document.querySelector(s);
export function openPlans(showPhoto) {
  const dlg = $('#plans'), sheet = $('#sheet');
  let floor = 'ground', s = 1, tx = 0, ty = 0, moved = false;
  const pointers = new Map();
  const svgEl = () => sheet.firstElementChild;
  const apply = () => { svgEl().style.transform = `translate(${tx}px, ${ty}px) scale(${s})`; };
  const render = () => {
    const rooms = ROOMS[floor].map((r) => {
      const [x, y, w, h] = r.box, [ax, ay] = r.at;
      return `<g>${r.photo ? `<rect class="room" tabindex="0" role="button" aria-label="${r.name}: show the room" data-room="${r.id}" x="${x}" y="${y}" width="${w}" height="${h}"/>` : ""}<text class="rlabel" x="${ax}" y="${ay}">${r.name}</text><text class="rlabel area" x="${ax}" y="${ay + 0.62}">– m²</text></g>`;
    }).join('');
    const base = floor === 'ground' ? GROUND_BODY : `<g opacity=".14">${GROUND_BODY}</g>`;
    // north arrow and a 5 m scale bar (stand-in: north is up, the terrace to the south)
    const furniture = `<g class="furn"><path d="M7.7 6.8 L8.1 5.8 L8.5 6.8 L8.1 6.5 Z" fill="#111"/><text x="8.1" y="5.65" class="rlabel" style="font-size:.5px">N</text><path d="M-8.6 6.1 H-3.6 M-8.6 5.8 V6.4 M-6.1 5.9 V6.3 M-3.6 5.8 V6.4" stroke="#111" stroke-width=".07" fill="none"/><text x="-8.6" y="6.9" class="rlabel" style="font-size:.42px;text-anchor:start">0</text><text x="-3.6" y="6.9" class="rlabel" style="font-size:.42px">5 m</text></g>`;
    sheet.innerHTML = `<svg viewBox="${VIEW.join(' ')}" preserveAspectRatio="xMidYMin meet" role="group" aria-label="${floor} floor plan">${base}${rooms}${furniture}</svg>`;
    s = 1; tx = ty = 0; apply();
    document.querySelectorAll('[data-floor]').forEach((b) => b.setAttribute('aria-selected', b.dataset.floor === floor));
  };
  const clampPan = () => {
    const r = sheet.getBoundingClientRect();
    tx = Math.min(0, Math.max(r.width - r.width * s, tx)); ty = Math.min(0, Math.max(r.height - r.height * s, ty));
  };
  const zoomAt = (cx, cy, k) => {
    const ns = Math.min(5, Math.max(1, s * k)), r = ns / s;
    tx = cx - (cx - tx) * r; ty = cy - (cy - ty) * r; s = ns; clampPan(); apply();
  };
  document.querySelectorAll('[data-floor]').forEach((b) => (b.onclick = () => { floor = b.dataset.floor; render(); }));
  const pos = (e) => { const r = sheet.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const dist = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  sheet.onpointerdown = (e) => { sheet.setPointerCapture(e.pointerId); pointers.set(e.pointerId, pos(e)); moved = false; };
  sheet.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const before = new Map(pointers), p = pos(e);
    if (pointers.size === 2) {
      const d0 = dist(); pointers.set(e.pointerId, p); const d1 = dist();
      const [a, b] = [...pointers.values()];
      if (d0 > 0) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d1 / d0);
      moved = true;
    } else {
      const q = before.get(e.pointerId); tx += p[0] - q[0]; ty += p[1] - q[1]; pointers.set(e.pointerId, p);
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.5 && (s > 1)) moved = true;
      clampPan(); apply();
    }
  };
  sheet.onpointerup = sheet.onpointercancel = (e) => {
    const was = pointers.has(e.pointerId); pointers.delete(e.pointerId);
    const t = document.elementFromPoint(e.clientX, e.clientY)?.closest('.room');
    if (was && !moved && t && e.type === 'pointerup') { const r = Object.values(ROOMS).flat().find((x) => x.id === t.dataset.room); showPhoto(r.photo, r.name); }
  };
  sheet.onkeydown = (e) => { const t = e.target.closest?.('.room'); if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const r = Object.values(ROOMS).flat().find((x) => x.id === t.dataset.room); showPhoto(r.photo, r.name); } };
  sheet.onwheel = (e) => { e.preventDefault(); const [x, y] = pos(e); zoomAt(x, y, e.deltaY < 0 ? 1.15 : 1 / 1.15); };
  render();
  if (!dlg.open) dlg.showModal();
  document.activeElement?.blur?.(); // the first button must not start with a focus ring: one style for the active tab
}
