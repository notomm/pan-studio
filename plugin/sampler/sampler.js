// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The player inside every Pan sample pack. PACK (the list of samples) is written above this by tools/assemble.mjs, and the audio is at the end of the file.
const IT = () => /^it/i.test(window.kitchenI18n?.locale || document.documentElement.lang || '');
const tr = (x) => Array.isArray(x) ? x[IT() ? 1 : 0] : x;
const PARAMS = [ // key, label, min, max, step, unit, help, log
  ['level', ['Volume', 'Volume'], -30, 12, 0.5, 'dB', ['Volume of the instrument.', 'Volume dello strumento.']],
  ['dyn', ['Dynamics', 'Dinamica'], 0, 48, 1, 'dB', ['How much quieter soft notes are. 0 = every note equally loud.', 'Quanto sono più deboli le note piano. 0 = tutte le note uguali.']],
  ['curve', ['Touch', 'Tocco'], -1, 1, 0.05, '', ['Left: a light touch plays loud. Right: you need to play harder.', 'A sinistra: basta un tocco leggero per suonare forte. A destra: bisogna suonare con più forza.']],
  ['atk', ['Attack', 'Attacco'], 0, 1, 0.005, 's', ['Fades notes in.', 'Fa entrare le note gradualmente.']],
  ['rel', ['Release', 'Rilascio'], 0.02, 4, 0.01, 's', ['How long notes ring after you let go.', 'Quanto risuonano le note dopo il rilascio.'], 1],
  ['tone', ['Brightness', 'Brillantezza'], 500, 20000, 1, 'Hz', ['Lower = darker. 20 kHz = natural.', 'Più basso = più scuro. 20 kHz = naturale.'], 1],
  ['tune', ['Tuning', 'Intonazione'], -100, 100, 1, 'cent', ['Fine tuning, in hundredths of a semitone.', 'Intonazione fine, in centesimi di semitono.']],
  ['room', ['Room', 'Ambiente'], 0, 1, 0.01, '', ['The space the instrument is played in.', 'Lo spazio in cui suona lo strumento.']],
  ['human', ['Human', 'Umanità'], 0, 1, 0.01, '', ['How freely it is played: the timing leans and recovers, strength follows the phrase, long notes get vibrato or swell. Exports always repeat the same performance.', 'Quanto è libera l’esecuzione: il tempo respira, la forza segue la frase, le note lunghe hanno vibrato o crescendo. Le esportazioni ripetono sempre la stessa esecuzione.']],
  ['noise', ['Noises', 'Rumori'], 0, 1, 0.01, '', ['The sound of fingers, dampers and keys when a note ends.', 'Il suono di dita, smorzatori e tasti alla fine della nota.']],
  ['strum', ['Strum', 'Pennata'], 0, 1, 0.01, '', ['Spreads the notes of a chord like a pick across the strings.', 'Distribuisce le note di un accordo come un plettro sulle corde.']],
  ['mute', ['Palm mute', 'Palm mute'], 0, 1, 0.01, '', ['The side of the picking hand rests on the strings: short, dark and chunky.', 'Il lato della mano appoggiato sulle corde: suono corto, scuro e compatto.']],
  ['dbl', ['Double', 'Doppia'], 0, 1, 0.01, '', ['A second take on the other side: the wide sound of rock records.', 'Una seconda esecuzione dall’altro lato: il suono largo dei dischi rock.']]];
