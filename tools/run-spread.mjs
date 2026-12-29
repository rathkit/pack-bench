// How much repeated runs of the same commit differ: the time of each build, and which tool comes first.
//   node tools/run-spread.mjs FILE.json FILE.json [...]
// Every file must hold the same Pack binary commit, benchmark commit and number of runs. The files are only read.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/** Compares the build tables of several results: { cells, median, p90, max, worst, firsts, changed }. Spread is (highest - lowest) / lowest, in percent. */
export function spread(results) {
  const same = (what, get) => {
    const values = new Set(results.map(get));
    if (values.size > 1) throw new Error(`the files differ in ${what}: ${[...values].join(', ')}`);
  };
  same('the Pack commit', (r) => r.pack.commit);
  same('the benchmark commit', (r) => r.bench.commit);
  same('the number of runs', (r) => r.runs);
  same('the processor', (r) => r.machine.cpu);
  const byCell = new Map();
  for (const [at, r] of results.entries()) {
    for (const row of r.rows) {
      if (row.failed || !(row.med > 0)) continue;
      const key = `${row.name} ${row.mode} ${row.tool}`;
      if (!byCell.has(key)) byCell.set(key, { key, group: `${row.name} ${row.mode}`, tool: row.tool, times: [] });
      byCell.get(key).times[at] = row.med;
    }
  }
  // Only cells every file has: a cell that is missing in one says nothing about noise.
  const cells = [...byCell.values()].filter((c) => results.every((_, at) => c.times[at] > 0));
  if (cells.length === 0) throw new Error('the files have no build in common');
  for (const c of cells) c.spread = (100 * (Math.max(...c.times) - Math.min(...c.times))) / Math.min(...c.times);
  const sorted = cells.map((c) => c.spread).sort((a, b) => a - b);
  const groups = new Map();
  for (const c of cells) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  const changed = [];
  for (const [group, list] of groups) {
    const firsts = results.map((_, at) => list.reduce((a, b) => (b.times[at] < a.times[at] ? b : a)).tool);
    if (new Set(firsts).size > 1) changed.push({ group, firsts });
  }
  return {
    cells: cells.length, median: quantile(sorted, 0.5), p90: quantile(sorted, 0.9), max: sorted.at(-1),
    worst: [...cells].sort((a, b) => b.spread - a.spread).slice(0, 5), firsts: groups.size, changed,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  if (files.length < 2) {
    console.error('usage: node tools/run-spread.mjs FILE.json FILE.json [...]');
    process.exit(2);
  }
  const results = files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
  const s = spread(results);
  console.log(`${files.length} runs of Pack ${results[0].pack.commit.slice(0, 7)} on ${results[0].machine.cpu}, ${results[0].runs} passes each`);
  console.log(`Difference between runs over ${s.cells} builds: median ${s.median.toFixed(1)}%, 90th percentile ${s.p90.toFixed(1)}%, highest ${s.max.toFixed(1)}%`);
  console.log(`The fastest tool changed in ${s.changed.length} of ${s.firsts} comparisons`);
  for (const c of s.changed) console.log(`  ${c.group}: ${c.firsts.join(', ')}`);
  console.log('Least steady builds:');
  for (const c of s.worst) console.log(`  ${c.key}: ${c.times.map((t) => t.toFixed(1)).join(', ')} ms (${c.spread.toFixed(1)}%)`);
}
