// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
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
