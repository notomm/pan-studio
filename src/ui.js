// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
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
