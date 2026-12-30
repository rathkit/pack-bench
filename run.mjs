// Compares bundlers on the same inputs: wall time of the whole command (start-up included), peak memory, output
// size, and whether the output runs and prints the same thing.
//
//   container/run.sh --pack-bin PATH -- [options] [workload...]     (the only way a published figure is made)
//
//   --runs N          timed runs per case, after one warm-up run (default 7); the tools take turns
//   --tools a,b,c     rathkit, bun, esbuild, rolldown, rspack, vite, webpack, rollup, parcel2, parcel3 (default rathkit; the others are for development only)
//   --env production  define process.env.NODE_ENV as "production" in every tool (the default), or `none` for no define
//   --modes a,b       plain, minify, minify+map (default all three)
//   --markdown        also print the tables as Markdown
//   --work DIR        where outputs and tool configs are written (default: next to this file); the container gives it a tmpfs
//   --results FILE    where results.json is written (default: results.json next to this file)
//   --list-tools      print each tool's version and executable, then exit
//
// RATHKIT_PACK_BIN names the rathkit-pack binary (default ../target/release/rkp).
// PACK_COMMIT, BENCH_COMMIT, IMAGE_ID and HOST_NOTE (set by container/run.sh) go into results.json.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { join, dirname } from 'node:path';
import { here, RK, workloads, createTools, toolVersions, toolExecutables } from './lib.mjs';
import { allModes } from './builds.mjs';
import { inFreshProcess } from './cell.mjs';
import { devTools, noDevServer } from './dev.mjs';
import { setups } from './typecheck.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const [, value] = args.splice(at, 2);
  return value;
};
const runs = Number(option('--runs', 7));
const env = option('--env', 'production');
const workDir = option('--work', here);
const resultsFile = option('--results', join(here, 'results.json'));
const listTools = args.includes('--list-tools') && args.splice(args.indexOf('--list-tools'), 1).length > 0;
const markdown = args.includes('--markdown') && args.splice(args.indexOf('--markdown'), 1).length > 0;
const modeNames = option('--modes', Object.keys(allModes).join(',')).split(',');
const production = env === 'production';
const flag = (name) => args.includes(name) && args.splice(args.indexOf(name), 1).length > 0;
// Other measurements, each switched on by a flag: --rebuild (warm rebuild in the tool's watch mode), --dev (server start and HMR latency),
// --typecheck (build plus type check, TypeScript workloads only). --no-build leaves out the build table (for developing the others).
const doRebuild = flag('--rebuild');
const doDev = flag('--dev');
const doCheck = flag('--typecheck');
const noBuild = flag('--no-build');
const edits = Number(option('--edits', 7));
// How often each tool's first build in watch mode is timed (with --rebuild).
const starts = Number(option('--starts', 7));
const rebuildModes = option('--rebuild-modes', 'plain,minify').split(',');
// How each tool is started: 'direct' is the tool's own entry point (esbuild's and Parcel 3's native executables; `node <the package's bin file>` for the
// Node tools), never the package manager's shell shim in node_modules/.bin, which would add a shell and a Node start-up to the time. Recorded in results.json.
const launch = 'direct';

const tools = createTools({ production });
const selected = option('--tools', 'rathkit').split(',');
if (listTools) {
  const versions = toolVersions();
  const executables = toolExecutables();
  for (const [tool, version] of Object.entries(versions)) {
    // Packages that are not started on their own (a checker plugin, a dev server) have no executable to check.
    if (executables[tool] && !existsSync(executables[tool])) throw new Error(`${tool}: no executable at ${executables[tool]}`);
    console.log(`${tool.padEnd(8)} ${version}  ${executables[tool] ?? ''}`.trimEnd());
  }
  console.log(`node     ${process.version}`);
  process.exit(0);
}
// What is left after the options are the workloads to run (all of them when none are named).
const only = args.filter((a) => !a.startsWith('--'));

mkdirSync(workDir, { recursive: true });
if (process.env.HOME) mkdirSync(process.env.HOME, { recursive: true });

for (const need of [existsSync(RK) ? null : `the rathkit-pack binary (cargo build --release, or RATHKIT_PACK_BIN): ${RK}`, existsSync(join(here, 'node_modules')) ? null : 'pnpm install', existsSync(join(here, 'inputs/generated')) ? null : 'node generate.mjs']) {
  if (need) {
    console.error(`missing: ${need}`);
    process.exit(2);
  }
}

