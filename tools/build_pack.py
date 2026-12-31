#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Builds the Pan sample packs. Needs numpy, scipy, git and ffmpeg (libopus).
   python build_pack.py <sources folder> <output folder> [pack …]
Sources are cloned on demand from github.com/sfzinstruments and github.com/sgossner, only the files that are used."""
import base64, json, math, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from scipy.signal import fftconvolve, lfilter
from specs import PACKS
from specs2 import LV, PACKS2
PACKS.update(PACKS2); HOME = {'VSCO-2-CE': 'sgossner', 'VCSL': 'sgossner', 'jRhodes3d': 'sfzinstruments/jlearman.jRhodes3d', 'tonejs-instruments': 'nbrosowsky', 'sonic-pi': 'sonic-pi-net', 'MuseScore': 'musescore'}
SR = 48000; HERE = Path(__file__).resolve().parent
SRC, OUT = Path(sys.argv[1]), Path(sys.argv[2])
PC = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}
db = lambda x: 20 * math.log10(max(x, 1e-9))
sh = lambda *a, **k: subprocess.run(a, check=True, capture_output=True, **k).stdout

def midi(n):
    m = re.fullmatch(r'([a-gA-G])([#bs]?)(-?\d)', n); return PC[m[1].lower()] + {'#': 1, 's': 1, 'b': -1, '': 0}[m[2]] + 12 * (int(m[3]) + 1)
_ls = {}
def listing(repo):
    if repo not in _ls:
        d = SRC / repo
        if not d.exists(): sh('git', 'clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', 'https://github.com/' + (h if '/' in (h := HOME.get(repo, 'sfzinstruments')) else f'{h}/{repo}'), str(d))
        _ls[repo] = sh('git', '-c', 'core.quotepath=off', '-C', str(d), 'ls-tree', '-r', '--name-only', 'HEAD', text=True).splitlines()
    return _ls[repo]
def fetch(repo, files):
    need = [f for f in files if not (SRC / repo / f).exists() or not (SRC / repo / f).stat().st_size]
    if need: sh('git', '-C', str(SRC / repo), '--literal-pathspecs', 'checkout', 'HEAD', '--pathspec-from-file=-', input='\n'.join(json.dumps(f, ensure_ascii=False) if '"' in f else f for f in need).encode())
def load(p, ch=2):
    a = np.frombuffer(sh('ffmpeg', '-v', 'error', '-i', str(p), '-f', 'f32le', '-ac', str(ch), '-ar', str(SR), '-'), np.float32); return a.reshape(-1, ch).astype(np.float64)

def pitch(x, guess):
    """Fundamental in MIDI note numbers near guess, -1/0/+1/+2 octaves. Returns (octave shift votes, cents)."""
    m = x.mean(1); a = min(int(.25 * SR), len(m) // 4); s = m[a:a + int(.7 * SR)]
    if len(s) < 4096: return None
    s = s * np.hanning(len(s)); n = 1 << 18; ac = np.fft.irfft(np.abs(np.fft.rfft(s, n)) ** 2)
    w = np.fft.irfft(np.abs(np.fft.rfft(np.hanning(len(s)), n)) ** 2); best = []
    for o in (-1, 0, 1, 2):
        per = SR / (440 * 2 ** ((guess + 12 * o - 69) / 12)); lo, hi = int(per * .955), int(per * 1.047) + 2
        if hi >= len(s) // 2: best.append((0, 0)); continue
        r = ac[lo:hi] / w[lo:hi] / ac[0] * w[0]; i = int(r.argmax()); q = lo + i
        a0, a1, a2 = ac[q - 1] / w[q - 1], ac[q] / w[q], ac[q + 1] / w[q + 1]; den = a0 - 2 * a1 + a2; q += max(-1, min(1, .5 * (a0 - a2) / den)) if den else 0
        best.append((float(r.max()), 1200 * math.log2(per / q)))
    top = max(b[0] for b in best); k = max(i for i, b in enumerate(best) if b[0] > top * .93)      # the highest octave that explains the sound is the fundamental
    return k - 1, best

def bar(x, k):
    """Tuning in cents of a struck metal bar, whose overtones are not in tune: only the strongest tone counts."""
    s = x[int(.05 * SR):int(1.05 * SR)].mean(1); X = np.abs(np.fft.rfft(s * np.hanning(len(s)), 1 << 20)); f = np.fft.rfftfreq(1 << 20, 1 / SR); c = 1200 * np.log2(np.maximum(f, 1) / (440 * 2 ** ((k - 69) / 12))); m = np.abs(c) < 60; return float(c[m][X[m].argmax()])

PEAKED = {'vibeshard', 'violinpizz', 'contrabasspizz', 'xylophone', 'balafon', 'balafonhard', 'kalimba', 'kalimbakenya', 'mbira', 'mbiralow', 'nyunga', 'glass', 'gmbottle', 'gmcalliope', 'gmwhistle', 'windstac', 'oboestac', 'brassstac', 'hornstac', 'violinspic', 'tenorsaxstac'}      # short or bell-like notes: tuned by their strongest partial
def partial(x, k):
    """Cents between a note's strongest partial and the pitch it should have, or None when the fundamental is not the strongest."""
    s = x.mean(1)[int(.08 * SR):int(1.2 * SR)]; f = 440 * 2 ** ((k - 69) / 12); n = 1 << 19
    if len(s) < SR // 5 or k < 40: return None
    y = np.abs(np.fft.rfft(s * np.hanning(len(s)), n)); lo, hi = [int(f * 2 ** (c / 1200) * n / SR) for c in (-150, 150)]; i = lo + int(y[lo:hi].argmax())
    return None if y[i] < .5 * y.max() or i in (lo, hi - 1) else 1200 * math.log2(i * SR / n / f)
