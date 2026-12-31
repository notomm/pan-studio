// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// @pan-plugin {"name":"Pan Studio","version":"1.3.1","author":"The Kitchen Suite contributors","description":"Studio effects for mixing and guitar: compressor, limiter, EQ, saturation, exciter, clip distortion, bitcrusher, delay, reverb, six amps with cabinets, drive and modulation pedals, and ready-made rigs. Exported audio includes them."}
// Built from src/ by build.mjs: edit those files, not this one.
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

// Window, knob and meter parts shared by Pan Studio and the sample packs. Window frames use Pan's theme colours; faceplates have their own.
const UI = (() => {
  if (typeof document === 'undefined') return null; if (window.panStudioUI3) return window.panStudioUI3;
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.flat().filter(k => k !== null && k !== undefined)); return n; };
  const svg = (s, cls = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = s; return d; };
  const css = `
.psw{position:fixed;z-index:45;background:var(--panel);color:var(--text);border:1px solid var(--border2);border-radius:10px;box-shadow:0 24px 70px #0009;overflow:hidden;user-select:none;font-size:12px}
.psw-h{display:flex;align-items:center;gap:8px;height:40px;padding:0 8px 0 16px;background:var(--header);color:var(--htext,var(--text));cursor:move;border-bottom:1px solid var(--line)}
.psw-h b{font-size:13px;font-weight:600;white-space:nowrap}.psw-h small{font-size:12px;opacity:.6}.psw-h .sp{flex:1}.psw-h button.ghost{height:26px;padding:0 9px;font-size:12px;border-radius:6px;opacity:.75}.psw-h button.ghost:hover{opacity:1;background:var(--sel)}
.pst{all:unset;cursor:pointer;position:relative;width:32px;height:18px;border-radius:9px;background:var(--sel);box-shadow:inset 0 0 0 1px var(--border2);transition:background .12s}.pst::after{content:'';position:absolute;left:3px;top:3px;width:12px;height:12px;border-radius:50%;background:var(--text);opacity:.7;transition:left .12s}.pst.on{background:var(--c,var(--acc));box-shadow:none}.pst.pst{border:0;padding:0}.pst.on::after{left:17px;background:#fff;opacity:1}.pst:focus-visible{outline:2px solid var(--c,var(--acc));outline-offset:2px}
.psw-chain{display:flex;gap:2px;padding:0 12px;height:32px;align-items:center;overflow-x:auto;border-bottom:1px solid var(--line);background:var(--header)}
.psw-chain button{all:unset;cursor:pointer;font-size:12px;padding:0 8px;line-height:31px;white-space:nowrap;color:var(--htext,var(--text));opacity:.6;box-sizing:border-box}.psw-chain button:hover{opacity:1}.psw-chain button.cur{opacity:1;box-shadow:inset 0 -2px 0 var(--c,var(--acc))}.psw-chain button.off{text-decoration:line-through}.psw-chain button:disabled{cursor:default;opacity:.35}.psw-chain button:focus-visible{outline:2px solid var(--acc);outline-offset:-3px}.psw-chain i{opacity:.35;font-style:normal;font-size:11px}
.psf{padding:16px;display:flex;flex-direction:column;gap:14px;transition:opacity .12s}.psf.bypassed{opacity:.42}
.psd{display:block;border-radius:8px;background:var(--bg);box-shadow:inset 0 0 0 1px var(--line)}
.psk{display:flex;flex-direction:column;align-items:center;width:var(--w,72px);outline:none;touch-action:none;cursor:ns-resize}.psk svg{display:block;width:var(--k,46px);height:var(--k,46px)}.psk .tr{stroke:var(--sel)}.psk .va{stroke:var(--c,var(--acc))}.psk .cp{fill:var(--raised,var(--panel2))}.psk .pt{stroke:var(--pt,var(--text))}
.psk span{font-size:11.5px;color:var(--text);margin-top:3px;white-space:nowrap}.psk em{font-style:normal;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums;margin-top:1px;white-space:nowrap}.psk:hover .cp{fill:var(--panel2)}.psk:hover em{color:var(--text)}.psk:focus-visible svg{outline:2px solid var(--c,var(--acc));outline-offset:2px;border-radius:50%}
.psrow{display:flex;gap:0;align-items:flex-start}.psg{display:flex;align-items:flex-start}.psg+.psg{margin-left:10px;padding-left:10px;border-left:1px solid var(--border)}
.psseg{display:inline-flex;align-self:flex-start;padding:2px;gap:2px;border-radius:7px;background:var(--bg);box-shadow:inset 0 0 0 1px var(--line);max-width:100%}.psseg button{all:unset;cursor:pointer;padding:5px 11px;font-size:12px;border-radius:5px;white-space:nowrap;color:var(--muted)}.psseg button:hover{color:var(--text)}.psseg button.on{background:var(--sel);color:var(--text)}.psseg button:focus-visible{outline:2px solid var(--c,var(--acc))}
.ps-note{font-size:11.5px;color:var(--muted)}
.ps-mini{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;height:32px;margin:5px 0 2px;padding:0 10px;border-radius:6px;background:var(--field);color:var(--text);font-size:12px;box-shadow:inset 0 0 0 1px var(--border)}.ps-mini:hover{box-shadow:inset 0 0 0 1px var(--c)}.ps-mini:focus-visible{outline:2px solid var(--c)}.ps-mini::before{content:'';width:8px;height:8px;border-radius:3px;background:var(--c);flex:none}.ps-mini .sp{flex:1}.ps-mini u{text-decoration:none;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ps-mini svg{flex:none;opacity:.6}`;
  const st = document.createElement('style'); st.textContent = css; document.head.append(st);

  // ---- values: p = Pan's parameter list [key, label, min, max, step, default, unit, help, kind, options]
  const log = (p) => p[8] === 'log', to01 = (p, v) => Math.max(0, Math.min(1, log(p) ? Math.log(v / p[2]) / Math.log(p[3] / p[2]) : (v - p[2]) / (p[3] - p[2])));
  const from01 = (p, x) => { x = Math.max(0, Math.min(1, x)); let v = log(p) ? p[2] * Math.pow(p[3] / p[2], x) : p[2] + x * (p[3] - p[2]); if (!log(p)) v = Math.round(v / p[4]) * p[4]; else if (p[4] >= 1) v = Math.round(v); return +v.toFixed(4); };
  const text = (p, v) => { if (p[6] === 'Hz' && v >= 1000) return (v / 1000).toFixed(v < 10000 ? 2 : 1) + ' kHz'; if (p[6] === 's' && v < 1) return Math.round(v * 1000) + ' ms'; if (!p[6] && p[3] <= 1.5 && p[2] >= 0) return Math.round(v * 100) + ' %'; const d = p[4] >= 1 || Math.abs(v) >= 100 ? 0 : p[4] >= 0.1 ? 1 : 2; return (p[2] < 0 && v > 0 ? '+' : '') + (+v).toFixed(d) + (p[6] ? (p[6][0] === ':' ? '' : ' ') + p[6] : ''); };

  const ARC = (a0, a1, r = 20) => { if (Math.abs(a1 - a0) < 0.5) a1 = a0 + 0.5; const q = (a) => { const t = (a - 90) * Math.PI / 180; return (24 + Math.cos(t) * r).toFixed(2) + ' ' + (24 + Math.sin(t) * r).toFixed(2); }, lo = Math.min(a0, a1), hi = Math.max(a0, a1); return `M${q(lo)}A${r} ${r} 0 ${hi - lo > 180 ? 1 : 0} 1 ${q(hi)}`; };
  /** A dial: a thin arc shows the value (from the middle when zero is in the middle). Drag up/down, wheel, arrow keys, double-click = default. io = {get(), put(v, phase)} */
  function knob(p, io, { size = 46, width, label } = {}) {
    const n = el('div', 'psk'); n.style.setProperty('--k', size + 'px'); n.style.setProperty('--w', (width || 72) + 'px'); n.tabIndex = 0; n.setAttribute('role', 'slider'); n.setAttribute('aria-label', p[1]); n.setAttribute('aria-valuemin', p[2]); n.setAttribute('aria-valuemax', p[3]); n.title = p[7] || p[1];
    n.innerHTML = `<svg viewBox="0 0 48 48" fill="none" stroke-linecap="round"><path class="tr" d="${ARC(-135, 135)}" stroke-width="3"/><path class="va" stroke-width="3"/><circle class="cp" cx="24" cy="24" r="14.5"/><line class="pt r" x1="24" y1="12.5" x2="24" y2="17.5" stroke-width="2"/></svg><span></span><em></em>`; const r = n.querySelector('.r'), va = n.querySelector('.va'), lb = n.querySelector('span'), em = n.querySelector('em'), zero = p[2] < 0 && p[3] > 0 ? -135 + 270 * to01(p, 0) : -135; lb.textContent = label || p[1];
    let last = null; const paint = () => { const v = io.get(); if (v === last) return; last = v; const a = -135 + 270 * to01(p, v); r.setAttribute('transform', `rotate(${a} 24 24)`); va.setAttribute('d', ARC(zero, a)); va.style.opacity = Math.abs(a - zero) < 1 ? 0 : 1; em.textContent = text(p, v); n.setAttribute('aria-valuenow', v); n.setAttribute('aria-valuetext', text(p, v)); }; paint();
    n.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); n.focus(); n.setPointerCapture(e.pointerId); let x = to01(p, io.get()), y = e.clientY, moved = false; n.onpointermove = (m) => { const d = (y - m.clientY) / (m.shiftKey ? 900 : 190); y = m.clientY; if (!d) return; x = Math.max(0, Math.min(1, x + d)); io.put(from01(p, x), moved ? 'move' : 'start'); moved = true; paint(); }; n.onpointerup = n.onpointercancel = () => { n.onpointermove = n.onpointerup = null; if (moved) io.put(io.get(), 'end'); }; };
    const once = (v) => { io.put(v, 'start'); io.put(v, 'end'); paint(); }, nudge = (d) => { const x = to01(p, io.get()) + d * 0.02; let v = from01(p, x); if (v === io.get()) v = Math.max(p[2], Math.min(p[3], +(v + d * p[4]).toFixed(4))); once(v); };
    n.ondblclick = (e) => { e.stopPropagation(); once(p[5]); }; n.addEventListener('wheel', (e) => { e.preventDefault(); nudge(e.deltaY < 0 ? 1 : -1); }, { passive: false });
    n.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); nudge(d); } };
    n.paint = paint; return n;
  }
  /** Buttons for a choice. */
  function seg(p, io, names = p[9]) { const n = el('div', 'psseg'); names.forEach((t, k) => { const b = el('button', '', t); b.title = p[7] || ''; b.onclick = () => { io.put(k, 'start'); io.put(k, 'end'); n.paint(); }; n.append(b); }); n.paint = () => [...n.children].forEach((b, k) => { b.classList.toggle('on', k === (io.get() | 0)); b.setAttribute('aria-pressed', k === (io.get() | 0)); }); n.paint(); return n; }
  function canvas(w, h, cls = 'psd') { const c = el('canvas', cls), d = Math.min(2, devicePixelRatio || 1); c.width = w * d; c.height = h * d; c.style.width = w + 'px'; c.style.height = h + 'px'; const g = c.getContext('2d'); g.scale(d, d); c.w = w; c.h = h; c.g = g; return c; }
  const group = (...k) => el('div', 'psg', ...k);
  const toggle = (on, title, fn) => { const b = el('button', 'pst' + (on ? ' on' : '')); b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', !!on); b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; b.set = (v) => { b.classList.toggle('on', v); b.setAttribute('aria-checked', v); }; return b; };
  /** Pan's theme colours for drawings, so the displays follow every theme. */
  let ink = null, inkT = 0; const theme = () => { const t = performance.now(); if (ink && t - inkT < 800) return ink; const c = getComputedStyle(document.documentElement), v = (k, d) => c.getPropertyValue(k).trim() || d; inkT = t; return ink = { text: v('--text', '#e5e5e5'), muted: v('--muted', '#a0a0a0'), grid: v('--border', '#3a3a3a'), sel: v('--sel', '#4a4a4a'), font: '11px ' + (v('--font', '') || '"Segoe UI",system-ui,sans-serif') }; };
  const OPEN_ICON = '<svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 1.5h4v4M11.5 1.5L6.5 6.5M5 2.5H2.5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V8"/></svg>';
  const plate = (name, sub, color, title, fn) => { const b = el('button', 'ps-mini', el('span', '', name), el('u', '', sub || ''), el('span', 'sp')); b.insertAdjacentHTML('beforeend', OPEN_ICON); b.style.setProperty('--c', color); b.title = title; b.onclick = fn; return b; };

  // ---- windows
  const open = new Map(); let place = 0;
  function win(key, title) {
    open.get(key)?.close(); const w = el('div', 'psw'), h = el('div', 'psw-h'), b = el('b', '', title), sub = el('small', ''), tools = el('span', ''), x = el('button', 'ghost', '✕'), body = el('div', ''); x.setAttribute('aria-label', 'close'); tools.style.display = 'contents'; h.append(b, sub, el('span', 'sp'), tools, x); w.append(h, body); document.body.append(w); w.tabIndex = -1; w.setAttribute('role', 'dialog'); w.setAttribute('aria-label', title);
    const W = { el: w, body, head: h, tools, title: b, sub, frame: null, alive: true, close() { if (!W.alive) return; W.alive = false; w.remove(); open.delete(key); W.onclose?.(); }, centre() { const r = w.getBoundingClientRect(), o = (place++ % 5) * 22; w.style.left = Math.max(6, (innerWidth - r.width) / 2 - 110 + o) + 'px'; w.style.top = Math.max(6, Math.min(innerHeight - r.height - 6, 80 + o)) + 'px'; }, keep() { const r = w.getBoundingClientRect(); w.style.top = Math.max(6, Math.min(r.top, innerHeight - r.height - 6)) + 'px'; } };
    x.onclick = W.close; w.addEventListener('pointerdown', () => { for (const o of open.values()) o.el.style.zIndex = 45; w.style.zIndex = 46; }, true); w.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); W.close(); } });
    h.onpointerdown = (e) => { if (e.target.closest('button')) return; h.setPointerCapture(e.pointerId); const r = w.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; h.onpointermove = (m) => { w.style.left = Math.max(60 - r.width, Math.min(innerWidth - 60, m.clientX - dx)) + 'px'; w.style.top = Math.max(0, Math.min(innerHeight - 34, m.clientY - dy)) + 'px'; }; h.onpointerup = () => { h.onpointermove = null; }; };
    const tick = () => { if (!W.alive) return; try { W.frame?.(); } catch (e) { console.error('Pan Studio window', e); W.frame = null; } requestAnimationFrame(tick); }; requestAnimationFrame(tick); for (const o of open.values()) o.el.style.zIndex = 45; w.style.zIndex = 46; open.set(key, W); return W;
  }
  return window.panStudioUI3 = { el, svg, knob, seg, canvas, group, toggle, theme, plate, win, open, to01, from01, text };
})();

