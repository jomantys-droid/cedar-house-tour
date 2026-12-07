// Motion-aware blend (test, chapter 3 only): instead of fading between two neighbouring pictures, warp both along the optical flow toward the moment
// in between and mix those, so the picture MOVES. The flow was computed offline (scripts/flow.py, OpenCV DIS) and rides in small grey webp maps.
// One WebGL canvas, one full-screen triangle, a fragment shader:
//   F01, F10 = flow A->B and B->A sampled at the output pixel; the flow from the moment t to A and to B is the linear approximation of Super SloMo
//   (Jiang et al. 2018): Ft0 = -(1-t)t F01 + t^2 F10,  Ft1 = (1-t)^2 F01 - t(1-t) F10; sample A at p+Ft0, B at p+Ft1.
//   then mix(A', B', t). A forward-backward consistency weight (occlusion) was tried and left out: on this chapter it changed the score by 0.02 dB
//   (tools/flow-eval.py), and it was 8 of the 14 texture reads per pixel.
// Falls back (returns false) when WebGL is missing: the page then cross-fades as before.
const VS = `attribute vec2 p; varying vec2 vUv; void main(){ vUv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;
const FS = `precision highp float;
varying vec2 vUv;
uniform sampler2D uA, uB, uF;
uniform float uT, uVmax;
uniform vec2 uSize, uTile;
vec2 flow(vec2 uv, float row) {
  vec2 c = clamp(uv, .5 / uTile, 1. - .5 / uTile);
  vec2 ux = vec2(c.x * .5, c.y * .5 + .5 * row);
  float dx = texture2D(uF, ux).r, dy = texture2D(uF, ux + vec2(.5, 0.)).r;
  return (vec2(dx, dy) * 255. - 128.) * (uVmax / 127.);
}
void main() {
  float t = uT;
  vec2 f01 = flow(vUv, 0.), f10 = flow(vUv, 1.);
  vec2 ft0 = -(1. - t) * t * f01 + t * t * f10;
  vec2 ft1 = (1. - t) * (1. - t) * f01 - t * (1. - t) * f10;
  vec2 qa = vUv + ft0 / uSize, qb = vUv + ft1 / uSize;
  vec3 a = texture2D(uA, qa).rgb, b = texture2D(uB, qb).rgb;
  gl_FragColor = vec4(mix(a, b, t), 1.);
}`;

export function makeFlowBlend() {
  let gl = null, prog = null, loc = {}, tex = {}, ids = { A: -1, B: -1, F: -1 };
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const mk = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  const up = (name, unit, bmp) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex[name]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp); };
  return {
    renderer: '',
    // the canvas is new (a turn makes new ones): a new context and no textures
    attach(canvas) {
      try {
        gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
        if (!gl) return false;
        prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
        gl.useProgram(prog);
        const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const p = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
        for (const n of ['uA', 'uB', 'uF', 'uT', 'uVmax', 'uSize', 'uTile']) loc[n] = gl.getUniformLocation(prog, n);
        tex = { A: mk(), B: mk(), F: mk() }; ids = { A: -1, B: -1, F: -1 };
        gl.uniform1i(loc.uA, 0); gl.uniform1i(loc.uB, 1); gl.uniform1i(loc.uF, 2);
        const dbg = gl.getExtension('WEBGL_debug_renderer_info'); this.renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
        return true;
      } catch (e) { gl = null; return false; }
    },
    // bmpA/bmpB: pictures (ids a, b), flow: the flow map of the pair (id f); t: 0..1 between them; (w, h): the pictures' own size the flow is in
    render(a, bmpA, b, bmpB, f, bmpF, t, w, h, vmax, sync) {
      if (!gl || gl.isContextLost()) return false;
      if (ids.A !== a) { if (ids.B === a) { [tex.A, tex.B] = [tex.B, tex.A]; ids.A = a; ids.B = -1; } else { up('A', 0, bmpA); ids.A = a; } }
      if (ids.B !== b) { up('B', 1, bmpB); ids.B = b; }
      if (ids.F !== f) { up('F', 2, bmpF); ids.F = f; }
      for (const [n, u] of [['A', 0], ['B', 1], ['F', 2]]) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, tex[n]); }
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.uniform1f(loc.uT, t); gl.uniform1f(loc.uVmax, vmax); gl.uniform2f(loc.uSize, w, h); gl.uniform2f(loc.uTile, bmpF.width / 2, bmpF.height / 2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (sync) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // waits for the GPU: for measuring only
      return true;
    },
  };
}
