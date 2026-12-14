// Re-vendors the slice of openGym's own frontend training logic this server
// reuses (queue/rotation, muscle load, progression, session preview,
// structural balance, set-model helpers) into lib/vendor/opengym/, copied
// verbatim from a pinned release tag. Reusing upstream's code rather than
// re-deriving its rules is the point: a "next session" or "planned weekly
// volume" answer here then matches what the app itself shows.
//
// openGym is AGPL-3.0-or-later, and so is this repo because of it.
//
// Usage: node scripts/update-opengym-vendor.mjs [tag]   (default: VENDOR_TAG below)
//
// Starts from ENTRY_MODULES and follows every relative import/export, so a
// new upstream dependency is picked up without updating this list. After
// running, `node -e "import('./lib/opengym-logic.js')"` must still
// load under plain node — upstream's modules are written for Vite, and a
// Vite-only import (import.meta.glob, a .jsx file) landing in this graph
// would only show up at server start.
//
// Files are copied verbatim, with one exception: since v1.4.5 a few lib
// modules import upstream code outside frontend/src/lib (streak.js re-exports
// api/coach/core/streak.js). Such a file is copied to _upstream/<repo path>
// and only the import specifiers that point at it are rewritten. A bare
// (package) import still stops the script: that code needs a dependency.
//
// Since v1.4.7 upstream is moving lib/ to TypeScript one file at a time
// (docs/dev/TYPESCRIPT.md), with only erasable syntax so Node can load it.
// This server still supports Node 20, which cannot, so a .ts file has its
// types stripped here (node:module's stripTypeScriptTypes, 'strip' mode:
// types become whitespace, so lines and columns still match upstream) and is
// written as .js; './x.ts' specifiers are rewritten to './x.js'. Type-only
// imports vanish with the types, so src/types/ never enters the graph. An
// entry or import naming x.js that upstream has since renamed to x.ts falls
// back to the .ts file. Run this script with Node 22.13 or later.

import fs from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const VENDOR_TAG = 'v1.4.7';
const tag = process.argv[2] || VENDOR_TAG;
const BASE = `https://raw.githubusercontent.com/DuarteSantos8/openGym/${tag}/`;
const LIB = 'frontend/src/lib/';
const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../lib/vendor/opengym');

const ENTRY_MODULES = [
  'queue.js',
  'rotation.js',
  'history.js',
  'muscles.js',
  'progression.js',
  'session-start.js',
  'workout-model.js',
  'onerm.js',
  'pyramid.js',
  'structuralBalance.js',
  'structuralBalanceTemplates.js',
  'media-refs.js',
  'recovery.js',
  'recovery-view.js',
  'day-notes.js',
  'heart-rate.js',
  'routine-backups.js',
  'exercise-merge.js',
  'programmes.js',
  'set-notes.js',
  'set-trend.js',
  'muscle-targets.js',
  'exercise-time.js',
  'activities.js',
  'deload-cycle.js',
  'daily-form.js',
  'counted-log.js',
  'key-lifts.js',
];