const readFirst = (file) => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
};
const readLoad = () => (readFirst('/proc/loadavg') ?? '').split(' ').slice(0, 3).map(Number);
// Everything a published figure has to say about where and how it was made (checked by tools/check-results.mjs).
const metadata = () => {
  const rk = existsSync(RK) ? { version: spawnSync(RK, ['--version'], { encoding: 'utf8' }).stdout.trim(), sha256: createHash('sha256').update(readFileSync(RK)).digest('hex') } : { version: null, sha256: null };
  const mounts = readFirst('/proc/self/mountinfo') ?? '';
  const rootLine = mounts.split('\n').map((l) => l.split(' ')).find((f) => f[4] === '/');
  const cpu = (readFirst('/proc/cpuinfo') ?? '').split('\n').find((l) => l.startsWith('model name'));
  return {
    date: new Date().toISOString(),
    pack: { ...rk, commit: process.env.PACK_COMMIT ?? null },
    bench: { commit: process.env.BENCH_COMMIT ?? null, imageId: process.env.IMAGE_ID ?? null, launch, rootfs: rootLine && rootLine[5].split(',').includes('ro') ? 'read-only' : 'writable-layer' },
    node: process.version,
    tools: toolVersions(),
    machine: {
      cpu: cpu ? cpu.split(':')[1].trim() : null,
      logicalCpus: os.availableParallelism(),
      cpuset: readFirst('/sys/fs/cgroup/cpuset.cpus.effective'),
      memoryLimit: readFirst('/sys/fs/cgroup/memory.max'),
      kernel: os.release(),
      note: process.env.HOST_NOTE ?? '',
    },
  };
};
const loadBefore = readLoad();

const rows = [], rebuild = [], dev = [], typecheck = [];
const save = () => {
  mkdirSync(dirname(resultsFile), { recursive: true });
  const extra = { ...(doRebuild ? { rebuild, rebuildModes, edits, starts } : {}), ...(doDev ? { dev, devNotes: noDevServer, devSkipped: Object.fromEntries(Object.entries(workloads).filter(([n, m]) => !m.web && (!only.length || only.includes(n))).map(([n, m]) => [n, m.webNote ?? 'not served to a browser'])) } : {}), ...(doCheck ? { typecheck } : {}) };
  writeFileSync(resultsFile, JSON.stringify({ schema: 5, ...metadata(), load: { before: loadBefore, after: readLoad() }, env, runs, modes: modeNames, argv: process.argv.slice(2), rows, ...extra }, null, 1));
};
const fmt = (r) => (r.failed ? `FAILED ${r.failed}` : `med ${r.med?.toFixed(1)} ms  min ${r.min?.toFixed(1)} ms  rss ${r.rss?.toFixed(0)} MB`);
// What a workload's program prints, from the first output of the build table that printed something; the rebuild measurements compare with it.
const printedBy = {};
let firstPort = 5200;
for (const [name, meta] of Object.entries(workloads)) {
  if (only.length && !only.includes(name)) continue;
  for (const mode of noBuild ? [] : modeNames) {
    const r = await inFreshProcess('builds', { name, mode, runs, selected, workDir, production });
    printedBy[name] ??= r.reference ?? undefined;
    for (const row of r.rows) {
      rows.push(row);
      const { tool, failed } = row;
      console.log(`${name.padEnd(9)} ${mode.padEnd(10)} ${tool.padEnd(8)} ${failed ? 'FAILED ' + failed : `med ${row.med.toFixed(0).padStart(5)} ms  min ${row.min.toFixed(0).padStart(5)} ms  rss ${row.rss.toFixed(0).padStart(4)} MB  out ${(row.size.bytes / 1024).toFixed(0).padStart(6)} KB  gz ${(row.size.gzip / 1024).toFixed(0).padStart(5)} KB  runs ${row.runs}`}`);
    }
  }
  save();
  if (doRebuild) {
    // Without a build table, Pack's own build of the unchanged project gives the reference.
    if (meta.run && !printedBy[name]) {
      printedBy[name] = (await inFreshProcess('reference', { name, workDir, production })) ?? undefined;
    }
    for (const mode of rebuildModes) {
      for (const tool of selected) {
        const r = await inFreshProcess('rebuild', { production, tool, name, mode, workDir, edits, reference: printedBy[name] ?? null }).catch((e) => ({ start: null, times: [], rss: null, failed: `harness: ${e.message}` }));
        rebuild.push({ name, mode, tool, ...r });
        console.log(`${name.padEnd(9)} rebuild ${mode.padEnd(7)} ${tool.padEnd(8)} ${r.unsupported ? 'n/a: ' + r.unsupported : r.failed && !r.times.length ? 'FAILED ' + r.failed : `first build ${r.start?.toFixed(0)} ms, rebuild ${fmt(r)}  out ${r.bytes ?? '-'} B  runs ${r.runs}${r.failed ? ` (${r.failed})` : ''}`}`);
        save();
      }
      // The first build once more, with the tools in turn and several times each: `start` above is one look, made every 2 ms.
      const of = (tool) => rebuild.find((r) => r.name === name && r.mode === mode && r.tool === tool);
      const able = selected.filter((tool) => !of(tool).unsupported && of(tool).start !== null);
      const timed = await inFreshProcess('starts', { production, selected: able, name, mode, workDir, starts }).catch((e) => Object.fromEntries(able.map((tool) => [tool, { starts: [], failed: `harness: ${e.message}` }])));
      for (const [tool, r] of Object.entries(timed)) {
        Object.assign(of(tool), { starts: r.starts, startMed: r.med ?? null, ...(r.failed ? { startFailed: r.failed } : {}) });
        console.log(`${name.padEnd(9)} start   ${mode.padEnd(7)} ${tool.padEnd(8)} ${r.failed ? 'FAILED ' + r.failed : `first build med ${r.med.toFixed(1)} ms  min ${Math.min(...r.starts).toFixed(1)} ms`}`);
      }
      save();
    }
  }
  if (doDev && meta.web) {
    for (const tool of selected) {
      if (!devTools[tool]) continue;
      const r = await inFreshProcess('dev', { tool, name, workDir, runs, edits, firstPort }).catch((e) => ({ start: [], hmr: [], failed: `harness: ${e.message}` }));
      // The next server gets ports that no earlier one had (each start takes one, and one is for the warm-up).
      firstPort += runs + 20;
      dev.push({ name, tool, ...r });
      console.log(`${name.padEnd(9)} dev     ${tool.padEnd(8)} ${r.failed ? 'FAILED ' + r.failed : `start med ${r.startMed?.toFixed(0)} ms (${r.files} files), hmr med ${r.hmrMed?.toFixed(1) ?? '-'} ms ${r.hmrType ?? ''}${r.hmrFailed ? ` (${r.hmrFailed})` : ''}, rss ${r.rss?.toFixed(0)} MB`}`);
      save();
    }
  }
  if (doCheck && meta.ts) {
    const base = await inFreshProcess('tsc', { name, runs });
    typecheck.push(base);
    console.log(`${name.padEnd(9)} check   tsc      ${base.withCheck.failed ?? fmt(base.withCheck)}`);
    for (const tool of selected) {
      if (!setups[tool]) continue;
      const r = await inFreshProcess('check', { production, tool, name, workDir, runs }).catch((e) => ({ name, tool, failed: `harness: ${e.message}`, buildOnly: {}, withCheck: {} }));
      typecheck.push(r);
      console.log(`${name.padEnd(9)} check   ${tool.padEnd(8)} ${r.failed ?? `build ${fmt(r.buildOnly)} | with check ${fmt(r.withCheck)}`}`);
      save();
    }
  }
}
save();

