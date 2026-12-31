// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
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
