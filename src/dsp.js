// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The sound processing. This whole block only runs on the audio thread, where main.js is loaded a second time as a worklet.
if (globalThis.registerProcessor) {
  const SR = sampleRate, TAU = 2 * Math.PI, dB = (x) => Math.pow(10, x / 20), clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const pole = (sec) => 1 - Math.exp(-1 / (Math.max(1e-5, sec) * SR));

  // ---- 4x oversampling: two polyphase IIR half-band stages (elliptic design), so there is no added delay
  function halfband(n, tbw) {
    let k = Math.tan((1 - tbw * 2) * Math.PI / 4); k *= k; const r = Math.pow(1 - k * k, 0.25), e = 0.5 * (1 - r) / (1 + r), e4 = e ** 4, q = e * (1 + e4 * (2 + e4 * (15 + 150 * e4))), ord = n * 2 + 1, out = [];
    for (let c = 1; c <= n; c++) {
      let num = 0, den = 0.5; for (let i = 0; i < 12; i++) num += (i & 1 ? -1 : 1) * Math.pow(q, i * (i + 1)) * Math.sin((2 * i + 1) * c * Math.PI / ord);
      for (let i = 1; i < 12; i++) den += (i & 1 ? -1 : 1) * Math.pow(q, i * i) * Math.cos(2 * i * c * Math.PI / ord);
      const w = num * Math.pow(q, 0.25) / den, w2 = w * w, x = Math.sqrt((1 - w2 * k) * (1 - w2 / k)) / (1 + w2); out.push((1 - x) / (1 + x));
    }
    return Float64Array.from(out);
  }
  const HB1 = halfband(6, 0.05), HB2 = halfband(4, 0.2);
  class Half {      // one half-band filter: up() gives two samples, down() takes two
    constructor(c) { this.c = c; this.x = new Float64Array(c.length); this.y = new Float64Array(c.length); this.a = 0; this.b = 0; }
    run(a, b) { const c = this.c, x = this.x, y = this.y, n = c.length; for (let i = 0; i < n; i += 2) { let t = (a - y[i]) * c[i] + x[i]; x[i] = a; y[i] = t; a = t; t = (b - y[i + 1]) * c[i + 1] + x[i + 1]; x[i + 1] = b; y[i + 1] = t; b = t; } this.a = a; this.b = b; }
    up(v) { this.run(v, v); }
    down(v0, v1) { this.run(v1, v0); return 0.5 * (this.a + this.b); }
  }
  class Over4 {
    constructor() { this.u1 = new Half(HB1); this.u2 = new Half(HB2); this.d1 = new Half(HB1); this.d2 = new Half(HB2); }
    run(v, f) { const { u1, u2, d1, d2 } = this; u1.up(v); const a = u1.a, b = u1.b; u2.up(a); let p = u2.a, q = u2.b; const m = d2.down(f(p), f(q)); u2.up(b); p = u2.a; q = u2.b; return d1.down(m, d2.down(f(p), f(q))); }
  }
  /** Antiderivative anti-aliasing: averages the curve between two samples instead of reading single points, which removes most of the aliasing that 4x leaves. */
  const lncosh = (x) => { x = Math.abs(x); return x + Math.log1p(Math.exp(-2 * x)); };
  class Shape { constructor() { this.x = 0; this.F = null; } run(x, c, b) { const d = x - this.x, F = c.F(x, b), y = this.F === null || (d < 1e-5 && d > -1e-5) ? c.f((x + this.x) * 0.5, b) : (F - this.F) / d; this.x = x; this.F = F; return y; } }
  const TANH = { f: Math.tanh, F: lncosh }, ROOT = { f: (x) => x / Math.sqrt(1 + x * x), F: (x) => Math.sqrt(1 + x * x) };
  class Biquad {
    constructor(sr = SR) { this.sr = sr; this.z1 = this.z2 = 0; this.b0 = 1; this.b1 = this.b2 = this.a1 = this.a2 = 0; this.key = ''; }
    set(type, f, q = 0.707, g = 0) {
      const key = type + f + '|' + q + '|' + g; if (key === this.key) return this; this.key = key;
      const w = TAU * clamp(f / this.sr, 1e-5, 0.49), c = Math.cos(w), al = Math.sin(w) / (2 * q), A = Math.pow(10, g / 40), s = 2 * Math.sqrt(A) * al; let b0, b1, b2, a0, a1, a2;
      if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
      else if (type === 'hp') { b1 = -1 - c; b0 = b2 = -b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
      else if (type === 'pk') { b0 = 1 + al * A; b1 = a1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
      else if (type === 'ls') { b0 = A * (A + 1 - (A - 1) * c + s); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - s); a0 = A + 1 + (A - 1) * c + s; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - s; }
      else { b0 = A * (A + 1 + (A - 1) * c + s); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - s); a0 = A + 1 - (A - 1) * c + s; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - s; }
      this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; return this;
    }
    run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
  }
  class Line {      // delay line with cubic interpolation
    constructor(sec) { let n = 1; while (n < sec * SR + 8) n *= 2; this.b = new Float32Array(n); this.m = n - 1; this.w = 0; }
    push(v) { this.b[this.w = (this.w + 1) & this.m] = v; }
    at(d) { return this.b[(this.w - d) & this.m]; }
    read(d) { const i = Math.floor(d), f = d - i, { b, m, w } = this, y0 = b[(w - i + 1) & m], y1 = b[(w - i) & m], y2 = b[(w - i - 1) & m], y3 = b[(w - i - 2) & m]; return y1 + 0.5 * f * (y2 - y0 + f * (2 * y0 - 5 * y1 + 4 * y2 - y3 + f * (3 * (y1 - y2) + y3 - y0))); }
  }

  /** Shared shell: reads the settings once per block, always works in stereo, and sleeps when there is nothing to hear. */
  class Base extends AudioWorkletProcessor {
    constructor(o) { super(); this.first = true; this.quiet = 0; this.tail = 0.5; this.z = new Float32Array(128); this.sm = {}; this.o = o?.processorOptions || {}; this.gr = 0; this.watch = false; this.m = [0, 0, 0, 0]; this.port.onmessage = (e) => { this.watch = !!e.data; }; }
    /** a value that glides (about 10 ms) instead of jumping, one step per block */
    glide(k, v) { const s = this.sm; return s[k] = this.first || s[k] === undefined ? v : s[k] + (v - s[k]) * 0.25; }
    process(inputs, outputs, P) {
      const i = inputs[0], o = outputs[0], L = i?.[0] || this.z, R = i?.[1] || L, n = o[0].length; let pk = 0;
      for (let k = 0; k < n; k++) { const a = Math.abs(L[k]) + Math.abs(R[k]); if (a > pk) pk = a; }
      if (pk < 1e-7) { if (this.quiet > this.tail * SR) return true; } else this.quiet = 0;
      const p = {}; for (const k in P) p[k] = P[k][0];
      this.block(L, R, o[0], o[1] || this.junk || (this.junk = new Float32Array(128)), n, p); this.first = false;
      let out = 0; for (let k = 0; k < n; k++) { const a = Math.abs(o[0][k]) + Math.abs(o[1] ? o[1][k] : 0); if (a > out) out = a; if (a !== a) { o[0][k] = 0; if (o[1]) o[1][k] = 0; } }
      if (this.watch) { const m = this.m; m[0] = Math.max(m[0], pk / 2); m[1] = Math.max(m[1], out / 2); for (let k = 0; k < n; k += 4) m[2] += o[0][k] * o[0][k] * 4; m[3] += n; if (m[3] >= 1024) { this.port.postMessage({ i: m[0], o: m[1], r: m[2] / m[3], g: this.gr }); this.m = [0, 0, 0, 0]; } }
      if (pk < 1e-7 && out < 2e-6) this.quiet += n; else if (pk >= 1e-7) this.quiet = 0;
      return true;
    }
  }
  const reg = (name, keys, C) => registerProcessor('pan-studio-' + name, class extends C { static get parameterDescriptors() { return keys.split(' ').map(k => ({ name: k, defaultValue: 0, automationRate: 'k-rate' })); } });

  // ---- compressor: 0 clean, 1 FET, 2 opto, 3 bus
  const KNEE = [6, 2, 12, 4], COLOR = [0, 0.22, 0.12, 0.08];
  reg('comp', 'style thr ratio att rel hp gain mix', class extends Base {
    constructor(o) { super(o); this.g = 0; this.slow = 0; this.h = [new Biquad(), new Biquad()]; }
    block(L, R, A, B, n, p) {
      const s = p.style | 0, kn = KNEE[s], at = pole((s === 2 ? Math.max(8, p.att) : s === 1 ? p.att * 0.35 : p.att) / 1000), re = pole(p.rel / 1000), long = pole(Math.max(0.6, p.rel / 1000 * 4)), sl = 1 - 1 / Math.max(1, p.ratio), mk = this.glide('mk', dB(p.gain)), mx = this.glide('mx', p.mix), col = COLOR[s];
      for (const h of this.h) h.set('hp', Math.max(10, p.hp), 0.707);
      let { g, slow } = this;
      for (let i = 0; i < n; i++) {
        const l = L[i], r = R[i], a = Math.max(Math.abs(p.hp > 21 ? this.h[0].run(l) : l), Math.abs(p.hp > 21 ? this.h[1].run(r) : r)), o = 8.685889638 * Math.log(a + 1e-9) - p.thr;
        const want = o <= -kn / 2 ? 0 : o >= kn / 2 ? o * sl : sl * (o + kn / 2) ** 2 / (2 * kn);
        if (want > g) g += (want - g) * at;
        else if (s >= 2) { slow += (g - slow) * long; g += (Math.max(want, Math.min(g, slow * 0.5)) - g) * re; }     // opto and bus let go fast first, then slowly
        else g += (want - g) * re;
        const v = Math.exp(-g * 0.11512925465); let x = l * v, y = r * v;
        if (col) { const c = col * Math.min(1, g / 12); x -= c * x * x * x / (1 + x * x); y -= c * y * y * y / (1 + y * y); }
        A[i] = l * (1 - mx) + x * mk * mx; B[i] = r * (1 - mx) + y * mk * mx;
      }
      this.g = this.gr = g; this.slow = slow;
    }
  });

  // ---- limiter: 1.5 ms look-ahead, measures the peaks between samples too
  const LA = Math.round(0.0015 * SR), TAPS = 12, PH = [1, 2, 3].map(q => { const f = q / 4, h = Array.from({ length: TAPS }, (_, k) => { const x = k - (TAPS / 2 - 1) - f, w = 0.5 + 0.5 * Math.cos(Math.PI * x / (TAPS / 2)); return (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; }), s = h.reduce((a, b) => a + b); return h.map(v => v / s); });
  reg('limit', 'drive ceil rel', class extends Base {
    constructor(o) { super(o); this.l = new Line(0.02); this.r = new Line(0.02); this.q = new Float64Array(LA + 8); this.qi = new Float64Array(LA + 8); this.h = 0; this.c = 0; this.t = 0; this.e = 1; this.box = new Float64Array(LA).fill(1); this.bi = 0; this.sum = LA; }
    block(L, R, A, B, n, p) {
      const d0 = this.sm.d ?? dB(p.drive), d1 = this.glide('d', dB(p.drive)), top = dB(p.ceil - 0.06), re = pole(p.rel / 1000), N = this.q.length, hold = LA + 4, H = TAPS / 2;
      for (let i = 0; i < n; i++) {
        const d = d0 + (d1 - d0) * i / n; this.l.push(L[i] * d); this.r.push(R[i] * d); let pk = 0;
        for (const S of [this.l, this.r]) { pk = Math.max(pk, Math.abs(S.at(H - 1)), Math.abs(S.at(H))); for (const h of PH) { let v = 0; for (let k = 0; k < TAPS; k++) v += h[k] * S.b[(S.w - (TAPS - 1) + k) & S.m]; v = Math.abs(v); if (v > pk) pk = v; } }
        const g = pk > top ? top / pk : 1; this.t++;
        while (this.c && this.q[(this.h + this.c - 1) % N] >= g) this.c--; this.q[(this.h + this.c) % N] = g; this.qi[(this.h + this.c) % N] = this.t; this.c++;
        while (this.qi[this.h] <= this.t - hold) { this.h = (this.h + 1) % N; this.c--; }
        this.e = Math.min(this.q[this.h], this.e + (1 - this.e) * re); this.sum += this.e - this.box[this.bi]; this.box[this.bi] = this.e; this.bi = (this.bi + 1) % LA;
        const v = this.sum / LA, D = LA + H; A[i] = clamp(this.l.at(D) * v, -top, top); B[i] = clamp(this.r.at(D) * v, -top, top);
      }
      let s = 0; for (const v of this.box) s += v; this.sum = s; this.gr = -8.6859 * Math.log(Math.max(1e-6, s / LA));
    }
  });

  // ---- saturation: 0 tape, 1 tube, 2 transformer, 3 soft clip, 4 fold
  const SAT = [TANH, { f: (x) => { const y = x + 0.28; return (y > 0 ? 1 - Math.exp(-y) : Math.tanh(y * 1.2) / 1.2) - 0.24422; }, F: (x) => { const y = x + 0.28; return (y > 0 ? y + Math.exp(-y) : (lncosh(y * 1.2) - Math.LN2) / 1.44 + 1) - 0.24422 * x; } },
    { f: (x) => x / Math.sqrt(1 + x * x) - 0.12 * x * Math.exp(-x * x), F: (x) => Math.sqrt(1 + x * x) + 0.06 * Math.exp(-x * x) }, { f: (x) => x > 1.5 ? 1 : x < -1.5 ? -1 : x - 4 / 27 * x * x * x, F: (x) => { const a = Math.abs(x); return a > 1.5 ? a - 0.5625 : x * x / 2 - x * x * x * x / 27; } },
    { f: (x) => Math.sin(x * 1.1), F: (x) => -Math.cos(x * 1.1) / 1.1 }];
  reg('sat', 'type drive tone low out mix', class extends Base {
    constructor(o) { super(o); this.c = [0, 1].map(() => ({ os: new Over4(), sh: new Shape(), pre: new Biquad(), post: new Biquad(), tone: new Biquad(), dc: 0 })); }
    block(L, R, A, B, n, p) {
      const f = SAT[p.type | 0] || SAT[0], g = this.glide('g', dB(p.drive)), mx = this.glide('mx', p.mix), o = this.glide('o', dB(p.out)), comp = 1 / Math.pow(g, 0.62), tape = (p.type | 0) === 0;
      for (let c = 0; c < 2; c++) {
        const S = this.c[c], X = c ? R : L, Y = c ? B : A; S.pre.set('hs', 4000, 0.6, tape ? 4 : 0); S.post.set('hs', 4000, 0.6, tape ? -4.5 : 0); S.tone.set('lp', p.tone, 0.6);
        const low = p.low, bump = S.lowq || (S.lowq = new Biquad()); bump.set('ls', 120, 0.8, low);
        const fn = (v) => v * (1 - mx) + S.sh.run(v * g, f) * comp * mx; let dc = S.dc;
        for (let i = 0; i < n; i++) { let v = S.os.run(tape ? S.pre.run(X[i]) : X[i], fn); if (tape) v = S.post.run(v); if (p.tone < 19500) v = S.tone.run(v); if (low) v = bump.run(v); dc += (v - dc) * 0.0007; Y[i] = (v - dc) * o; }
        S.dc = dc;
      }
    }
  });

  // ---- exciter: works out the 2nd and 3rd harmonics of the highs and adds only those
  reg('excite', 'freq amt char air hear mix', class extends Base {
    constructor(o) { super(o); this.c = [0, 1].map(() => ({ os: new Over4(), h1: new Biquad(), h2: new Biquad(), h3: new Biquad(), h4: new Biquad(), air: new Biquad(), e: 0 })); }
    block(L, R, A, B, n, p) {
      const am = this.glide('a', p.amt), ch = this.glide('c', p.char), mx = this.glide('m', p.mix), only = p.hear > 0.5, up = pole(0.0006), dn = pole(0.03), o3 = (1 - ch) * am * 0.7, o2 = ch * am * 0.8, fn = (x) => { x = x > 1.1 ? 1.1 : x < -1.1 ? -1.1 : x; return o3 * (4 * x * x - 3) * x + o2 * (2 * x * x - 1); };
      for (let c = 0; c < 2; c++) {
        const S = this.c[c], X = c ? R : L, Y = c ? B : A; S.h1.set('hp', p.freq, 0.707); S.h2.set('hp', p.freq * 0.8, 0.6); S.h3.set('hp', p.freq * 1.5, 0.707); S.h4.set('hp', p.freq * 1.5, 0.707); S.air.set('hs', 11000, 0.5, p.air); let e = S.e;
        for (let i = 0; i < n; i++) { const h = S.h2.run(S.h1.run(X[i])), m = Math.abs(h); e += (m - e) * (m > e ? up : dn); const w = S.h4.run(S.h3.run(S.os.run(h / (e + 1e-4), fn))) * e; Y[i] = only ? w * 2 : S.air.run(X[i]) + w * mx; }      // measured against its own level, so quiet passages shine as much as loud ones
        S.e = e;
      }
    }
  });

  // ---- clip distortion: 0 hard, 1 soft, 2 diode, 3 fold. The bass can stay out of it
  const CLIP = [{ f: (x) => x > 1 ? 1 : x < -1 ? -1 : x, F: (x) => { const a = Math.abs(x); return a > 1 ? a - 0.5 : x * x / 2; } }, SAT[3], { f: (x) => x > 0 ? 1 - Math.exp(-x) : x > -0.5 ? x : -0.5, F: (x) => x > 0 ? x + Math.exp(-x) - 1 : x > -0.5 ? x * x / 2 : -0.5 * x - 0.125 }, SAT[4]];
  reg('clip', 'mode drive thr low tone out mix', class extends Base {
    constructor(o) { super(o); this.c = [0, 1].map(() => ({ os: new Over4(), sh: new Shape(), tone: new Biquad(), lp: 0, dc: 0 })); }
    block(L, R, A, B, n, p) {
      const m = p.mode | 0, f = CLIP[m] || CLIP[0], g = this.glide('g', dB(p.drive)), t = this.glide('t', dB(p.thr)), o = this.glide('o', dB(p.out)), mx = this.glide('mx', p.mix), k = p.low > 20.5 ? 1 - Math.exp(-TAU * p.low / (SR * 4)) : 0, q = g / t;
      for (let c = 0; c < 2; c++) {
        const S = this.c[c], X = c ? R : L, Y = c ? B : A; S.tone.set('lp', p.tone, 0.6); const fn = (v) => { if (k) S.lp += (v - S.lp) * k; const lo = k ? S.lp : 0; return v * (1 - mx) + (lo + S.sh.run((v - lo) * q, f) * t) * mx; }; let dc = S.dc;
        for (let i = 0; i < n; i++) { let v = S.os.run(X[i], fn); if (p.tone < 19500) v = S.tone.run(v); if (m === 2) { dc += (v - dc) * 0.0007; v -= dc; } Y[i] = v * o; }
        S.dc = dc;
      }
    }
  });

  // ---- bitcrusher: fewer steps of volume, fewer steps of time. Here the aliasing is the point
  reg('crush', 'bits rate jit drive tone out mix', class extends Base {
    constructor(o) { super(o); this.ph = 1; this.h = [0, 0]; this.sd = 7; this.t = [new Biquad(), new Biquad()]; }
    block(L, R, A, B, n, p) {
      const st = Math.pow(2, Math.max(1, p.bits) - 1), g = this.glide('g', dB(p.drive)), o = this.glide('o', dB(p.out)), mx = this.glide('mx', p.mix), full = p.rate >= SR * 0.99, inc = p.rate / SR, q = p.bits > 15.9 ? 0 : 1; for (const t of this.t) t.set('lp', p.tone, 0.7);
      for (let i = 0; i < n; i++) {
        this.ph += inc; if (full || this.ph >= 1) { this.ph -= Math.floor(this.ph); if (p.jit) { this.sd = this.sd * 16807 % 2147483647; this.ph -= p.jit * 0.9 * this.sd / 2147483647; } for (let c = 0; c < 2; c++) { const v = clamp((c ? R : L)[i] * g, -1, 1); this.h[c] = q ? Math.round(v * st) / st : v; } }
        let a = this.h[0], b = this.h[1]; if (p.tone < 19500) { a = this.t[0].run(a); b = this.t[1].run(b); } A[i] = (L[i] * (1 - mx) + a * mx) * o; B[i] = (R[i] * (1 - mx) + b * mx) * o;
      }
    }
  });

  // ---- delay: 0 tape, 1 digital, 2 ping-pong
  const BEATS = [0, 4, 2, 1.5, 1, 0.75, 2 / 3, 0.5, 1 / 3, 0.25];
  reg('delay', 'type sync time fb lo hi wow width mix bpm', class extends Base {
    constructor(o) { super(o); this.tail = 4.5; this.l = new Line(4.2); this.r = new Line(4.2); this.f = [0, 1, 2, 3].map(() => new Biquad()); this.ph = 0; this.d = 0; this.nz = 0; }
    block(L, R, A, B, n, p) {
      const T = p.type | 0, want = clamp((p.sync > 0 ? BEATS[p.sync | 0] * 60 / (p.bpm || 120) : p.time), 0.005, 4) * SR, fb = this.glide('fb', p.fb), mx = this.glide('mx', p.mix), w = this.glide('w', p.width), [f0, f1, f2, f3] = this.f;
      f0.set('hp', p.lo, 0.6); f1.set('hp', p.lo, 0.6); f2.set('lp', p.hi, 0.6); f3.set('lp', p.hi, 0.6);
      if (this.first) this.d = want; const k = pole(T === 0 ? 0.12 : 0.03), dep = p.wow * 0.0022 * SR;
      for (let i = 0; i < n; i++) {
        this.d += (want - this.d) * k; this.ph += 1 / SR; const m = T === 1 ? 0 : dep * (Math.sin(TAU * 0.7 * this.ph) + 0.25 * Math.sin(TAU * 5.3 * this.ph) + 1.3);
        const a = this.l.read(this.d + m + 1), b = this.r.read(this.d + m + 1); let u, v;
        if (T === 2) { u = (L[i] + R[i]) * 0.5 + b * fb; v = a; } else { u = L[i] + a * fb; v = R[i] + b * fb; }
        u = f2.run(f0.run(u)); v = f3.run(f1.run(v)); if (T === 0) { u = Math.tanh(u * 1.15) / 1.15; v = Math.tanh(v * 1.15) / 1.15; } else if (fb > 0.9) { u = clamp(u, -4, 4); v = clamp(v, -4, 4); }
        this.l.push(u); this.r.push(v); const mid = (a + b) * 0.5, sd = (a - b) * 0.5 * w; A[i] = L[i] + (mid + sd) * mx; B[i] = R[i] + (mid - sd) * mx;
      }
    }
  });

  // ---- reverb: 0 room, 1 hall, 2 plate (feedback delay networks), 3 spring (dispersive all-pass loop)
  const FDN = [1423, 1637, 1811, 1997, 2269, 2503, 2741, 3089], DIF = [[142, 107, 379, 277], [151, 113, 367, 283]], ER = [[0.0043, 0.84], [0.0091, -0.7], [0.0137, 0.62], [0.0193, 0.5], [0.0271, -0.42], [0.0353, 0.33]];
  const KIND = [{ s: 0.62, er: 0.9, d: 0.6, lv: 1 }, { s: 1.75, er: 0.35, d: 0.7, lv: 1 }, { s: 0.95, er: 0, d: 0.74, lv: 1.1 }];
  reg('verb', 'type size pre damp lo width mod mix', class extends Base {
    constructor(o) {
      super(o); this.tail = 1; this.pl = new Line(0.3); this.pr = new Line(0.3); this.d = FDN.map(() => new Line(0.14)); this.lp = new Float64Array(8); this.v = new Float64Array(8);
      this.ap = DIF.map(a => a.map(() => new Line(0.03))); this.hp = [new Biquad(), new Biquad()]; this.ph = 0; this.sp = [0, 1].map(() => ({ x: new Float64Array(70 * 8), y: new Float64Array(70 * 8), i: 0, l: new Line(0.1), f: new Biquad(), g: new Biquad(), o: 0 }));
    }
    diffuse(c, x, g) { const L = this.ap[c]; for (let k = 0; k < 4; k++) { const D = DIF[c][k] * SR / 44100 | 0, z = L[k].at(D - 1), y = z - g * x; L[k].push(x + g * y); x = y; } return x; }
    spring(c, x, fbk, damp) {       // 70 stretched all-passes make the chirp; the loop makes the boing
      const S = this.sp[c], K = 4; let v = S.g.run(x * 0.7 + S.l.at((c ? 0.0413 : 0.0367) * SR | 0) * fbk); S.i = (S.i + 1) & 7; const i = S.i, j = (i - K) & 7;
      for (let k = 0; k < 70; k++) { const o = k * 8, y = 0.62 * (v - S.y[o + j]) + S.x[o + j]; S.x[o + i] = v; S.y[o + i] = y; v = y; }
      S.f.set('lp', Math.min(damp, 5200), 0.9); S.g.set('hp', 90, 0.7); v = S.f.run(v); S.l.push(v); return v;
    }
    block(L, R, A, B, n, p) {
      const T = p.type | 0, mx = this.glide('mx', p.mix), wd = this.glide('w', p.width), pre = Math.max(1, this.glide('pre', p.pre / 1000) * SR), rt = Math.max(0.1, this.glide('rt', p.size)); this.hp[0].set('hp', p.lo, 0.6); this.hp[1].set('hp', p.lo, 0.6);
      if (T === 3) { const fbk = -Math.pow(10, -3 * 0.063 / Math.min(rt, 6)); for (let i = 0; i < n; i++) { this.pl.push(L[i]); this.pr.push(R[i]); const a = this.hp[0].run(this.spring(0, this.pl.read(pre), fbk, p.damp)), b = this.hp[1].run(this.spring(1, this.pr.read(pre), fbk * 0.985, p.damp)), m = (a + b) * 0.5, s = (a - b) * 0.5 * wd; A[i] = L[i] + (m + s) * mx * 1.3; B[i] = R[i] + (m - s) * mx * 1.3; } return; }
      const K = KIND[T], sc = K.s * SR / 44100, len = FDN.map(l => l * sc), g = len.map(l => Math.pow(10, -3 * l / SR / rt)), avg = g.reduce((a, b) => a + b) / 8, lev = Math.sqrt(1 - avg * avg) * K.lv * 0.95, dp = 1 - Math.exp(-TAU * Math.min(p.damp, SR * 0.45) / SR), md = p.mod * 0.0006 * SR, { d, lp, v } = this, dph = TAU * 0.6 / SR;
      for (let i = 0; i < n; i++) {
        this.pl.push(L[i]); this.pr.push(R[i]); const xl = this.pl.read(pre), xr = this.pr.read(pre), a = this.diffuse(0, xl, K.d), b = this.diffuse(1, xr, K.d); this.ph += dph; let s = 0;
        for (let k = 0; k < 8; k++) { const t = len[k] + (md ? md * (1 + Math.sin(this.ph * (0.7 + k * 0.13) + k * 1.9)) : 0), z = d[k].read(t); lp[k] += (z - lp[k]) * dp; v[k] = lp[k] * g[k]; }
        for (let h = 1; h < 8; h *= 2) for (let j = 0; j < 8; j += 2 * h) for (let k = j; k < j + h; k++) { const x = v[k], y = v[k + h]; v[k] = x + y; v[k + h] = x - y; }        // Hadamard mixing: energy stays the same, echoes multiply
        for (let k = 0; k < 8; k++) d[k].push(v[k] * 0.35355339 + (k & 1 ? b : a) * (k & 2 ? -0.5 : 0.5));
        let wl = (lp[0] - lp[2] + lp[4] - lp[6] + 0.4 * (lp[1] - lp[5])) * lev, wr = (lp[1] - lp[3] + lp[5] - lp[7] + 0.4 * (lp[0] - lp[4])) * lev;
        if (K.er) for (const [t, q] of ER) { const e = t * (0.6 + K.s * 0.7) * SR; wl += this.pl.read(pre + e) * q * K.er * 0.32; wr += this.pr.read(pre + e * 1.13) * q * K.er * 0.32; }
        wl = this.hp[0].run(wl); wr = this.hp[1].run(wr); const m = (wl + wr) * 0.5, q = (wl - wr) * 0.5 * wd; A[i] = L[i] + (m + q) * mx; B[i] = R[i] + (m - q) * mx;
      }
    }
  });

  // ---- amps. Every voice is a chain of tube-like stages with coupling filters between them, then the tone controls, then the power stage.
  const TUBE = { f: (x, b) => { const y = x + b; return (y > 0 ? 1 - Math.exp(-y) : y / Math.sqrt(1 + 1.8 * y * y)) - 1 + Math.exp(-b); }, F: (x, b) => { const y = x + b; return y > 0 ? y + Math.exp(-y) : (Math.sqrt(1 + 1.8 * y * y) - 1) / 1.8 + 1; } };       // the constant slope of the bias is added in Stage
  /** One tube stage with its coupling filters, written out flat because it runs 176 400 times a second. */
  class Stage {
    constructor() { this.h = new Biquad(SR * 4); this.l = new Biquad(SR * 4); this.x = 0; this.F = TUBE.F(0, 0); this.b = 0; this.o = 0; }
    set(hp, lp, b) { this.h.set('hp', hp, 0.5); this.l.set('lp', lp, 0.55); if (b !== this.b) { this.b = b; this.o = 1 - Math.exp(-b); this.x = 0; this.F = TUBE.F(0, b); } }
    run(v, g) { const h = this.h, l = this.l; let y = h.b0 * v + h.z1; h.z1 = h.b1 * v - h.a1 * y + h.z2; h.z2 = h.b2 * v - h.a2 * y; const x = y * g, q = x + this.b, F = q > 0 ? q + Math.exp(-q) : (Math.sqrt(1 + 1.8 * q * q) - 1) / 1.8 + 1, d = x - this.x; const w = (d < 1e-5 && d > -1e-5 ? TUBE.f((x + this.x) * 0.5, this.b) + this.o : (F - this.F) / d) - this.o; this.x = x; this.F = F; y = l.b0 * w + l.z1; l.z1 = l.b1 * w - l.a1 * y + l.z2; l.z2 = l.b2 * w - l.a2 * y; return y; }
  }
  const V = [ // stages: [gain dB at 0, extra dB at full, bias, high-pass Hz, low-pass Hz]; tone centres; power drive; output trim
    { n: 'glass', tight: 45, br: 2, st: [[2, 20, 0.12, 40, 14000], [0, 8, 0.08, 30, 12000]], mid: [480, -3], pw: 0.8, trim: 5 },
    { n: 'chime', tight: 65, br: 2.5, st: [[6, 26, 0.25, 55, 11000], [2, 12, 0.18, 40, 10000]], mid: [450, 1], pw: 1.4, trim: 0 },
    { n: 'crunch', tight: 75, br: 1.5, st: [[10, 26, 0.2, 65, 9000], [6, 14, 0.3, 50, 8500]], mid: [480, 2], pw: 1.6, trim: -0.5 },
    { n: 'lead', tight: 90, br: 1.5, st: [[14, 28, 0.22, 85, 7500], [10, 12, 0.32, 65, 7000], [4, 6, 0.15, 60, 9000]], mid: [600, 3], pw: 1.5, trim: -0.5 },
    { n: 'modern', tight: 130, br: 3, st: [[18, 28, 0.15, 120, 7500], [14, 12, 0.28, 80, 7000], [10, 6, 0.1, 70, 8500]], mid: [620, -3], pw: 1.1, trim: 0.5 },
    { n: 'bass', tight: 28, br: 1, st: [[4, 26, 0.2, 25, 6500], [0, 10, 0.15, 25, 6500]], mid: [500, 1], pw: 1.2, trim: 1 }];
  class AmpChannel {
    constructor() { this.os = new Over4(); const q = () => new Biquad(SR * 4); this.tight = new Biquad(); this.br = new Biquad(); this.f = Array.from({ length: 3 }, () => new Stage()); this.t = Array.from({ length: 5 }, q); this.sh = new Shape(); this.sag = 0; this.dc = 0; }
    run(X, X2, Y, n, v, p, G, gs, ms, out) {
      const st = v.st, [lo, mi, hi, pr, ph] = this.t, pw = v.pw * (0.35 + 2.4 * ms), f = this.f, sh = this.sh, S = st.length;
      this.tight.set('hp', v.tight, 0.6); this.br.set('hs', 1800, 0.5, v.br); st.forEach((s, k) => this.f[k].set(s[3], s[4], s[2]));
      lo.set('ls', v.n === 'bass' ? 90 : 160, 0.6, p.bass); mi.set('pk', v.mid[0], 0.6, p.mid + v.mid[1]); hi.set('hs', 2300, 0.6, p.treble); pr.set('hs', 3800, 0.7, p.presence * 7); ph.set('hp', 45, 0.6);
      let sag = this.sag, dc = this.dc; const up = pole(0.012), dn = pole(0.12);
      const fn = (x) => { for (let k = 0; k < S; k++) x = f[k].run(x, gs[k]); x = hi.run(mi.run(lo.run(x))); x = pr.run(x) * pw * (1 - 0.35 * sag); return ph.run(sh.run(x, ROOT)); };
      for (let i = 0; i < n; i++) { const y = this.os.run(this.br.run(this.tight.run((X[i] + X2[i]) * 0.5)) * 2, fn), a = Math.abs(y); sag += (a - sag) * (a > sag ? up : dn); dc += (y - dc) * 0.0007; Y[i] = (y - dc) * out; }
      this.sag = Math.min(1, sag); this.dc = dc;
    }
  }
  reg('amp', 'model gain bass mid treble presence master level', class extends Base {
    constructor(o) { super(o); this.a = new AmpChannel(); this.b = null; this.wide = 0; }
    block(L, R, A, B, n, p) {      // a wide sound (a double-tracked guitar) gets two amps, anything else needs only one
      const v = V[p.model | 0] || V[0], G = this.glide('g', p.gain), gs = v.st.map(s => dB(s[0] + s[1] * G)), ms = this.glide('m', p.master), out = this.glide('l', dB(p.level + v.trim)) / Math.pow(0.35 + 2.4 * ms, 0.72) * 0.53 / (1 + 0.55 * G);
      if (L !== R) for (let i = 0; i < n; i += 7) if (Math.abs(L[i] - R[i]) > 1e-4) { this.wide = SR * 3; this.b ||= new AmpChannel(); break; }
      if (this.wide > 0) { this.wide -= n; this.a.run(L, L, A, n, v, p, G, gs, ms, out); this.b.run(R, R, B, n, v, p, G, gs, ms, out); }
      else { this.a.run(L, R, A, n, v, p, G, gs, ms, out); B.set(A); }
    }
  });

  // ---- drive pedals: 0 clean boost, 1 mid drive, 2 distortion, 3 fuzz, 4 octave fuzz
  const PD = [{ g: [0, 24], hp: 30, mid: [800, 0], lp: 18000, ...ROOT, lv: 1 }, { g: [6, 34], hp: 480, mid: [720, 5], lp: 6500, ...TANH, lv: 0.55, dry: 0.55 }, { g: [14, 36], hp: 160, mid: [900, 2], lp: 7500, f: (x) => clamp(x, -0.7, 0.62) * 1.3 + 0.1 * Math.tanh(x), F: (x) => 1.3 * (x > 0.62 ? 0.62 * x - 0.1922 : x < -0.7 ? -0.7 * x - 0.245 : x * x / 2) + 0.1 * lncosh(x), lv: 0.24 },
    { g: [22, 36], hp: 70, mid: [650, -6], lp: 5200, f: (x) => Math.tanh(x + 0.25) - 0.2449, F: (x) => lncosh(x + 0.25) - 0.2449 * x, lv: 0.27 }, { g: [20, 32], hp: 120, mid: [1100, 2], lp: 6500, f: (x) => Math.tanh(Math.abs(x) * 1.6 - 0.45), F: (x) => Math.sign(x) * (lncosh(1.6 * Math.abs(x) - 0.45) - lncosh(0.45)) / 1.6, lv: 0.7 }];
  reg('pedal', 'model drive tone level', class extends Base {
    constructor(o) { super(o); this.wide = 0; this.c = [0, 1].map(() => ({ os: new Over4(), sh: new Shape(), h: new Biquad(), h2: new Biquad(SR * 4), m: new Biquad(), l: new Biquad(), t: new Biquad() })); }
    block(L, R, A, B, n, p) {
      const m = PD[p.model | 0] || PD[0], g = this.glide('g', dB(m.g[0] + m.g[1] * p.drive)), lv = this.glide('l', dB(p.level)) * m.lv, dry = m.dry || 0;
      if (L !== R) for (let i = 0; i < n; i += 7) if (Math.abs(L[i] - R[i]) > 1e-4) { this.wide = SR * 3; break; }
      const two = this.wide > 0; if (two) this.wide -= n;
      for (let c = 0; c < (two ? 2 : 1); c++) { const S = this.c[c], X = c ? R : L, Y = c ? B : A; S.h.set('hp', m.hp, 0.5); S.h2.set('hp', 25, 0.6); S.m.set('pk', m.mid[0], 0.7, m.mid[1]); S.l.set('lp', m.lp, 0.6); S.t.set('hs', 1400, 0.5, (p.tone - 0.5) * 20);
        const fn = (v) => S.h2.run(S.sh.run(v * g, m)); for (let i = 0; i < n; i++) { const x = X[i]; Y[i] = S.t.run(S.l.run(S.m.run(S.os.run(S.h.run(x), fn) + x * dry))) * lv; } }
      if (!two) B.set(A);
    }
  });

  // ---- modulation: 0 ensemble chorus, 1 vibe, 2 harmonic tremolo, 3 rotary speaker
  reg('mod', 'type rate depth width mix', class extends Base {
    constructor(o) { super(o); this.l = [new Line(0.06), new Line(0.06)]; this.ph = 0; this.ph2 = 0; this.x = [new Float64Array(4), new Float64Array(4)]; this.y = [new Float64Array(4), new Float64Array(4)]; this.q = Array.from({ length: 4 }, () => new Biquad()); }
    block(L, R, A, B, n, p) {
      const T = p.type | 0, dep = this.glide('d', p.depth), mx = this.glide('m', p.mix), w = this.glide('w', p.width), rate = this.glide('r', p.rate), [a, b] = this.l; this.q[0].set('lp', 800, 0.7); this.q[1].set('hp', 800, 0.7); this.q[2].set('lp', 800, 0.7); this.q[3].set('hp', 800, 0.7);
      for (let i = 0; i < n; i++) {
        this.ph = (this.ph + rate / SR) % 1; const ph = this.ph * TAU, l = L[i], r = R[i]; let u, v, dl = l, dr = r;
        if (T === 0) { a.push(l); b.push(r); u = v = 0; for (let k = 0; k < 3; k++) { const o = k * TAU / 3, d = (9 + 5.5 * dep * (Math.sin(ph + o) + 0.18 * Math.sin(ph * 6 + o))) * SR / 1000, e = (9 + 5.5 * dep * (Math.sin(ph + o + 1.6 * w) + 0.18 * Math.sin(ph * 6 + o + 1.6 * w))) * SR / 1000; u += a.read(d); v += b.read(e); } u *= 0.7; v *= 0.7; }
        else if (T === 1) { u = l; v = r; for (let c = 0; c < 2; c++) { let s = c ? r : l; const lfo = 0.5 + 0.5 * Math.sin(ph + c * 0.9 * w); for (let k = 0; k < 4; k++) { const f = [90, 420, 900, 2600][k] * Math.pow(6, (lfo * lfo) * dep), t = Math.tan(Math.PI * Math.min(f, SR * 0.45) / SR), g = (t - 1) / (t + 1), y = g * s + this.x[c][k] - g * this.y[c][k]; this.x[c][k] = s; this.y[c][k] = y; s = y; } if (c) v = (r + s) * 0.62; else u = (l + s) * 0.62; } }
        else if (T === 2) { const m = Math.sin(ph) * dep * 0.95, m2 = Math.sin(ph + w * 1.2) * dep * 0.95; const a0 = this.q[0].run(l), a1 = this.q[1].run(l), b0 = this.q[2].run(r), b1 = this.q[3].run(r); dl = a0 - a1; dr = b0 - b1; u = a0 * (1 + m) - a1 * (1 - m); v = b0 * (1 + m2) - b1 * (1 - m2); }
        else { this.ph2 = (this.ph2 + rate * 0.84 / SR) % 1; const x = (l + r) * 0.5, lo = this.q[0].run(x), h = this.q[1].run(x), q = this.ph2 * TAU; a.push(-h); b.push(lo); const d = SR / 1000; dl = dr = a.at(d * 1.6 | 0) + b.at(d * 2 | 0); u = a.read((1.6 + 0.45 * dep * Math.sin(ph)) * d) * (1 + 0.45 * dep * Math.cos(ph)) + b.read((2 + 0.35 * dep * Math.sin(q)) * d) * (1 + 0.25 * dep * Math.cos(q)); v = a.read((1.6 + 0.45 * dep * Math.sin(ph + 2.6 * w)) * d) * (1 + 0.45 * dep * Math.cos(ph + 2.6 * w)) + b.read((2 + 0.35 * dep * Math.sin(q + 1.8 * w)) * d) * (1 + 0.25 * dep * Math.cos(q + 1.8 * w)); u *= 1.3; v *= 1.3; }
        A[i] = dl * (1 - mx) + u * mx; B[i] = dr * (1 - mx) + v * mx;
      }
    }
  });
}