const KIND = PACK.kind, ROOMS = { keys: [1.3, 0.4], guitars: [0.55, 0.3], drums: [0.75, 0.5], orchestra: [2.3, 0.32] };
const ROOM0 = { grand: 0.14, wurli: 0.06, cp: 0.08, pianet: 0.06, harpsi: 0.2, organ: 0.45, organsoft: 0.45, archtop: 0.16, studio: 0.16, jazz: 0.2, vintage: 0.12 };
/** Ready-made settings that appear as their own instrument. */
const VARIANTS = { grand: [['felt', 'Felt Piano', 'Pianoforte con feltro', { tone: 2600, dyn: 24, noise: 1, room: 0.1 }]], electric: [['electric2x', 'Electric Guitar Double-Tracked', 'Chitarra elettrica raddoppiata', { dbl: 0.95, strum: 0.35 }]], archtop: [['strummed', 'Acoustic Strummed Wide', 'Acustica a pennate, larga', { dbl: 0.7, strum: 0.7, room: 0.2 }]], studio: [['bigroom', 'Studio Kit Big Room', 'Batteria da studio, grande stanza', { room: 0.5 }]], strings: [['film', 'Cinematic Strings', 'Archi cinematografici', { room: 0.65, atk: 0.14, rel: 0.7, tone: 9000 }]] };
const BASS = (I) => I.id === 'bass' || !!I.bass, TUNED = (I) => I.strings || (KIND !== 'guitars' || I.id === 'strumstick' ? null : I.id === 'bass' ? [23, 28, 33, 38, 43] : [40, 45, 50, 55, 59, 64]);      // the open strings, for instruments the player fingers
const defaultsOf = (I) => ({ level: 0, dyn: I.dyn, curve: 0, atk: I.atk, rel: I.rel, tone: 20000, tune: 0, room: I.room ?? ROOM0[I.id] ?? (KIND === 'orchestra' ? 0.32 : 0), human: I.human ?? 0.5, mute: 0, noise: 0.6, strum: 0, dbl: 0 });
const paramsOf = (I) => PARAMS.filter(p => !(I.drums && ['atk', 'tune', ...(I.gate ? [] : ['rel'])].includes(p[0])) && !(p[0] === 'noise' && !I.rz) && !(['strum', 'dbl', 'mute'].includes(p[0]) && !TUNED(I)));
const ALIAS = { 35: 36, 37: 38, 47: 45, 50: 48, 52: 49, 58: 49, 59: 51, 55: 49, 39: 38, 40: 38, 57: 49, 53: 51, 43: 41, 45: 48 }, CHOKE = { 42: 46, 44: 46, 46: 46 };
const LIFT = { 42: 7, 44: 6, 46: 6, 49: 5, 57: 5, 51: 8, 53: 7, 55: 5, 59: 6 };      // the studio kit's cymbals, forward like on a record
const url = import.meta.url, offline = (ctx) => typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;

// ---- the audio: read once, each sample is decoded the first time it is needed
let raw = null; const text = new TextDecoder('latin1');
const file = () => raw ||= fetch(url).then(r => { if (!r.ok) throw new Error('could not read the samples'); return r.arrayBuffer(); }).catch(e => { raw = null; throw e; });
let decoder = null; const used = new Map(); let bytes = 0;
function sample(I, z) {
  used.set(I.id, performance.now()); if (z.buf) return Promise.resolve(z.buf);
  return z.job ||= file().then(a => {
    const from = a.byteLength - 3 - PACK.b64 + Math.floor(z.o / 3) * 4, skip = z.o % 3, s = atob(text.decode(new Uint8Array(a, from, Math.ceil((skip + z.n) / 3) * 4))), u = new Uint8Array(z.n); for (let i = 0; i < z.n; i++) u[i] = s.charCodeAt(skip + i);
    decoder ||= new OfflineAudioContext(1, 1, 44100); return decoder.decodeAudioData(u.buffer);
  }).then(b => { z.buf = b; z.job = null; bytes += b.length * b.numberOfChannels * 4; tidy(I.id); return b; }, e => { z.job = null; throw e; });
}
/** One loading queue for all packs: what is about to sound goes first, the rest is fetched one by one with pauses, so loading never disturbs playing. */
const line = window.panStudioLine ||= { now: [], later: [], busy: 0, kick() { while (this.busy < (this.now.length ? 2 : 1) && (this.now.length || this.later.length)) { const soon = this.now.length > 0, job = soon ? this.now.shift() : this.later.shift(); this.busy++; const t = performance.now(); Promise.resolve().then(job).catch(() => { }).finally(() => setTimeout(() => { this.busy--; this.kick(); }, soon ? 0 : 20 + (performance.now() - t) * 1.5)); } } };
const soon = (I, z) => new Promise((ok, no) => { if (z.buf) return ok(z.buf); line.now.push(() => sample(I, z).then(ok, no)); line.kick(); });
const eventually = (I, list) => { if (I.queued) return; I.queued = true; line.later.push(...list.map(z => () => z.buf || sample(I, z))); line.kick(); };
function tidy(keep) {      // over 900 MB of decoded audio: forget the instruments that have not been played for a minute
  if (bytes < 9e8) return; for (const [id, t] of [...used].sort((a, b) => a[1] - b[1])) if (id !== keep && performance.now() - t > 6e4) { for (const z of [...INST[id].zones, ...INST[id].noises, ...INST[id].extra]) if (z.buf) { bytes -= z.buf.length * z.buf.numberOfChannels * 4; z.buf = null; } INST[id].queued = false; used.delete(id); if (bytes < 6e8) return; }
}
const INST = {};
for (const I of PACK.index) INST[I.id] = Object.assign(I, { zones: I.z.map(z => ({ s: z[0], k: z[1], l: z[2], rr: z[3], g: z[4], t: z[5], o: z[6], n: z[7], ls: z[8], le: z[9], buf: null, job: null })), noises: (I.rz || []).map(z => ({ k: z[0], rr: z[1], g: z[2], o: z[3], n: z[4], buf: null, job: null })), extra: (I.xz || []).map(z => ({ kind: z[0], k: z[1], rr: z[2], g: z[3], t: z[4], o: z[5], n: z[6], s: 0, l: 9, buf: null, job: null })) });

