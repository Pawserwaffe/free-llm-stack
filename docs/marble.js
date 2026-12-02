// Flowing marble background (same shader as the app) and the theme toggle.
(() => {
  const cv = document.getElementById('marble');
  const gl = cv.getContext('webgl', { antialias: false, alpha: false });
  const COLORS = {
    light: { base: [0.965, 0.962, 0.955], cloud: [0.905, 0.908, 0.925], vein: [0.64, 0.65, 0.69], vein2: [0.82, 0.83, 0.86], vs: 0.42 },
    dark: { base: [0.03, 0.03, 0.04], cloud: [0.09, 0.09, 0.11], vein: [0.62, 0.62, 0.66], vein2: [0.26, 0.26, 0.30], vs: 0.55 },
  };
  const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  document.getElementById('theme-btn').onclick = () => {
    const t = theme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; localStorage.setItem('site-theme', t); draw(performance.now());
  };
  if (!gl) { cv.style.background = 'var(--bg)'; return; }
  const FS = `precision mediump float;
uniform vec2 res; uniform float t; uniform vec3 cBase, cCloud, cVein, cVein2; uniform float vs;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1.0, 0.0)), u.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), u.x), u.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * n(p); p *= 2.02; a *= 0.5; } return s; }
void main(){
  vec2 uv = gl_FragCoord.xy / res.y * 2.4; float tt = t * 0.03;
  vec2 w = vec2(fbm(uv * 0.7 + vec2(3.1, 1.7) + tt), fbm(uv * 0.7 + vec2(-5.2, 8.3) - tt * 0.8));
  float f = fbm(uv * 0.9 + w * 1.8 + vec2(tt * 0.5, -tt * 0.3));
  float v1 = abs(sin((uv.x + uv.y * 0.6) * 1.6 + f * 5.0 + tt * 0.7));
  float fade = 0.35 + fbm(uv * 1.1 + vec2(70.0, -30.0) + tt * 0.4) * 1.1;
  float vein = pow(1.0 - v1, 30.0) + pow(1.0 - v1, 5.0) * 0.12;
  float ridge = 1.0 - abs(fbm(uv * 1.6 + w * 2.2 + vec2(11.0, -4.0) + tt * 0.3) * 2.0 - 1.0);
  float vein2 = pow(ridge, 18.0) * 0.6 * min(1.0, fade);
  float cloud = fbm(uv * 0.5 + vec2(40.0, 0.0) + w.x - tt * 0.2);
  vec3 col = mix(cBase, cCloud, clamp((cloud - 0.22) * 1.9, 0.0, 1.0));
  col = mix(col, cVein2, vein2); col = mix(col, cVein, clamp(vein * fade, 0.0, 1.0) * vs);
  gl_FragColor = vec4(col, 1.0);
}`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }'));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog); gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {}; for (const k of ['res', 't', 'cBase', 'cCloud', 'cVein', 'cVein2', 'vs']) U[k] = gl.getUniformLocation(prog, k);
  const size = () => { cv.width = Math.round(innerWidth * 0.5); cv.height = Math.round(innerHeight * 0.5); };
  function draw(now) {
    const c = COLORS[theme()];
    gl.viewport(0, 0, cv.width, cv.height); gl.uniform2f(U.res, cv.width, cv.height); gl.uniform1f(U.t, now / 1000);
    gl.uniform3fv(U.cBase, c.base); gl.uniform3fv(U.cCloud, c.cloud); gl.uniform3fv(U.cVein, c.vein); gl.uniform3fv(U.cVein2, c.vein2); gl.uniform1f(U.vs, c.vs);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  size(); addEventListener('resize', () => { size(); draw(performance.now()); });
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let last = 0;
  (function loop(now) { if (!document.hidden && now - last > 33) { last = now; draw(now); } if (!still) requestAnimationFrame(loop); })(performance.now());
})();
