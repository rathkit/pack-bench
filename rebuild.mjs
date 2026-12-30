// Warm rebuild: the tool is started in its own watch mode on a writable copy of the project, the first build is waited for, then one project file is
// changed again and again; the time from writing the file to the output holding the change is the rebuild time. Nothing is read from the tool's
// log: only the output file is looked at, the same way for every tool. Afterwards the last output is measured and, where it can be, run.
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { here } from './lib.mjs';
import { Running, sleep } from './procs.mjs';

const hr = () => Number(process.hrtime.bigint()) / 1e6;
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

// A writable copy of what the workload needs: the hand-written inputs, the generated folder of this workload, a link to the installed packages and
// package.json (Parcel reads its `targets` from it).
export const copyProject = (meta, proj) => {
  rmSync(proj, { recursive: true, force: true });
  mkdirSync(proj, { recursive: true });
  const wanted = [meta.entry, meta.edit].map((p) => p.match(/^inputs\/generated\/([^/]+)/)?.[1]).filter(Boolean);
  const generated = join(here, 'inputs', 'generated') + sep;
  cpSync(join(here, 'inputs'), join(proj, 'inputs'), {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => !src.startsWith(generated) || wanted.some((w) => src === join(here, 'inputs', 'generated', w) || src.startsWith(join(here, 'inputs', 'generated', w) + sep)),
  });
  symlinkSync(join(here, 'node_modules'), join(proj, 'node_modules'), 'dir');
  copyFileSync(join(here, 'package.json'), join(proj, 'package.json'));
};

const stamp = (file) => {
  try {
    const s = statSync(file, { bigint: true });
    return `${s.mtimeNs}:${s.size}`;
  } catch {
    return null;
  }
};
// Wait until `file` holds text that `test` accepts and then stays unchanged for `quietMs`: a tool may write its output in pieces, and the piece
// with the change need not be the last. The time returned is when the last change was seen: neither the quiet wait nor reading the file is part of it.
// Polls the file's time and size and reads it only when those changed: with `before` (the file's stamp before the edit) about every 0.1 ms and
// without reading what was there before, else every 2 ms. For a file that is not there yet, `before` is `absent`.
export const absent = 'absent';
const nap = new Int32Array(new SharedArrayBuffer(4));
export const waitFor = async (file, test, ms, running, quietMs = 50, before = null) => {
  const end = hr() + ms;
  let seen = before;
  let found = null;
  while (hr() < end) {
    const now = stamp(file);
    if (now !== seen && !(now === null && seen === absent)) {
      seen = now;
      found = null;
      const at = hr();
      try {
        if (now && test(readFileSync(file, 'utf8'))) found = at;
      } catch {}
    } else if (found !== null && hr() - found >= quietMs) return found;
    if (found === null && running && running.code !== undefined && running.code !== null) return null;
    if (before === null || found !== null) await sleep(2);
    else {
      // A timer is no finer than 1 ms. The tool's own output is read in between.
      Atomics.wait(nap, 0, 0, 0.1);
      await new Promise((done) => setImmediate(done));
    }
  }
  return null;
};

// Run an output, from a copy named .mjs beside the other files of its folder, and return what it printed; for a library, the names it exports,
// one on a line. null: it did not run to the end.
export const runOutput = (file, meta) => {
  const copy = join(dirname(file), 'rk-run.mjs');
  copyFileSync(file, copy);
  const args = meta.library ? ['--input-type=module', '-e', `console.log(Object.keys(await import(${JSON.stringify(pathToFileURL(copy).href)})).sort().join('\\n'))`] : [copy];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 });
  rmSync(copy, { force: true });
  return r.status === 0 ? r.stdout : null;
};
// An output is compared with what a reference output printed.
export const verdict = (printed, reference) => (printed === null || printed.trim() === '' ? 'fails' : printed === reference ? 'same' : 'DIFFERENT');

