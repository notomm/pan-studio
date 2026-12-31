// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Joins src/ into main.js, because Pan installs a single file per plug-in.   node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const at = (f) => new URL(f, import.meta.url), pj = JSON.parse(readFileSync(at('plugin.json'), 'utf8')), strip = (s) => s.replace(/^\/\/ SPDX.*\n/gm, '');
const head = { name: pj.name, version: pj.version, author: pj.author, description: pj.description };
writeFileSync(at('main.js'), `// SPDX-FileCopyrightText: 2026 the Kitchen Suite contributors\n// SPDX-License-Identifier: GPL-3.0-or-later\n// @pan-plugin ${JSON.stringify(head)}\n// Built from src/ by build.mjs: edit those files, not this one.\n` + ['dsp', 'kit', 'effects', 'faces', 'ui', 'looks', 'main'].map(f => strip(readFileSync(at(`src/${f}.js`), 'utf8'))).join('\n'));
