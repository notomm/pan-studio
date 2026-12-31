// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Second step of a sample pack: player + sample list + audio → one main.js, because Pan installs a single file per plug-in.
//   node assemble.mjs <the output folder of build_pack.py> [pack …]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const [out, ...only] = process.argv.slice(2), player = ['../sampler/sampler.js', '../src/kit.js', '../sampler/panel.js'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\/\/ SPDX.*\n/gm, '')).join('\n'), COLOR = { keys: '#5b9dff', guitars: '#e0a72e', drums: '#eb6a5b', orchestra: '#38b2a4' };
for (const f of readdirSync(out).filter(f => f.endsWith('.data.json'))) {
  const id = f.replace('.data.json', ''), k = id.replace('pan-studio-', ''); if (only.length && !only.includes(k)) continue;
  const { kind = k, color = COLOR[k], index, b64 } = JSON.parse(readFileSync(join(out, f), 'utf8')), pj = JSON.parse(readFileSync(join(out, id, 'plugin.json'), 'utf8')), head = { name: pj.name, version: pj.version, author: pj.author, description: pj.description };
  writeFileSync(join(out, id, 'main.js'), `// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors\n// SPDX-License-Identifier: ${pj.license}\n// @pan-plugin ${JSON.stringify(head)}\n// Built by tools/build_pack.py and tools/assemble.mjs: do not edit. Sample credits and licenses are in THIRD_PARTY.md and in the list below.\nconst PACK = ${JSON.stringify({ name: pj.name, kind, color, ...(k in COLOR ? {} : { panel: 'panSamplers6' }), b64: b64.length, index })};\n${player}\n/*${b64}*/\n`);
  console.log(id, index.length, 'instruments');
}