/** The samples that fit a note, best first: same section, nearest velocity layer, nearest recorded pitch. */
function candidates(I, p, v) {
  let s = -1; if (I.drums) { s = I.secs.findIndex(x => x[0] === p); if (s < 0 && !I.pads) s = I.secs.findIndex(x => x[0] === ALIAS[p]); if (s < 0) return []; }
  else { let d = 1e9; I.secs.forEach((x, i) => { const q = p < x[0] ? x[0] - p : p > x[1] ? p - x[1] : 0; if (q < d) { d = q; s = i; } }); }
  const n = I.secs[s][2], l = Math.min(n - 1, Math.floor(Math.pow(v, I.drums ? 0.85 : 0.6) * n)), memo = (I.memo ||= new Map()), id = s + '|' + p + '|' + l; if (memo.has(id)) return memo.get(id); const cost = (z) => (I.drums ? 0 : Math.abs(z.k - p)) + Math.abs(z.l - l) * 5; const best = I.zones.filter(z => z.s === s).sort((a, b) => cost(a) - cost(b)); memo.set(id, best); return best;
}
const gates = globalThis.panStudioGates ||= new WeakMap();
function hold(ctx, job) {      // Pan does not wait for plug-in samples when it exports, so the render is paused at its very start until they are ready
  let g = gates.get(ctx); if (!g) { gates.set(ctx, g = []); ctx.suspend(0).then(async () => { for (let i = 0; i < g.length; i++) try { await g[i](); } catch (e) { console.error(PACK.name, e); } ctx.resume(); }); }
  g.push(job);
}

const hash = (a, b, c) => { let h = Math.imul((a * 7919) ^ Math.round(b * 1000) ^ (c * 104729), 2654435761); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 2147483648 - 1; };      // -1..1, always the same for the same note
/** Slow, smooth randomness: a player drifts and recovers, a dice roll on every note does not sound human. */
const wave = (t, seed, period) => { const x = t / period, i = Math.floor(x), f = x - i, k = f * f * (3 - 2 * f); return hash(i, 0.5, seed) * (1 - k) + hash(i + 1, 0.5, seed) * k; };
let space = null;
function room() {      // the pack's room, calculated once: early reflections, then a tail that gets darker as it fades
  if (space) return space; const [sec, bright] = ROOMS[KIND] || ROOMS.keys, SR = 44100, n = Math.round(sec * 1.1 * SR), b = space = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: SR });
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let l = 0, l2 = 0, e = 0; const pre = Math.round((0.006 + sec * 0.006) * SR); for (let i = pre; i < n; i++) { const t = (i - pre) / SR, k = bright * Math.exp(-t / sec * 2.2) + 0.03; l += (hash(i, c, 5) - l) * k; l2 += (l - l2) * Math.min(1, k * 2.4); const v = (l2 - (l2 * 0)) * Math.exp(-6.9 * t / sec) * Math.min(1, t / 0.02) / Math.sqrt(k); d[i] = v; e += v * v; } for (let k = 0; k < 14; k++) { const at = pre + Math.floor(Math.pow((k + 1 + hash(k, c, 9) * 0.4) / 15, 1.4) * 0.05 * (0.5 + sec * 0.4) * SR); d[Math.max(1, at)] += Math.sqrt(e) * 0.22 * (hash(k, c, 11) > 0 ? 1 : -1) * (1 - k / 18); } let hp = 0; e = 0; for (let i = 0; i < n; i++) { hp += (d[i] - hp) * 0.018; d[i] -= hp; e += d[i] * d[i]; } const q = 1 / Math.sqrt(e); for (let i = 0; i < n; i++) d[i] *= q; }
  return b;
}
const hits = (globalThis.panStudioHits ||= []);      // the notes being played, for the windows