// The effects as Pan sees them: names, sliders, help texts [English, Italian], and how each one is wired.
const IT = () => /^it/i.test((typeof window !== 'undefined' && (window.kitchenI18n?.locale || document.documentElement.lang)) || '');
const tr = (x) => Array.isArray(x) ? x[IT() ? 1 : 0] : x;
const P3 = (k, label, min, max, step, def, unit, help, kind, opts) => [k, label, min, max, step, def, unit, help, kind, opts];
const pick = (k, label, opts, help, def = 0) => P3(k, label, 0, opts.length - 1, 1, def, '', help, 'sel', opts);
const MIX = (d, help) => P3('mix', 'Mix', 0, 1, 0.01, d, '', help || ['How much of the effect you hear.', 'Quanto effetto si sente.']);
const LEVEL = P3('level', ['Output', 'Uscita'], -24, 12, 0.5, 0, 'dB', ['Volume after the effect.', 'Volume dopo l’effetto.']);
const SYNCS = [['Free (seconds)', 'Libero (secondi)'], '1/1', '1/2', '1/4.', '1/4', '1/8.', ['1/4 triplet', 'terzina di 1/4'], '1/8', ['1/8 triplet', 'terzina di 1/8'], '1/16'];
const CABS = [['Off (direct)', 'Spenta (diretto)'], ['1×12 open back', '1×12 aperta'], ['2×12 combo', 'Combo 2×12'], ['4×12 closed', '4×12 chiusa'], ['4×12 dark', '4×12 scura'], ['Bass 4×10', '4×10 da basso']];

const EFFECTS = [
  { type: 'eq', label: 'Studio EQ', icon: 'sliders-vertical', desc: ['Six-band equalizer: two cut filters, two shelves and two bells.', 'Equalizzatore a sei bande: due filtri di taglio, due shelf e due campane.'], params: [
    P3('hp', ['Low cut', 'Taglia-bassi'], 10, 1000, 1, 10, 'Hz', ['Removes everything below this. 10 Hz = off.', 'Toglie tutto ciò che sta sotto. 10 Hz = spento.'], 'log'),
    P3('lg', ['Low', 'Bassi'], -18, 18, 0.5, 0, 'dB', ['Bass up or down.', 'Bassi su o giù.']), P3('lf', ['Low freq.', 'Freq. bassi'], 30, 500, 1, 110, 'Hz', ['Where the bass shelf starts.', 'Dove inizia lo shelf dei bassi.'], 'log'),
    P3('g1', ['Low mid', 'Medio-bassi'], -18, 18, 0.5, 0, 'dB', ['First bell up or down.', 'Prima campana su o giù.']), P3('f1', ['Low mid freq.', 'Freq. medio-bassi'], 80, 3000, 1, 400, 'Hz', ['Centre of the first bell.', 'Centro della prima campana.'], 'log'), P3('q1', ['Low mid width', 'Larghezza m-bassi'], 0.3, 10, 0.1, 1, 'Q', ['Higher = narrower.', 'Più alto = più stretta.'], 'log'),
    P3('g2', ['High mid', 'Medio-alti'], -18, 18, 0.5, 0, 'dB', ['Second bell up or down.', 'Seconda campana su o giù.']), P3('f2', ['High mid freq.', 'Freq. medio-alti'], 500, 12000, 1, 3000, 'Hz', ['Centre of the second bell.', 'Centro della seconda campana.'], 'log'), P3('q2', ['High mid width', 'Larghezza m-alti'], 0.3, 10, 0.1, 1, 'Q', ['Higher = narrower.', 'Più alto = più stretta.'], 'log'),
    P3('hg', ['High', 'Alti'], -18, 18, 0.5, 0, 'dB', ['Treble up or down.', 'Alti su o giù.']), P3('hf', ['High freq.', 'Freq. alti'], 1500, 16000, 1, 8000, 'Hz', ['Where the treble shelf starts.', 'Dove inizia lo shelf degli alti.'], 'log'),
    P3('lp', ['High cut', 'Taglia-alti'], 1000, 20000, 1, 20000, 'Hz', ['Removes everything above this. 20 kHz = off.', 'Toglie tutto ciò che sta sopra. 20 kHz = spento.'], 'log')] },
  { type: 'comp', label: ['Studio Compressor', 'Compressore Studio'], icon: 'fold-vertical', desc: ['Four classic characters of compressor, with no added delay.', 'Quattro caratteri classici di compressore, senza ritardo aggiunto.'], params: [
    pick('style', ['Style', 'Stile'], [['Clean', 'Pulito'], ['FET (fast, punchy)', 'FET (veloce, grintoso)'], ['Opto (smooth)', 'Opto (morbido)'], ['Bus (glue)', 'Bus (collante)']], ['Clean is neutral, FET grabs hits, Opto is gentle on voices, Bus holds a mix together.', 'Pulito è neutro, FET afferra i colpi, Opto è dolce sulle voci, Bus tiene insieme il mix.']),
    P3('thr', ['Threshold', 'Soglia'], -60, 0, 0.5, -20, 'dB', ['Sounds louder than this are turned down.', 'I suoni più forti di così vengono abbassati.']), P3('ratio', ['Ratio', 'Rapporto'], 1, 20, 0.1, 4, ':1', ['How strongly loud parts are turned down.', 'Quanto vengono abbassate le parti forti.'], 'log'),
    P3('att', ['Attack', 'Attacco'], 0.05, 200, 0.01, 10, 'ms', ['How fast it reacts. Slower keeps the start of hits.', 'Quanto è rapido. Più lento lascia passare l’inizio dei colpi.'], 'log'), P3('rel', ['Release', 'Rilascio'], 10, 2000, 1, 150, 'ms', ['How fast it lets go.', 'Quanto velocemente lascia andare.'], 'log'),
    P3('hp', ['Ignore bass', 'Ignora i bassi'], 20, 400, 1, 20, 'Hz', ['The compressor does not react below this, so a kick does not pump the mix. 20 Hz = off.', 'Il compressore non reagisce sotto questa frequenza, così la cassa non fa pompare il mix. 20 Hz = spento.'], 'log'),
    P3('gain', ['Make-up gain', 'Guadagno'], 0, 24, 0.5, 3, 'dB', ['Turns the result back up.', 'Rialza il risultato.']), MIX(1, ['Less than 1 blends in the untouched sound (parallel compression).', 'Meno di 1 aggiunge il suono originale (compressione parallela).'])] },
  { type: 'limit', label: ['Studio Limiter', 'Limiter Studio'], icon: 'circle-gauge', desc: ['Makes a mix loud without clipping. It also catches peaks between samples. Put it last. Adds 1.5 ms of delay.', 'Alza il volume del mix senza clipping. Cattura anche i picchi tra i campioni. Mettilo per ultimo. Aggiunge 1,5 ms di ritardo.'], params: [
    P3('drive', ['Loudness', 'Volume'], 0, 24, 0.5, 0, 'dB', ['Pushes the sound into the ceiling.', 'Spinge il suono contro il limite.']), P3('ceil', ['Ceiling', 'Limite'], -12, 0, 0.1, -1, 'dB', ['The sound never goes above this. -1 dB is safe for MP3.', 'Il suono non supera mai questo livello. -1 dB è sicuro per gli MP3.']), P3('rel', ['Release', 'Rilascio'], 10, 1000, 1, 120, 'ms', ['Short is louder, long is cleaner.', 'Breve è più forte, lungo è più pulito.'], 'log')] },
  { type: 'sat', label: ['Studio Saturation', 'Saturazione Studio'], icon: 'flame', desc: ['Warmth and grit from tape, tubes or transformers.', 'Calore e grana di nastro, valvole o trasformatori.'], params: [
    pick('type', ['Type', 'Tipo'], [['Tape', 'Nastro'], ['Tube', 'Valvola'], ['Transformer', 'Trasformatore'], ['Soft clip', 'Clip morbido'], ['Wavefold', 'Ripiegamento']], ['Tape softens treble first, Tube adds warm even harmonics, Transformer thickens, Soft clip is loud and clean, Wavefold is wild.', 'Nastro ammorbidisce prima gli alti, Valvola aggiunge armoniche pari calde, Trasformatore ispessisce, Clip morbido è forte e pulito, Ripiegamento è estremo.']),
    P3('drive', 'Drive', 0, 36, 0.5, 8, 'dB', ['How hard it is pushed. The volume stays about the same.', 'Quanto viene spinto. Il volume resta circa uguale.']), P3('low', ['Low bump', 'Spinta bassi'], 0, 6, 0.1, 0, 'dB', ['Extra weight in the bass, like a tape machine.', 'Più peso nei bassi, come un registratore a nastro.']), P3('tone', ['Tone', 'Tono'], 1000, 20000, 1, 20000, 'Hz', ['Darker or brighter. 20 kHz = open.', 'Più scuro o più brillante. 20 kHz = aperto.'], 'log'), P3('out', ['Output', 'Uscita'], -24, 12, 0.5, 0, 'dB', LEVEL[7]), MIX(1)] },
  { type: 'excite', label: ['Studio Exciter', 'Exciter Studio'], icon: 'sparkles', desc: ['Creates new sparkle above a dull sound, instead of only turning up what is there.', 'Crea nuova brillantezza sopra un suono spento, invece di alzare solo ciò che c’è già.'], params: [
    P3('freq', ['From', 'Da'], 800, 10000, 1, 3500, 'Hz', ['Only sound above this makes new harmonics.', 'Solo il suono sopra questa frequenza crea nuove armoniche.'], 'log'), P3('amt', ['Amount', 'Quantità'], 0, 1, 0.01, 0.4, '', ['How much sparkle is created.', 'Quanta brillantezza viene creata.']), P3('char', ['Character', 'Carattere'], 0, 1, 0.01, 0.4, '', ['Left: crisp and edgy. Right: warm and silky.', 'A sinistra: nitido e deciso. A destra: caldo e setoso.']),
    P3('air', ['Air', 'Aria'], 0, 9, 0.1, 0, 'dB', ['Lifts the very top as well.', 'Alza anche le frequenze più alte.']), pick('hear', ['Listen to', 'Ascolta'], [['Everything', 'Tutto'], ['Only what is added', 'Solo ciò che viene aggiunto']], ['Hear only the new harmonics while you set it. Switch back when done.', 'Ascolta solo le nuove armoniche mentre regoli. Poi torna a Tutto.']), MIX(1)] },
  { type: 'clip', label: ['Clip Distortion', 'Distorsione clip'], icon: 'scissors', desc: ['Cuts off everything above a line: from transparent loudness to total destruction.', 'Taglia tutto ciò che supera una linea: dal volume trasparente alla distruzione totale.'], params: [
    pick('mode', ['Shape', 'Forma'], [['Hard', 'Duro'], ['Soft', 'Morbido'], ['Diode', 'Diodo'], ['Fold', 'Ripiegato']], ['Hard is aggressive, Soft is rounder, Diode is uneven and gritty, Fold bends peaks back down.', 'Duro è aggressivo, Morbido più rotondo, Diodo irregolare e ruvido, Ripiegato piega i picchi verso il basso.']),
    P3('drive', 'Drive', 0, 48, 0.5, 12, 'dB', ['Pushes the sound against the line.', 'Spinge il suono contro la linea.']), P3('thr', ['Clip line', 'Linea di clip'], -36, 0, 0.5, -6, 'dB', ['Nothing gets louder than this.', 'Niente supera questo livello.']), P3('low', ['Keep bass', 'Salva i bassi'], 20, 500, 1, 20, 'Hz', ['Bass below this stays clean. 20 Hz = off.', 'I bassi sotto questa frequenza restano puliti. 20 Hz = spento.'], 'log'), P3('tone', ['Tone', 'Tono'], 1000, 20000, 1, 20000, 'Hz', ['Darker or brighter. 20 kHz = open.', 'Più scuro o più brillante. 20 kHz = aperto.'], 'log'), P3('out', ['Output', 'Uscita'], -24, 12, 0.5, 0, 'dB', LEVEL[7]), MIX(1)] },
  { type: 'crush', label: 'Bitcrusher', icon: 'gamepad-2', desc: ['Old sampler and game console sound: fewer bits, lower sample rate.', 'Il suono di vecchi campionatori e console: meno bit, frequenza di campionamento più bassa.'], params: [
    P3('bits', ['Bits', 'Bit'], 1, 16, 0.1, 8, 'bit', ['Fewer bits = coarser and noisier. 16 = clean.', 'Meno bit = più grezzo e rumoroso. 16 = pulito.']), P3('rate', ['Sample rate', 'Campionamento'], 200, 44100, 1, 11025, 'Hz', ['Lower = duller, with metallic tones. 44.1 kHz = clean.', 'Più basso = più opaco, con toni metallici. 44,1 kHz = pulito.'], 'log'), P3('jit', ['Jitter', 'Jitter'], 0, 1, 0.01, 0, '', ['Makes the timing of the samples uneven and dirty.', 'Rende irregolare e sporco il tempo dei campioni.']),
    P3('drive', 'Drive', 0, 24, 0.5, 0, 'dB', ['Louder into the converter, up to clipping.', 'Più forte nel convertitore, fino al clipping.']), P3('tone', ['Smooth', 'Ammorbidisci'], 1000, 20000, 1, 20000, 'Hz', ['Rounds off the steps, like the filter of an old sampler. 20 kHz = off.', 'Smussa i gradini, come il filtro di un vecchio campionatore. 20 kHz = spento.'], 'log'), P3('out', ['Output', 'Uscita'], -24, 12, 0.5, 0, 'dB', LEVEL[7]), MIX(1)] },
  { type: 'delay', label: ['Studio Delay', 'Delay Studio'], icon: 'repeat', desc: ['Tape, digital and ping-pong echoes that can follow the tempo.', 'Echi a nastro, digitali e ping-pong che possono seguire il tempo.'], params: [
    pick('type', ['Type', 'Tipo'], [['Tape', 'Nastro'], ['Digital', 'Digitale'], 'Ping-pong'], ['Tape is warm and wobbly, Digital is exact, Ping-pong bounces left and right.', 'Nastro è caldo e ondeggiante, Digitale è esatto, Ping-pong rimbalza tra sinistra e destra.']), pick('sync', ['Follow tempo', 'Segui il tempo'], SYNCS, ['Repeat in time with the song, or use the Time slider.', 'Ripete a tempo con il brano, oppure usa il cursore Tempo.'], 5),
    P3('time', ['Time', 'Tempo'], 0.01, 2, 0.001, 0.35, 's', ['Time between repeats when Follow tempo is Free.', 'Tempo tra le ripetizioni quando Segui il tempo è Libero.'], 'log'), P3('fb', 'Feedback', 0, 1.05, 0.01, 0.35, '', ['How many repeats. Above 1 it builds up by itself.', 'Quante ripetizioni. Sopra 1 cresce da solo.']),
    P3('lo', ['Low cut', 'Taglia-bassi'], 20, 1000, 1, 120, 'Hz', ['Thins out the repeats.', 'Alleggerisce le ripetizioni.'], 'log'), P3('hi', ['High cut', 'Taglia-alti'], 800, 18000, 1, 5500, 'Hz', ['Darkens the repeats.', 'Scurisce le ripetizioni.'], 'log'), P3('wow', 'Wow', 0, 1, 0.01, 0.2, '', ['Tape wobble (not for Digital).', 'Ondeggiamento del nastro (non per Digitale).']), P3('width', ['Width', 'Ampiezza'], 0, 1.5, 0.01, 1, '', ['0 = mono repeats.', '0 = ripetizioni mono.']), MIX(0.3)] },
  { type: 'verb', label: ['Studio Reverb', 'Riverbero Studio'], icon: 'church', desc: ['Room, hall, plate and spring reverbs.', 'Riverberi stanza, sala, piastra e molla.'], params: [
    pick('type', ['Space', 'Spazio'], [['Room', 'Stanza'], ['Hall', 'Sala'], ['Plate', 'Piastra'], ['Spring', 'Molla']], ['Room is close, Hall is large, Plate is dense and bright, Spring is the splashy guitar-amp sound.', 'Stanza è vicina, Sala è grande, Piastra è densa e brillante, Molla è il suono degli ampli da chitarra.'], 1),
    P3('size', ['Length', 'Durata'], 0.2, 15, 0.1, 2.2, 's', ['How long the tail lasts.', 'Quanto dura la coda.'], 'log'), P3('pre', ['Pre-delay', 'Pre-ritardo'], 0, 250, 1, 15, 'ms', ['Gap before the reverb. More keeps the sound clear.', 'Pausa prima del riverbero. Di più mantiene il suono chiaro.']), P3('damp', ['Brightness', 'Brillantezza'], 800, 18000, 1, 6500, 'Hz', ['Lower = darker tail.', 'Più basso = coda più scura.'], 'log'), P3('lo', ['Low cut', 'Taglia-bassi'], 20, 1000, 1, 140, 'Hz', ['Keeps the tail out of the bass.', 'Tiene la coda fuori dai bassi.'], 'log'), P3('width', ['Width', 'Ampiezza'], 0, 1.5, 0.01, 1, '', ['0 = mono.', '0 = mono.']), P3('mod', ['Movement', 'Movimento'], 0, 1, 0.01, 0.25, '', ['Slow shimmer that avoids metallic ringing.', 'Lento movimento che evita risonanze metalliche.']), MIX(0.25)] },
  { type: 'amp', label: ['Studio Amp', 'Ampli Studio'], icon: 'guitar', desc: ['Five guitar amps and a bass amp, with speaker cabinets and a movable microphone.', 'Cinque ampli da chitarra e uno da basso, con casse e microfono spostabile.'], params: [
    pick('model', ['Amp', 'Ampli'], [['Glass Clean', 'Pulito cristallino'], ['Chime Combo', 'Combo squillante'], ['Crunch Stack', 'Testata crunch'], ['Lead Stack', 'Testata lead'], ['Modern High Gain', 'High gain moderno'], ['Bass Tube', 'Basso valvolare']], ['Original voicings, from clean to very heavy.', 'Timbri originali, dal pulito al molto pesante.'], 1),
    P3('gain', 'Gain', 0, 1, 0.01, 0.45, '', ['How hard the amp is pushed.', 'Quanto viene spinto l’ampli.']), P3('bass', ['Bass', 'Bassi'], -12, 12, 0.5, 0, 'dB', ['Low end.', 'Basse frequenze.']), P3('mid', ['Middle', 'Medi'], -12, 12, 0.5, 0, 'dB', ['Body and cut.', 'Corpo e presenza nel mix.']), P3('treble', ['Treble', 'Alti'], -12, 12, 0.5, 0, 'dB', ['Brightness.', 'Brillantezza.']), P3('presence', ['Presence', 'Presenza'], 0, 1, 0.01, 0.35, '', ['Bite in the power stage.', 'Mordente nello stadio finale.']), P3('master', 'Master', 0, 1, 0.01, 0.4, '', ['Pushes the power stage: more = thicker and more compressed.', 'Spinge lo stadio finale: di più = più denso e compresso.']),
    pick('cab', ['Cabinet', 'Cassa'], CABS, ['The speaker box. Use Off for bass DI sounds.', 'La cassa. Usa Spenta per i suoni di basso DI.'], 2), P3('mic', ['Microphone', 'Microfono'], 0, 1, 0.05, 0.3, '', ['0 = centre of the speaker (bright), 1 = edge (dark).', '0 = centro del cono (brillante), 1 = bordo (scuro).']), P3('room', ['Room', 'Stanza'], 0, 1, 0.05, 0.25, '', ['A second microphone further away: more air around the cabinet.', 'Un secondo microfono più lontano: più aria attorno alla cassa.']), LEVEL] },
  { type: 'pedal', label: ['Drive Pedal', 'Pedale drive'], icon: 'zap', desc: ['Boost, overdrive, distortion and fuzz stompboxes. Put it before the amp.', 'Pedali boost, overdrive, distorsione e fuzz. Mettilo prima dell’ampli.'], params: [
    pick('model', ['Pedal', 'Pedale'], ['Clean Boost', 'Mid Drive', 'Distortion', 'Fuzz', 'Octave Fuzz'], ['Mid Drive tightens a high-gain amp. Octave Fuzz adds a ghostly higher note.', 'Mid Drive rende più compatto un ampli high gain. Octave Fuzz aggiunge una nota più acuta.'], 1), P3('drive', 'Drive', 0, 1, 0.01, 0.4, '', ['Amount of distortion.', 'Quantità di distorsione.']), P3('tone', ['Tone', 'Tono'], 0, 1, 0.01, 0.5, '', ['Dark to bright.', 'Da scuro a brillante.']), LEVEL] },
  { type: 'mod', label: ['Modulation Pedal', 'Pedale di modulazione'], icon: 'waves', desc: ['Ensemble chorus, vibe, harmonic tremolo and rotary speaker.', 'Chorus ensemble, vibe, tremolo armonico e cassa rotante.'], params: [
    pick('type', ['Type', 'Tipo'], ['Ensemble', 'Vibe', ['Harmonic tremolo', 'Tremolo armonico'], ['Rotary speaker', 'Cassa rotante']], ['For Rotary use about 0.8 Hz (slow) or 6.5 Hz (fast) and Mix at 1.', 'Per Cassa rotante usa circa 0,8 Hz (lento) o 6,5 Hz (veloce) e Mix a 1.']), P3('rate', ['Speed', 'Velocità'], 0.05, 12, 0.01, 0.7, 'Hz', ['How fast it moves.', 'Quanto si muove velocemente.'], 'log'), P3('depth', ['Depth', 'Profondità'], 0, 1, 0.01, 0.5, '', ['How far it moves.', 'Quanto si muove.']), P3('width', ['Width', 'Ampiezza'], 0, 1, 0.01, 1, '', ['Stereo spread.', 'Apertura stereo.']), MIX(0.5)] },
];

