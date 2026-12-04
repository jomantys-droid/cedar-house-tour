// A small WebGL stage for the photo scenes. Moving "into" a picture uses its depth map, so near
// things grow faster than far ones (parallax), and the next picture opens from the point you are
// walking toward, instead of two pictures lying on top of each other.
(() => {
  const VERT = 'attribute vec2 a; varying vec2 v; void main(){ v = vec2(a.x * .5 + .5, .5 - a.y * .5); gl_Position = vec4(a, 0., 1.); }';
  const FRAG = `precision mediump float;
    varying vec2 v;
    uniform sampler2D pic, dep;
    uniform vec4 box;      // picture rectangle in screen units: left, top, width, height
    uniform vec2 focus;    // point walked toward, in picture units
    uniform vec2 drift;
    uniform float push, reveal, aspect, relief;
    uniform vec2 from;     // where the reveal starts, screen units
    void main(){
      vec2 st = (v - box.xy) / box.zw;
      vec2 p = st; float d = .3;
      for (int i = 0; i < 3; i++) {
        d = .5 + (texture2D(dep, p).r - .5) * relief; // less relief where straight edges would bend
        p = focus + (st - focus) / (1. + push * (.5 + 1.05 * d)) - drift * (.4 + d);
      }
      vec3 c = texture2D(pic, clamp(p, .001, .999)).rgb;
      float alpha = 1.;
      if (reveal < 1.) {
        float far = distance(v * vec2(aspect, 1.), from * vec2(aspect, 1.));
        float edge = reveal * (length(vec2(aspect, 1.)) + .45) - far - .22 * d;
        alpha = smoothstep(0., .14, edge);
      }
      gl_FragColor = vec4(c * alpha, alpha);
    }`;

  window.createDepthStage = (canvas, ready, fail) => {
    const gl = canvas.getContext('webgl', { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl) return null;
    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const u = Object.fromEntries(['pic', 'dep', 'box', 'focus', 'drift', 'push', 'reveal', 'aspect', 'from', 'relief'].map((n) => [n, gl.getUniformLocation(program, n)]));
    gl.uniform1i(u.pic, 0);
    gl.uniform1i(u.dep, 1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const held = new Map(); // scene id -> {tall, pic, dep}
    let stopped = false;
    const upload = (image) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
      return t;
    };
    const pending = []; // texture uploads, run one per animation frame
    let pumping = false;
    const pump = () => {
      if (pumping || !pending.length) return;
      pumping = true;
      requestAnimationFrame(() => { pumping = false; pending.shift()?.(); pump(); });
    };
    const drop = (id) => {
      const h = held.get(id);
      if (h?.pic) { gl.deleteTexture(h.pic); gl.deleteTexture(h.dep); }
      held.delete(id);
    };
    const portraitQuery = matchMedia('(orientation: portrait)');
    const tall = () => portraitQuery.matches;
    function load(s) {
      const side = tall() ? 'port' : 'land';
      const have = held.get(s.id);
      if (have?.side === side) return have;
      drop(s.id);
      const entry = { side };
      held.set(s.id, entry);
      const dep = new Image();
      dep.src = `images/${s.id}-${side}-depth.webp`;
      s.img.loading = 'eager';
      const picture = () => (s.img.complete && s.img.naturalWidth && s.img.currentSrc.includes(`-${side}-`) ? Promise.resolve() : new Promise((ok) => s.img.addEventListener('load', ok, { once: true })));
      Promise.all([dep.decode(), picture()]).then(() => {
        if (stopped || held.get(s.id) !== entry) return;
        // Convert off the main thread first, then upload one texture per frame: two big uploads in one frame made a visible hitch in a slow scroll.
        const bitmap = (img) => (window.createImageBitmap ? createImageBitmap(img).catch(() => img) : Promise.resolve(img));
        return Promise.all([bitmap(s.img), bitmap(dep)]).then(([pic, dp]) => {
          const finish = (b) => { if (b !== s.img && b !== dep) b.close?.(); };
          const jobs = [() => { entry.pic = upload(pic); finish(pic); }, () => { entry.dep = upload(dp); finish(dp); ready(); }];
          for (const job of jobs) pending.push(() => { if (stopped || held.get(s.id) !== entry) { finish(job === jobs[0] ? pic : dp); return; } job(); });
          pump();
        });
      }).catch((err) => {
        // Opened as a file, browsers refuse pictures as textures: fall back to the flat version.
        console.warn(err);
        if (!stopped) { stopped = true; fail(); }
      });
      return entry;
    }

    // Adaptive sharpness: when frames come late while the stage is drawing, draw it with fewer pixels (the shading is soft
    // anyway); give the pixels back slowly once frames are quick again. Measured on the time between two drawn frames.
    let quality = 1, slow = 0, quick = 0, lastDraw = 0;
    function pace(now) {
      const gap = now - lastDraw;
      lastDraw = now;
      if (gap > 200) { slow = quick = 0; return; } // a pause in scrolling, not a slow frame
      if (gap > 26) { slow++; quick = 0; } else if (gap < 19) { quick++; slow = Math.max(0, slow - 1); }
      if (slow >= 4 && quality > 0.5) { quality = Math.max(0.5, quality * 0.75); slow = 0; resize(); }
      else if (quick >= 120 && quality < 1) { quality = Math.min(1, quality / 0.75); quick = 0; resize(); }
    }
    function resize() {
      const k = Math.min(devicePixelRatio, 1.5) * quality;
      const w = Math.round(canvas.clientWidth * k);
      const h = Math.round(canvas.clientHeight * k);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
    }

    /** Where "cover" puts the picture on this screen, and the screen position of a picture point. */
    function layout(s) {
      const t = tall();
      const [fx, fy] = t ? s.port : s.land;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const shape = t ? 0.6 : 1.6;
      const iw = w / h > shape ? w : h * shape;
      const ih = iw / shape;
      const left = Math.min(iw - w, Math.max(0, fx * iw - w / 2));
      const top = Math.min(ih - h, Math.max(0, fy * ih - h / 2));
      return { box: [-left / w, -top / h, iw / w, ih / h], focus: [fx, fy], screen: [(fx * iw - left) / w, (fy * ih - top) / h], aspect: w / h };
    }

    function paint(s, u01, reveal, from) {
      const e = load(s);
      if (!e.pic || !e.dep) return false;
      const l = layout(s);
      const k = u01 * u01 * 0.45 + u01 * 0.55;
      const zoom = s.zoom[0] + (s.zoom[1] - s.zoom[0]) * k;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, e.pic);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, e.dep);
      gl.uniform4fv(u.box, l.box);
      gl.uniform2fv(u.focus, l.focus);
      gl.uniform2f(u.drift, (s.pan[0] / 100) * (k - 0.5), (s.pan[1] / 100) * (k - 0.5));
      gl.uniform1f(u.push, (zoom - 1) * 0.92);
      gl.uniform1f(u.reveal, reveal);
      gl.uniform1f(u.relief, s.relief);
      gl.uniform1f(u.aspect, l.aspect);
      gl.uniform2fv(u.from, from ?? l.screen);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    }

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); stopped = true; fail(); }, { once: true });
    resize();
    return {
      resize,
      warm(scenes, list) {
        if (stopped) return;
        for (const i of list) if (scenes[i]?.kind === 'photo') load(scenes[i]);
        // let go of the textures of scenes well behind the walk (a phone's graphics memory is small)
        const first = Math.min(...list);
        scenes.forEach((s, i) => { if (i < first - 1 && held.has(s.id)) drop(s.id); });
      },
      stop() { stopped = true; for (const id of [...held.keys()]) drop(id); },
      draw(scenes, p, fade) {
        if (stopped) return;
        pace(performance.now());
        const n = scenes.length;
        const j = Math.min(n - 1, Math.floor(p + fade)); // newest scene on screen
        const mixing = p < j;
        const base = Math.max(0, mixing ? j - 1 : j);
        // A scene whose clip carries the camera keeps its still dead still: the clip already holds the zoom, and a second one starting at the hand-over was the zoom shake.
        const progress = (i) => (scenes[i].clip?.ready ? 0 : Math.min(1, Math.max(0, (p - (i === 0 ? 0 : i - fade)) / (i === 0 ? 1 : 1 + fade))));
        scenes.forEach((s, i) => {
          if (s.kind !== 'photo') return;
          if (Math.abs(i - j) <= 1) load(s);
          else if (Math.abs(i - j) > 2) drop(s.id);
        });
        gl.clearColor(0.08, 0.087, 0.1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const under = scenes[base];
        if (under.kind === 'photo') paint(under, progress(base), 1);
        if (mixing) {
          const over = scenes[j];
          const t = (p - (j - fade)) / fade;
          if (over.kind === 'photo') paint(over, progress(j), under.kind === 'photo' ? t * t * (3 - 2 * t) : 1, under.kind === 'photo' ? layout(under).screen : undefined);
        }
      },
    };
  };
})();