/** Pause an export at a time, shared by every pack. Pan's automation uses the same mechanism and only one pause fits in a spot, so a taken spot means the next one. */
function pauseAt(ctx, t, job) {
  const m = ctx.panStudioStops ||= new Map(), f = Math.max(1, Math.round(t * ctx.sampleRate / 128)); if (m.has(f)) return m.get(f).push(job); const jobs = [job]; m.set(f, jobs);
  const go = (k) => ctx.suspend((f + k) * 128 / ctx.sampleRate).then(() => { m.delete(f); for (const j of jobs) try { j(); } catch (e) { console.error(PACK.name, e); } ctx.resume(); }, (e) => { if (k < 6) return go(k + 1); m.delete(f); for (const j of jobs) j(); }); go(0);
}

function create(I, ctx, out, params) {
  const P = { ...defaultsOf(I), ...params }, bus = ctx.createGain(), off = offline(ctx), turn = new Map(), active = new Map(), live = new Set(); bus.gain.value = Math.pow(10, P.level / 20);
  if (P.tone < 19900) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = P.tone; f.Q.value = 0; bus.connect(f).connect(out); if (P.room > 0) f.connect(wet()); } else { bus.connect(out); if (P.room > 0) bus.connect(wet()); }
  function wet() { const c = ctx.createConvolver(), g = ctx.createGain(); c.normalize = false; c.buffer = room(); g.gain.value = P.room * P.room * 0.9 + P.room * 0.25; c.connect(g).connect(out); return c; }
  let lastT = -1, inChord = 0, hand = 5, stroke = 0, strokeT = -9, hat = 0, hatT = -9, last = null;
  const H = P.human, SEED = [...I.id].reduce((a, c) => a * 31 + c.charCodeAt(0) & 0xffff, 7), LOOPED = I.zones.some(z => z.le), OPEN = TUNED(I), strings = OPEN?.map(() => null);
  const other = (kind, p) => { let b = null, d = 99; const n = turn.get(kind) || 0; turn.set(kind, n + 1); const rr = 1 + n % Math.max(1, ...I.extra.filter(z => z.kind === kind).map(z => z.rr)); for (const z of I.extra) if (z.kind === kind) { const c = Math.abs(z.k - p) + (z.rr === rr ? 0 : 0.5); if (c < d) { d = c; b = z; } } return d < 5 ? b : null; };      // staccato, hammer-on or ghost-note recordings
  const touch = (v) => Math.pow(Math.max(0.004, Math.min(1, v)), Math.pow(2, P.curve));
  function choose(p, vel) {
    const v = touch(vel), c = candidates(I, p, v); if (!c.length) return null; let same = c.filter(z => z.k === c[0].k && z.l === c[0].l); if (I.drums && same.length < 2) same = same.concat(c.find(z => z.k === c[0].k && Math.abs(z.l - c[0].l) === 1) || []);      // only one recording: take turns with its neighbour, so fast rolls do not sound like a machine gun
    const key = c[0].s + '|' + c[0].k + '|' + c[0].l, n = turn.get(key) || 0; turn.set(key, n + 1);
    return { v, c, z: same[n % same.length] };
  }
  function one(p, vel, t, take, a = {}) {      // take: 0 = a single performance, 1 and -1 = the two sides of a double track
    vel = Math.max(0.01, Math.min(1, vel * (1 + hash(p, t, 1 + take) * 0.07 * H))); const cents = I.drums ? hash(p, t, 21) * 9 * H : hash(p, t, 3 + take) * 4 * H + take * 2.5;
    const pick = a.z ? { v: touch(vel), c: [a.z], z: a.z } : choose(p, vel); if (!pick) return { end: t, release: () => t, cut() { }, choke() { }, kill() { } };
    if (I.drums && !I.pads) for (const x of live) if (x.p === CHOKE[p] && x.t < t) x.choke(t);
    const g = ctx.createGain(), V = { p, t, end: t + 8, src: null, dead: false }; let rel = null, tail = g;
    if (P.mute > 0 && !I.drums) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.8; f.frequency.setValueAtTime(5200 - 3600 * P.mute, t); f.frequency.setTargetAtTime(1500 - 1000 * P.mute, t, 0.05); tail = tail.connect(f); }
    { const n = I.secs[pick.z.s][2]; if (!I.drums && !a.z && I.dyn) { const fc = 19000 * Math.pow(2, -([0, 2.4, 1.5, 0.8][n] ?? 0.4) * (1 - (pick.v >= 1 ? 1 : (Math.pow(pick.v, 0.6) * n) % 1))); if (fc < 17000) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0; f.frequency.value = Math.max(fc, 440 * Math.pow(2, (p - 69) / 12) * 3); tail = tail.connect(f); } } }      // between two recorded strengths, softer also means darker
    if (take) { const n = ctx.createStereoPanner(); n.pan.value = take * P.dbl; tail = tail.connect(n); } tail.connect(bus);
    const play = (z) => {
      if (V.dead || V.src) return; const at = Math.max(t, ctx.currentTime), s = V.src = ctx.createBufferSource(), rate = Math.pow(2, ((I.drums ? 0 : p - z.k) * 100 + cents + P.tune - (I.drums ? 0 : z.t)) / 1200), pk = Math.pow(10, (z.g + (I.trim || 0) + (I.id === 'studio' ? LIFT[p] || 0 : 0) - P.dyn * (1 - pick.v)) / 20) * (a.gain || 1), at0 = a.soft || 0, in0 = Math.max(I.drums ? 0 : 0.001, P.atk, at0), skip = Math.min(a.skip || 0, z.buf.duration * 0.3);
      s.buffer = z.buf; s.playbackRate.value = rate; if (z.le) { s.loop = true; s.loopStart = z.ls; s.loopEnd = z.le; }
      if (in0) { g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(pk, at + in0); } else g.gain.setValueAtTime(pk, at);
      if (P.mute > 0 && !I.drums) g.gain.setTargetAtTime(0, at + in0 + 0.01, 0.42 - 0.34 * P.mute);
      const len = Math.min(12, a.d || 0); let feed = s;
      if (a.pitch) { const q = Math.max(2, Math.ceil(Math.max(0.25, len) / 0.012)), c = new Float32Array(q); for (let i = 0; i < q; i++) c[i] = a.pitch(i * 0.012, take); try { s.detune.setValueCurveAtTime(c, at, q * 0.012); } catch { } }      // slides, bends and vibrato
      if (a.swell && len > 0.4) { const q = Math.ceil(len / 0.05) + 1, c = new Float32Array(q), x = ctx.createGain(); for (let i = 0; i < q; i++) c[i] = a.swell(i / (q - 1), at + i * 0.05); x.gain.value = c[0]; try { x.gain.setValueCurveAtTime(c, at, len); } catch { } feed = s.connect(x); }
      feed.connect(g); s.start(at, skip); if (!z.le) V.end = at + (z.buf.duration - skip) / rate; s.onended = () => { live.delete(V); tail.disconnect(); g.disconnect(); }; if (rel !== null) fade(Math.max(rel, at + in0), P.rel);
    };
    const fade = (at, r) => { g.gain.setTargetAtTime(0, at, r / 4); try { V.src.stop(at + r * 2); } catch { } V.end = Math.min(V.src.loop ? 1e9 : V.end, at + r * 2); };
    V.release = (at) => { if ((I.drums && !I.gate) || V.gone) return V.end; rel = at; if (I.noises.length && P.noise > 0 && take <= 0) V.noise = click(p, pick.v, at, at - t); if (V.src) fade(Math.max(at, t + 0.002 + P.atk), P.rel); return at + P.rel * 2; };
    V.cut = (at) => { V.gone = true; V.noise?.(); if (V.src) fade(Math.max(at, t + 0.003), 0.035); };
    V.choke = (at) => { if (V.src) fade(at, 0.09); };
    V.kill = () => { V.dead = true; const n = ctx.currentTime; if (V.src) { g.gain.cancelScheduledValues(n); g.gain.setTargetAtTime(0, n, 0.008); try { V.src.stop(n + 0.06); } catch { } } live.delete(V); };
    if (pick.z.buf) play(pick.z); else { const near = !off && pick.c.find(z => z.buf); if (near) play(near); else soon(I, pick.z).then(() => { if (off || ctx.currentTime < t + 0.6) play(pick.z); }).catch(e => console.error(PACK.name, e)); if (near) soon(I, pick.z).catch(() => { }); }
    live.add(V); if (live.size > 96) live.values().next().value.kill(); return V;
  }
  function click(p, v, at, held) {      // the noise of the note being let go, softer after a long or a quiet note
    let z = null, d = 99; const o = turn.get('n' + p) || 0; turn.set('n' + p, o + 1); for (const q of I.noises) { const c = Math.abs(q.k - p) + (q.rr === 1 + o % 2 ? 0 : 0.4); if (c < d) { d = c; z = q; } } if (!z || d > 6) return;
    let src = null; const go = () => { const s = src = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = z.buf; s.playbackRate.value = Math.pow(2, (p - z.k) / 12); g.gain.value = Math.pow(10, (z.g + (I.trim || 0)) / 20) * P.noise * ({ electric: 0.06, grand: 0.2 }[I.id] ?? 0.3) * Math.pow(10, -P.dyn * (1 - v) / 20) * (0.12 + 0.88 * Math.exp(-held / 1.2)); s.connect(g).connect(bus); s.start(Math.max(at, ctx.currentTime)); s.onended = () => g.disconnect(); };
    if (z.buf) go(); else if (!off) sample(I, z).catch(() => { });
    return () => { try { src?.stop(); } catch { } };
  }
  /** A note as a player would do it. Decides the timing, the strength, which string it falls on and how it is reached; `exact` is for notes played live on a keyboard. */
  function voice(p, vel, t, exact, d = 0) {
    const t0 = t, chord = Math.abs(t - lastT) < 0.002; if (chord) inChord++; else { inChord = 0; lastT = t; } const A = { d }; let strum = 0;
    if (I.drums && !I.pads && (p === 42 || p === 44 || p === 46 || p === 51)) { hat = t - hatT < 0.42 ? hat + 1 : 0; hatT = t; if (hat % 2) vel *= 1 - 0.2 * H; }       // the hand alternates
    vel *= 1 + H * (wave(t, SEED + 1, 2.9) * 0.13 + wave(t, SEED + 2, 0.8) * 0.06);
    if (!exact) t += Math.max(0, 0.008 + H * (wave(t, 401, 2.6) * 0.007 + wave(t, SEED, 1.6) * (I.drums ? 0.003 : 0.008) + hash(p, t, 7) * (I.drums ? 0.0025 : 0.004)) + (KIND === 'keys' ? inChord * 0.007 * H : KIND === 'orchestra' ? (0.5 + 0.5 * hash(p, t, 8)) * 0.02 * H : 0));      // everybody leans on the same slow drift, so the band stays together

    if (OPEN) {
      const dn = BASS(I) ? 20 : 22; let s = 0, best = 1e9; for (let i = 0; i < OPEN.length; i++) { const f = p - OPEN[i], x = strings[i]; if (f < 0 && i) break; if (f > dn) continue; const c = (f > 0 ? Math.abs(f - hand) : 1.5) + (x && t0 - x.t0 < 0.03 ? 100 : 0) - (x && !chord && x.end > t0 - 0.015 && Math.abs(p - x.p) < 8 ? 7 : 0); if (c < best) { best = c; s = i; } }
      const f = Math.max(0, p - OPEN[s]); if (f) hand += (f - hand) * 0.6; if (!chord) { stroke = t0 - strokeT < 0.36 ? stroke ^ 1 : 0; strokeT = t0; }
      strum = (stroke ? Math.max(0, OPEN.length - 2 - s) : s) * (P.strum * 0.02 + (chord || P.strum ? 0.003 * H : 0)); if (stroke) vel *= 1 - 0.09 * H; if (!exact) t += strum;
      A.s = s; A.f = f; const x = strings[s], over = x ? x.end - t0 : -9, gap = x ? p - x.p : 0, tied = x && !chord && !x.chord && gap && t0 - x.t0 > 0.05;
      const slide = tied && over > 0.012 && Math.abs(gap) > 2 && Math.abs(gap) < 13, ham = !slide && tied && (over > 0.012 || (over > -0.015 && vel < x.v - 0.06 && Math.abs(gap) < 4)); let from = 0, glide = 0;
      if (slide) { from = -gap * 100; glide = 0.03 + Math.min(0.09, Math.abs(gap) * 0.012); A.skip = 0.09; A.soft = 0.012; A.gain = 0.8; } else if (ham) { A.z = other('ho', p); if (!A.z) { A.skip = 0.07; A.soft = 0.008; A.gain = 0.72; } } else if (vel < 0.32 && BASS(I)) { A.z = other('gh', p); A.gain = 2; } else if (d && d < 0.18) A.z = other('st', p);
      if (x) x.V.cut(t);      // one string, one note
      const line = !chord && d > 0.42 && !A.z?.kind?.startsWith('s'), bend = line && !slide && !ham && I.id !== 'bass' && d > 0.8 && vel > 0.84 && hash(p, t0, 51) > 0.1 ? 95 : 0, snap = slide || ham ? 0 : vel * vel * vel * (BASS(I) ? 17 : 11), dep = line && KIND === 'guitars' ? (BASS(I) ? 4 : 9 + 11 * vel) * H * 1.4 : 0, rate = 5.1 + 0.5 * hash(p, t0, 52);
      if (snap > 1 || from || dep || bend) A.pitch = (u, take) => (from && u < glide ? from * (1 - Math.pow(u / glide, 1.4)) : 0) - (bend && u < 0.13 ? bend * (0.5 + 0.5 * Math.cos(Math.PI * u / 0.13)) : 0) + snap * Math.exp(-u / 0.045) + (dep && u > 0.3 ? dep * Math.min(1, (u - 0.3) / 0.5) * Math.sin(6.283 * rate * (1 + take * 0.04) * (u - 0.3)) : 0);
      const V = takes(p, vel, t, A); strings[s] = { p, t0, v: vel, end: d ? t0 + d : 1e9, V, chord: chord }; if (chord) for (const y of strings) if (y && t0 - y.t0 < 0.002) y.chord = true; const rel = V.release; V.release = (at) => { const y = strings[s]; if (y?.V === V) y.end = Math.min(y.end, Math.max(t0 + (d || 0), at - (t - t0))); return rel(at); }; return V;
    }
    if (LOOPED && I.dyn) {      // bowed and blown notes: they grow and relax, and a line is played in one breath
      const peak = 0.45 + 0.2 * hash(p, t0, 61), deep = 0.34 * H; if (d > 0.4) A.swell = (u, at) => 1 - deep * (u < peak ? Math.pow(1 - u / peak, 1.5) : 0.6 * Math.pow((u - peak) / (1 - peak), 2)) + 0.05 * H * wave(at, SEED + p, 0.5);
      if (last && !chord && last.p !== p && Math.abs(last.end - t0) < 0.05 && Math.abs(last.p - p) < 10) { A.skip = 0.09; A.soft = 0.05; } A.pitch = (u) => (wave(t0 + u, SEED + p, 0.7) * 5 - 14 * Math.exp(-u / 0.06) * (A.skip ? 0 : 0.5)) * H; last = { p, end: t0 + d };
    }
    return takes(p, vel, t, A);
  }
  function takes(p, vel, t, A) {
    if (!off) { hits.push({ id: I.id, p, v: vel, t, ctx, d: A.d, s: A.s, f: A.f }); if (hits.length > 80) hits.splice(0, 40); }
    if (!P.dbl) return one(p, vel, t, 0, A); const B = { ...A, z: A.z && other(A.z.kind, p) }, a = one(p, vel, t, -1, A), b = one(p, vel * (0.95 + 0.06 * wave(t, SEED + 9, 1.9)), t + 0.016 + 0.011 * wave(t, SEED + 8, 1.1) + 0.003 * hash(p, t, 33), 1, B);
    return { p, t, get end() { return Math.max(a.end, b.end); }, release: (at) => Math.max(a.release(at), b.release(at + 0.014)), cut(at) { a.cut?.(at); b.cut?.(at + 0.012); }, choke() { a.choke(); b.choke(); }, kill() { a.kill(); b.kill(); } };
  }
  if (off) {      // exporting: collect the notes, load exactly the samples they need, then schedule everything
    const notes = []; hold(ctx, async () => {
      notes.sort((a, b) => a[2] - b[2]); const need = new Set(), look = (v) => { for (const [p, w] of notes) { const c = candidates(I, p, touch(Math.max(0.01, Math.min(1, w * v)))); if (c.length) for (const z of c) { if (z.k !== c[0].k || Math.abs(z.l - c[0].l) > (I.drums ? 1 : 0)) continue; need.add(z); } } }; for (const f of [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2]) if (Math.abs(1 - f) <= 0.05 + 0.4 * H + (P.dbl ? 0.08 : 0)) look(f); for (const z of I.extra) need.add(z);
      if (P.noise > 0) for (const [p] of notes) for (const z of I.noises) if (Math.abs(z.k - p) <= 6) need.add(z);
      await Promise.all([...need].map(z => sample(I, z))); const play = ([p, v, t, d]) => { const x = voice(p, v, t, false, d); if (!I.drums) live.clear(); else if (live.size > 24) live.delete(live.values().next().value); x.release(Math.max(t + d, x.t + 0.03)); }, parts = new Map();
      for (const n of notes) { const k = Math.floor(n[2]); parts.has(k) ? parts.get(k).push(n) : parts.set(k, [n]); }       // one second at a time: thousands of waiting notes would slow the whole export down
      for (const [k, list] of parts) if (k < 1) list.forEach(play); else pauseAt(ctx, k - 0.06, () => list.forEach(play));
    });
    return { noteOn: (p, v = 0.8, t = 0) => notes.push([p, v, t, 2]), noteOff() { }, note: (p, v, t, d) => { notes.push([p, v, t, d]); return t + d + P.rel * 2; }, allOff() { } };
  }
  eventually(I, [...[...I.zones].sort((a, b) => Math.abs(a.l - 1.5) - Math.abs(b.l - 1.5) || a.rr - b.rr), ...I.extra, ...I.noises]);
  const later = new Set();
  return {
    noteOn(p, v = 0.8, t = ctx.currentTime) { active.get(p)?.release(t); const x = voice(p, v, t, true); active.set(p, x); return x; },
    noteOff(p, t = ctx.currentTime) { active.get(p)?.release(t); active.delete(p); },
    note(p, v, t, d) {
      const go = () => { const x = voice(p, v, t, false, d); return x.release(Math.max(t + d, x.t + 0.03)); }, wait = t - ctx.currentTime; if (wait < 2.4) return go();
      const c = candidates(I, p, touch(v)); if (c.length && !c[0].buf) soon(I, c[0]).catch(() => { });
      const id = setTimeout(() => { later.delete(id); go(); }, (wait - 1.8) * 1000); later.add(id); return t + d + P.rel * 2;       // far away: made shortly before it sounds
    },
    allOff() { for (const id of later) clearTimeout(id); later.clear(); active.clear(); for (const x of [...live]) x.kill(); },
  };
}

