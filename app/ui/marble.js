// Animated background.
//  light / dark: real-time flowing marble (WebGL shader, domain-warped noise)
//  hacker: falling hex "digital rain" (2D canvas)
// Renders at reduced resolution, caps the frame rate, pauses when the window
// is hidden, and can be paused with the "Animate background" setting.
(() => {
  const wrap = document.createElement('div');
  wrap.id = 'bgfx';
  let cv = document.createElement('canvas');
  wrap.appendChild(cv);
  document.addEventListener('DOMContentLoaded', () => document.body.prepend(wrap));
  const isStill = () => localStorage.getItem('bgMotion') === 'off';

  const MARBLE = {
    light: { base: [0.965, 0.962, 0.955], cloud: [0.905, 0.908, 0.925], vein: [0.64, 0.65, 0.69], vein2: [0.82, 0.83, 0.86], vs: 0.42 },
    dark: { base: [0.03, 0.03, 0.04], cloud: [0.09, 0.09, 0.11], vein: [0.62, 0.62, 0.66], vein2: [0.26, 0.26, 0.30], vs: 0.55 },
  };

  // ---------- marble (WebGL) ----------
  const VS = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
  const FS = `precision mediump float;
uniform vec2 res; uniform float t; uniform vec3 cBase, cCloud, cVein, cVein2; uniform float vs;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1.0, 0.0)), u.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), u.x), u.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * n(p); p *= 2.02; a *= 0.5; } return s; }
void main(){
  vec2 uv = gl_FragCoord.xy / res.y * 2.4;
  float tt = t * 0.03;
  vec2 w = vec2(fbm(uv * 0.7 + vec2(3.1, 1.7) + tt), fbm(uv * 0.7 + vec2(-5.2, 8.3) - tt * 0.8));
  float f = fbm(uv * 0.9 + w * 1.8 + vec2(tt * 0.5, -tt * 0.3));
  float v1 = abs(sin((uv.x + uv.y * 0.6) * 1.6 + f * 5.0 + tt * 0.7));
  float fade = 0.35 + fbm(uv * 1.1 + vec2(70.0, -30.0) + tt * 0.4) * 1.1;
  float vein = pow(1.0 - v1, 30.0) + pow(1.0 - v1, 5.0) * 0.12;
  float ridge = 1.0 - abs(fbm(uv * 1.6 + w * 2.2 + vec2(11.0, -4.0) + tt * 0.3) * 2.0 - 1.0);
  float vein2 = pow(ridge, 18.0) * 0.6 * min(1.0, fade);
  float cloud = fbm(uv * 0.5 + vec2(40.0, 0.0) + w.x - tt * 0.2);
  vec3 col = mix(cBase, cCloud, clamp((cloud - 0.22) * 1.9, 0.0, 1.0));
  col = mix(col, cVein2, vein2);
  col = mix(col, cVein, clamp(vein * fade, 0.0, 1.0) * vs);
  gl_FragColor = vec4(col, 1.0);
}`;
  let gl = null, U = {};
  function initGL() {
    gl = cv.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: true });
    if (!gl) return false;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    U = {};
    for (const k of ['res', 't', 'cBase', 'cCloud', 'cVein', 'cVein2', 'vs']) U[k] = gl.getUniformLocation(prog, k);
    return true;
  }
  function drawMarble(time, c) {
    gl.viewport(0, 0, cv.width, cv.height);
    gl.uniform2f(U.res, cv.width, cv.height);
    gl.uniform1f(U.t, time);
    gl.uniform3fv(U.cBase, c.base); gl.uniform3fv(U.cCloud, c.cloud); gl.uniform3fv(U.cVein, c.vein); gl.uniform3fv(U.cVein2, c.vein2);
    gl.uniform1f(U.vs, c.vs);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ---------- digital rain (hacker) ----------
  let rain = null;
  const GLYPHS = '0123456789ABCDEF<>/{}[]=+*#$%&';
  function initRain() {
    const ctx = cv.getContext('2d');
    if (!ctx) return false;
    const fs = 16;
    rain = { ctx, fs, drops: Array.from({ length: Math.ceil(cv.width / fs) }, () => ({ y: Math.random() * cv.height, v: 40 + Math.random() * 90, b: Math.random() })) };
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, cv.width, cv.height);
    return true;
  }
  function drawRain(dt) {
    const { ctx, fs } = rain;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.10)'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.font = `${fs}px "Geist Mono", Consolas, monospace`;
    rain.drops.forEach((d, i) => {
      d.y += d.v * dt;
      ctx.fillStyle = Math.random() < 0.06 ? '#d8ffe8' : `rgba(0, 255, 136, ${0.35 + d.b * 0.6})`;
      ctx.fillText(GLYPHS[(Math.random() * GLYPHS.length) | 0], i * fs, d.y);
      if (d.y > cv.height + fs * 4 && Math.random() < 0.05) { d.y = -Math.random() * cv.height * 0.5; d.v = 40 + Math.random() * 90; d.b = Math.random(); }
    });
  }

  // ---------- loop ----------
  let theme = null, raf = 0, last = 0;
  const start = performance.now();
  function size() {
    const s = theme === 'hacker' ? 1 : 0.5;   // marble is soft, so half resolution is plenty
    cv.width = Math.max(2, Math.round(innerWidth * s));
    cv.height = Math.max(2, Math.round(innerHeight * s));
  }
  function frame(now) {
    raf = 0;
    if (document.hidden || !theme) return;
    const fps = theme === 'hacker' ? 24 : 30;
    if (!last || now - last >= 1000 / fps) {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0.016;
      last = now;
      if (theme === 'hacker') { if (rain) drawRain(dt); }
      else if (gl) drawMarble((now - start) / 1000, MARBLE[theme]);
    }
    if (!isStill()) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  function apply() {
    const t = document.documentElement.dataset.theme;
    const next = t === 'hacker' ? 'hacker' : t === 'dark' ? 'dark' : 'light';
    if (next === theme) return;
    const needsNewContext = theme && ((theme === 'hacker') !== (next === 'hacker'));
    theme = next;
    if (needsNewContext || !gl && !rain) {
      // a canvas keeps whichever context type it got first
      const fresh = document.createElement('canvas');
      cv.replaceWith(fresh); cv = fresh; gl = null; rain = null;
    }
    size();
    let ok = false;
    try { ok = theme === 'hacker' ? initRain() : (gl ? true : initGL()); } catch (e) { console.warn('bgfx:', e.message); }
    wrap.classList.toggle('ready', ok);
    last = 0; kick();
  }

  addEventListener('resize', () => { if (!theme) return; size(); if (theme === 'hacker') initRain(); last = 0; kick(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = 0; kick(); } });
  window.setBackgroundMotion = on => { localStorage.setItem('bgMotion', on ? 'on' : 'off'); last = 0; kick(); };
  document.addEventListener('themechange', apply);
  document.addEventListener('DOMContentLoaded', apply);
})();