SLOPE = 8      # dB: the most an instrument may grow or fade from its lowest to its highest note
def loudness(x, sec=.35):
    e = np.convolve((x ** 2).mean(1), np.ones(n := int(.05 * SR)) / n, 'valid'); return db(math.sqrt(np.sort(e[:int(sec * SR)])[::-1][:int(.15 * SR)].mean())) if len(e) else -90
def onset(x):
    m = np.abs(x).max(1); i = int(np.argmax(m > m[:SR * 2].max() * 10 ** (-38 / 20))); return max(0, i - int(.0015 * SR))
def trim(x, sec):
    pk = np.abs(x).max(); e = np.sqrt(np.convolve((x ** 2).mean(1), np.ones(n := 2400) / n, 'same')); live = np.nonzero(e > pk * 10 ** (-62 / 20))[0]
    n = min(len(x), int(sec * SR), int(live[-1]) + 2400 if len(live) else len(x)); y = x[:n].copy(); f = max(int(n * .25), 480); y[-f:] *= (np.cos(np.linspace(0, np.pi, f)) * .5 + .5)[:, None]; return y
def loop(x, sec):
    """Finds the best matching loop and bakes a crossfade into its end. Returns (audio, start s, end s, match 0..1)."""
    e = np.sqrt(np.convolve((x ** 2).mean(1), np.ones(4800) / 4800, 'same')); body = np.nonzero(e > np.median(e[:len(e) * 2 // 3]) * .5)[0]
    end = min(int(body[-1]) - 4800, int(sec * SR)); xf = min(int(.18 * SR), end // 8); m = x.mean(1); best = (-9,)
    for a in np.linspace(max(int(.7 * SR), xf + 100), max(int(end * .45), int(.7 * SR) + 1), 9).astype(int):
        w = 4096; t = m[a - w:a + w]; lo = a + int((end - a) * .5); seg = m[lo - w:end]
        if len(seg) <= 2 * w: continue
        c = fftconvolve(seg, t[::-1], 'valid'); en = np.sqrt(np.maximum(np.convolve(seg ** 2, np.ones(2 * w), 'valid'), 1e-12) * (t ** 2).sum()); r = c / en; i = int(r.argmax())
        lv = abs(db(e[a]) - db(e[lo + i])); s = r[i] - .02 * lv
        if s > best[0]: best = (s, a, lo + i, r[i])
    if len(best) < 4: raise ValueError('too short to loop')
    _, a, b, r = best; y = x[:b + 960].copy(); t = np.linspace(0, 1, xf)[:, None]; r0 = max(0, min(1, r))
    g1, g2 = 1 - t, t; k = 1 / np.sqrt(g1 ** 2 + g2 ** 2 + 2 * r0 * g1 * g2)
    y[b - xf:b] = (x[b - xf:b] * g1 + x[a - xf:a] * g2) * k; y[b:b + 960] = y[a:a + 960]; return y, a / SR, b / SR, r

def encode(x, kbps):
    pk = np.abs(x).max(); g = 10 ** (-1.5 / 20) / pk; ch = x.shape[1]
    d = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', str(ch), '-i', '-', '-c:a', 'libopus', '-b:a', f'{kbps}k', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-f', 'ogg', '-'], input=(x * g).astype('<f4').tobytes(), check=True, capture_output=True).stdout
    return d, db(1 / g)

def soundfont(s, log):
    """Notes of one instrument of a soundfont, without its reverb and chorus."""
    import fluidsynth
    fetch('MuseScore', [s['sf']]); fs = fluidsynth.Synth(gain=.35, samplerate=float(SR))
    for k, v in (('synth.reverb.active', 0), ('synth.chorus.active', 0), ('synth.dynamic-sample-loading', 1)): fs.setting(k, v)
    f = fs.sfload(str(SRC / 'MuseScore' / s['sf'])); fs.program_select(0, f, s['bank'], s['prog']); Z = []
    for k in s['keys']:
        for l, v in enumerate(s['vels']):
            fs.noteon(0, k, v); x = np.frombuffer(np.asarray(fs.get_samples(int(s['hold'] * SR)), np.int16).tobytes(), np.int16).reshape(-1, 2) / 32768.; fs.all_sounds_off(0); fs.get_samples(SR // 2)
            if np.abs(x).max() > 1e-4: Z.append(dict(f=f"{s['prog']}:{k}:{v}", k=k, l=l, rr=1, x=x.astype(np.float64)))
    fs.delete(); return Z

def pitched(I, log):
    zones = []; lo_len, hi_len = I['len']; ch = I.get('ch', 2)
    for si, s in enumerate(I['sec']):
        if 'sf' in s:
            Z = soundfont(s, log); rx = re.compile('')
            for z in Z: z['x'] = z['x'][onset(z['x']):]; z['x'] = z['x'].mean(1, keepdims=True) if ch == 1 else z['x']; z['p'] = None
        else:
            rx = re.compile(s['rx']); hit = [(f, m) for f in listing(s['repo']) if (m := rx.search(f)) and m.groupdict().get('lay', s['lays'][0]) in s['lays']]
            if not hit: raise SystemExit(f"{I['id']}: nothing matches {s['rx']}")
            TIMP = {'1': 36, '2': 41, '3': 45, '4': 48, '5': 53}
            Z = [dict(f=f, k=s['root'] if 'root' in s else midi(m['note']) if 'note' in m.groupdict() else TIMP[m['drum']], l=s['lays'].index(m.groupdict().get('lay') or s['lays'][0]), rr=int(m.groupdict().get('rr') or 1)) for f, m in hit]
            if I.get('step'):      # thin out the roots at the edges of the keyboard
                ks = sorted({z['k'] for z in Z}); keep = {k for i, k in enumerate(ks) if 45 <= k <= 81 or i % 2 == 0}; Z = [z for z in Z if z['k'] in keep]
            if I.get('thin'): I['_roots'] = sorted({z['k'] for z in Z})[::I['thin']]; Z = [z for z in Z if z['k'] in I['_roots']]
            fetch(s['repo'], [z['f'] for z in Z])
            with ThreadPoolExecutor(3) as ex: X = list(ex.map(lambda z: load(SRC / s['repo'] / z['f'], ch), Z))
            for z, x in zip(Z, X): z['x'] = x[onset(x):]; z['p'] = pitch(z['x'], z['k'])
        if 'drum' in rx.groupindex:
            for d in sorted({z['k'] for z in Z}):       # timpani are named by drum: measure them
                g = [z for z in Z if z['k'] == d]; w = [z['x'][int(.15 * SR):][:SR].mean(1) for z in g if len(z['x']) > 1.2 * SR]; m = np.mean([np.abs(np.fft.rfft(v * np.hanning(SR), 1 << 18)) for v in w], 0)
                fr = np.fft.rfftfreq(1 << 18, 1 / SR); b = (fr > 65) & (fr < 230); f0 = fr[b][m[b].argmax()]; lo = (fr > f0 / 1.5 * .97) & (fr < f0 / 1.5 * 1.03); f0 = fr[lo][m[lo].argmax()] if f0 > 97 and m[lo].max() > m[b].max() * .2 else f0       # the note you hear is the lower partner of a 3:2 pair
                n = 69 + 12 * math.log2(f0 / 440); log(f'  timpani drum {d}: {f0:.1f} Hz = {n:.2f}')
                for z in g: z['k2'] = round(n); z['t'] = (n - round(n)) * 100
            for z in Z: z['k'] = z.pop('k2')
        else:
            votes = [z['p'][0] for z in Z if z['p'] and z['k'] < 90] if 'root' not in s and not I.get('notune') else []; o = I.get('oct', max(set(votes), key=votes.count) if votes else 0)
            c = [z['p'][1][o + 1] for z in Z if z['p']]; base = float(np.median([a[1] for a in c if a[0] > .5] or [0]))
            for z in Z:
                q = z['p'] and z['p'][1][o + 1]; z['t'] = q[1] if q and q[0] > .6 and abs(q[1]) < 45 and z['k'] + 12 * o < 96 else base; z['k'] += 12 * o; z['t'] = 0 if I.get('notune') else bar(z['x'], z['k']) if I.get('bar') else z['t']
            I['_o'] = o; I['_t'] = base
            log(f"  section {si}: {len(Z)} files, octave shift {o:+d} ({votes.count(o)}/{len(votes)} agree), written {min(z['k'] for z in Z)}-{max(z['k'] for z in Z)}, median tuning {base:+.0f} cents, spread {np.std([z['t'] for z in Z]):.0f}")
        if I['id'] in PEAKED:
            for z in Z:
                c = partial(z['x'], z['k'])
                if c is not None and abs(c) < (150 if I['id'] in ('mbira', 'kalimba') else 65): z['t'] = c
        # level: every layer is brought to the loudness of the top one, so velocity (not the recording) sets the volume, and 75% of uneven notes is evened out
        for z in Z: z['L'] = loudness(z['x'])
        fit = {l: np.polyfit([z['k'] for z in Z if z['l'] == l], [z['L'] for z in Z if z['l'] == l], 1 if len({z['k'] for z in Z if z['l'] == l}) > 3 else 0) for l in {z['l'] for z in Z}}
        top = max(fit); ks = [z['k'] for z in Z if z['l'] == top]; span = np.ptp(np.polyval(fit[top], ks)); keep = min(1, SLOPE / span) if span and 'root' not in s else 1; mid = np.polyval(fit[top], np.mean(ks))      # a horn's low notes are naturally far quieter than its high ones: keep some of that, not 25 dB
        for z in Z:
            fl = np.polyval(fit[z['l']], z['k']); z['g'] = mid + keep * (np.polyval(fit[top], z['k']) - mid) - fl + .75 * (fl - z['L']); z['s'] = si
        kmin, kmax = min(z['k'] for z in Z), max(z['k'] for z in Z); I.setdefault('secs', []).append([max(0, kmin - 5) if s.get('lo') is None else s['lo'], min(127, kmax + 7) if s.get('hi') is None else s['hi'], len(s['lays'])]); zones += Z
    if len(I['sec']) > 1:      # sections of an ensemble: same loudness
        m = [np.median([z['L'] + z['g'] for z in zones if z['s'] == i]) for i in range(len(I['sec']))]; t = np.mean(m)
        for z in zones: z['g'] += t - m[z['s']]
    bad = 0; out = []
    for z in zones:
        f = min(1, max(0, (z['k'] - 28) / 68)); sec = lo_len + (hi_len - lo_len) * f
        if I.get('loop'):
            try: z['x'], z['ls'], z['le'], r = loop(z['x'], sec); bad += r < .8; z['r'] = r
            except (ValueError, IndexError) as e: log(f"  no loop: {z['f']} ({e})"); z['x'] = trim(z['x'], sec)
        else: z['x'] = trim(z['x'], sec)
    if I.get('loop'): log(f"  loops: median match {np.median([z.get('r', 0) for z in zones]):.2f}, {bad} below 0.8")
    return zones

def shape(x, d, eq):
    """Close-microphone treatment for a produced kit: tone, a little more attack, gentle tape-like saturation."""
    for typ, f, q, g in eq.get(d, eq['*']):
        w = 2 * np.pi * f / SR; al = np.sin(w) / (2 * q); A = 10 ** (g / 40); c = np.cos(w)
        b, a = ([(1 + c) / 2, -1 - c, (1 + c) / 2], [1 + al, -2 * c, 1 - al]) if typ == 'hp' else ([1 + al * A, -2 * c, 1 - al * A], [1 + al / A, -2 * c, 1 - al / A]); x = lfilter(np.array(b) / a[0], np.array(a) / a[0], x, axis=0)
    e = np.abs(x).max(1); fast = lfilter([.02], [1, -.98], e); slow = lfilter([.0012], [1, -.9988], e); x = x * np.minimum(1.7, 1 + .7 * np.maximum(0, fast - slow) / (fast + 1e-6))[:, None]
    pk = np.abs(x).max(); return np.tanh(x / pk * 1.6) * pk / 1.6

def drums(I, log):
    zones = []; secs = []; repo0, tpl0, mic0 = I['mics']; from specs import J
    for si, pc in enumerate(I['pieces']):
        key, d, f, nl, nr, sec = pc[:6]; repo, tpl, mics = (repo0, tpl0, mic0) if len(pc) < 7 else (J, 'Samples/{m}/{d}/{m}_{f}.flac', dict(oh=1, snaremic=.3))
        mics = I.get('mixes', {}).get(d, mics) if len(pc) < 7 else mics; main = next(iter(mics)); rx = re.compile(re.escape(tpl.format(m=main, d=d, f=f)).replace(re.escape('.flac'), '').replace(re.escape('.wav'), '') + r'(_vl(?P<l>\d+))?(_rr(?P<r>\d+))?\.(wav|flac)$')
        hit = [(int(m['l'] or 1), int(m['r'] or 1), x) for x in listing(repo) if (m := rx.match(x))]
        if not hit: raise SystemExit(f'{I["id"]}: no files for {f}')
        L = sorted({h[0] for h in hit}); pick = [L[round(i)] for i in np.linspace(0 if len(L) <= nl else 1, len(L) - 1, min(nl, len(L)))]; Z = []
        use = [h for h in hit if h[0] in pick and h[1] <= nr]; fetch(repo, [h[2].replace(main, m) for h in use for m in mics])
        def one(h):
            parts = [load(SRC / repo / h[2].replace(main, m), 2) * g for m, g in mics.items()]; n = min(map(len, parts)); return sum(p[:n] for p in parts)
        with ThreadPoolExecutor(3) as ex: X = list(ex.map(one, use))
        for h, x in zip(use, X):
            if I.get('eq'): x = shape(x, d, I['eq'])
            x = trim(x[onset(x):], sec); Z.append(dict(f=h[2], k=key, l=pick.index(h[0]), rr=h[1], x=x, t=0, L=loudness(x, .12), s=si))
        top = np.median([z['L'] for z in Z if z['l'] == len(pick) - 1])
        for z in Z: med = np.median([y['L'] for y in Z if y['l'] == z['l']]); z['g'] = top - med + .6 * (med - z['L']); z['top'] = top
        zones += Z; secs.append([key, key, len(pick)])
    I['secs'] = secs
    if I['id'] == 'vintage':     # borrowed cymbals sit at a natural level against this kit's snare
        sn = next(z['top'] for z in zones if z['k'] == 38)
        for z in zones:
            if z['k'] in (49, 57, 51, 53): z['g'] += sn - {49: 3, 57: 4, 51: 13, 53: 9}[z['k']] - z['top']
    return zones

def hits(I, log):
    """Single sounds, one per key, brought to the same loudness (then moved by the spec's dB)."""
    zones = []; I['secs'] = []; order = lambda l: LV.index(l) if l in LV else int(l)
    for si, h in enumerate(I['hits']):
        key, en, it, repo, rx, sec, adj, nl = h[:8]; mix = h[8] if len(h) > 8 else None; rx = re.compile(rx); H = [(f, m.groupdict()) for f in listing(repo) if (m := rx.search(f))]
        if not H: raise SystemExit(f"{I['id']}: nothing matches {rx.pattern}")
        L = sorted({order(g.get('lay') or '1') for _, g in H}); pick = [L[round(i)] for i in np.linspace(0 if len(L) <= nl else 1, len(L) - 1, min(nl, len(L)))]; use = [(f, g) for f, g in H if order(g.get('lay') or '1') in pick]
        first = next(iter(mix)) if mix else ''; fetch(repo, [f.replace(first, m) for f, _ in use for m in mix] if mix else [f for f, _ in use]); Z = []
        for f, g in use:
            if mix: P_ = [load(SRC / repo / f.replace(first, m), 2) * v for m, v in mix.items()]; n = min(map(len, P_)); x = sum(p[:n] for p in P_)
            else: x = load(SRC / repo / f, 2)
            x = trim(x[onset(x):], sec); Z.append(dict(f=f, k=key, l=pick.index(order(g.get('lay') or '1')), rr=int(g.get('rr') or 1), x=x, t=0, L=loudness(x, .25), s=si))
        for z in Z: med = np.median([y['L'] for y in Z if y['l'] == z['l']]); z['g'] = -18 + adj - med + .6 * (med - z['L'])
        zones += Z; I['secs'].append([key, key, len(pick)])
    # a sound that is all attack must not decide the level of the others: gentle limit on how far one can stick out
    top = np.percentile([db(np.abs(z['x']).max()) + z['g'] for z in zones], 75)
    for z in zones: z['g'] -= max(0, db(np.abs(z['x']).max()) + z['g'] - top - 4)
    return zones

def build(pid):
    P = PACKS[pid]; blob = bytearray(); index = []; name = f'pan-studio-{pid}'; I = None; d = OUT / name; d.mkdir(parents=True, exist_ok=True); rep = []
    log = lambda s: (print(s, flush=True), rep.append(s))
    for I in P['inst']:
        done = OUT / 'cache' / f"{pid}-{I['id']}.json"       # finished instruments are kept, so a rebuild only redoes what changed (delete the file to redo one)
        if done.exists():
            c = json.loads(done.read_text('utf8')); n0 = len(blob); blob += base64.b64decode(c['b64'])
            for z in c['inst']['z']: z[6] += n0
            for z in c['inst'].get('rz', []): z[3] += n0
            for z in c['inst'].get('xz', []): z[5] += n0
            c['inst'].update({k: I[k] for k in ('name', 'it', 'icon', 'credit', 'dyn', 'rel', 'trim', 'atk', 'room', 'human', 'gate', 'bass', 'strings') if k in I}); index.append(c['inst']); log(I['id'] + ' (kept)'); continue
        log(I['id']); Z = (hits if I.get('hits') else drums if I.get('drums') else pitched)(I, log)
        peak = np.percentile([db(np.abs(z['x']).max()) + z['g'] for z in Z if z['l'] == max(y['l'] for y in Z if y['s'] == z['s'])], 80); a = -5 - peak
        with ThreadPoolExecutor(3) as ex: enc = list(ex.map(lambda z: encode(z['x'], I['kbps']), Z))
        zs = []; n0 = len(blob); secs = sum(len(z['x']) for z in Z) / SR
        for z, (b, g) in zip(Z, enc):
            zs.append([z['s'], z['k'], z['l'], z['rr'], round(z['g'] + a + g + I.get('adj', {}).get(z['k'], 0), 1), round(z['t']), len(blob), len(b), *([round(z['ls'], 5), round(z['le'], 5)] if 'ls' in z else [])]); blob += b
        index.append(dict(id=I['id'], name=I['name'], it=I['it'], icon=I['icon'], credit=I['credit'], drums=I.get('drums', 0), trim=I.get('trim', 0), fam=I.get('fam', ''), dyn=I['dyn'], rel=I['rel'], atk=I.get('atk', 0), secs=I['secs'], z=zs)); index[-1].update({k: I[k] for k in ('room', 'human', 'gate', 'grid', 'bass', 'strings') if k in I})
        if I.get('grid'): index[-1]['pads'] = [[h[0], h[1], h[2]] for h in I['hits']]
        log(f"  {len(zs)} zones, {secs:.0f} s, {(len(blob) - n0) / 1e6:.1f} MB")
        if I.get('rz'):      # the noise of letting a note go, at its natural level against the loudest notes
            q = I['rz']; rx = re.compile(q['rx']); H = [(f, m) for f in listing(q['repo']) if (m := rx.search(f)) and ('_roots' not in I or midi(m['note']) in I['_roots'])]; fetch(q['repo'], [f for f, _ in H]); tops = [z for z in Z if z['l'] == max(y['l'] for y in Z)]; base = float(np.median([z['g'] for z in tops])); rz = []
            for f, m in H:
                x = load(SRC / q['repo'] / f, I.get('ch', 2)); x = trim(x[onset(x):], q.get('len', .5)); b, g = encode(x, 48); rz.append([int(m['n']) + 20 if 'n' in m.groupdict() else midi(m['note']) + 12 * (I['_o'] if q.get('oct') == 'auto' else q.get('oct', I.get('_o', 0) if '_roots' in I else 0)), int(m.groupdict().get('rr') or 1), round(base + a + g + q.get('g', 0), 1), len(blob), len(b)]); blob += b
            index[-1]['rz'] = rz; log(f"  {len(rz)} release noises")
        if I.get('art'):      # other ways of playing the same strings: staccato, hammer-ons, ghost notes. Natural level against the loudest plucks
            tops = [z for z in Z if z['l'] == max(y['l'] for y in Z)]; base = float(np.median([z['g'] for z in tops])); xz = []
            for q in I['art']:
                rx = re.compile(q['rx']); H = [(f, m) for f in listing(q['repo']) if (m := rx.search(f)) and midi(m['note']) in I['_roots']]; fetch(q['repo'], [f for f, _ in H])
                for f, m in H:
                    x = load(SRC / q['repo'] / f, I.get('ch', 2)); x = trim(x[onset(x):], q['len']); b, g = encode(x, I['kbps']); xz.append([q['kind'], midi(m['note']) + 12 * I['_o'], int(m['rr']), round(base + a + g + q.get('g', 0), 1), round(I['_t']), len(blob), len(b)]); blob += b
            index[-1]['xz'] = xz; log(f"  {len(xz)} extra articulations")
        done.parent.mkdir(exist_ok=True); done.write_text(json.dumps(dict(b64=base64.b64encode(bytes(blob[n0:])).decode(), inst={**index[-1], 'z': [[*z[:6], z[6] - n0, *z[7:]] for z in zs], **({'rz': [[*z[:3], z[3] - n0, z[4]] for z in index[-1]['rz']]} if 'rz' in index[-1] else {}), **({'xz': [[*z[:5], z[5] - n0, z[6]] for z in index[-1]['xz']]} if 'xz' in index[-1] else {})})), 'utf8')
        for z in Z: z.pop('x')
    pj = json.loads((HERE / 'pack.plugin.json').read_text('utf8')); pj.update(version='1.0.0' if pid in PACKS2 else pj['version'], id=name, name=P['name'], description=P['desc'], repository='notomm/pan-studio')
    pj['license'] = 'GPL-3.0-or-later AND ' + ' AND '.join(P['licenses']); (d / 'plugin.json').write_text(json.dumps(pj, indent=2, ensure_ascii=False) + '\n', 'utf8')
    (OUT / f'{name}.data.json').write_text(json.dumps(dict(kind=P.get('kind', pid), color=P.get('color', ''), index=index, b64=base64.b64encode(bytes(blob)).decode())), 'utf8'); (OUT / f'{name}.report.txt').write_text('\n'.join(rep), 'utf8')
    log(f"{name}: {len(blob) / 1e6:.1f} MB of audio, {len(blob) * 4 / 3e6:.1f} MB as a plug-in")

if __name__ == '__main__':
    for p in sys.argv[3:] or PACKS: build(p)