// ---- tables ----
const names = Object.keys(workloads).filter((w) => rows.some((r) => r.name === w));
const get = (w, m, t) => rows.find((r) => r.name === w && r.mode === m && r.tool === t);
const table = (title, cell, unit) => {
  const out = [];
  out.push(markdown ? `\n#### ${title}\n` : `\n== ${title}`);
  const head = ['', ...selected];
  out.push(markdown ? `| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|` : head.map((h, i) => (i ? h.padStart(10) : h.padEnd(10))).join(''));
  for (const w of names) {
    const cells = selected.map((t) => {
      const r = get(w, cell.mode, t);
      return !r || r.failed ? 'failed' : cell.of(r);
    });
    out.push(markdown ? `| ${[w, ...cells].join(' | ')} |` : [w.padEnd(10), ...cells.map((c) => c.padStart(10))].join(''));
  }
  return out.join('\n');
};
for (const mode of modeNames) {
  console.log(table(`${mode}: median ms (${env})`, { mode, of: (r) => r.med.toFixed(0) }));
  if (selected.includes('rathkit')) {
    const lines = selected
      .filter((t) => t !== 'rathkit')
      .map((t) => {
        const ratios = names.map((w) => [get(w, mode, t), get(w, mode, 'rathkit')]).filter(([a, b]) => a && b && !a.failed && !b.failed).map(([a, b]) => a.med / b.med);
        return `${t} ${(Math.exp(ratios.reduce((s, x) => s + Math.log(x), 0) / ratios.length)).toFixed(2)}x`;
      });
    console.log(`  geometric mean time relative to rathkit: ${lines.join(', ')}`);
  }
}
for (const mode of modeNames.filter((m) => m.startsWith('minify'))) {
  console.log(table(`${mode}: output KB / gzip KB / brotli KB (${env})`, { mode, of: (r) => `${(r.size.bytes / 1024).toFixed(0)}/${(r.size.gzip / 1024).toFixed(0)}/${r.size.brotli == null ? '-' : (r.size.brotli / 1024).toFixed(0)}` }));
  break;
}
console.log(table(`${modeNames.at(-1)}: peak memory MB`, { mode: modeNames.at(-1), of: (r) => r.rss.toFixed(0) }));
console.log(table(`${modeNames[0]}: does the output run and print the same?`, { mode: modeNames[0], of: (r) => r.runs }));