const IMPORT_RE = /^\s*(?:import|export)\s[^'";]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;

async function fetchOnce(file) {
  const res = await fetch(BASE + file);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch ${BASE + file}: ${res.status}`);
  return res.text();
}

// Returns [repo path actually found, text]: x.js falls back to x.ts.
async function fetchModule(file) {
  const text = await fetchOnce(file);
  if (text !== null) return [file, text];
  if (file.endsWith('.js')) {
    const ts = file.replace(/\.js$/, '.ts');
    const tsText = await fetchOnce(ts);
    if (tsText !== null) return [ts, tsText];
  }
  throw new Error(`Failed to fetch ${BASE + file}: 404`);
}

const isTs = (file) => file.endsWith('.ts');
if (process.emitWarning) {
  // stripTypeScriptTypes warns that it is experimental on every run.
  const emit = process.emitWarning.bind(process);
  process.emitWarning = (w, ...rest) => (String(w).includes('stripTypeScriptTypes') ? undefined : emit(w, ...rest));
}

// Keyed by repo path (frontend/src/lib/queue.ts, api/coach/core/streak.js).
const files = new Map(); // repo path -> code as written out (types stripped)
const rewrites = new Map(); // repo path -> [[specifier, rewritten specifier]]
const resolved = new Map(); // requested repo path -> repo path found (x.js -> x.ts)
const outPath = (repoPath) => {
  const p = repoPath.startsWith(LIB) ? repoPath.slice(LIB.length) : `_upstream/${repoPath}`;
  return p.replace(/\.ts$/, '.js');
};
const queue = ENTRY_MODULES.map((f) => LIB + f);
const edges = []; // [importer repo path, specifier, requested target repo path]
while (queue.length) {
  const want = queue.shift();
  if (resolved.has(want)) continue;
  if (/\.(tsx|jsx)$/.test(want)) throw new Error(`${want} is JSX, not vendorable as-is`);
  const [file, raw] = await fetchModule(want);
  resolved.set(want, file);
  if (files.has(file)) continue;
  const text = isTs(file) ? stripTypeScriptTypes(raw, { mode: 'strip' }) : raw;
  files.set(file, text);
  if (!/\.(js|ts)$/.test(file)) continue;
  // Comments are stripped first: prose like 'a switch from "40 total"' would
  // otherwise read as an import. Strings containing // are rare enough in
  // import lines that this crude strip is safe for the specifier scan.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  for (const m of code.matchAll(IMPORT_RE)) {
    const spec = m[1] || m[2] || m[3];
    if (!spec.startsWith('./') && !spec.startsWith('../')) {
      throw new Error(`${file} imports ${spec}, a package — not vendorable as-is`);
    }
    let target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    if (target.startsWith('../')) throw new Error(`${file} imports ${spec}, outside the repo`);
    if (!path.posix.extname(target)) target += '.js';
    edges.push([file, spec, target]);
    queue.push(target);
  }
}
// Specifiers are rewritten once every target is known, since x.js may have
// turned out to be x.ts.
for (const [file, spec, target] of edges) {
  let local = path.posix.relative(path.posix.dirname(outPath(file)), outPath(resolved.get(target)));
  if (!local.startsWith('../')) local = `./${local}`;
  if (local !== spec && !(rewrites.get(file) || []).some(([f]) => f === spec)) {
    rewrites.set(file, [...(rewrites.get(file) || []), [spec, local]]);
  }
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
for (const [file, original] of files) {
  let text = original;
  for (const [from, to] of rewrites.get(file) || []) {
    text = text.replaceAll(`'${from}'`, `'${to}'`).replaceAll(`"${from}"`, `"${to}"`);
  }
  const out = path.join(OUT_DIR, outPath(file));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
}
const stripped = [...files.keys()].filter(isTs).map((f) => outPath(f).replace(/\.js$/, '.ts'));
const moved = [...rewrites].filter(([, rs]) => rs.some(([, to]) => to.includes('_upstream/'))).map(([f]) => outPath(f));
fs.writeFileSync(
  path.join(OUT_DIR, 'VERSION'),
  `DuarteSantos8/openGym ${tag} — frontend/src/lib/, copied by scripts/update-opengym-vendor.mjs.\n` +
    (stripped.length
      ? `Upstream TypeScript is written out as .js with its types stripped (whitespace kept, so lines match), ` +
        `and './x.ts' imports read './x.js': ${stripped.join(', ')}.\n`
      : '') +
    (moved.length ? `Imports leaving frontend/src/lib point into _upstream/, in ${moved.join(', ')}.\n` : '') +
    'Everything else is verbatim. Do not edit these files by hand; re-run the script instead.\n'
);
console.log(`Vendored ${files.size} files from openGym ${tag} into ${path.relative(process.cwd(), OUT_DIR)}`);
