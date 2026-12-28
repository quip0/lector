// The books, drawn as records. A book's whole text is one groove from the rim to
// the middle, with a gap between chapters. It lies flat where there is no audio,
// and rises into the real loudness of the voice where there is.

const VS = `#version 300 es
layout(location=0) in vec4 a;      // angle, radius, height, state (-1 gap, 0 silent, 1 made, 2 heard)
layout(location=1) in vec4 b;      // the next point along the groove
layout(location=2) in float who;   // which passage
uniform mat4 view; uniform vec2 px; uniform float turn, lift, fade, wide, tall, scale;
uniform vec2 now, lit;             // passages being spoken / pointed at: first, last
uniform vec3 needle;               // where the voice is: angle, radius, how loud it is on
uniform float level[40];
out float side; out vec4 ink; flat out float half_;
uniform vec3 voice;
vec3 put(vec4 p){
  float t=p.x+turn; vec2 at=vec2(sin(t),cos(t))*p.y;
  vec2 n=vec2(sin(needle.x+turn),cos(needle.x+turn))*needle.y;
  float d=distance(at,n)*26.; int i=int(min(d,38.));
  float wave=mix(level[i],level[i+1],fract(min(d,38.)))*needle.z*exp(-d*.085);
  return vec3(at.x,p.z*tall*(.55+.45*p.y)+wave*.09,at.y)*vec3(scale,scale,scale)+vec3(0,lift,0);
}
void main(){
  float s=max(a.w,0.);
  vec4 p=view*vec4(put(a),1), q=view*vec4(put(b),1);
  vec2 d=q.xy/q.w-p.xy/p.w; d=normalize(d/px+vec2(1e-6,0)); vec2 n=vec2(-d.y,d.x)*px;
  bool on=who>=now.x&&who<=now.y, held=who>=lit.x&&who<=lit.y;
  float w=wide*(on?1.7:s>1.5?1.1:.85); half_=w*.5+.75;
  float e=float(gl_VertexID/2), o=float(gl_VertexID%2)*2.-1.;
  gl_Position=mix(p,q,e); gl_Position.xy+=n*o*half_*2.*gl_Position.w*.5*2.*.5; side=o*half_;
  float depth=smoothstep(4.6,2.0,gl_Position.w);
  float al=(s<.5?.20:s<1.5?.50:.92)*mix(.34,1.,depth);
  vec3 c=vec3(.965,.965,.973);
  if(held) al=min(1.,al+.35);
  if(on){ c=mix(c,voice,.92); al=1.; }
  if(a.w<-.5||b.w<-.5) al=0.;
  ink=vec4(c,al*fade);
}`;
const FS = `#version 300 es
precision highp float; in float side; in vec4 ink; flat in float half_; out vec4 o;
void main(){ float a=ink.a*smoothstep(half_,half_-1.,abs(side)); o=vec4(ink.rgb*a,a); }`;

const OUTER = 1, INNER = .3, TAU = Math.PI * 2;
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const ease = t => 1 - (1 - t) ** 3;
export const levels = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

