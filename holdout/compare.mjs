// Bundles every package of the set with two Pack binaries and fails when the newer one is worse (holdout/README.md).
//   pnpm install --frozen-lockfile --ignore-scripts   (in this folder, once)
//   node compare.mjs --base PATH --head PATH [--set DIR] [--allow-growth]
// Fails when, in either group, the total gzip size grows (the brotli totals are reported next to it, and noted when they grow), or the average package grows (geometric mean of head/base gzip size,
// so that a few large packages cannot hide what happens to the rest), or a package that built and parsed with the base no longer
// does. --allow-growth, for a change that has a reason to add bytes, keeps only the last of the three.
import { readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { bundle, parses, pool } from './lib.mjs';

const option = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
const root = resolve(option('--set', dirname(fileURLToPath(import.meta.url))));
const base = resolve(option('--base', ''));
const head = resolve(option('--head', ''));
const { groups } = JSON.parse(readFileSync(join(root, 'set.json'), 'utf8'));

const allowGrowth = process.argv.includes('--allow-growth');
let failed = false;
for (const [group, packages] of Object.entries(groups)) {
  const rows = new Array(packages.length);
  const broken = [], baseBroken = [];
  await pool(packages, 8, async ({ name }, i, worker) => {
    const build = async (rkp, side) => {
      const out = await bundle(rkp, root, name, group, `${side}${worker}`);
      return out && (await parses(out.path)) ? [out.code.length, gzipSync(out.code).length, brotliCompressSync(out.code, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } }).length] : null;
    };
    const a = await build(base, 'base'), b = await build(head, 'head');
    if (!a) baseBroken.push(name);
    else if (!b) broken.push(name);
    else rows[i] = { name, a, b };
  });
  const done = rows.filter(Boolean);
  const total = (side, k) => done.reduce((sum, row) => sum + row[side][k], 0);
  const line = (label, k) => {
    const a = total('a', k), b = total('b', k);
    const smaller = done.filter((row) => row.b[k] < row.a[k]).length, larger = done.filter((row) => row.b[k] > row.a[k]).length;
    return `  ${label.padEnd(5)} ${a} -> ${b} (${b >= a ? '+' : ''}${a ? (((b - a) / a) * 100).toFixed(3) : 0}%), ${smaller} smaller, ${larger} larger`;
  };
  const mean = Math.exp(done.reduce((sum, row) => sum + Math.log(row.b[1] / row.a[1]), 0) / (done.length || 1));
  console.log(`${group}: ${done.length} of ${packages.length} packages compared\n${line('raw', 0)}\n${line('gzip', 1)}\n${line('brotli', 2)}\n  average package, gzip: ${mean > 1 ? '+' : ''}${((mean - 1) * 100).toFixed(4)}%`);
  const grew = total('b', 1) > total('a', 1) || mean > 1 + 1e-12;
  if (grew) console.log(`  ${allowGrowth ? 'grew, accepted' : 'FAIL: grew'}`);
  // Brotli is what most servers send: reported next to gzip, and a growth in the total is called out, but gzip decides.
  if (total('b', 2) > total('a', 2)) console.log('  note: the brotli total grew');
  for (const row of done.filter((r) => r.b[1] > r.a[1]).sort((x, y) => y.b[1] - y.a[1] - (x.b[1] - x.a[1])))
    console.log(`    grew: ${row.name} +${row.b[1] - row.a[1]} gzip (${row.a[1]} -> ${row.b[1]})`);
  if (baseBroken.length) console.log(`  not compared, the base does not build them: ${baseBroken.sort().join(', ')}`);
  if (broken.length) console.log(`  FAIL: no longer builds or parses: ${broken.sort().join(', ')}`);
  if (broken.length || (grew && !allowGrowth) || done.length === 0) failed = true;
}
console.log(failed ? 'FAIL' : 'ok');
process.exitCode = failed ? 1 : 0;
