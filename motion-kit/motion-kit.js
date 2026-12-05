/* motion-kit.js: plain JS companion to motion-kit.css. No dependencies. Last checked 2026-12-05.
   <script src="motion-kit.js" defer></script>  (it sets .mk-js on <html> as early as it runs; put the 1-line snippet from SKILL.md in <head> to avoid a flash) */
(() => {
  'use strict';
  const doc = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MK = (window.MK = {});

  // ---- spring physics (damped harmonic oscillator, exact closed form for the under/critically/over-damped cases) ----
  // spring({stiffness:170, damping:26, mass:1}) -> f(t seconds) giving 0..1 (may overshoot). react-spring presets in SKILL.md.
  MK.spring = ({ stiffness = 100, damping = 10, mass = 1 } = {}) => {
    const w0 = Math.sqrt(stiffness / mass), z = damping / (2 * Math.sqrt(stiffness * mass));
    if (z < 1) { const wd = w0 * Math.sqrt(1 - z * z); return (t) => 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t)); }
    if (z === 1) return (t) => 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    const s = Math.sqrt(z * z - 1), r1 = -w0 * (z - s), r2 = -w0 * (z + s);
    return (t) => 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
  };
  // Bake a spring into a CSS linear() easing: {easing, duration(ms)} where duration = time to settle within 0.1% (use it as the transition-duration).
  MK.springLinear = (cfg, points = 34) => {
    const f = MK.spring(cfg); let T = 0.02;
    for (let t = 0.02; t < 10; t += 0.02) if (Math.abs(f(t) - 1) > 0.001) T = t + 0.02;
    const pts = Array.from({ length: points }, (_, i) => +f((T * i) / (points - 1)).toFixed(4));
    pts[points - 1] = 1;
    return { easing: `linear(${pts.join(', ')})`, duration: Math.round(T * 1000) };
  };

  // ---- scroll reveal: IntersectionObserver, once; data-delay="120" (ms); data-mk="left|right|scale|fade"; [data-mk-stagger] on a parent staggers its .mk-reveal children ----
  MK.reveal = ({ threshold = 0.15, rootMargin = '0px 0px -8% 0px', once = true, stagger = 80 } = {}) => {
    const els = [...document.querySelectorAll('.mk-reveal')];
    document.querySelectorAll('[data-mk-stagger]').forEach((p) => [...p.querySelectorAll('.mk-reveal')].forEach((c, i) => { if (!c.dataset.delay) c.dataset.delay = i * stagger; }));
    if (reduce || !('IntersectionObserver' in window)) return els.forEach((e) => e.classList.add('in'));
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) { e.target.style.transitionDelay = (e.target.dataset.delay || 0) + 'ms'; e.target.classList.add('in'); if (once) io.unobserve(e.target); }
        else if (!once) { e.target.style.transitionDelay = '0ms'; e.target.classList.remove('in'); }
      }
    }, { threshold, rootMargin });
    els.forEach((e) => io.observe(e));
  };

  // ---- press feedback for touch (iOS :active is unreliable); mouse uses CSS :hover/:active ----
  MK.press = (sel = '.mk-press') => document.querySelectorAll(sel).forEach((el) => {
    el.addEventListener('pointerdown', (e) => { if (e.button === 0) el.classList.add('is-pressed'); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => el.addEventListener(t, () => el.classList.remove('is-pressed')));
  });

  // ---- parallax fallback (only where CSS animation-timeline is missing): data-speed 0.6 = moves slower than the page ----
  MK.parallaxFallback = () => {
    if (reduce || CSS.supports('animation-timeline: view()')) return;
    const layers = [...document.querySelectorAll('.mk-parallax > .mk-layer')];
    let tick = false;
    const update = () => {
      const vh = innerHeight, rects = layers.map((l) => l.parentElement.getBoundingClientRect()); // read all, then write all
      layers.forEach((l, i) => { const r = rects[i]; if (r.bottom < 0 || r.top > vh) return; const c = r.top + r.height / 2 - vh / 2; l.style.transform = `translate3d(0,${(-c * (1 - (+l.dataset.speed || 0.7))).toFixed(1)}px,0)`; });
      tick = false;
    };
    addEventListener('scroll', () => { if (!tick) { tick = true; requestAnimationFrame(update); } }, { passive: true });
    addEventListener('resize', update); update();
  };

  // ---- pointer parallax / tilt: <div class="mk-scene"><i data-depth="0.5"></i></div>; skipped on touch and reduced motion ----
  MK.pointerParallax = (sel = '.mk-scene', strength = 60) => {
    if (reduce || !matchMedia('(hover: hover)').matches) return;
    document.querySelectorAll(sel).forEach((scene) => {
      const L = [...scene.querySelectorAll('[data-depth]')]; let tx = 0, ty = 0, x = 0, y = 0, on = false;
      const loop = () => { x += (tx - x) * 0.08; y += (ty - y) * 0.08; L.forEach((l) => { l.style.transform = `translate3d(${-x * l.dataset.depth * strength}px,${-y * l.dataset.depth * strength}px,0)`; }); on = Math.abs(tx - x) + Math.abs(ty - y) > 0.001; if (on) requestAnimationFrame(loop); };
      scene.addEventListener('pointermove', (e) => { const b = scene.getBoundingClientRect(); tx = (e.clientX - b.left) / b.width - 0.5; ty = (e.clientY - b.top) / b.height - 0.5; if (!on) { on = true; requestAnimationFrame(loop); } });
      scene.addEventListener('pointerleave', () => { tx = ty = 0; if (!on) { on = true; requestAnimationFrame(loop); } });
    });
  };

  // ---- same-page transition (SPA-style content swap): falls back to a plain swap ----
  MK.swap = (update) => (!reduce && document.startViewTransition ? document.startViewTransition(update).finished : Promise.resolve(update()));

  // ---- pop: one-off Web Animations API effect ----
  MK.pop = (el) => !reduce && el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });

  doc.classList.add('mk-js');
  const start = () => { MK.reveal(); MK.press(); MK.parallaxFallback(); MK.pointerParallax(); };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