// One book's groove.
class Groove {
  constructor(gl, sizes, chapters, points) {
    const total = sizes.reduce((a, b) => a + b, 0) || 1, n = sizes.length;
    this.gl = gl; this.sizes = sizes;
    this.turns = Math.min(48, Math.max(10, Math.sqrt(total / 420)));
    const breaks = new Set(chapters.filter(i => i > 0)), gap = Math.min(1.1, this.turns * .22 / Math.max(1, breaks.size));
    const pitch = (OUTER - INNER) / (this.turns + gap * breaks.size);
    const each = sizes.map(s => Math.max(2, Math.round(s / total * points)));
    const count = each.reduce((a, b) => a + b, 0) + breaks.size;
    this.data = new Float32Array((count + 1) * 5); this.first = new Uint32Array(n + 1);
    let k = 0, sum = 0, extra = 0;
    const point = (at, state, who) => { const t = at / total * this.turns; this.data.set([-t * TAU, OUTER - (t + extra) * pitch, 0, state, who], k * 5); k++; };
    for (let i = 0; i < n; i++) {
      if (breaks.has(i)) { point(sum, -1, i); extra += gap; }
      this.first[i] = k;
      for (let j = 0; j < each[i]; j++) point(sum + sizes[i] * j / each[i], 0, i);
      sum += sizes[i];
    }
    this.first[n] = k; this.count = k;          // the last point only ends the line
    point(total, 0, n - 1);
    this.rising = new Map();
    this.buffer = gl.createBuffer(); this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data, gl.DYNAMIC_DRAW);
    for (const [slot, size, off] of [[0, 4, 0], [1, 4, 20], [2, 1, 16]]) { gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, size, gl.FLOAT, false, 20, off); gl.vertexAttribDivisor(slot, 1); }
  }
  end(i) { let e = this.first[i + 1]; if (this.data[(e - 1) * 5 + 3] < 0) e--; return e; }
  // state: 0 silent, 1 made, 2 heard. env: loudness ten times a second.
  set(i, state, env, now = 0) {
    const a = this.first[i], e = this.end(i), h = new Float32Array(e - a);
    if (env?.length && env.length < h.length) for (let j = 0; j < h.length; j++) {     // a short book: draw a smooth line between the measurements
      const x = Math.max(0, Math.min(env.length - 1, (j + .5) / h.length * env.length - .5)), k = Math.floor(x), f = x - k, s = f * f * (3 - 2 * f);
      h[j] = (env[k] * (1 - s) + (env[k + 1] ?? env[k]) * s) / 255;
    } else if (env?.length) for (let j = 0; j < h.length; j++) {
      const from = Math.floor(j / h.length * env.length), to = Math.max(from + 1, Math.floor((j + 1) / h.length * env.length));
      let top = 0; for (let x = from; x < to; x++) top = Math.max(top, env[x] || 0);
      h[j] = top / 255;
    }
    if (now) this.rising.set(i, { h, t: now, was: Float32Array.from(h, (_, j) => this.data[(a + j) * 5 + 2]) });
    for (let j = 0; j < h.length; j++) { if (!now) this.data[(a + j) * 5 + 2] = h[j]; this.data[(a + j) * 5 + 3] = state; }
    this.dirty = true;
  }
  heard(i) { for (let k = this.first[i], e = this.end(i); k < e; k++) this.data[k * 5 + 3] = 2; this.dirty = true; }
  grow(now) {
    for (const [i, r] of this.rising) {
      const t = Math.min(1, (now - r.t) / 900), a = this.first[i];
      for (let j = 0; j < r.h.length; j++) this.data[(a + j) * 5 + 2] = r.was[j] + (r.h[j] - r.was[j]) * ease(t);
      if (t === 1) this.rising.delete(i);
      this.dirty = true;
    }
  }
  at(i, f) { const a = this.first[i], k = Math.min(this.end(i) - 1, a + Math.floor(f * (this.end(i) - a))) * 5; return [this.data[k], this.data[k + 1]]; }
  free() { this.gl.deleteBuffer(this.buffer); this.gl.deleteVertexArray(this.vao); }
}

