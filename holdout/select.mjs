// Picks the outside-package set by rule, not by hand (holdout/README.md). Needs the network and pnpm, so run it in a container.
//   node select.mjs --rkp PATH [--per-group 100] [--fresh OUTDIR]
// Without --fresh it rewrites set.json, package.json and pnpm-lock.yaml here. With --fresh it writes a set of packages that are
// not in set.json into OUTDIR, for the check before a release.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { BENCHMARK, FRAMEWORKS, bundle, manifestOf, parses, importsBuiltin, pool } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const option = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
const rkp = resolve(option('--rkp', ''));
const perGroup = Number(option('--per-group', '100'));
const fresh = option('--fresh', null);
const target = fresh ? resolve(fresh) : here;
const SOURCE = 'https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc&per_page=100';
/** Output below this is a package too small to say anything about a minifier. */
const SMALLEST = 2000;
/** Packages of one npm scope a group may hold: a family of near copies says one thing many times. */
const PER_SCOPE = 3;

const used = new Set();
if (fresh) for (const p of Object.values(JSON.parse(readFileSync(join(here, 'set.json'), 'utf8')).groups).flat()) used.add(p.name);

// A folder only this run can use (a name made from the process id could be taken by someone else first).
const work = mkdtempSync(join(tmpdir(), 'holdout-'));
const pnpm = (cwd, ...args) => execFileSync('pnpm', args, { cwd, stdio: 'ignore' });
const manifest = (dependencies) => `${JSON.stringify({ name: 'rathkit-pack-bench-holdout', private: true, type: 'module', description: 'Packages outside the benchmark, bundled to see that a change in Pack is general; see README.md', dependencies, packageManager: 'pnpm@12.14.0' }, null, 2)}\n`;

/** Installs the packages and returns where each one is. A package that cannot be installed takes its batch with it, so a failed batch is split. */
function install(packages, label) {
  if (packages.length === 0) return new Map();
  const root = join(work, label);
  mkdirSync(root, { recursive: true });
  copyFileSync(join(here, 'pnpm-workspace.yaml'), join(root, 'pnpm-workspace.yaml'));
  writeFileSync(join(root, 'package.json'), manifest(Object.fromEntries(packages.map((p) => [p.name, 'latest']))));
  try {
    pnpm(root, 'install', '--ignore-scripts', '--no-frozen-lockfile', '--reporter=silent');
    return new Map(packages.map((p) => [p.name, root]));
  } catch {
    rmSync(root, { recursive: true, force: true });
    if (packages.length === 1) { console.log(`cannot be installed: ${packages[0].name}`); return new Map(); }
    const half = Math.ceil(packages.length / 2);
    return new Map([...install(packages.slice(0, half), `${label}a`), ...install(packages.slice(half), `${label}b`)]);
  }
}

