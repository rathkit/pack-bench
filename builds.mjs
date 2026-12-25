// The build table: every tool builds one workload in one mode, taking turns. Runs in a process of its own (cell.mjs).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { here, createTools, workloads } from './lib.mjs';
import { runOutput, verdict } from './rebuild.mjs';

export const allModes = { plain: { minify: false, map: false }, minify: { minify: true, map: false }, 'minify+map': { minify: true, map: true } };
// Pack keeps a minifier cache on disk unless it is told not to. The warm-up run would fill it and the timed runs would read it, while the other tools
// start cold. (The rebuild and development server measurements start their tools themselves and keep each tool's defaults.)
const coldEnv = { ...process.env, RATHKIT_CACHE: 'off' };
const run = (spec, cwd) => {
  const t = process.hrtime.bigint();
  const r = spawnSync('/usr/bin/time', ['-f', '%M', '--', spec.cmd, ...spec.args], { cwd, env: coldEnv, encoding: 'utf8', maxBuffer: 1 << 28 });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  return { ms, rss: Number((r.stderr.trim().split('\n').pop() ?? '').trim()), ok: r.status === 0, err: r.stderr };
};
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const sizeOf = (dir) => {
  const files = readdirSync(dir).filter((f) => /\.m?js$/.test(f));
  const big = files.map((f) => join(dir, f)).sort((a, b) => statSync(b).size - statSync(a).size)[0];
  const data = readFileSync(big);
  // Brotli at its best setting: what a server that precompresses its files sends.
  const brotli = brotliCompressSync(data, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: data.length } }).length;
  return { bytes: data.length, gzip: gzipSync(data).length, brotli };
};

// Returns the rows, and what the workload's program prints (from the first output that printed something).
export const measureBuilds = ({ name, mode, runs, selected, workDir, production }) => {
  const tools = createTools({ production });
  const meta = workloads[name];
  const entry = meta.entry;
  const rows = [];
  const { minify, map } = allModes[mode];
  let reference = null;
  const cases = selected.map((tool) => {
    const dir = join(workDir, 'out', `${name}-${mode}-${tool}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const out = join(dir, 'out.mjs');
    return { tool, dir, out, spec: tools[tool]({ entry, out, minify, map, dir, meta }), times: [], rss: [], failed: null };
  });
  // Every tool runs once per round, the warm-up round first, and each round starts with the next tool: a machine that gets slower or faster
  // during a workload does so for all of them, and none is always the first or always behind the same one.
  for (let i = -1; i < runs; i++) {
    for (let k = 0; k < cases.length; k++) {
      const c = cases[(i + 1 + k) % cases.length];
      if (c.failed) continue;
      rmSync(c.out, { force: true });
      if (c.spec.produced) rmSync(c.spec.produced, { force: true });
      const r = run(c.spec, here);
      if (!r.ok) c.failed = r.err.trim().split('\n').slice(-2).join(' | ').slice(0, 160);
      else if (i >= 0) {
        c.times.push(r.ms);
        c.rss.push(r.rss);
      }
    }
  }
  for (const { tool, dir, out, spec, times, rss, failed: broken } of cases) {
    let failed = broken;
    if (!failed && spec.produced) {
      if (existsSync(spec.produced)) renameSync(spec.produced, out);
      else failed = `no output at ${spec.produced}`;
    }
    let runs_ = '-';
    if (!failed && meta.run) {
      const printed = runOutput(out, meta);
      if (printed !== null && printed.trim() !== '' && reference === null) reference = printed;
      // A program that prints nothing, where the others print something, does not count as having worked.
      runs_ = verdict(printed, reference);
    }
    const size = failed ? null : sizeOf(dir);
    const row = { name, mode, tool, min: failed ? null : Math.min(...times), med: failed ? null : median(times), rss: failed ? null : Math.max(...rss) / 1024, size, runs: runs_, failed };
    rows.push(row);
  }
  return { rows, reference };
};

// What the program of a workload prints, from Pack's own build of the unchanged project (when there is no build table to take it from).
export const packReference = ({ name, workDir, production }) => {
  const meta = workloads[name];
  const dir = join(workDir, 'out', `${name}-reference`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const out = join(dir, 'out.mjs');
  return run(createTools({ production }).rathkit({ entry: meta.entry, out, minify: false, map: false, dir, meta }), here).ok ? runOutput(out, meta) : null;
};
