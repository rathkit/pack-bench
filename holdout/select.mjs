// Picks the outside-package set by rule, not by hand (holdout/README.md). Needs the network and pnpm, so run it in a container.
//   node select.mjs --rkp PATH [--per-group 100] [--fresh OUTDIR]
// Without --fresh it rewrites set.json, package.json and pnpm-lock.yaml here. With --fresh it writes a set of packages that are
// not in set.json into OUTDIR, for the check before a release.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { BENCHMARK, bundle, parses, importsBuiltin, pool } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const option = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
const rkp = resolve(option('--rkp', ''));
const perGroup = Number(option('--per-group', '100'));
const fresh = option('--fresh', null);
const target = fresh ? resolve(fresh) : here;
const SOURCE = 'https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc&per_page=100';
/** Output below this is a package too small to say anything about a minifier. */
const SMALLEST = 2000;

const used = new Set();
if (fresh) for (const p of Object.values(JSON.parse(readFileSync(join(here, 'set.json'), 'utf8')).groups).flat()) used.add(p.name);

const work = join(tmpdir(), `holdout-${process.pid}`);
const pnpm = (cwd, ...args) => execFileSync('pnpm', args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
const manifest = (dependencies) => `${JSON.stringify({ name: 'rathkit-pack-bench-holdout', private: true, type: 'module', description: 'Packages outside the benchmark, bundled to see that a change in Pack is general; see README.md', dependencies, packageManager: 'pnpm@12.14.0' }, null, 2)}\n`;

const groups = { browser: [], node: [] };
const unparsed = [];
const full = () => groups.browser.length >= perGroup && groups.node.length >= perGroup;
let rank = 0;
for (let page = 1; !full(); page++) {
  const response = await fetch(`${SOURCE}&page=${page}`, { headers: { 'user-agent': 'pack-bench-holdout' } });
  if (!response.ok) throw new Error(`ranking page ${page}: ${response.status}`);
  const ranked = (await response.json()).map((p) => ({ name: p.name, downloads: p.downloads, rank: ++rank }));
  if (ranked.length === 0) break;
  const wanted = ranked.filter((p) => !BENCHMARK.test(p.name) && !p.name.startsWith('@types/') && !used.has(p.name));
  const root = join(work, `page${page}`);
  mkdirSync(root, { recursive: true });
  copyFileSync(join(here, 'pnpm-workspace.yaml'), join(root, 'pnpm-workspace.yaml'));
  writeFileSync(join(root, 'package.json'), manifest(Object.fromEntries(wanted.map((p) => [p.name, 'latest']))));
  pnpm(root, 'install', '--ignore-scripts', '--no-frozen-lockfile', '--reporter=silent');
  const found = new Array(wanted.length);
  await pool(wanted, 8, async (p, i, worker) => {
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
    const version = JSON.parse(readFileSync(installed, 'utf8')).version;
    found[i] = { group, name: p.name, version, rank: p.rank, downloads: p.downloads, minified: out.code.length, gzip: gzipSync(out.code).length };
  });
  for (const hit of found) {
    if (!hit) continue;
    const { group, ...entry } = hit;
    if (groups[group].length < perGroup) groups[group].push(entry);
  }
  rmSync(root, { recursive: true, force: true });
  console.log(`page ${page}: browser ${groups.browser.length}, node ${groups.node.length}`);
}

const chosen = Object.values(groups).flat().sort((a, b) => a.name.localeCompare(b.name));
mkdirSync(target, { recursive: true });
if (fresh) copyFileSync(join(here, 'pnpm-workspace.yaml'), join(target, 'pnpm-workspace.yaml'));
writeFileSync(join(target, 'set.json'), `${JSON.stringify({ source: SOURCE, selected: new Date().toISOString().slice(0, 10), groups }, null, 2)}\n`);
writeFileSync(join(target, 'package.json'), manifest(Object.fromEntries(chosen.map((p) => [p.name, p.version]))));
rmSync(join(target, 'pnpm-lock.yaml'), { force: true });
pnpm(target, 'install', '--lockfile-only', '--ignore-scripts', '--reporter=silent');
rmSync(work, { recursive: true, force: true });
if (unparsed.length) console.log(`output did not parse (left out, and a bug in Pack): ${unparsed.join(', ')}`);
