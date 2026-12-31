<div align="center">

<img src="docs/img/icon.png" width="104" alt="Pan">

# Pan Studio

**Studio effects, amps and sampled instruments, inside Pan.**<br>
12 effects, 6 amps, 28 ready-made looks, and 14 packs of recorded instruments.

[![License: GPL v3](https://img.shields.io/badge/license-GPL--3.0--or--later-5cbf60?style=flat-square)](LICENSE)
![Version](https://img.shields.io/badge/version-1.3.1-5cbf60?style=flat-square)
![For Pan](https://img.shields.io/badge/for-Pan%201.0.0--beta.2%20or%20newer-555?style=flat-square)
![Languages](https://img.shields.io/badge/languages-English%20·%20Italiano-555?style=flat-square)

<a href="https://github.com/notomm/kitchen-suite"><img src="https://img.shields.io/badge/Get-Kitchen%20Suite-333?style=for-the-badge" alt="Get Kitchen Suite"></a>

<br>

<img src="docs/img/preview.webp" alt="Pan Studio: its instruments in the Mixer, and its pedals">

</div>

## Video

https://github.com/user-attachments/assets/54a2146f-4570-4468-93f3-3ad7980a2043


<br>

> [!NOTE]
> An official plug-in for **Pan**, part of [Kitchen Suite](https://github.com/notomm/kitchen-suite): free, open tools for making
> games. The suite is in open beta, so expect rough edges and please [tell us what breaks](https://github.com/notomm/pan-studio/issues).

## What it adds

Install only what you want: each plug-in works without the others, and everything works offline.

| Plug-in | What it adds |
|---|---|
| **Pan Studio** | 12 effects, 6 amps with cabinets, 28 ready-made looks (rigs, vocal, drums, mastering) |
| [**Studio Keys**](plugin/packs/pan-studio-keys) | Concert grand, felt piano, 3 electric pianos, harpsichord, 2 pipe organ stops |
| [**Studio Guitars**](plugin/packs/pan-studio-guitars) | Electric guitar (single and double-tracked), archtop (acoustic, strummed, DI), finger bass |
| [**Studio Drums**](plugin/packs/pan-studio-drums) | Studio kit (also with a big room), jazz kit, vintage 70s kit (General MIDI keys) |
| [**Studio Orchestra**](plugin/packs/pan-studio-orchestra) | Strings (long, cinematic, pizzicato, spiccato), solo violin, brass, woodwinds, harp, timpani, mallets |
| [**Studio Keys 2**](plugin/packs/pan-studio-keys2) | Rhodes electric piano, three harpsichords and FM keyboards |
| [**Studio Guitars 2**](plugin/packs/pan-studio-guitars2) | Steel-string acoustic guitar, a second clean electric guitar, a deep bass and a strumstick. The electric ones are made to go through the Pan Studio amps |
| [**Studio Drums 2**](plugin/packs/pan-studio-drums2) | A small acoustic kit, a complete set of world percussion on General MIDI keys, hand drums, orchestral percussion and marching snares |
| [**Studio Orchestra 2**](plugin/packs/pan-studio-orchestra2) | Tremolo strings, separate violin, viola, cello and double bass sections, full strings and choir |
| [**Studio World**](plugin/packs/pan-studio-world) | Saxophones, recorders, ocarinas, harmonicas, didgeridoo, thumb pianos, balafon, harps, dan tranh, psaltery and glass |
| [**Studio Sounds**](plugin/packs/pan-studio-sounds) | The Sonic Pi samples: electronic kicks, snares, hats, tabla, glitches, robots, loops, basses and pads |
| [**Studio General MIDI**](plugin/packs/pan-studio-gm) | Instruments the other packs don’t have, from the MuseScore General soundfont: more guitars, basses, organs, accordions, saxophones and plucked strings of the world |
| [**Studio Pianos and Organs**](plugin/packs/pan-studio-pianos) | A grand piano, two upright pianos and a Renaissance organ with its pedals |
| [**Studio Winds and Bells**](plugin/packs/pan-studio-winds) | Oboe, flute, piccolo, muted trumpets and horn, trombone, brass section, staccato winds and brass, timpani roll, xylophone, vibraphone and bells |
| [**Studio Synths**](plugin/packs/pan-studio-synths) | Synth leads, pads, basses, strings, brass and voices from the MuseScore General soundfont |

| Drums | Guitar |
|---|---|
| <img src="docs/img/drums.jpg" alt="The drum window, played by clicking"> | <img src="docs/img/guitar.jpg" alt="The guitar window, with its neck"> |

## The effects

| Effect | What it does |
|---|---|
| Studio EQ | Two cuts, two shelves, two bells |
| Studio Compressor | Clean, FET, opto and bus styles; can ignore bass; parallel mix |
| Studio Limiter | Look-ahead (1.5 ms), also catches peaks between samples |
| Studio Saturation | Tape, tube, transformer, soft clip, wavefold |
| Studio Exciter | Creates 2nd and 3rd harmonics of the highs and adds only those; you can listen to them alone |
| Clip Distortion | Hard, soft, diode, fold; can keep the bass clean |
| Bitcrusher | 1 to 16 bits, 200 Hz to 44.1 kHz, jitter, smoothing filter |
| Studio Delay | Tape, digital, ping-pong; follows the project's tempo |
| Studio Reverb | Room, hall, plate, spring |
| Studio Amp | Glass Clean, Chime Combo, Crunch Stack, Lead Stack, Modern High Gain, Bass Tube; 5 cabinets, movable microphone |
| Drive Pedal | Clean boost, mid drive, distortion, fuzz, octave fuzz |
| Modulation Pedal | Ensemble, vibe, harmonic tremolo, rotary speaker |

Except for the bitcrusher, where the roughness is the point, the distorting effects run at 4× the sample rate with antiderivative anti-aliasing. The cabinets are calculated from drawn curves; they are not recordings of real cabinets.
## Install

1. In Pan, open **Preferences ▸ Plug-ins ▸ Official plug-ins** and choose **Refresh**.
2. Install it, switch it on and reload Pan.

By hand: download `pan-studio.zip` from [Releases](../../releases) and choose it with *Install plug-in…*. Every pack has its own zip there.

## How it works

- **Every effect and instrument has its own window.** Click its row in the Inspector, or double-click an effect on a channel strip. The tabs at the top jump along the track's effects. Drag dials up and down (Shift = fine, double-click = default), and drag the microphone on the amp, the points on the EQ, and the displays of the exciter, clip distortion and bitcrusher. In the drum window you play the kit by clicking it, louder near the middle of each drum.
- **Instruments** are at the end of the *Change ▾* menu in the MIDI workspace and in a MIDI track's instrument menu.
- **Effects** are under *+ Add ▾*, and looks under *Presets ▾*, in the Mixer's **Advanced** view and in Quick FX. The Simple view shows two of the looks, and the plates of the effects a track already has.
- For big rock guitars, use *Electric Guitar Double-Tracked* with the *Classic Crunch* look.

## Playing the guitars and the bass

The player chooses strings and frets by itself (the window shows them) and one string plays one note at a time. How you draw the notes decides the technique:

| Draw this | You hear |
|---|---|
| Two notes that overlap a little, up to 2 semitones apart | hammer-on or pull-off |
| Two notes that overlap a little, 3 to 12 semitones apart | slide |
| Very short notes (under 0.18 s) | staccato |
| Very soft bass notes (velocity under 40) | ghost notes |
| Long single notes | vibrato; loud ones are bent up into pitch (guitars) |

*Human* sets how freely everything is played, for every instrument. All packs share the same slow timing drift, so the band stays together. *Palm mute* darkens and shortens the guitars.

## Good to know

- **If a plug-in is missing**, projects still open. Its effects are bypassed and its instruments play Pan's default synth. The settings stay in the project and come back when you reinstall it.
- **Sharing a `.pan`:** the other person needs the same plug-ins. To avoid that, bounce the track to audio first.
- **Exports** (WAV, MP3, stems, kits) contain the finished sound, so games made in Godot or Unreal don't need the plug-ins.
- **Studio Limiter** adds 1.5 ms of delay and Pan has no delay compensation, so use it on the master. The other effects don't delay the sound.
- **Studio effects have no sidechain input**, because Pan's plug-in API has none. Use Pan's own *Sidechain (ducking)*.
- **The packs with a 2, and Pianos, Winds, World, Sounds, General MIDI and Synths**, are extra sounds next to the first four, not newer versions of them. Many of their instruments have one recording per note, so playing harder makes them louder but not brighter.
- *Loops* in Studio Sounds play at their own speed and stop when the note ends.
- A pack uses memory for the instruments you play: about 230 MB for the grand piano.
- The windows use some of Pan's own modules (`project.js`, `mixer.js`, `midi.js`, `shared.js`), which are not part of the documented plug-in API. If a future Pan changes them, the sound keeps working: effects go back to plain sliders, and instruments keep their saved settings.

## Credits

The recordings come from free libraries: CC0, CC BY and MIT. Each pack lists its authors, licenses and changes in its `THIRD_PARTY.md`. Music made with them needs no credit.

## Changing things

The code is in [`plugin/`](plugin): run the commands from there.

- `src/` → `node build.mjs` writes `main.js` (Pan installs a single file per plug-in).
- `sampler/` is the player and the instrument window in every pack, and `tools/specs.py` and `tools/specs2.py` say which recordings go in each one. To rebuild (needs git, ffmpeg with libopus, numpy and scipy, and pyfluidsynth for some packs; it downloads the recordings and takes a while): `python tools/build_pack.py <sources folder> <output folder> [keys guitars …]`, then `node tools/assemble.mjs <output folder>`.
- The built packs are large, so they are kept on the [`sound-packs`](../../tree/sound-packs) branch. The release button puts them together with the texts in `packs/`.
- `test/measure.js` and `tools/check_packs.js` measure the effects and instruments inside a running Pan.