// ---- speaker cabinets: impulse responses calculated from a drawn frequency curve (Pan Studio's own, not recordings of real cabinets)
const CAB = [null, // [low roll-off Hz, slope], bumps [Hz, dB, width in octaves], [high roll-off Hz, dB per octave]
  { lo: [95, 12], hi: [5600, 20], b: [[130, 4, 0.8], [420, -1, 0.8], [1100, -2, 0.6], [2700, 3, 0.7], [3900, 2, 0.35]], s: 3 },
  { lo: [85, 14], hi: [5400, 22], b: [[125, 5, 0.8], [350, 0, 0.9], [1200, -2.5, 0.7], [2900, 3.5, 0.6]], s: 11 },
  { lo: [75, 18], hi: [5200, 24], b: [[118, 7, 0.75], [300, 1.5, 0.7], [1000, -3.5, 0.8], [2400, 2.5, 0.6], [3500, 2.5, 0.35]], s: 23 },
  { lo: [70, 18], hi: [4300, 24], b: [[105, 7.5, 0.75], [300, 2, 0.7], [900, -3, 0.8], [1900, 2, 0.7], [3000, 1.5, 0.4]], s: 37 },
  { lo: [48, 16], hi: [4200, 18], b: [[80, 4, 0.7], [500, -3, 0.9], [1300, 2, 0.6], [2600, 3, 0.5]], s: 51 }];
const cabCache = new Map();
function fft(re, im, inv) {
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len *= 2) { const a = (inv ? 2 : -2) * Math.PI / len; for (let k = 0; k < len / 2; k++) { const wr = Math.cos(a * k), wi = Math.sin(a * k); for (let i = k; i < n; i += len) { const j = i + len / 2, xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr; re[j] = re[i] - xr; im[j] = im[i] - xi; re[i] += xr; im[i] += xi; } } }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
function cabinet(kind, mic, sr, room = 0.25) {
  const c = CAB[kind], q = Math.round((mic ?? 0.3) * 20) / 20, rm = Math.round(room * 20) / 20, key = kind + '|' + q + '|' + rm + '|' + sr; if (!c) return null; if (cabCache.has(key)) return cabCache.get(key); if (cabCache.size > 60) cabCache.clear();
  const L = 8192, b = new AudioBuffer({ length: L, numberOfChannels: 2, sampleRate: sr }), oct = (f, g) => Math.log2(f / g);
  for (let ch = 0; ch < 2; ch++) {      // left and right are two slightly different microphone positions
    const N = 8192, re = new Float64Array(N), im = new Float64Array(N); let seed = c.s; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, rip = Array.from({ length: 22 }, (_, k) => [160 * Math.pow(2, k * 0.27 + rnd() * 0.25), (rnd() - 0.55) * 6.5, 0.045 + rnd() * 0.08]); if (ch) for (const x of rip) { x[0] *= 1 + (rnd() - 0.5) * 0.05; x[1] += (rnd() - 0.5) * 2.2; }
    for (let i = 0; i <= N / 2; i++) {
      const f = Math.max(10, i * sr / N); let d = -c.lo[1] / 2 * Math.log2(1 + Math.pow(c.lo[0] / f, 2)) - c.hi[1] / 6 * Math.log2(1 + Math.pow(f / (c.hi[0] * (1.1 - 0.35 * q)), 6));
      for (const [g, a, w] of c.b) d += a * Math.exp(-0.5 * (oct(f, g) / w) ** 2) * (g > 1400 ? 1.25 - q : 1); for (const [g, a, w] of rip) d += a * (0.6 + q * 0.6) * Math.exp(-0.5 * (oct(f, g) / w) ** 2);
      d += -4.5 * q * Math.max(0, Math.min(3, oct(f, 1500))); re[i] = re[(N - i) % N] = (d < -30 ? -30 - 12 * Math.tanh((-30 - d) / 26) : d) * Math.LN10 / 20;
    }
    fft(re, im, true); for (let i = 1; i < N / 2; i++) { re[i] *= 2; re[N - i] = 0; } im.fill(0); fft(re, im); for (let i = 0; i < N; i++) { const m = Math.exp(re[i]), a = im[i]; re[i] = m * Math.cos(a); im[i] = m * Math.sin(a); } const fr = re.slice(), fi = im.slice(); fft(re, im, true);       // the same curve with the shortest possible response
    const o = b.getChannelData(ch), D = 2048; for (let i = 0; i < D; i++) o[i] = re[i] * (i > D / 2 ? 0.5 + 0.5 * Math.cos(Math.PI * (i - D / 2) / (D / 2)) : 1);
    if (rm) {      // the room: early reflections and a short tail, coloured by the same cabinet
      seed = 991 + ch * 7717; const h = new Float64Array(N), hi = new Float64Array(N), st = Math.round(0.0045 * sr); let lp = 0; for (let i = st; i < L; i++) { lp += ((rnd() * 2 - 1) - lp) * 0.42; h[i] = lp * Math.exp(-(i - st) / (0.03 * sr)) * 0.11 * Math.min(1, (L - i) / 900); } for (let k = 0; k < 9; k++) h[st + Math.floor(rnd() * 0.024 * sr)] += (rnd() < 0.5 ? -1 : 1) * (0.42 - k * 0.035);
      fft(h, hi); for (let i = 0; i < N; i++) { const x = h[i] * fr[i] - hi[i] * fi[i]; hi[i] = h[i] * fi[i] + hi[i] * fr[i]; h[i] = x; } fft(h, hi, true); for (let i = st; i < L; i++) o[i] += h[i] * rm * 0.75;
    }
  }
  cabCache.set(key, b); return b;
}

// ---- wiring
const ready = new WeakMap(), gates = globalThis.panStudioGates ||= new WeakMap();      // shared with the sample packs: a render can only be paused once at the same spot
/** Offline renders wait here until everything they need has loaded: Pan itself does not wait for plug-ins. */
function hold(ctx, job) {
  let g = gates.get(ctx); if (!g) { gates.set(ctx, g = []); ctx.suspend(0).then(async () => { for (let i = 0; i < g.length; i++) try { await g[i](); } catch (e) { console.error('Pan Studio', e); } ctx.resume(); }); }
  g.push(job);
}
const offline = (ctx) => typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
function worklet(ctx, url) { let r = ready.get(ctx); if (!r) { r = { ok: false }; r.job = ctx.audioWorklet.addModule(url).then(() => { r.ok = true; }); ready.set(ctx, r); } return r; }
const bpm = (pan) => pan.project?.()?.mixer?.bpm || 120;

function buildEffect(pan, url, def, ctx, item) {
  const input = ctx.createGain(), output = ctx.createGain(), defs = Object.fromEntries(def.params.map(p => [p[0], p[5]])), val = (it, k) => { const v = it.p?.[k]; return Number.isFinite(v) ? v : defs[k]; };
  if (def.type === 'eq') {
    const mk = (type, Q) => { const b = ctx.createBiquadFilter(); b.type = type; if (Q) b.Q.value = Q; return b; }, hp = mk('highpass', 0.01), ls = mk('lowshelf'), b1 = mk('peaking'), b2 = mk('peaking'), hs = mk('highshelf'), lp = mk('lowpass', 0.01);
    let first = true, cut = ''; const nyq = ctx.sampleRate / 2 - 100, put = (a, v) => { if (first) a.value = v; else a.setTargetAtTime(v, ctx.currentTime, 0.01); };
    const set = (it) => {
      const h = val(it, 'hp') > 10.5, l = val(it, 'lp') < 19990, key = `${h}${l}`;
      if (key !== cut) { cut = key; for (const n of [input, hp, ls, b1, b2, hs, lp]) n.disconnect(); let n = input; for (const x of [h && hp, ls, b1, b2, hs, l && lp]) if (x) n = n.connect(x); n.connect(output); }
      put(hp.frequency, val(it, 'hp')); put(lp.frequency, Math.min(nyq, val(it, 'lp'))); put(ls.frequency, val(it, 'lf')); put(ls.gain, val(it, 'lg')); put(b1.frequency, val(it, 'f1')); put(b1.gain, val(it, 'g1')); put(b1.Q, val(it, 'q1')); put(b2.frequency, val(it, 'f2')); put(b2.gain, val(it, 'g2')); put(b2.Q, val(it, 'q2')); put(hs.frequency, Math.min(nyq, val(it, 'hf'))); put(hs.gain, val(it, 'hg')); first = false;
    };
    const entry = { type: 'eq', last: item, input, output }; if (!offline(ctx)) live(entry);
    return { input, output, entry, set: (it) => { entry.last = it; set(it); } };
  }
  let node = null, last = item, conv = null, cab = -1, born; const entry = { type: def.type, last: item, input, output, node: new Promise(f => { born = f; }) };
  const push = () => {
    if (node) for (const [k, a] of node.parameters) { const v = k === 'bpm' ? bpm(pan) : val(last, k); if (a.value !== v) a.value = v; }
    if (def.type === 'amp') { const k = val(last, 'cab') | 0, key = k + '|' + Math.round(val(last, 'mic') * 20) + '|' + Math.round(val(last, 'room') * 20); if (key !== cab) { cab = key; const b = cabinet(k, val(last, 'mic'), ctx.sampleRate, val(last, 'room')), old = conv; conv = null; if (b) { conv = ctx.createConvolver(); conv.normalize = false; conv.buffer = b; conv.connect(output); } if (node) { node.disconnect(); node.connect(conv || output); } old?.disconnect(); } }
  };
  const start = () => { input.disconnect(); node = new AudioWorkletNode(ctx, 'pan-studio-' + def.type, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }); push(); input.connect(node); node.connect(conv || output); born(node); };
  const r = worklet(ctx, url); if (r.ok) start(); else { input.connect(output); const job = r.job.then(start); if (offline(ctx)) hold(ctx, () => job); job.catch((e) => console.error('Pan Studio', e)); }
  if (!offline(ctx)) live(entry);
  return { input, output, entry, set(it) { last = entry.last = it; push(); } };
}