const groups = { browser: [], node: [] };
const unparsed = [];
// Half of the browser group is UI libraries, so compiled component code is in the set.
const quota = { ui: Math.floor(perGroup / 2), other: Math.ceil(perGroup / 2), node: perGroup };
const filled = { ui: 0, other: 0, node: 0 };
const full = () => Object.keys(quota).every((kind) => filled[kind] >= quota[kind]);
const scopes = new Map();
const chosenSoFar = [];
/** A wrapper around a chosen package, or what a chosen wrapper wraps, gives the same output again. */
const repeats = (hit) => chosenSoFar.some((other) => Math.abs(other.minified - hit.minified) < 0.01 * Math.max(other.minified, hit.minified) && (hit.dependencies.includes(other.name) || other.dependencies.includes(hit.name)));
let rank = 0;
for (let page = 1; !full() && page <= 60; page++) {
  const response = await fetch(`${SOURCE}&page=${page}`, { headers: { 'user-agent': 'pack-bench-holdout' } });
  if (!response.ok) throw new Error(`ranking page ${page}: ${response.status}`);
  const ranked = (await response.json()).map((p) => ({ name: p.name, downloads: p.downloads, rank: ++rank }));
  if (ranked.length === 0) break;
  let wanted = ranked.filter((p) => !BENCHMARK.test(p.name) && !p.name.startsWith('@types/') && !used.has(p.name));
  // Once only UI slots are open, most of a page cannot qualify: the registry says which have a framework as a peer.
  if (filled.node >= quota.node && filled.other >= quota.other) {
    const peers = new Array(wanted.length);
    await pool(wanted, 16, async (p, i) => {
      const meta = await fetch(`https://registry.npmjs.org/${p.name}/latest`).then((r) => (r.ok ? r.json() : null), () => null);
      peers[i] = FRAMEWORKS.some((name) => meta?.peerDependencies?.[name]);
    });
    wanted = wanted.filter((_, i) => peers[i]);
  }
  const roots = install(wanted, `page${page}`);
  const found = new Array(wanted.length);
  await pool(wanted, 8, async (p, i, worker) => {
    const root = roots.get(p.name);
    if (!root) return;
    const installed = join(root, 'node_modules', p.name, 'package.json');
    if (!existsSync(installed)) return;
    let group = 'node';
    let out = await bundle(rkp, root, p.name, 'node', `w${worker}`);
    if (!out) return;
    if (!importsBuiltin(out.code.toString())) {
      group = 'browser';
      out = await bundle(rkp, root, p.name, 'browser', `w${worker}`);
      if (!out) return;
    }
    if (out.code.length < SMALLEST) return;
    if (!(await parses(out.path))) { unparsed.push(p.name); return; }
    const meta = await manifestOf(root, p.name);
    const kind = group === 'node' ? 'node' : FRAMEWORKS.some((name) => meta.peerDependencies?.[name]) ? 'ui' : 'other';
    const dependencies = Object.keys(meta.dependencies ?? {});
    found[i] = { group, kind, dependencies, name: p.name, version: meta.version, rank: p.rank, downloads: p.downloads, minified: out.code.length, gzip: gzipSync(out.code).length };
  });
  for (const hit of found) {
    if (!hit) continue;
    const { group, dependencies, ...entry } = hit;
    const scope = hit.name.startsWith('@') ? `${group} ${hit.name.split('/')[0]}` : null;
    if (filled[hit.kind] >= quota[hit.kind] || (scope && scopes.get(scope) >= PER_SCOPE) || repeats(hit)) continue;
    if (scope) scopes.set(scope, (scopes.get(scope) ?? 0) + 1);
    filled[hit.kind]++;
    groups[group].push(entry);
    chosenSoFar.push(hit);
  }
  for (const root of new Set(roots.values())) rmSync(root, { recursive: true, force: true });
  console.log(`page ${page}: ui ${filled.ui}, other browser ${filled.other}, node ${filled.node}`);
}

const chosen = Object.values(groups).flat().sort((a, b) => a.name.localeCompare(b.name));
mkdirSync(target, { recursive: true });
if (fresh) copyFileSync(join(here, 'pnpm-workspace.yaml'), join(target, 'pnpm-workspace.yaml'));
writeFileSync(join(target, 'set.json'), `${JSON.stringify({ source: SOURCE, selected: new Date().toISOString().slice(0, 10), groups }, null, 2)}\n`);
writeFileSync(join(target, 'package.json'), manifest(Object.fromEntries(chosen.map((p) => [p.name, p.version]))));
rmSync(join(target, 'pnpm-lock.yaml'), { force: true });
pnpm(target, 'install', '--lockfile-only', '--ignore-scripts', '--reporter=silent');
rmSync(work, { recursive: true, force: true });
if (!full()) throw new Error(`the ranking ran out: ${JSON.stringify(filled)} of ${JSON.stringify(quota)}`);
if (unparsed.length) console.log(`output did not parse (left out, and a bug in Pack): ${unparsed.join(', ')}`);