export class Disc {
  constructor(canvas, { onPick = () => {}, onPoint = () => {}, onChoose = () => {}, onFrame = () => {} }) {
    Object.assign(this, { canvas, onPick, onPoint, onChoose, onFrame });
    const gl = this.gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = this.program = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, VS)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.u = new Proxy({}, { get: (c, k) => (c[k] ??= gl.getUniformLocation(p, k)) });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    this.stack = []; this.main = null; this.shelf = 0; this.shelfTo = 0; this.place = 0; this.placeTo = 0;
    this.spin = 0; this.spinTo = 0; this.push = 0; this.tilt = .62; this.zoom = 1; this.side = 0; this.sideTo = 0;
    this.needle = null; this.lit = [-1, -1]; this.voice = [1, 1, 1]; this.wave = new Float32Array(40); this.live = 0; this.waveAt = 0;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.drag();
    new ResizeObserver(() => { this.fit(); this.wake(); }).observe(canvas);
    this.fit();
  }

  // ---------- what to show ----------

  // books: [{ id, sizes, chapters, levels, heard }]; a light copy of each, for the shelf
  shelve(books) {
    for (const s of this.stack) s.groove.free();
    this.stack = books.map(b => {
      const groove = new Groove(this.gl, b.sizes, b.chapters, 3600), heard = new Set(b.heard);
      b.levels.forEach((v, i) => { if (v) groove.set(i, heard.has(i) ? 2 : 1, [70 + (i * 7919 % 90), 40 + (i * 104729 % 120), 60]); });
      return { id: b.id, groove };
    });
    this.wake();
  }
  open(id, book, made, heard) {
    this.main?.groove.free();
    const groove = new Groove(this.gl, book.passages.map(p => p.s.join(' ').length), book.chapters.map(c => c.at), Math.min(52000, 9000 + book.passages.length * 14));
    this.main = { id, groove };
    this.push = 0; this.needle = null;
    this.remake(made, heard);
  }
  blank() { this.main?.groove.free(); this.main = { id: null, groove: new Groove(this.gl, Array(300).fill(200), [0], 14000) }; this.needle = null; this.wake(); }
  remake(made, heard) {
    const g = this.main.groove;
    for (let i = 0; i < g.sizes.length; i++) g.set(i, made[i] ? (heard.has(i) ? 2 : 1) : 0, made[i] && levels(made[i].e));
    this.wake();
  }
  made(i, rec, heard) { this.main.groove.set(i, heard ? 2 : 1, levels(rec.e), performance.now()); this.wake(); }
  heard(i) { this.main.groove.heard(i); this.wake(); }
  at(i, f) {
    const [angle, radius] = this.main.groove.at(i, f), first = !this.needle;
    this.needle = { i, angle, radius };
    // Turn the shorter way round, so the place being read comes to the front.
    const to = -angle + .5;
    this.spinTo = to; if (first) this.spin = to - (this.calm.matches ? 0 : 1.2);
    this.wake();
  }
  point(range) { const r = range || [-1, -1]; if (r[0] !== this.lit[0] || r[1] !== this.lit[1]) { this.lit = r; this.wake(); } }
  color(hex) { this.voice = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); this.wake(); }
  setShelf(on) { this.shelfTo = on ? 1 : 0; this.placeTo = Math.max(0, this.stack.findIndex(s => s.id === this.main?.id)); if (this.shelf < .01) this.place = this.placeTo; this.wake(); }
  setSide(px) { this.sideTo = px; this.wake(); }

  // ---------- camera ----------

  fit() {
    const r = Math.min(2, devicePixelRatio || 1), w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.canvas.width = Math.round(w * r); this.canvas.height = Math.round(h * r);
    this.w = w; this.h = h; this.r = r;
  }
  camera() {
    const { w, h } = this, open = Math.max(200, w - this.side), f = 2.3, s = this.shelf;
    // Far enough back for the record to fit the space left beside a panel.
    const reach = Math.max(f * 1.18 / (open / h) * 1, f * .98) * (1 + s * .22) / this.zoom + .35, tilt = this.tilt * (1 - s) + .38 * s;
    const c = Math.cos(tilt), n = Math.sin(tilt), near = .1, far = 30;
    const shift = -this.side / w - (w > 760 ? s * .16 : 0), rise = w > 760 ? .1 : .2;
    const proj = new Float32Array([f * h / w, 0, 0, 0, 0, f, 0, 0, -shift, -rise, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0]);
    const look = new Float32Array([1, 0, 0, 0, 0, c, n, 0, 0, -n, c, 0, 0, 0, -reach, 1]);
    return mul(proj, look);
  }
  screen(x, y, z) { const m = this.view, q = [0, 1, 3].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]); return [(q[0] / q[2] + 1) / 2 * this.w, (1 - q[1] / q[2]) / 2 * this.h, q[2]]; }
  // Which passage of the open book lies under a point on the screen?
  find(mx, my) {
    const g = this.main?.groove; if (!g || !this.main.id || this.shelfTo || !this.view) return null;
    let best = null, near = 14 ** 2;
    for (let k = 0; k < g.count; k += 2) {
      if (g.data[k * 5 + 3] < 0) continue;
      const t = g.data[k * 5] + this.spin + this.push, r = g.data[k * 5 + 1], [x, y] = this.screen(Math.sin(t) * r, 0, Math.cos(t) * r), d = (x - mx) ** 2 + (y - my) ** 2;
      if (d < near) { near = d; best = k; }
    }
    if (best == null) return null;
    const i = g.data[best * 5 + 4], a = g.first[i];
    return { i, f: (best - a) / Math.max(1, g.end(i) - a) };
  }
  spots() { return this.stack.map((s, k) => ({ id: s.id, at: this.screen(this.w > 760 ? 1.06 : 0, this.height(k), this.w > 760 ? 0 : 1.02), off: Math.abs(k - this.place) })); }
  height(k) { return (this.place - k) * .5; }

  drag() {
    const c = this.canvas, fingers = new Map();
    let moved = 0, pinch = 0;
    c.addEventListener('pointerdown', e => { fingers.set(e.pointerId, e); c.setPointerCapture(e.pointerId); moved = 0; pinch = 0; });
    c.addEventListener('pointermove', e => {
      const was = fingers.get(e.pointerId);
      if (!was) { this.onPoint(this.find(e.offsetX, e.offsetY), e); return; }
      const dx = e.clientX - was.clientX, dy = e.clientY - was.clientY;
      fingers.set(e.pointerId, e);
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (pinch) this.zoom = Math.min(3, Math.max(.7, this.zoom * d / pinch));
        pinch = d; moved = 99; this.wake(); return;
      }
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved < 5) return;
      if (this.shelfTo) this.scroll(-dy / 110); else { this.push += dx * .006; this.tilt = Math.min(1.45, Math.max(.16, this.tilt + dy * .005)); }
      this.onPoint(null); this.wake();
    });
    const up = e => {
      if (!fingers.delete(e.pointerId) || e.type === 'pointercancel' || moved >= 5) return;
      if (this.shelfTo) { const s = this.spots().filter(s => s.off < 3.5).sort((a, b) => Math.abs(a.at[1] - e.offsetY) - Math.abs(b.at[1] - e.offsetY))[0]; if (s) this.onChoose(s.id); } else { const hit = this.find(e.offsetX, e.offsetY); if (hit) this.onPick(hit); }
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => this.onPoint(null));
    c.addEventListener('wheel', e => { e.preventDefault(); if (this.shelfTo) this.scroll(e.deltaY * .006); else { this.zoom = Math.min(3, Math.max(.7, this.zoom * Math.exp(-e.deltaY * .002))); this.wake(); } }, { passive: false });
    c.addEventListener('dblclick', () => { this.push = 0; this.zoom = 1; this.tilt = .62; this.wake(); });
  }
  scroll(d) { this.placeTo = Math.min(this.stack.length - 1, Math.max(0, this.placeTo + d)); this.wake(); }

  // ---------- drawing, only while something moves ----------

  wake() { if (!this.frame) this.frame = requestAnimationFrame(t => this.draw(t)); }
  draw(t) {
    this.frame = 0;
    const gl = this.gl, dt = Math.min(.05, (t - (this.last || t)) / 1000); this.last = t;
    const quick = this.calm.matches ? 1 : 1 - Math.exp(-dt * 6);
    let busy = false;
    const go = (k, to, q = quick) => { const d = this[to] - this[k]; if (Math.abs(d) > .0006 * Math.max(1, Math.abs(this[to]) * .02)) { this[k] += d * q; busy = true; } else this[k] = this[to]; };
    go('shelf', 'shelfTo'); go('place', 'placeTo'); go('side', 'sideTo'); go('spin', 'spinTo', this.calm.matches ? 1 : 1 - Math.exp(-dt * 3));

    // The voice spreads from the needle as ripples: its loudness now, then a moment ago, then before that.
    if (t - this.waveAt > 40) { this.wave.copyWithin(1, 0, 39); this.wave[0] += (this.live - this.wave[0]) * .6; this.waveAt = t; }
    if (this.live > .004 || this.wave.some(v => v > .004)) busy = true;

    this.view = this.camera();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    const u = this.u, n = this.needle;
    gl.uniformMatrix4fv(u.view, false, this.view); gl.uniform2f(u.px, 1 / this.w, 1 / this.h);
    gl.uniform3fv(u.voice, this.voice); gl.uniform1f(u.tall, .12);
    const one = (g, turn, lift, fade, wide, main) => {
      if (fade < .01) return;
      if (g.rising.size) { g.grow(t); busy = true; }
      gl.bindVertexArray(g.vao);
      if (g.dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, g.buffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, g.data); g.dirty = false; }
      gl.uniform1f(u.turn, turn); gl.uniform1f(u.lift, lift); gl.uniform1f(u.fade, fade); gl.uniform1f(u.wide, wide); gl.uniform1f(u.scale, main ? 1 : .96);
      gl.uniform2f(u.now, main && n ? n.i : -1, main && n ? n.i : -1); gl.uniform2fv(u.lit, main ? this.lit : [-1, -1]);
      gl.uniform3f(u.needle, n?.angle || 0, n?.radius || 1, main && n && !this.calm.matches ? 1 : 0); gl.uniform1fv(u['level[0]'], this.wave);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.count);
    };
    const mine = this.stack.findIndex(s => s.id === this.main?.id);
    const order = this.stack.map((_, k) => k).filter(k => k !== mine && Math.abs(k - this.place) < 5).sort((a, b) => b - a);
    for (const k of order) one(this.stack[k].groove, k * 1.7 + this.spin * .2, this.height(k), this.shelf * Math.max(0, 1 - Math.abs(k - this.place) / 4.5) * .8, .8, false);
    if (this.main) one(this.main.groove, this.spin + this.push, mine < 0 ? 0 : this.height(mine) * this.shelf, mine < 0 ? 1 - this.shelf : 1 - this.shelf * Math.min(.9, Math.abs(mine - this.place) / 4.5), 1.1, true);
    this.onFrame(this.shelf);
    if (busy) this.wake();
  }
}