// What each window shows. One visual language for all of them (kit.js), and one picture per effect that explains what it does to the sound.
// face(F) fills F.root and returns a function that is called for every frame.
const L2 = (en, it) => tr([en, it]);
const FACES = {};
if (typeof document !== 'undefined') {
  const { el, canvas, group, theme } = UI, db20 = (x) => 20 * Math.log10(Math.max(x, 1e-6)), W = 640;
  const COLOR = { eq: '#5b9dff', comp: '#f2994a', limit: '#eb5757', sat: '#ef7d4f', delay: '#8b83ff', verb: '#38b2c4', amp: '#e0a72e', excite: '#e5c84a', clip: '#f0563f', crush: '#4fc07a' }, PEDAL = ['#9aa7b4', '#3fb489', '#e2574c', '#a06be0', '#dfb02c'], MOD = ['#7c8cf8', '#46b3a4', '#c98645', '#c26a8f'];
  FACES.color = (t, p) => t === 'pedal' ? PEDAL[p.model | 0] : t === 'mod' ? MOD[p.type | 0] : COLOR[t];
  const css = document.createElement('style'); css.textContent = `
.am-t{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;width:${W}px}.am-t button{all:unset;cursor:pointer;box-sizing:border-box;padding:9px 10px;border-radius:8px;background:var(--bg);box-shadow:inset 0 0 0 1px var(--line);display:flex;flex-direction:column;gap:2px;min-width:0}.am-t b{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.am-t small{font-size:11px;color:var(--muted);white-space:nowrap}.am-t button:hover{box-shadow:inset 0 0 0 1px var(--border2)}.am-t button.on{background:color-mix(in srgb,var(--c) 16%,var(--bg));box-shadow:inset 0 0 0 1.5px var(--c)}.am-t button:focus-visible{outline:2px solid var(--c)}
.am-g{display:flex;gap:10px}.pb{flex-direction:row!important;gap:10px!important;overflow-x:auto;max-width:min(920px,92vw);align-items:stretch}
.plate{padding:16px;display:flex;flex-direction:column;gap:14px;color:var(--text)}.plate .am-g{gap:12px}.vu{display:block;border-radius:8px}
.pb{position:relative;background:var(--bg);padding:20px 22px!important;gap:22px!important}.pb{isolation:isolate}.pb .cb{position:absolute;z-index:-1;left:-24px;right:-24px;top:113px;height:5px;border-radius:3px;background:var(--border2)}
.pd{position:relative;flex:none;box-sizing:border-box;width:190px;height:372px;border-radius:18px;padding:12px 16px 18px;background:var(--body);color:var(--text);display:flex;flex-direction:column;align-items:center;box-shadow:inset 0 0 0 1px #ffffff1f,inset 0 -4px 0 #0003}.pd::before,.pd::after{content:'';position:absolute;top:103px;width:9px;height:24px;background:#8b9097}.pd::before{left:-9px;border-radius:4px 0 0 4px}.pd::after{right:-9px;border-radius:0 4px 4px 0}.pd.sel{box-shadow:inset 0 0 0 1px #ffffff1f,inset 0 -4px 0 #0003,0 0 0 3px var(--ring,var(--bg)),0 0 0 5px var(--body)}
.pd .nm{display:flex;align-items:center;width:100%;height:30px}.pd .nm b{flex:1;text-align:center;font-size:15px;font-weight:700;letter-spacing:-.1px;white-space:nowrap}.pd .ar{all:unset;cursor:pointer;width:24px;height:28px;display:grid;place-items:center;opacity:.65;border-radius:6px}.pd .ar:hover{opacity:1;background:#0002}.pd .ar:focus-visible{outline:2px solid var(--text)}.ps-scr{display:block;margin:6px 0 12px;border-radius:7px;background:#121417}
.pd .kk{display:grid;grid-template-columns:1fr 1fr;gap:8px 0;justify-items:center;transition:opacity .12s}.pd.off .kk,.pd.off .ps-scr{opacity:.45}.pd .ft{margin-top:auto;display:flex;flex-direction:column;align-items:center;gap:9px}.pd .led{width:8px;height:8px;border-radius:50%;background:#ff5a48;box-shadow:0 0 0 3px #0003}.pd.off .led{background:#0006}.pd .sw{all:unset;cursor:pointer;width:42px;height:42px;border-radius:50%;background:#d8dbe0;box-shadow:0 0 0 5px #0003,inset 0 0 0 7px #c3c7cd}.pd .sw:hover{background:#eceef1}.pd .sw:active{transform:scale(.94)}.pd .sw:focus-visible{outline:2px solid var(--text);outline-offset:6px}
.pb-a{all:unset;cursor:pointer;flex:1;width:112px;border-radius:9px;display:grid;place-items:center;text-align:center;font-size:12px;color:var(--muted);box-shadow:inset 0 0 0 1px var(--border)}.pb-a:hover{color:var(--text);box-shadow:inset 0 0 0 1px var(--border2)}.pb-a:focus-visible{outline:2px solid var(--acc)}
.eqb{display:flex;align-items:center;gap:14px}.eqc{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;flex:1}.eqc button{all:unset;cursor:pointer;padding:7px 4px;border-radius:6px;font-size:11.5px;text-align:center;color:var(--muted);box-shadow:inset 0 0 0 1px var(--border)}.eqc button.on{color:var(--text);box-shadow:inset 0 0 0 1.5px var(--c)}.eqc button b{display:block;font-weight:600;font-variant-numeric:tabular-nums;font-size:11.5px;color:var(--text);margin-top:1px}.eqc button:focus-visible{outline:2px solid var(--c)}
.rd{display:flex;gap:26px;align-items:flex-end;margin-left:auto}.rd div{display:flex;flex-direction:column;gap:2px;min-width:78px}.rd span{font-size:11.5px;color:var(--muted)}.rd b{font-size:20px;font-weight:500;font-variant-numeric:tabular-nums;letter-spacing:-.2px}`; document.head.append(css);

  const line = (g, pts, color, w = 1.5) => { g.strokeStyle = color; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); };
  const area = (g, pts, y0, color, a = 0.16) => { if (!pts.length) return; g.globalAlpha = a; g.fillStyle = color; g.beginPath(); g.moveTo(pts[0][0], y0); pts.forEach(p => g.lineTo(...p)); g.lineTo(pts.at(-1)[0], y0); g.fill(); g.globalAlpha = 1; };
  const label = (g, t, x, y, al = 'left', c) => { const T = theme(); g.font = T.font; g.fillStyle = c || T.muted; g.textAlign = al; g.fillText(t, x, y); g.textAlign = 'left'; };
  const hair = (g, x0, y0, x1, y1) => { g.globalAlpha = 0.8; line(g, [[x0, y0], [x1, y1]], theme().grid, 1); g.globalAlpha = 1; };
  const K = (F, k, o) => UI.knob(F.p(k), F.io(k), o), knobs = (F, ...groups) => { const all = [], row = el('div', 'psrow', groups.map(q => group(q.map(k => { const n = K(F, k); all.push(n); return n; })))); row.paint = () => all.forEach(n => n.paint()); row.all = all; return row; };
  const FQ = [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']];

  // ---- equalizer
  const BANDS = [['hp', null, null, 'highpass', L2('Low cut', 'Taglia-bassi')], ['lf', 'lg', null, 'lowshelf', L2('Low', 'Bassi')], ['f1', 'g1', 'q1', 'peaking', L2('Low mid', 'Medio-bassi')], ['f2', 'g2', 'q2', 'peaking', L2('High mid', 'Medio-alti')], ['hf', 'hg', null, 'highshelf', L2('High', 'Alti')], ['lp', null, null, 'lowpass', L2('High cut', 'Taglia-alti')]];
  FACES.eq = (F) => {
    const H = 280, cv = canvas(W, H), g = cv.g, X = (f) => Math.log(f / 20) / Math.log(1000) * W, fX = (x) => 20 * Math.pow(1000, x / W), Y = (d) => H / 2 - d / 21 * H / 2, N = 220, fr = Float32Array.from({ length: N }, (_, i) => fX(i / (N - 1) * W)), mag = new Float32Array(N), ph = new Float32Array(N), oc = new OfflineAudioContext(1, 1, 44100), bq = BANDS.map(b => { const n = oc.createBiquadFilter(); n.type = b[3]; return n; }); let cur = 2, spec = null, sm = null, kn = null;
    const slot = el('div', 'psrow'), chips = el('div', 'eqc', BANDS.map((b, i) => { const n = el('button', '', b[4], el('b', '')); n.onclick = () => pick(i); return n; })); slot.style.width = '226px';
    const pick = (i) => { cur = i; slot.innerHTML = ''; kn = [['Frequency', 'Frequenza'], ['Gain', 'Livello'], ['Width', 'Larghezza']].map((t, k) => BANDS[i][k] && UI.knob(F.p(BANDS[i][k]), F.io(BANDS[i][k]), { label: tr(t) })).filter(Boolean); slot.append(...kn); [...chips.children].forEach((c, k) => c.classList.toggle('on', k === i)); };
    F.root.append(cv, el('div', 'eqb', slot, chips)); pick(2);
    const pos = (i) => { const [f, gk] = BANDS[i]; return [Math.max(9, Math.min(W - 9, X(F.get(f)))), gk ? Y(F.get(gk)) : Y(0)]; }, hit = (e) => { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let b = -1, d = 28; BANDS.forEach((_, i) => { const [a, c] = pos(i), q = Math.hypot(a - x, c - y); if (q < d) { d = q; b = i; } }); return b; };
    cv.style.touchAction = 'none'; cv.title = L2('Drag a point. Wheel = width, double-click = reset', 'Trascina un punto. Rotella = larghezza, doppio clic = ripristina');
    cv.onpointerdown = (e) => { const b = hit(e); if (b < 0) return; pick(b); cv.setPointerCapture(e.pointerId); let mv = false; const [f, gk] = BANDS[b], a = F.io(f), c = gk && F.io(gk); cv.onpointermove = (m) => { const r = cv.getBoundingClientRect(), p = F.p(f); a.put(UI.from01(p, UI.to01(p, Math.max(p[2], Math.min(p[3], fX(m.clientX - r.left))))), mv ? 'move' : 'start'); if (c) c.put(UI.from01(F.p(gk), UI.to01(F.p(gk), (H / 2 - (m.clientY - r.top)) / (H / 2) * 21)), 'move'); mv = true; }; cv.onpointerup = () => { cv.onpointermove = null; if (mv) { a.put(a.get(), 'end'); c?.put(c.get(), 'end'); } }; };
    cv.ondblclick = (e) => { const b = hit(e); if (b >= 0) for (const k of BANDS[b].slice(0, 3)) if (k) { const io = F.io(k); io.put(F.p(k)[5], 'start'); io.put(F.p(k)[5], 'end'); } }; cv.addEventListener('wheel', (e) => { const b = hit(e), q = BANDS[b < 0 ? cur : b][2]; if (!q) return; e.preventDefault(); const io = F.io(q), v = UI.from01(F.p(q), UI.to01(F.p(q), io.get()) + (e.deltaY < 0 ? 0.04 : -0.04)); io.put(v, 'start'); io.put(v, 'end'); }, { passive: false });
    return (m, an) => {
      const T = theme(), C = COLOR.eq; kn.forEach(k => k.paint()); BANDS.forEach((b, i) => { const v = b[1] ? UI.text(F.p(b[1]), F.get(b[1])) : (i ? F.get('lp') > 19990 : F.get('hp') < 10.5) ? L2('Off', 'Spento') : UI.text(F.p(b[0]), F.get(b[0])), n = chips.children[i].lastChild; if (n.textContent !== v) n.textContent = v; });
      g.clearRect(0, 0, W, H); for (const [f, t] of FQ) { hair(g, X(f), 0, X(f), H); label(g, t, X(f) + 5, H - 8); } for (const d of [-12, -6, 6, 12]) { hair(g, 0, Y(d), W, Y(d)); label(g, d > 0 ? '+' + d : d, W - 6, Y(d) - 4, 'right'); } line(g, [[0, Y(0)], [W, Y(0)]], T.muted, 0.7);
      if (an) { spec ||= new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(spec); sm ||= new Float32Array(N).fill(-120); const pts = []; for (let i = 0; i < N; i++) { const a = fr[i] / an.context.sampleRate * an.fftSize, b = Math.max(a + 1, fr[Math.min(N - 1, i + 1)] / an.context.sampleRate * an.fftSize); let v = -120; for (let k = a | 0; k < b && k < spec.length; k++) v = Math.max(v, spec[k]); v += Math.log2(fr[i] / 1000) * 3; sm[i] = Math.max(v, sm[i] - 1.1); pts.push([X(fr[i]), H - Math.max(0, Math.min(1, (sm[i] + 95) / 80)) * H]); } area(g, pts, H, T.muted, 0.2); }
      const sum = new Float32Array(N); BANDS.forEach(([f, gk, q], i) => { const n = bq[i], v = F.get(f); if ((i === 0 && v <= 10.5) || (i === 5 && v >= 19990)) return; n.frequency.value = v; if (gk) n.gain.value = F.get(gk); n.Q.value = q ? F.get(q) : i === 0 || i === 5 ? 0.01 : 1; n.getFrequencyResponse(fr, mag, ph); const pts = []; for (let k = 0; k < N; k++) { const d = db20(mag[k]); sum[k] += d; pts.push([X(fr[k]), Y(d)]); } if (i === cur) area(g, pts, Y(0), C, 0.22); });
      line(g, Array.from(sum, (d, k) => [X(fr[k]), Y(d)]), C, 2); BANDS.forEach((b, i) => { const [x, y] = pos(i); g.beginPath(); g.arc(x, y, i === cur ? 7 : 5, 0, 7); g.fillStyle = i === cur ? '#fff' : C; g.fill(); if (i === cur) { g.lineWidth = 2.5; g.strokeStyle = C; g.stroke(); } });
    };
  };

  // ---- compressor: a solid faceplate per character, with a needle that swings back as it works
  const KNEE_UI = [6, 2, 12, 4], PLATE = [{ p: '#39424d', t: '#eef3f8', m: '#b3bfcc', k: '#4b5663', c: '#6cc4ff', d: '#262d35', v: '#e9eef3', i: '#25303a' }, { p: '#1c1c1f', t: '#f4f4f5', m: '#a6a6ad', k: '#d5d6da', n: '#1c1c1f', c: '#f2994a', d: '#101012', v: '#f1ead6', i: '#2a241a' }, { p: '#d9d0ba', t: '#2f291e', m: '#6b604b', k: '#3a3429', n: '#f4ecd8', c: '#a8452c', d: '#c5bba2', v: '#fbf5e3', i: '#2f291e' }, { p: '#2f4560', t: '#eef4fb', m: '#a9bcd2', k: '#40597a', c: '#f0c05a', d: '#213349', v: '#17222f', i: '#f0c05a' }];
  const plateVars = (n, q) => { for (const [k, v] of Object.entries({ '--text': q.t, '--muted': q.m, '--raised': q.k, '--panel2': q.k, '--sel': `color-mix(in srgb,${q.t} 20%,${q.p})`, '--bg': q.d, '--line': 'transparent', '--border': `color-mix(in srgb,${q.t} 16%,${q.p})`, '--c': q.c, '--pt': q.n || q.t })) n.style.setProperty(k, v); n.style.background = q.p; };
  /** Flat needle meter. set(dB of reduction) swings like the real thing. */
  function needle(w, h) {
    const cv = canvas(w, h, 'vu'), g = cv.g, cx = w / 2, cy = h * 1.12, R = h * 0.86, ang = (d) => (0.86 - 1.72 * (1 - Math.pow(Math.min(20, d) / 20, 0.62))) * -0.78, pt = (a, q) => [cx + Math.sin(a) * q, cy - Math.cos(a) * q]; let v = 0;
    cv.set = (gr, q) => { v += (gr - v) * 0.2; g.clearRect(0, 0, w, h); g.fillStyle = q.v; g.beginPath(); g.roundRect(0, 0, w, h, 8); g.fill(); const arc = (a0, a1, c, lw) => { g.beginPath(); g.arc(cx, cy, R, Math.min(a0, a1) - Math.PI / 2, Math.max(a0, a1) - Math.PI / 2); g.strokeStyle = c; g.lineWidth = lw; g.stroke(); }; arc(ang(0), ang(20), q.i, 1.5); arc(ang(10), ang(20), '#d2452f', 4); g.font = '600 12px ' + theme().font.slice(5); g.textAlign = 'center';
      for (const d of [0, 1, 2, 3, 5, 7, 10, 15, 20]) { const a = ang(d), big = [0, 3, 5, 10, 20].includes(d); line(g, [pt(a, R), pt(a, R + (big ? 9 : 5))], d > 7 ? '#d2452f' : q.i, big ? 2 : 1.2); if (big) { const [x, y] = pt(a, R + 20); g.fillStyle = d > 7 ? '#d2452f' : q.i; g.fillText(d, x, y + 4); } } g.globalAlpha = 0.6; g.font = theme().font; g.fillStyle = q.i; g.fillText(L2('dB reduction', 'dB di riduzione'), cx, h * 0.66); g.globalAlpha = 1;
      g.save(); g.beginPath(); g.roundRect(0, 0, w, h, 8); g.clip(); const a = ang(Math.max(0, v)); g.lineCap = 'round'; line(g, [pt(a, h * 0.14), pt(a, R + 4)], q.v === '#17222f' ? '#fff' : '#d2452f', 2.2); g.fillStyle = q.p; g.beginPath(); g.arc(cx, cy, h * 0.3, 0, 7); g.fill(); g.restore(); g.textAlign = 'left'; }; return cv;
  }
  FACES.comp = (F) => {
    const H = 168, nd = needle(300, H), cv = canvas(296, H), st = UI.seg(F.p('style'), F.io('style')), kn = knobs(F, ['thr', 'ratio'], ['att', 'rel'], ['hp'], ['gain', 'mix']), box = el('div', 'plate', st, el('div', 'am-g', nd, cv), kn); let dot = -90, s = -1; kn.all.slice(0, 2).forEach(n => n.style.setProperty('--k', '60px')); kn.style.alignItems = 'flex-end'; kn.all.forEach(n => n.style.setProperty('--w', '74px')); cv.title = L2('Input level across, output level up', 'Livello in entrata in orizzontale, in uscita in verticale'); F.root.style.padding = '0'; F.root.append(box);
    return (m) => {
      const q = PLATE[F.get('style') | 0]; if (s !== q) { s = q; plateVars(box, q); } st.paint(); kn.paint(); nd.set(m ? m.g : 0, q);
      const g = cv.g, w = cv.w, X = (d) => (d + 60) / 60 * w, Y = (d) => H - (d + 60) / 60 * H, thr = F.get('thr'), sl = 1 - 1 / F.get('ratio'), kw = KNEE_UI[F.get('style') | 0], mk = F.get('gain'), mx = F.get('mix'), f = (x) => { const o = x - thr, r = o <= -kw / 2 ? 0 : o >= kw / 2 ? o * sl : sl * (o + kw / 2) ** 2 / (2 * kw); return db20((1 - mx) + mx * Math.pow(10, (mk - r) / 20)) + x; };
      g.clearRect(0, 0, w, H); g.globalAlpha = 0.16; for (const d of [-45, -30, -15]) { line(g, [[X(d), 0], [X(d), H]], q.t, 1); line(g, [[0, Y(d)], [w, Y(d)]], q.t, 1); } g.globalAlpha = 0.5; g.setLineDash([3, 4]); line(g, [[0, H], [w, 0]], q.t, 1); g.globalAlpha = 1; line(g, [[X(thr), 0], [X(thr), H]], q.c, 1.2); g.setLineDash([]); const pts = []; for (let x = -60; x <= 0; x++) pts.push([X(x), Y(f(x))]); area(g, pts, H, q.c, 0.14); line(g, pts, q.c, 2.4); dot += ((m ? Math.max(-90, db20(m.i)) : -90) - dot) * 0.3; if (dot > -60) { g.fillStyle = q.t; g.beginPath(); g.arc(X(Math.min(0, dot)), Y(f(Math.min(0, dot))), 5, 0, 7); g.fill(); }
    };
  };

  FACES.limit = (F) => {
    const H = 170, cv = canvas(W, H), hist = [], kn = knobs(F, ['drive', 'ceil', 'rel']), num = (t) => el('div', '', el('span', '', t), el('b', '', '–')), a = num(L2('Reduction', 'Riduzione')), b = num(L2('Peak', 'Picco')), c = num(L2('Loudness', 'Volume medio')); let rms = 0, pk = -99, gr = 0; F.root.append(cv, el('div', 'psrow', kn, el('div', 'rd', a, b, c)));
    return (m) => {
      kn.paint(); const T = theme(), C = COLOR.limit, g = cv.g, Y = (d) => (-d + 2) / 32 * H; hist.push(m ? [m.i, m.o, m.g] : [0, 0, 0]); if (hist.length > W / 2) hist.shift(); if (m) { rms += (m.r - rms) * 0.03; pk = Math.max(pk - 0.03, db20(m.o)); gr = Math.max(gr * 0.96, m.g); } else { gr *= 0.96; rms *= 0.97; }
      a.lastChild.textContent = (gr > 0.05 ? '-' + gr.toFixed(1) : '0.0') + ' dB'; b.lastChild.textContent = pk > -70 ? pk.toFixed(1) + ' dB' : '–'; c.lastChild.textContent = rms > 1e-6 ? (10 * Math.log10(rms)).toFixed(1) + ' dB' : '–';
      g.clearRect(0, 0, W, H); for (const d of [-6, -12, -18, -24]) { hair(g, 0, Y(d), W, Y(d)); label(g, d, W - 6, Y(d) - 4, 'right'); } const x = (i) => W - (hist.length - i) * 2, o = hist.map((h, i) => [x(i), Y(Math.max(-30, db20(h[1])))]); area(g, hist.map((h, i) => [x(i), Y(Math.max(-30, db20(h[0])))]), H, T.muted, 0.18); area(g, o, H, T.text, 0.35); const r = hist.map((h, i) => [x(i), h[2] / 32 * H]); area(g, r, 0, C, 0.45); line(g, r, C, 1.5); line(g, [[0, Y(F.get('ceil'))], [W, Y(F.get('ceil'))]], C, 1.2);
    };
  };

  // ---- saturation: the curve, and the harmonics it adds
  const SATC = [Math.tanh, (x) => { const y = x + 0.28; return (y > 0 ? 1 - Math.exp(-y) : Math.tanh(y * 1.2) / 1.2) - 0.24422; }, (x) => x / Math.sqrt(1 + x * x) - 0.12 * x * Math.exp(-x * x), (x) => x > 1.5 ? 1 : x < -1.5 ? -1 : x - 4 / 27 * x ** 3, (x) => Math.sin(x * 1.1)];
  FACES.sat = (F) => {
    const H = 190, cv = canvas(190, H), hv = canvas(W - 200, H), st = UI.seg(F.p('type'), F.io('type')), kn = knobs(F, ['drive', 'mix'], ['low', 'tone'], ['out']); let lv = 0; const bars = new Float32Array(12); F.root.append(st, el('div', 'am-g', cv, hv), kn);
    return (m) => {
      st.paint(); kn.paint(); const T = theme(), C = COLOR.sat, f = SATC[F.get('type') | 0], d = Math.pow(10, F.get('drive') / 20), c = Math.pow(d, -0.62), mx = F.get('mix'), y = (x) => x * (1 - mx) + f(x * d) * c * mx; lv += ((m ? Math.min(1, m.i * 1.2) : 0) - lv) * 0.25; let pk = 0.05; for (let i = 0; i <= 40; i++) pk = Math.max(pk, Math.abs(y(i / 20 - 1)));
      { const g = cv.g, S = 190, P = (x) => [(x + 1) / 2 * S, S / 2 - y(x) / pk * S * 0.43]; g.clearRect(0, 0, S, S); hair(g, S / 2, 0, S / 2, S); hair(g, 0, S / 2, S, S / 2); const pts = [], hot = []; for (let i = 0; i <= 160; i++) { const x = i / 80 - 1; pts.push(P(x)); if (Math.abs(x) <= lv) hot.push(P(x)); } line(g, pts, C, 2); if (hot.length > 1) line(g, hot, T.text, 3); }
      const g = hv.g, w = hv.w, a = 0.5, n = 96; g.clearRect(0, 0, w, H); for (const q of [-20, -40, -60]) { const yy = 14 - q / 72 * (H - 40); hair(g, 0, yy, w, yy); label(g, q + ' dB', w - 6, yy - 4, 'right'); } let base = 1; for (let h = 1; h <= 12; h++) { let re = 0, im = 0; for (let i = 0; i < n; i++) { const t = i / n * 2 * Math.PI, v = y(a * Math.sin(t)); re += v * Math.cos(h * t); im += v * Math.sin(h * t); } const M = Math.hypot(re, im); if (h === 1) base = M; const v = Math.max(0, 1 + db20(M / base) / 72); bars[h - 1] += (v - bars[h - 1]) * 0.25; const bw = (w - 60) / 12, x = 14 + (h - 1) * bw, bh = bars[h - 1] * (H - 40); g.fillStyle = h === 1 ? T.muted : C; g.globalAlpha = h === 1 ? 0.5 : h % 2 ? 0.95 : 0.6; g.beginPath(); g.roundRect(x, H - 26 - bh, bw - 8, bh, 3); g.fill(); g.globalAlpha = 1; label(g, h === 1 ? L2('Note', 'Nota') : h, x + (bw - 8) / 2, H - 9, 'center'); }
    };
  };

  // ---- delay: the repeats, left above and right below
  const SYNC_B = [0, 4, 2, 1.5, 1, 0.75, 2 / 3, 0.5, 1 / 3, 0.25];
  FACES.delay = (F) => {
    const H = 168, cv = canvas(W, H), st = UI.seg(F.p('type'), F.io('type')), sy = UI.seg(F.p('sync'), F.io('sync'), [L2('Free', 'Libero'), '1/1', '1/2', '1/4.', '1/4', '1/8.', '1/4T', '1/8', '1/8T', '1/16']), kn = knobs(F, ['time', 'fb'], ['lo', 'hi'], ['wow', 'width'], ['mix']); let lv = 0; F.root.append(el('div', 'psrow', st), cv, sy, kn); const pulses = [];
    let was = 0; return (m) => {
      st.paint(); sy.paint(); kn.paint(); const T = theme(), C = COLOR.delay, t = F.get('type') | 0, free = !F.get('sync'), g = cv.g, bpm = F.bpm(), beat = 60 / bpm, D = free ? F.get('time') : SYNC_B[F.get('sync') | 0] * beat, span = Math.max(beat * 4, Math.min(8, D * 6)), X = (s) => 34 + s / span * (W - 50), fb = Math.min(1, F.get('fb')), mx = F.get('mix'), wd = F.get('width'), now = performance.now() / 1000; kn.all[0].style.opacity = free ? 1 : 0.35; kn.all[0].style.pointerEvents = free ? '' : 'none';
      const l = m ? m.i : 0; if (l > 0.12 && l > lv * 1.6 && now - was > 0.12) { pulses.push(now); was = now; } lv += (l - lv) * 0.3; while (pulses.length && now - pulses[0] > span) pulses.shift();
      g.clearRect(0, 0, W, H); for (let s = 0; s <= span + 0.001; s += beat) hair(g, X(s), 0, X(s), H); line(g, [[0, H / 2], [W, H / 2]], T.grid, 1); label(g, 'L', 12, H / 2 - 30); label(g, 'R', 12, H / 2 + 38); const bar = (s, h, top, bot, c, a) => { const x = X(s); g.globalAlpha = a; g.fillStyle = c; if (top) { g.beginPath(); g.roundRect(x - 4, H / 2 - 2 - h, 8, h, 3); g.fill(); } if (bot) { g.beginPath(); g.roundRect(x - 4, H / 2 + 2, 8, h, 3); g.fill(); } g.globalAlpha = 1; };
      bar(0, H * 0.36, 1, 1, T.text, 0.85); let a = Math.min(1, 0.25 + mx * 1.1); for (let k = 1; k < 60 && a > 0.02 && k * D < span; k++) { let hot = 0; for (const p of pulses) hot = Math.max(hot, 1 - Math.abs(now - p - k * D) * 9); const L = t !== 2 || k % 2 === 1, R = t !== 2 || k % 2 === 0; bar(k * D, Math.max(3, H * 0.36 * a), L || wd < 0.1, R || wd < 0.1, C, Math.min(1, 0.4 + 0.45 * a + Math.max(0, hot) * 0.6)); a *= fb; } label(g, `${Math.round(D * 1000)} ms   ${Math.round(bpm)} BPM`, W - 10, 18, 'right', T.text);
    };
  };

  // ---- reverb: the tail as it really fades, bright on top, dark below
  FACES.verb = (F) => {
    const H = 190, cv = canvas(W, H), st = UI.seg(F.p('type'), F.io('type')), kn = knobs(F, ['size', 'pre'], ['damp', 'lo'], ['width', 'mod'], ['mix']), rnd = Array.from({ length: 160 }, (_, i) => { const x = Math.sin(i * 91.7) * 43758.5; return x - Math.floor(x); }); let lv = 0, t = 0; F.root.append(st, cv, kn);
    return (m) => {
      st.paint(); kn.paint(); const T = theme(), C = COLOR.verb, g = cv.g, ty = F.get('type') | 0, rt = F.get('size'), pre = F.get('pre') / 1000, br = UI.to01(F.p('damp'), F.get('damp')), md = F.get('mod'), mx = F.get('mix'), span = Math.max(0.6, rt * 1.05 + pre), n = 112, bw = (W - 40) / n; t += 0.016; lv = Math.max(lv * 0.97, m ? Math.min(1, m.i * 1.5) : 0);
      g.clearRect(0, 0, W, H); const st0 = span > 6 ? 2 : span > 2.5 ? 1 : 0.5; for (let s = 0; s < span; s += st0) { const x = 20 + s / span * (W - 40); hair(g, x, 0, x, H - 22); label(g, s + ' s', x + 5, H - 8); }
      const mid = (H - 22) / 2; for (let i = 0; i < n; i++) { const s = i / n * span, x = 20 + i * bw; if (s < pre) continue; const u = s - pre, dens = ty === 0 ? 0.03 : ty === 1 ? 0.09 : 0.01, early = u < dens && i % 3 ? 0.12 : 1, e = Math.pow(10, -60 * u / rt / 34), r = 0.72 + 0.28 * rnd[i], wob = 1 + md * 0.12 * Math.sin(t * 2 + i * 0.3) + (ty === 3 ? 0.4 * Math.sin(u * 60) : 0), h = Math.max(1, (mid - 8) * e * r * early * wob * (0.55 + mx * 0.45)), hi = h * Math.pow(Math.max(0.05, br), 0.35 + u / rt * 2.2); g.globalAlpha = 0.28 + lv * 0.25; g.fillStyle = C; g.beginPath(); g.roundRect(x, mid - h, bw - 1.6, h * 2, 1.5); g.fill(); g.globalAlpha = 0.95; g.beginPath(); g.roundRect(x, mid - hi, bw - 1.6, hi * 2, 1.5); g.fill(); } g.globalAlpha = 1; line(g, [[20, 8], [20, H - 30]], T.text, 2);
    };
  };

  // ---- amp: pick a voice, see the tone, place the microphone
  const AMP_SUB = [['Clean', 'Pulito'], ['Edge of breakup', 'Al limite'], ['Rock rhythm', 'Ritmica rock'], ['Singing lead', 'Assoli'], ['Metal', 'Metal'], ['Bass', 'Basso']], AMP_MID = [[480, -3], [450, 1], [480, 2], [600, 3], [620, -3], [500, 1]];
  FACES.amp = (F) => {
    const H = 190, R = 190, names = F.p('model')[9], tiles = el('div', 'am-t', names.map((n, i) => { const b = el('button', '', el('b', '', ['Glass', 'Chime', 'Crunch', 'Lead', 'Modern', L2('Bass', 'Basso')][i]), el('small', '', tr(AMP_SUB[i]))); b.onclick = () => { const io = F.io('model'); io.put(i, 'start'); io.put(i, 'end'); }; b.title = n; return b; })), cv = canvas(W - R - 10, H), sp = canvas(R, H), cab = UI.seg(F.p('cab'), F.io('cab'), [L2('Direct', 'Diretto'), '1×12', '2×12', '4×12', L2('4×12 dark', '4×12 scura'), L2('4×10 bass', '4×10 basso')]), kn = knobs(F, ['gain'], ['bass', 'mid', 'treble', 'presence'], ['master', 'level']), k2 = knobs(F, ['mic', 'room']); F.root.append(tiles, el('div', 'am-g', cv, sp), el('div', 'am-g', cab), el('div', 'psrow', kn, el('div', 'psg', k2)));
    const bar = F.root.lastChild; bar.lastChild.style.cssText = 'margin-left:10px;padding-left:10px;border-left:1px solid var(--border)'; [...kn.all, ...k2.all].forEach(n => n.style.setProperty('--w', '62px'));
    const N = 200, fr = Float32Array.from({ length: N }, (_, i) => 40 * Math.pow(300, i / (N - 1))), oc = new OfflineAudioContext(1, 1, 44100), mk = (t) => { const n = oc.createBiquadFilter(); n.type = t; return n; }, ls = mk('lowshelf'), pk = mk('peaking'), hs = mk('highshelf'), ps = mk('highshelf'), a = new Float32Array(N), b = new Float32Array(N); let key = '', curve = null, ir = new Float32Array(N), lv = 0; sp.style.cursor = 'grab'; sp.title = L2('Drag the microphone from the centre (bright) to the edge (dark)', 'Trascina il microfono dal centro (brillante) al bordo (scuro)');
    sp.onpointerdown = (e) => { if (!F.get('cab')) return; sp.setPointerCapture(e.pointerId); const io = F.io('mic'), p = F.p('mic'); let mv = false; const to = (q) => { const r = sp.getBoundingClientRect(); io.put(UI.from01(p, Math.hypot(q.clientX - r.left - R / 2, q.clientY - r.top - H / 2) / 72), mv ? 'move' : 'start'); mv = true; }; to(e); sp.onpointermove = to; sp.onpointerup = () => { sp.onpointermove = null; io.put(io.get(), 'end'); }; };
    const calc = () => { const m = F.get('model') | 0, c = F.get('cab') | 0, k = ['model', 'cab', 'mic', 'bass', 'mid', 'treble', 'presence'].map(x => F.get(x)).join(); if (k === key) return; key = k; const q = cabinet(c, F.get('mic'), 44100, 0); if (q) { const d = q.getChannelData(0); for (let i = 0; i < N; i++) { let re = 0, im = 0; const w = 2 * Math.PI * fr[i] / 44100; for (let j = 0; j < 700; j++) { re += d[j] * Math.cos(w * j); im += d[j] * Math.sin(w * j); } ir[i] = db20(Math.hypot(re, im)); } } else ir.fill(0); ls.frequency.value = m === 5 ? 90 : 160; ls.gain.value = F.get('bass'); pk.frequency.value = AMP_MID[m][0]; pk.Q.value = 0.6; pk.gain.value = F.get('mid') + AMP_MID[m][1]; hs.frequency.value = 2300; hs.gain.value = F.get('treble'); ps.frequency.value = 3800; ps.gain.value = F.get('presence') * 7; curve = Float32Array.from(ir); for (const n of [ls, pk, hs, ps]) { n.getFrequencyResponse(fr, a, b); for (let i = 0; i < N; i++) curve[i] += db20(a[i]); } };
    return (m) => {
      [...tiles.children].forEach((n, i) => n.classList.toggle('on', i === (F.get('model') | 0))); cab.paint(); kn.paint(); k2.paint(); calc(); const T = theme(), C = COLOR.amp, g = cv.g, w = cv.w, X = (f) => Math.log(f / 40) / Math.log(300) * w, Y = (d) => H * 0.42 - d / 30 * H * 0.5; lv += ((m ? Math.min(1, m.o * 2.2) : 0) - lv) * 0.25;
      g.clearRect(0, 0, w, H); for (const [f, t] of FQ) { hair(g, X(f), 0, X(f), H); if (f < 9000) label(g, t, X(f) + 5, H - 8); } const pts = Array.from(curve, (d, i) => [X(fr[i]), Math.min(H + 4, Y(d))]); area(g, pts, H, C, 0.14 + lv * 0.3); line(g, pts, C, 2); label(g, L2('Tone', 'Timbro'), 10, 18, 'left', T.text);
      const s = sp.g, cx = R / 2, cy = H / 2, on = F.get('cab') > 0; s.clearRect(0, 0, R, H); s.globalAlpha = on ? 1 : 0.3; for (const r of [78, 72, 58, 44, 30]) { s.beginPath(); s.arc(cx, cy, r + (r < 78 ? lv * 1.5 : 0), 0, 7); s.strokeStyle = r === 78 ? T.muted : T.sel; s.lineWidth = r === 78 ? 2 : 1.4; s.stroke(); } s.beginPath(); s.arc(cx, cy, 17, 0, 7); s.fillStyle = T.sel; s.fill(); if (on) { const mic = F.get('mic'), x = cx + mic * 72 * 0.82, y = cy - mic * 72 * 0.57; s.beginPath(); s.arc(x, y, 14, 0, 7); s.fillStyle = C; s.globalAlpha = 0.22; s.fill(); s.globalAlpha = 1; s.beginPath(); s.arc(x, y, 7, 0, 7); s.fill(); label(s, 'Mic', x, y - 19, 'center', T.text); } else { s.globalAlpha = 1; label(s, L2('No cabinet', 'Nessuna cassa'), cx, cy + 4, 'center', T.text); }
    };
  };

  // ---- pedalboard: flat stompboxes in one solid colour each, wired together in the order they sound
  const BOX = { pedal: [['#cfd3d8', '#22262b'], ['#1f7d72', '#f1fffb'], ['#b23a35', '#fff3ee'], ['#6a48a8', '#f8f1ff'], ['#e0b23a', '#2a2005']], mod: [['#5360b8', '#f2f4ff'], ['#3b444d', '#eaf6f2'], ['#9a6a38', '#fff5e6'], ['#7c3f58', '#ffeef4']] };
  FACES.pedal = FACES.mod = (F) => {
    const root = F.root; let sig = '', parts = []; const key = () => JSON.stringify(F.siblings(['pedal', 'mod']).map(x => [x.uid, x.type, x.p.model ?? x.p.type])) + F.uid();
    const draw = () => {
      sig = key(); parts = []; root.className = 'psf pb'; root.innerHTML = '';
      for (const it of F.siblings(['pedal', 'mod'])) {
        const G = F.of(it), t = G.type, k = t === 'pedal' ? 'model' : 'type', names = G.p(k)[9], m = G.get(k) | 0, [body, ink] = BOX[t][m], n = el('section', 'pd' + (it.uid === F.uid() ? ' sel' : '')), cv = canvas(158, 46, 'ps-scr'), kn = (t === 'pedal' ? ['drive', 'tone', 'level'] : ['rate', 'depth', 'width', 'mix']).map((q, i) => UI.knob(G.p(q), G.io(q), { width: 79, size: t === 'pedal' && !i ? 64 : 44 })), led = el('i', 'led'), sw = el('button', 'sw');
        for (const [a, v] of Object.entries({ '--body': body, '--text': ink, '--muted': `color-mix(in srgb,${ink} 78%,${body})`, '--sel': `color-mix(in srgb,${ink} 24%,${body})`, '--raised': `color-mix(in srgb,#000 28%,${body})`, '--panel2': `color-mix(in srgb,#000 38%,${body})`, '--c': ink, '--pt': m === 0 && t === 'pedal' || m === 4 ? '#fff' : ink })) n.style.setProperty(a, v); if (t === 'pedal') kn[0].style.gridColumn = '1 / -1';
        const step = (d) => { const v = (m + d + names.length) % names.length, io = G.io(k); F.focus(it); io.put(v, 'start'); io.put(v, 'end'); draw(); }, ar = (d, path) => { const b = el('button', 'ar'); b.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`; b.title = d < 0 ? L2('Previous pedal', 'Pedale precedente') : L2('Next pedal', 'Pedale successivo'); b.setAttribute('aria-label', b.title); b.onclick = () => step(d); return b; };
        sw.title = L2('Switch the pedal on or off', 'Accendi o spegni il pedale'); sw.setAttribute('aria-label', sw.title); sw.onclick = () => G.toggle(); n.append(el('i', 'cb'), el('div', 'nm', ar(-1, 'M10 3L5 8l5 5'), el('b', '', names[m]), ar(1, 'M6 3l5 5-5 5')), cv, el('div', 'kk', kn), el('div', 'ft', led, sw)); n.addEventListener('pointerdown', () => { if (F.uid() !== it.uid) { F.focus(it); sig = key(); [...root.querySelectorAll('.pd')].forEach(x => x.classList.toggle('sel', x === n)); } }); root.append(n); let ph = 0, t0 = performance.now();
        parts.push(() => { kn.forEach(q => q.paint()); const on = G.item()?.on !== false, g = cv.g, w = cv.w, h = cv.h, now = performance.now(), A = h * 0.36, hue = FACES.color(t, { [k]: m }); sw.setAttribute('aria-pressed', on); n.classList.toggle('off', !on); if (on) ph += (now - t0) / 1000 * (t === 'mod' ? G.get('rate') : 0); t0 = now; led.style.opacity = t === 'mod' && on ? 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(ph * 6.283)) : 1; g.clearRect(0, 0, w, h); const pts = [], p2 = [], C = m === 0 && t === 'pedal' ? '#cfd6dd' : hue;
          if (t === 'mod') { const d = G.get('depth'), wd = G.get('width'); for (let x = 0; x <= w; x += 3) { const u = (x / w * 1.6 - ph) * 6.283; pts.push([x, h / 2 - Math.sin(u) * d * A]); p2.push([x, h / 2 - Math.sin(u + 1.6 * wd) * d * A]); } g.globalAlpha = 0.35; line(g, p2, C, 2); g.globalAlpha = 1; line(g, pts, C, 2); }
          else { const dr = G.get('drive'), q = Math.pow(10, ([0, 6, 14, 22, 20][m] + dr * [24, 30, 30, 30, 26][m]) / 20) * 0.4; for (let x = 0; x <= w; x += 1.5) { const v = Math.sin(x / w * 12.566), y = m === 4 ? Math.tanh(Math.abs(v) * q * 1.6 - 0.45) : m === 2 ? Math.max(-0.95, Math.min(0.85, v * q)) : m === 3 ? Math.tanh(v * q + 0.25) - 0.2 : Math.tanh(v * q); pts.push([x, h / 2 - y * A]); } line(g, pts, C, 2); } });
      }
      const add = (t, l) => { const b = el('button', 'pb-a', '+ ' + l); b.onclick = () => F.add(t); return b; }; root.append(Object.assign(el('div', '', add('pedal', 'Drive'), add('mod', L2('Modulation', 'Modulazione'))), { style: 'display:flex;flex-direction:column;gap:10px;flex:none;position:relative' }));
    }; draw();
    return () => { if (key() !== sig) draw(); parts.forEach(f => f()); };
  };

  // ---- exciter: what was there in grey, what is new in colour. Drag anywhere: across = from where, up = how much
  FACES.excite = (F) => {
    const H = 220, cv = canvas(W, H), g = cv.g, hear = UI.seg(F.p('hear'), F.io('hear')), kn = knobs(F, ['freq', 'amt'], ['char', 'air'], ['mix']), X = (f) => Math.log(f / 100) / Math.log(200) * W, N = 160, fr = Array.from({ length: N }, (_, i) => 100 * Math.pow(200, i / (N - 1))); let spec = null, sm = null; F.root.append(cv, el('div', 'psrow', kn, Object.assign(el('div', '', el('div', 'ps-note', F.p('hear')[1]), hear), { style: 'margin-left:auto;display:flex;flex-direction:column;gap:6px' })));
    cv.style.cursor = 'crosshair'; cv.style.touchAction = 'none'; cv.title = L2('Drag: left and right = from which frequency, up and down = amount', 'Trascina: orizzontale = da quale frequenza, verticale = quantità'); cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); const a = F.io('freq'), b = F.io('amt'), p = F.p('freq'); let mv = false; const to = (q) => { const r = cv.getBoundingClientRect(); a.put(UI.from01(p, UI.to01(p, Math.max(p[2], Math.min(p[3], 100 * Math.pow(200, (q.clientX - r.left) / W))))), mv ? 'move' : 'start'); b.put(UI.from01(F.p('amt'), 1 - (q.clientY - r.top - 20) / (H - 60)), 'move'); mv = true; }; to(e); cv.onpointermove = to; cv.onpointerup = () => { cv.onpointermove = null; a.put(a.get(), 'end'); b.put(b.get(), 'end'); }; };
    return (m, an) => {
      hear.paint(); kn.paint(); const T = theme(), C = COLOR.excite, f0 = F.get('freq'), amt = F.get('amt'), x0 = X(f0), y0 = 20 + (1 - amt) * (H - 60); g.clearRect(0, 0, W, H); for (const [f, t] of [[200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']]) { hair(g, X(f), 0, X(f), H); label(g, t, X(f) + 5, H - 8); }
      const grad = g.createLinearGradient(x0, 0, W, 0); grad.addColorStop(0, C + '08'); grad.addColorStop(0.35, C + '55'); grad.addColorStop(1, C + '30'); g.fillStyle = grad; g.beginPath(); g.moveTo(x0, H); g.bezierCurveTo(x0 + 26, H, x0 + 18, y0, x0 + 80, y0); g.lineTo(W, y0 + 14 - F.get('air') * 3); g.lineTo(W, H); g.fill();
      if (an) { spec ||= new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(spec); sm ||= new Float32Array(N).fill(-120); const A = [], B = []; for (let i = 0; i < N; i++) { const a = fr[i] / an.context.sampleRate * an.fftSize, b = Math.max(a + 1, (fr[i + 1] || 20000) / an.context.sampleRate * an.fftSize); let v = -120; for (let k = a | 0; k < b && k < spec.length; k++) v = Math.max(v, spec[k]); v += Math.log2(fr[i] / 1000) * 3; sm[i] = Math.max(v, sm[i] - 1.1); const p = [X(fr[i]), H - Math.max(0, Math.min(1, (sm[i] + 95) / 80)) * H]; (fr[i] < f0 ? A : B).push(p); } area(g, A, H, T.muted, 0.35); area(g, B, H, C, 0.55); if (B.length) line(g, B, C, 1.5); }
      g.setLineDash([3, 4]); line(g, [[x0, 0], [x0, H]], C, 1.2); g.setLineDash([]); g.beginPath(); g.arc(Math.min(W - 10, x0 + 80), y0, 7, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = C; g.stroke(); label(g, L2('Original', 'Originale'), 10, 18); label(g, L2('New harmonics', 'Nuove armoniche'), W - 10, 18, 'right', T.text);
    };
  };

  // ---- clip distortion: the wave, and the line it hits. Drag the line
  const CLIPC = [(x) => Math.max(-1, Math.min(1, x)), SATC[3], (x) => x > 0 ? 1 - Math.exp(-x) : Math.max(-0.5, x), SATC[4]];
  FACES.clip = (F) => {
    const H = 210, cv = canvas(W, H), g = cv.g, st = UI.seg(F.p('mode'), F.io('mode')), kn = knobs(F, ['drive', 'thr'], ['low', 'tone'], ['out', 'mix']), Y = (v) => H / 2 - v * H * 0.42, sh = (db) => Math.pow(10, db / 32); let ph = 0, lv = 0; F.root.append(st, cv, kn); cv.style.cursor = 'ns-resize'; cv.style.touchAction = 'none'; cv.title = L2('Drag up or down to move the clip line', 'Trascina su o giù per spostare la linea di clip');
    cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); const io = F.io('thr'), p = F.p('thr'); let mv = false; const to = (q) => { const r = cv.getBoundingClientRect(), v = Math.max(0.01, Math.abs(H / 2 - (q.clientY - r.top)) / (H * 0.42)); io.put(Math.round(Math.max(p[2], Math.min(p[3], 32 * Math.log10(v))) * 2) / 2, mv ? 'move' : 'start'); mv = true; }; to(e); cv.onpointermove = to; cv.onpointerup = () => { cv.onpointermove = null; io.put(io.get(), 'end'); }; };
    return (m) => {
      st.paint(); kn.paint(); const T = theme(), C = COLOR.clip, md = F.get('mode') | 0, f = CLIPC[md], thr = F.get('thr'), c = sh(thr), d = Math.pow(10, (F.get('drive')) / 20) * 0.5, mx = F.get('mix'), lo = md === 2 ? 0.5 : 1; lv += ((m ? Math.min(1, m.i * 1.3) : 0) - lv) * 0.2; ph += 0.004 + lv * 0.02; const src = [], out = [], hit = [];
      for (let x = 0; x <= W; x += 2) { const u = x / W * 15 - ph * 6, v = (Math.sin(u) * 0.72 + Math.sin(u * 2.02 + 1) * 0.2 + Math.sin(u * 0.31) * 0.12) * d, y = f(v / c) * c; src.push([x, Y(Math.max(-1.25, Math.min(1.25, v)))]); out.push([x, Y(v * (1 - mx) * 0.4 + y)]); hit.push(Math.abs(v) > c); }
      g.clearRect(0, 0, W, H); line(g, [[0, H / 2], [W, H / 2]], T.grid, 1); g.globalAlpha = 0.5; line(g, src, T.muted, 1.3); g.globalAlpha = 1; area(g, out, H / 2, C, 0.22 + lv * 0.25); line(g, out, C, 2.4); g.setLineDash([5, 5]); line(g, [[0, Y(c)], [W, Y(c)]], T.text, 1.1); line(g, [[0, Y(-c * lo)], [W, Y(-c * lo)]], T.text, 1.1); g.setLineDash([]); const tag = (t, x, y, w) => { g.fillStyle = T.sel; g.globalAlpha = 0.9; g.beginPath(); g.roundRect(x, y - 13, w, 19, 5); g.fill(); g.globalAlpha = 1; label(g, t, x + 7, y, 'left', T.text); }; tag(UI.text(F.p('thr'), thr), W - 68, Y(c) < 24 ? Y(c) + 18 : Y(c) - 9, 62); const n = Math.round(hit.filter(Boolean).length / hit.length * 100); tag(L2(`${n} % clipped`, `${n} % tagliato`), 6, H - 11, 86);
    };
  };

  // ---- bitcrusher: the smooth wave and the steps it becomes. Drag: across = sample rate, up = bits
  FACES.crush = (F) => {
    const H = 220, cv = canvas(W, H), g = cv.g, kn = knobs(F, ['bits', 'rate', 'jit'], ['drive', 'tone'], ['out', 'mix']); let ph = 0; F.root.append(cv, kn); cv.style.cursor = 'crosshair'; cv.style.touchAction = 'none'; cv.title = L2('Drag: left and right = sample rate, up and down = bits', 'Trascina: orizzontale = campionamento, verticale = bit');
    cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); const a = F.io('rate'), b = F.io('bits'); let mv = false; const to = (q) => { const r = cv.getBoundingClientRect(); a.put(UI.from01(F.p('rate'), (q.clientX - r.left) / W), mv ? 'move' : 'start'); b.put(UI.from01(F.p('bits'), 1 - (q.clientY - r.top) / H), 'move'); mv = true; }; to(e); cv.onpointermove = to; cv.onpointerup = () => { cv.onpointermove = null; a.put(a.get(), 'end'); b.put(b.get(), 'end'); }; };
    return (m) => {
      kn.paint(); const T = theme(), C = COLOR.crush, bits = F.get('bits'), r01 = UI.to01(F.p('rate'), F.get('rate')), jit = F.get('jit'), st = Math.pow(2, Math.max(1, Math.min(7, 1 + (bits - 1) * 0.42)) - 1), cells = Math.round(6 + Math.pow(r01, 1.6) * 154), cw = W / cells, amp = H * 0.42, wv = (x) => Math.sin(x / W * 9.4 - ph) * 0.68 + Math.sin(x / W * 23 - ph * 1.7) * 0.24; ph += 0.006 + (m ? Math.min(0.05, m.i * 0.06) : 0);
      g.clearRect(0, 0, W, H); if (st <= 24) for (let i = -st; i <= st; i++) hair(g, 0, H / 2 - i / st * amp, W, H / 2 - i / st * amp); const src = []; for (let x = 0; x <= W; x += 3) src.push([x, H / 2 - wv(x) * amp]); g.fillStyle = C; const top = []; for (let i = 0; i < cells; i++) { const j = jit ? (Math.sin(i * 127.1) * 0.5) * jit * cw : 0, x = i * cw, v = Math.round(wv(x + j) * st) / st, y = H / 2 - v * amp; g.globalAlpha = 0.28; g.fillRect(x + 0.5, Math.min(y, H / 2), Math.max(1, cw - 1), Math.abs(y - H / 2)); g.globalAlpha = 1; g.fillRect(x + 0.5, y - 2, Math.max(1.5, cw - 1), 4); } g.globalAlpha = 0.55; line(g, src, T.text, 1.2); g.globalAlpha = 1; label(g, `${bits.toFixed(bits % 1 ? 1 : 0)} bit`, 10, 18, 'left', T.text); label(g, UI.text(F.p('rate'), F.get('rate')), W - 10, 18, 'right', T.text);
    };
  };
}

// Opens the windows and connects them to Pan: finds the effects in Pan's panel, changes their settings with undo, and shows levels.
const LIVE = [];      // the effects that are sounding now, newest last (weak, so Pan can drop them)
function live(entry) { LIVE.push(new WeakRef(entry)); if (LIVE.length > 200) LIVE.splice(0, LIVE.length, ...LIVE.filter(r => r.deref())); }
const liveOf = (item) => { for (let i = LIVE.length - 1; i >= 0; i--) { const e = LIVE[i].deref(); if (e && (e.last === item || (item.uid && e.last?.uid === item.uid))) return e; } return null; };

async function windows(pan) {
  let proj, mix, eng; try { [proj, mix, eng] = await Promise.all([import('/static/js/project.js'), import('/static/js/mixer.js'), import('/static/js/audio/shared.js')]); } catch { return; }      // another version of Pan: the effects keep their sliders
  if (![proj.checkpoint, proj.markDirty, mix.mixerSel].every(f => typeof f === 'function')) return;
  const pre = pan.plugin.id + ':', mine = (it) => it?.type?.startsWith(pre) && FACES[it.type.slice(pre.length)], defOf = (t) => EFFECTS.find(d => d.type === t.replace(pre, '')), doc = () => proj.P.doc, uidOf = (it) => it.uid ||= 'fx' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const plist = Object.fromEntries(EFFECTS.map(d => [d.type, d.params.map(p => [p[0], tr(p[1]), p[2], p[3], p[4], p[5], p[6], tr(p[7]), p[8], p[9]?.map(tr)])]));
  const chains = () => { const d = doc(), m = d?.mixer; return m ? [...m.tracks.map(t => [t.fx, t.name]), ...(m.buses || []).map(b => [b.fx, b.name]), [m.master.fx, 'Master'], [d.qfx?.chain, 'Quick FX']].filter(c => c[0]) : []; };
  const target = () => { const d = doc(), ws = document.body.dataset.ws; if (!d) return null; if (ws === 'qfx') return d.qfx?.chain; if (ws !== 'mix') return null; const s = mix.mixerSel(), m = d.mixer; return s.master ? m.master.fx : s.bus ? m.buses?.find(b => b.id === s.bus)?.fx : (m.tracks.find(t => t.id === s.track) || m.tracks[0])?.fx; };
  const cardOf = (it) => { const i = target()?.indexOf(it) ?? -1; return i < 0 ? null : document.querySelector(`#fxPanel .fxcard[data-i="${i}"]`); };
  const refresh = () => { eng.engine.update(); mix.render?.(); if (document.body.dataset.ws === 'mix') mix.renderInspector?.(); };
  /** One setting changes. Quick FX has to hear about it through its own slider; everywhere else the project is changed directly, exactly. */
  function put(it, p, v, phase) {
    if (phase === 'start') proj.checkpoint(); it.p[p[0]] = v; const inp = cardOf(it)?.querySelector(`[data-k="${p[0]}"]`);
    if (inp) { inp.value = p[8] === 'log' ? Math.round(1000 * UI.to01(p, v)) : v; const em = inp.parentElement.querySelector('em'); if (em && p[8] !== 'sel') em.textContent = UI.text(p, v); }
    if (document.body.dataset.ws === 'qfx' && phase === 'end' && inp) { inp.dispatchEvent(new Event('input')); it.p[p[0]] = v; inp.dispatchEvent(new Event('change')); } else eng.engine.update();
    if (phase === 'end') proj.markDirty();
  }
  function toggle(it) { const c = cardOf(it)?.querySelector('[data-a=on]'); if (c) { c.checked = it.on === false; c.dispatchEvent(new Event('change')); } else { proj.checkpoint(); it.on = it.on === false; proj.markDirty(); eng.engine.update(); } }

  function show(start) {
    let uid = uidOf(start), face = null, built = ''; const W = UI.win('pan-studio', 'Pan Studio'), strip = UI.el('div', 'psw-chain'), root = UI.el('div', 'psf'), byp = UI.toggle(true, L2('Switch the effect on or off', 'Accendi o spegni l’effetto')), res = UI.el('button', 'ghost', L2('Reset', 'Ripristina')); W.body.append(strip, root); W.tools.append(res, byp);
    const find = (u) => { for (const [c, n] of chains()) { const it = c.find(x => x.uid === u); if (it) return [it, c, n]; } return null; }; let loc = null;
    const now = () => { let f = find(uid); if (!f && loc) { const c = chains()[loc[0]], it = c?.[0][loc[1]]; if (it?.type === loc[2] && !it.uid) { it.uid = uid; f = [it, ...c]; } } if (f) loc = [chains().findIndex(c => c[0] === f[1]), f[1].indexOf(f[0]), f[0].type]; return f; };      // undo can bring back a copy from before the effect had its number: find it by its place
    const handle = (u) => { const cur = () => find(u)?.[0], type = cur().type.slice(pre.length), P = Object.fromEntries(plist[type].map(p => [p[0], p])), get = (k) => { const v = cur()?.p?.[k]; return Number.isFinite(v) ? v : P[k][5]; }; return { type, item: cur, uid: () => uid, p: (k) => P[k], get, io: (k) => ({ get: () => get(k), put: (v, ph) => { const it = cur(); if (it) put(it, P[k], v, ph); } }), toggle: () => { const it = cur(); if (it) toggle(it); } }; };
    const F = { root, siblings: (types) => (now()?.[1] || []).filter(it => types.includes(it.type.replace(pre, ''))).map(it => (uidOf(it), it)), of: (it) => handle(uidOf(it)), focus: (it) => { if (it.uid !== uid) { uid = it.uid; head(); } }, bpm: () => doc()?.mixer?.bpm || 120,
      add(t) { const [, c] = now(); proj.checkpoint(); const it = pan.fxItem(pre + t), amp = c.findIndex(x => x.type === pre + 'amp' || x.type === 'amp'); if (t === 'pedal' && amp >= 0) c.splice(amp, 0, it); else { const at = c.findLastIndex(x => ['pedal', 'mod'].includes(x.type.replace(pre, ''))); c.splice(at + 1, 0, it); } uid = uidOf(it); proj.markDirty(); refresh(); build(); } };
    let watched = null, meter = null, stamp = 0, an = null; const watch = (e) => { if (watched === e) return; watched?.stop?.(); watched = e; meter = null; an = null; if (!e) return; if (e.type === 'eq' || e.type === 'excite') { an = e.input.context.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.6; e.output.connect(an); const a = an; e.stop = () => { try { e.output.disconnect(a); } catch { } }; } else e.node?.then?.((n) => { if (!n || watched !== e) return; n.port.onmessage = (m) => { meter = m.data; stamp = performance.now(); }; n.port.postMessage(true); e.stop = () => n.port.postMessage(false); }); };
    const head = () => { const f = now(); if (!f) return; const [it, c, name] = f; W.title.textContent = tr(defOf(it.type).label); W.sub.textContent = name; W.el.style.setProperty('--c', FACES.color(it.type.slice(pre.length), it.p)); strip.innerHTML = ''; c.forEach((x, i) => { if (i) strip.append(UI.el('i', '', '›')); const own = mine(x), b = UI.el('button', (x === it ? 'cur ' : '') + (x.on === false ? 'off' : ''), own ? tr(defOf(x.type).label) : tr(eng && window.panStudioLabel?.(x.type)) || x.type); const u = own && uidOf(x); if (own) b.onclick = () => { uid = u; loc = null; build(); }; else { b.disabled = true; b.title = L2('One of Pan’s own effects: its sliders are in the Inspector', 'Un effetto di Pan: i suoi cursori sono nell’Inspector'); } strip.append(b); }); };
    const build = () => { const f = now(); if (!f) return W.close(); const type = f[0].type.slice(pre.length), group = type === 'mod' ? 'pedal' : type; if (built !== group || type !== 'pedal') { root.removeAttribute('style'); root.className = 'psf'; root.innerHTML = ''; } built = group; Object.assign(F, handle(uid)); F.root = root; face = FACES[type](F); head(); W.keep(); };
    byp.onclick = () => { const f = now(); if (f) { toggle(f[0]); } }; res.onclick = () => { const f = now(); if (!f) return; proj.checkpoint(); f[0].p = Object.fromEntries(plist[f[0].type.slice(pre.length)].map(p => [p[0], p[5]])); proj.markDirty(); refresh(); build(); };
    build(); W.centre(); let tickN = 0, sig = ''; W.onclose = () => watch(null);
    W.frame = () => { if (tickN++ % 8 === 0) { const f = now(); if (!f) return W.close(); const s = f[1].map(x => x.uid + x.type + (x.on !== false)).join() + uid; if (s !== sig) { sig = s; head(); if (!['pedal', 'mod'].includes(F.type) || f[0].type.slice(pre.length) !== F.type) { if (f[0].type.slice(pre.length) !== F.type) build(); } } const on = f[0].on !== false; byp.set(on); root.classList.toggle('bypassed', !on && !['pedal', 'mod'].includes(F.type)); watch(liveOf(f[0])); } face(meter && performance.now() - stamp < 250 ? meter : null, an); };
  }

  // ---- in Pan's panel: a coloured plate on every Pan Studio effect opens its window
  const plate = (it) => { const t = it.type.slice(pre.length), P = plist[t][0]; return UI.plate(tr(defOf(it.type).label), P[8] === 'sel' ? P[9][it.p[P[0]] | 0] : '', FACES.color(t, it.p), L2('Open its window', 'Apri la sua finestra'), () => show(it)); };
  let known = null, count = 0;
  const decorate = () => {
    const c = target(), el = document.querySelector('#fxPanel'); if (!c || !el) return; const cards = [...el.querySelectorAll('.fxcard')];
    if (cards.length) cards.forEach(k => { const it = c[+k.dataset.i]; if (!mine(it) || k.querySelector('.ps-mini')) return; k.classList.add('fold'); k.querySelector('.fxhead').after(plate(it)); k.querySelector('.fxhead').title = L2('Double-click to show the plain sliders', 'Doppio clic per mostrare i cursori'); });
    else if (c.some(mine) && !el.querySelector('.ps-minis') && document.body.dataset.ws === 'mix') { const d = UI.el('div', 'ps-minis'), h = UI.el('div', 'sect', L2('Effect windows', 'Finestre degli effetti')); d.append(h, ...c.filter(mine).map(plate)); el.append(d); }
    if (known === c && c.length === count + 1 && mine(c.at(-1)) && !c.at(-1).uid) show(c.at(-1)); known = c; count = c.length;
  };
  const wait = () => { const el = document.querySelector('#fxPanel'); if (!el) return setTimeout(wait, 400); let q = false; new MutationObserver(() => { if (q) return; q = true; queueMicrotask(() => { q = false; decorate(); }); }).observe(el, { childList: true, subtree: true }); decorate(); }; wait();
  document.addEventListener('dblclick', (e) => { const s = e.target.closest?.('[data-slot]'); if (!s) return; setTimeout(() => { const it = target()?.[+s.dataset.slot]; if (mine(it)) show(it); }, 60); });
  import('/static/js/audio/fx.js').then(m => { window.panStudioLabel = (t) => m.FX[t]?.label; }).catch(() => { });
}

// Ready-made chains: pedalboards, amps, and mixing and mastering starting points. [name, icon, description, chain]. "@x" is a Pan Studio effect, the others are Pan's own.
const GATE = (thr = -58) => ['gate', { thr, rel: 0.12 }];
const LOOKS = {
  guitar: ['Pan Studio · Guitar', [
    ['Glass Clean Rig', 'guitar', ['sparkling clean, ensemble and spring', 'pulito brillante, ensemble e molla'], [['@comp', { style: 2, thr: -26, ratio: 3, gain: 4 }], ['@amp', { model: 0, gain: 0.3, treble: 1.5, cab: 2 }], ['@mod', { type: 0, rate: 0.6, depth: 0.35, mix: 0.3 }], ['@verb', { type: 3, size: 2, mix: 0.18 }]]],
    ['Chime Jangle', 'sun', ['ringing chords on the edge of breakup', 'accordi squillanti al limite della saturazione'], [['@comp', { style: 1, thr: -24, ratio: 4, gain: 3 }], ['@amp', { model: 1, gain: 0.4, treble: 2, cab: 1, mic: 0.2 }], ['@verb', { type: 0, size: 0.8, mix: 0.18 }]]],
    ['Blues Breakup', 'moon', ['touch-sensitive, warm drive', 'drive caldo e sensibile al tocco'], [['@pedal', { model: 0, drive: 0.35 }], ['@amp', { model: 1, gain: 0.55, mid: 2, treble: -1, cab: 2, mic: 0.45 }], ['@verb', { type: 3, size: 1.8, mix: 0.2 }]]],
    ['Classic Crunch', 'hand-metal', ['big rock rhythm', 'ritmica rock potente'], [GATE(-62), ['@pedal', { model: 0, drive: 0.25 }], ['@amp', { model: 2, gain: 0.5, bass: -1, mid: 1, presence: 0.5, master: 0.5, cab: 3, room: 0.3 }], ['@eq', { hp: 85, g1: -2.5, f1: 420, g2: 1.5, f2: 2800, lp: 14000 }]]],
    ['Singing Lead', 'flame', ['long sustain with tape echo', 'sustain lungo con eco a nastro'], [GATE(), ['@pedal', { model: 1, drive: 0.35, level: 2 }], ['@amp', { model: 3, gain: 0.55, mid: 2, cab: 3, mic: 0.35 }], ['@delay', { type: 0, sync: 5, fb: 0.35, mix: 0.24 }], ['@verb', { type: 2, size: 2.2, mix: 0.18 }]]],
    ['Tight Modern', 'skull', ['heavy, gated and precise', 'pesante, compatto e preciso'], [GATE(-48), ['@pedal', { model: 1, drive: 0.1, level: 5, tone: 0.6 }], ['@amp', { model: 4, gain: 0.5, bass: 1, presence: 0.5, cab: 3, mic: 0.25 }], ['@eq', { hp: 75, g1: -3, f1: 350, lp: 11000 }]]],
    ['Doom Fuzz', 'cloud-fog', ['a wall of dark fuzz', 'un muro di fuzz scuro'], [GATE(-50), ['@pedal', { model: 3, drive: 0.75, tone: 0.4 }], ['@amp', { model: 2, gain: 0.35, bass: 4, cab: 4, master: 0.6 }], ['@verb', { type: 1, size: 3, mix: 0.18 }]]],
    ['Octave Psych', 'sparkles', ['octave fuzz, vibe and echo', 'fuzz ottava, vibe ed eco'], [['@pedal', { model: 4, drive: 0.6 }], ['@mod', { type: 1, rate: 1.2, depth: 0.8, mix: 1 }], ['@amp', { model: 1, gain: 0.4, cab: 2 }], ['@delay', { type: 0, sync: 4, fb: 0.45, mix: 0.25 }]]],
    ['Wah Funk', 'tb-music', ['touch wah into a clean amp', 'wah al tocco in un ampli pulito'], [['@comp', { style: 1, thr: -28, ratio: 6, gain: 4 }], ['wah', { mode: 0, q: 6, mix: 0.85 }], ['@amp', { model: 0, gain: 0.35, mid: 2, cab: 1 }], ['@verb', { type: 0, size: 0.6, mix: 0.12 }]]],
    ['Ambient Swells', 'wind', ['ping-pong echoes in a huge hall', 'echi ping-pong in una sala enorme'], [['@amp', { model: 0, gain: 0.25, cab: 2, mic: 0.5 }], ['@mod', { type: 0, depth: 0.6, mix: 0.45 }], ['@delay', { type: 2, sync: 5, fb: 0.6, mix: 0.45 }], ['@verb', { type: 1, size: 7, mod: 0.6, mix: 0.5 }]]]]],
  bass: ['Pan Studio · Bass', [
    ['Bass Tube Rig', 'volume-2', ['round and solid', 'rotondo e solido'], [['@comp', { style: 2, thr: -24, ratio: 4, gain: 4 }], ['@amp', { model: 5, gain: 0.42, treble: 3, cab: 5, mic: 0.1, room: 0.05 }]]],
    ['Bass Grit', 'flame', ['driven tubes that cut through', 'valvole spinte che emergono nel mix'], [['@comp', { style: 1, thr: -22, ratio: 5, gain: 3 }], ['@amp', { model: 5, gain: 0.65, mid: 3, treble: 2, cab: 5, mic: 0.2 }]]],
    ['Bass Studio DI', 'sliders-vertical', ['clean and controlled, no amp', 'pulito e controllato, senza ampli'], [['@comp', { style: 3, thr: -22, ratio: 4, att: 15, gain: 4 }], ['@sat', { type: 2, drive: 6 }], ['@eq', { hp: 32, lg: 2, g1: -2, f1: 300, g2: 2, f2: 1400 }]]]]],
  keys: ['Pan Studio · Keys', [
    ['Suitcase Tines', 'piano', ['warm electric piano with stereo movement', 'piano elettrico caldo con movimento stereo'], [['@sat', { type: 1, drive: 8 }], ['@mod', { type: 2, rate: 4.5, depth: 0.4, width: 1, mix: 0.7 }], ['@verb', { type: 2, size: 1.6, mix: 0.15 }]]],
    ['Rotary Organ', 'church', ['spinning speaker, slow', 'cassa rotante, lenta'], [['@sat', { type: 1, drive: 10 }], ['@mod', { type: 3, rate: 0.8, depth: 0.8, mix: 1 }], ['@verb', { type: 0, size: 1.2, mix: 0.15 }]]],
    ['Concert Hall', 'music', ['a natural large hall', 'una grande sala naturale'], [['@eq', { hp: 45, g1: -2, f1: 260, g2: 2.5, f2: 3500, q2: 0.6, hg: 4, hf: 7500 }], ['@verb', { type: 1, size: 2.4, pre: 25, damp: 7500, lo: 220, mix: 0.16 }]]]]],
  mix: ['Pan Studio · Mixing', [
    ['Studio Vocal', 'mic-vocal', ['clear, close and even', 'chiara, vicina e uniforme'], [['@eq', { hp: 90, g1: -2.5, f1: 320, g2: 2, f2: 3600, hg: 2.5, hf: 10000 }], ['@comp', { style: 1, thr: -24, ratio: 4, att: 4, rel: 90, gain: 3 }], ['@comp', { style: 2, thr: -24, ratio: 2.5, gain: 2 }], ['@verb', { type: 2, size: 1.6, pre: 40, lo: 250, mix: 0.12 }]]],
    ['Vocal Slap', 'cassette-tape', ['vintage tape slapback', 'slapback vintage a nastro'], [['@eq', { hp: 110 }], ['@sat', { type: 0, drive: 9 }], ['@comp', { style: 2, thr: -26, ratio: 4, gain: 4 }], ['@delay', { type: 0, sync: 0, time: 0.115, fb: 0.08, mix: 0.28 }]]],
    ['Drum Bus Punch', 'drum', ['glue and snap for drums', 'collante e attacco per la batteria'], [['@comp', { style: 3, thr: -18, ratio: 4, att: 25, rel: 120, hp: 90, gain: 3 }], ['@sat', { type: 3, drive: 5 }], ['@eq', { lg: 1, lf: 70, g1: -2.5, f1: 380, hg: 4, hf: 7000 }]]],
    ['Drum Smash', 'zap', ['parallel compression, very loud room', 'compressione parallela, stanza molto forte'], [['@comp', { style: 1, thr: -36, ratio: 12, att: 1, rel: 80, gain: 14, mix: 0.35 }], ['@verb', { type: 0, size: 0.7, mix: 0.12 }]]],
    ['Vocal Air', 'sparkles', ['expensive shine on top', 'brillantezza di lusso'], [['@excite', { freq: 4200, amt: 0.35, char: 0.65, air: 2 }]]],
    ['Drum Clipper', 'scissors', ['louder drums, punch intact', 'batteria più forte, attacco intatto'], [['@clip', { mode: 1, drive: 7, thr: -3, low: 60 }]]],
    ['Dusty Sampler', 'cassette-tape', ['12-bit, dark and crunchy', '12 bit, scuro e croccante'], [['@crush', { bits: 11, rate: 22000, drive: 5, tone: 9000 }], ['@sat', { type: 0, drive: 6 }]]],
    ['Console 8-bit', 'gamepad-2', ['handheld game grit', 'grana da console portatile'], [['@crush', { bits: 5, rate: 8200, jit: 0.05, drive: 6 }]]],
    ['Tape Warmth', 'cassette-tape', ['gentle tape colour for any track', 'leggero colore di nastro per ogni traccia'], [['@sat', { type: 0, drive: 7, low: 1.2, tone: 15000 }]]]]],
  master: ['Pan Studio · Mastering', [
    ['Clean Master', 'circle-gauge', ['light glue and a safe limiter', 'leggero collante e un limiter sicuro'], [['@comp', { style: 3, thr: -16, ratio: 2, att: 30, rel: 200, hp: 100, gain: 1 }], ['@limit', { drive: 3, ceil: -1 }]]],
    ['Warm Master', 'sun', ['tape, glue and limiter', 'nastro, collante e limiter'], [['@sat', { type: 0, drive: 3, low: 0.6 }], ['@eq', { hp: 28, g1: -1.5, f1: 300, g2: 1, f2: 4500, q2: 0.6, hg: 3.5, hf: 8000 }], ['@comp', { style: 3, thr: -18, ratio: 2, att: 30, hp: 100, gain: 1.5 }], ['@limit', { drive: 1, ceil: -1 }]]],
    ['Loud Master', 'megaphone', ['soft clipping into the limiter', 'clip morbido dentro il limiter'], [['@comp', { style: 3, thr: -18, ratio: 2.5, att: 20, hp: 120, gain: 2 }], ['@sat', { type: 3, drive: 3 }], ['@limit', { drive: 7, ceil: -1, rel: 80 }]]]]],
};

export function activate(pan) {
  const url = import.meta.url, id = pan.plugin.id;
  // the packs share a list of the notes to show in their windows and drop its oldest half past 80: in a busy song those were notes still to come, and the keys stayed dark. Drop only what has been played.
  const hits = globalThis.panStudioHits ||= []; let next = 80;
  hits.splice = () => { if (hits.length < next) return []; const keep = hits.filter(h => !h.seen && h.ctx.currentTime < h.t + 1); hits.length = 0; for (const h of keep) hits.push(h); next = Math.max(80, keep.length * 2); return []; };
  for (const d of EFFECTS) pan.addEffect({ type: d.type, label: tr(d.label), icon: d.icon, desc: tr(d.desc), params: d.params.map(p => [p[0], tr(p[1]), p[2], p[3], p[4], p[5], p[6], tr(p[7]), p[8], p[9]?.map(tr)]), build: (ctx, item) => buildEffect(pan, url, d, ctx, item) });
  // Pan's Simple view only has room for the first two, so the most widely useful ones lead
  const FIRST = ['Studio Vocal', 'Clean Master'], all = Object.values(LOOKS).flatMap(([group, list]) => list.map(l => [group, ...l])).sort((a, b) => FIRST.includes(b[1]) - FIRST.includes(a[1]));
  for (const [group, name, icon, desc, chain] of all) pan.addLook(name, icon, tr(desc), chain.map(([t, p]) => ({ type: t.replace('@', id + ':'), p })), group);
  windows(pan);
}