// opts: tool, name, meta, mode ('plain' | 'minify'), tools (createTools result), workDir, edits, settleMs, reference (what the build's output printed)
export const measureRebuild = async ({ tool, name, meta, mode, tools, workDir, edits = 7, settleMs = 800, firstMs = 180000, editMs = 60000, reference = null }) => {
  const key = `${name}-${mode}-${tool}`;
  const proj = join(workDir, 'watch', key);
  const dir = join(workDir, 'watch-out', key);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const out = join(dir, 'out.mjs');
  const spec = tools[tool]({ entry: meta.entry, out, minify: mode === 'minify', map: false, dir, root: proj, meta, watch: true });
  if (spec.unsupported) return { start: null, times: [], rss: null, failed: null, unsupported: spec.unsupported };
  copyProject(meta, proj);
  const watched = spec.produced ?? out;
  const editFile = join(proj, meta.edit);
  const original = readFileSync(editFile, 'utf8');
  const result = { start: null, times: [], rss: null, failed: null, bytes: null, runs: '-' };
  const t0 = hr();
  const running = new Running(spec, { cwd: proj });
  try {
    const first = await waitFor(watched, (text) => text.length > 0, firstMs, running);
    if (first === null) throw new Error(`no first build: ${running.err.trim().split('\n').slice(-2).join(' | ').slice(0, 160)}`);
    result.start = first - t0;
    await sleep(settleMs);
    // The build may have written the file in two steps; the first edit starts from what is there now.
    for (let k = 1; k <= edits; k++) {
      const n = 4242000 + k;
      const pattern = new RegExp(`__rkEdit\\s*=\\s*${n}\\b`);
      const before = stamp(watched);
      const t = hr();
      writeFileSync(editFile, `${original}\nglobalThis.__rkEdit = ${n};\n`);
      const done = await waitFor(watched, (text) => pattern.test(text), editMs, running, 50, before);
      if (done === null) {
        result.failed = `edit ${k}: no rebuild within ${editMs / 1000} s${running.code !== undefined && running.code !== null ? ` (the tool exited with ${running.code})` : ''}`;
        break;
      }
      result.times.push(done - t);
      await sleep(settleMs);
    }
    running.sample();
    result.rss = running.maxOne / 1024;
    if (result.times.length === edits) {
      result.bytes = statSync(watched).size;
      if (meta.run && reference !== null) result.runs = verdict(runOutput(watched, meta), reference);
    }
  } catch (e) {
    result.failed = String(e.message ?? e);
  } finally {
    writeFileSync(editFile, original);
    const left = await running.stop();
    if (left.length) result.leftover = left;
    rmSync(proj, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
  if (result.times.length) Object.assign(result, { med: median(result.times), min: Math.min(...result.times) });
  return result;
};

// The first build in watch mode: from starting the tool to its first complete output, for each tool in turn, `starts` times each after a round that is
// not counted. Every start has a new copy of the project and an empty output folder, so nothing is left of the start before (a cache, an old output).
// The output file is looked at about every 0.1 ms; the memory of the tool is not sampled meanwhile, because that takes time from it.
// opts: selected (the tools), name, meta, mode, tools (createTools result), workDir, starts. Returns { tool: { starts: [ms], failed } }.
export const measureStarts = async ({ selected, name, meta, mode, tools, workDir, starts = 7, firstMs = 180000 }) => {
  const results = Object.fromEntries(selected.map((tool) => [tool, { starts: [], failed: null }]));
  for (let round = 0; round <= starts; round++) {
    for (let k = 0; k < selected.length; k++) {
      const tool = selected[(round + k) % selected.length];
      const result = results[tool];
      if (result.failed) continue;
      const key = `${name}-${mode}-${tool}`;
      const proj = join(workDir, 'start', key);
      const dir = join(workDir, 'start-out', key);
      let running = null;
      try {
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        const out = join(dir, 'out.mjs');
        const spec = tools[tool]({ entry: meta.entry, out, minify: mode === 'minify', map: false, dir, root: proj, meta, watch: true });
        if (spec.unsupported) {
          result.failed = `n/a: ${spec.unsupported}`;
          continue;
        }
        copyProject(meta, proj);
        const t0 = hr();
        running = new Running(spec, { cwd: proj, sampleMs: 2 ** 30 });
        const first = await waitFor(spec.produced ?? out, (text) => text.length > 0, firstMs, running, 50, absent);
        if (first === null) throw new Error(`no first build: ${running.err.trim().split('\n').slice(-2).join(' | ').slice(0, 160)}`);
        if (round > 0) result.starts.push(first - t0);
      } catch (e) {
        result.failed = String(e.message ?? e);
      } finally {
        if (running) await running.stop();
        rmSync(proj, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  for (const result of Object.values(results)) if (result.starts.length) result.med = median(result.starts);
  return results;
};
