// Draws the charts of a published results file, so a chart cannot differ from the figures.
//   node tools/charts.mjs published/FILE.json --out DIR      one SVG per measure, charts.md with the same numbers as text, charts.json as data
//   node tools/charts.mjs --self-test
// A tool's bar is the geometric mean, over the workloads where both it and Pack have a comparable result, of its figure divided
// by Pack's. A result that failed, or whose output does not do what the others do, is not compared.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { broken, labels, libraryRuns } from './compare.mjs';

const pack = 'rathkit';
const inMode = (rows, mode) => (rows ?? []).filter((r) => r.mode === mode);
const built = (res, mode, key) => inMode(res.rows, mode).map((r) => ({ name: r.name, tool: r.tool, value: !r.failed && !broken(r.runs) ? key(r) : null }));
const rebuilt = (res, mode) => inMode(res.rebuild, mode).map((r) => ({ name: r.name, tool: r.tool, value: !r.failed && !broken(r.runs) ? r.med : null }));
const rebuiltBy = (res, mode, key) => inMode(res.rebuild, mode).map((r) => ({ name: r.name, tool: r.tool, value: !r.failed && !broken(r.runs) ? key(r) : null }));
const served = (res, key) => (res.dev ?? []).map((r) => ({ name: r.name, tool: r.tool, value: !r.failed && !libraryRuns(res, r.name, r.tool) ? key(r) : null }));

export const measures = [
  { id: 'build-time', title: 'Build time', what: 'Minified build', cells: (r) => built(r, 'minify', (x) => x.med) },
  { id: 'build-memory', title: 'Build memory', what: 'Peak memory, minified build', cells: (r) => built(r, 'minify', (x) => x.rss) },
  { id: 'size-minified', title: 'Output size', what: 'Minified bytes', cells: (r) => built(r, 'minify', (x) => x.size?.bytes), note: 'The 1,500-module app, mostly code that nothing reads, weighs heavily in these averages.' },
  { id: 'size-gzip', title: 'Compressed size', what: 'Minified, gzip bytes', cells: (r) => built(r, 'minify', (x) => x.size?.gzip), note: 'The 1,500-module app, mostly code that nothing reads, weighs heavily in these averages.' },
  { id: 'size-brotli', title: 'Compressed size, brotli', what: 'Minified, brotli bytes', cells: (r) => built(r, 'minify', (x) => x.size?.brotli), note: 'The 1,500-module app, mostly code that nothing reads, weighs heavily in these averages.' },
  { id: 'rebuild-minified', title: 'Rebuild, minified', what: 'Watch mode, one file changed', cells: (r) => rebuilt(r, 'minify') },
  { id: 'rebuild-plain', title: 'Rebuild, plain', what: 'Watch mode, one file changed', cells: (r) => rebuilt(r, 'plain'), note: 'Parcel 3 does not optimize its plain output, which is larger.' },
  { id: 'dev-start', title: 'Dev server start', what: 'Until the page is answered', cells: (r) => served(r, (x) => x.startMed) },
  { id: 'hot-update', title: 'Hot update', what: 'From a file change to the update notice', cells: (r) => served(r, (x) => x.hmrMed), note: 'The notices differ in kind between tools.' },
  { id: 'size-plain', title: 'Output size, unminified', what: 'Unminified bytes', cells: (r) => built(r, 'plain', (x) => x.size?.bytes), note: 'The 1,500-module app, mostly code that nothing reads, weighs heavily in these averages.' },
  { id: 'size-plain-gzip', title: 'Compressed size, unminified', what: 'Unminified, gzip bytes', cells: (r) => built(r, 'plain', (x) => x.size?.gzip), note: 'The 1,500-module app, mostly code that nothing reads, weighs heavily in these averages.' },
  { id: 'size-plain-brotli', title: 'Compressed size, unminified, brotli', what: 'Unminified, brotli bytes', cells: (r) => built(r, 'plain', (x) => x.size?.brotli), note: 'The 1,500-module app, mostly code that nothing reads, weighs heavily in these averages.' },
  { id: 'rebuild-memory-minified', title: 'Rebuild memory, minified', what: 'Peak memory in watch mode, minified', cells: (r) => rebuiltBy(r, 'minify', (x) => x.rss) },
  { id: 'rebuild-memory-plain', title: 'Rebuild memory, plain', what: 'Peak memory in watch mode, plain', cells: (r) => rebuiltBy(r, 'plain', (x) => x.rss) },
  { id: 'dev-memory', title: 'Dev server memory', what: 'Peak memory of the development server', cells: (r) => served(r, (x) => x.rss) },
];

/** Pack's first places (a tie is not one) and every other tool's figure relative to Pack's. */
export const summarize = (cells) => {
  const names = [...new Set(cells.map((c) => c.name))];
  const at = (name, tool) => cells.find((c) => c.name === name && c.tool === tool)?.value ?? null;
  const tools = Object.keys(labels).filter((t) => cells.some((c) => c.tool === t));
  let first = 0, of = 0;
  for (const name of names) {
    const mine = at(name, pack);
    const others = tools.filter((t) => t !== pack).map((t) => at(name, t)).filter((v) => v != null);
    if (!others.length) continue;
    of++;
    if (mine != null && mine < Math.min(...others)) first++;
  }
  const bars = tools.map((tool) => {
    const ratios = names.map((n) => [at(n, tool), at(n, pack)]).filter(([a, b]) => a != null && b != null).map(([a, b]) => a / b);
    return ratios.length ? { tool, n: ratios.length, ratio: Math.exp(ratios.reduce((s, x) => s + Math.log(x), 0) / ratios.length) } : null;
  }).filter(Boolean).sort((a, b) => a.ratio - b.ratio);
  return { first, of, bars };
};

/** The exact version of a tool as the results file records it, without the packages named after it. */
export const versionOf = (res, tool) => {
  const version = String(tool === pack ? res.pack.version.replace(/^rkp /, '') : res.tools?.[tool] ?? '').split(' ')[0];
  if (!version) throw new Error(`the results file records no version for ${tool}`);
  return version;
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const times = (v) => `${v >= 10 ? v.toFixed(0) : v.toFixed(2)}×`;
const dark = '--rk-surface:#191919;--rk-text:#efefef;--rk-muted:#a6a6a6;--rk-pack:#338ced;--rk-other:#666666';
const style = `<style>
.rk-chart{--rk-surface:#ffffff;--rk-text:#191919;--rk-muted:#5f5f5f;--rk-pack:#257de0;--rk-other:#b4b4b4;font-family:system-ui,sans-serif}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .rk-chart{${dark}}}
:root[data-theme="dark"] .rk-chart{${dark}}
.rk-chart .bg{fill:var(--rk-surface)}.rk-chart text{fill:var(--rk-text);font-size:14px}.rk-chart .h{font-size:18px;font-weight:700}
.rk-chart .m{fill:var(--rk-muted);font-size:13px}.rk-chart .v{fill:var(--rk-muted);font-size:13px}.rk-chart .b{font-weight:700}.rk-chart .pack{fill:var(--rk-pack)}.rk-chart .other{fill:var(--rk-other)}
</style>`;
// 300 wide, so that a chart shown at the width of a 360 px phone (about 300 px of it) draws its smallest text at 13 px.
const width = 300;
const frame = (height, label, body) => `<svg xmlns="http://www.w3.org/2000/svg" class="rk-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">${style}<rect class="bg" width="${width}" height="${height}" rx="8"/>${body}</svg>\n`;
const text = (x, y, s, cls = '', anchor = 'start') => `<text x="${x}" y="${y}"${cls ? ` class="${cls}"` : ''} text-anchor="${anchor}">${esc(s)}</text>`;
// Square at the baseline, rounded at the data end.
const bar = (x, y, w, h, cls) => { const r = Math.min(4, w); return `<path class="${cls}" d="M${x} ${y}h${(w - r).toFixed(1)}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${(r - w).toFixed(1)}z"/>`; };
// Muted lines, wrapped to the width at about 6.3 px a character, from y on; gives the text and the y after it.
const lines = (strings, y) => {
  let body = '';
  for (const s of strings) {
    let line = '';
    for (const word of s.split(' ')) {
      if (line && (line + ' ' + word).length > 40) { body += text(16, y, line, 'm'); y += 17; line = word; } else line = line ? `${line} ${word}` : word;
    }
    body += text(16, y, line, 'm'); y += 17;
  }
  return { body, y };
};
const source = (res, file) => [`Pack ${res.pack.version.replace(/^rkp /, '')} · one machine`, `Run ended ${res.date.slice(0, 10)} UTC`, `Source: ${basename(file)}`];

export const chart = (res, file, m) => {
  const s = summarize(m.cells(res));
  const max = Math.max(...s.bars.map((b) => b.ratio));
  const head = lines([`${m.what}.`, 'Lower is better; Pack = 1.00×.'], 50);
  let body = text(16, 30, m.title, 'h') + head.body + text(16, head.y + 4, `Pack first on ${s.first} of ${s.of} workloads.`, 'b');
  const top = head.y + 18, row = 38;
  s.bars.forEach((b, i) => {
    const y = top + i * row, mine = b.tool === pack, w = Math.max(2, (b.ratio / max) * 114);
    const version = versionOf(res, b.tool);
    body += `<g><title>${esc(`${labels[b.tool]} ${version}: ${times(b.ratio)} Pack's figure, ${b.n} workloads`)}</title>${text(112, y + 13, labels[b.tool], mine ? 'b' : '', 'end')}${text(112, y + 29, version, 'v', 'end')}${bar(120, y + 6, w, 18, mine ? 'pack' : 'other')}${text(120 + w + 6, y + 20, times(b.ratio), mine ? 'b' : '')}</g>`;
  });
  const foot = lines(['Geometric mean over the workloads both tools completed.', ...(m.note ? [m.note] : []), ...source(res, file)], top + s.bars.length * row + 16);
  body += foot.body;
  const y = foot.y;
  return frame(y, `${m.title}: Pack first on ${s.first} of ${s.of} workloads. ${s.bars.map((b) => `${labels[b.tool]} ${versionOf(res, b.tool)}: ${times(b.ratio)}`).join(', ')}.`, body);
};

export const scoreboard = (res, file) => {
  const rows = measures.map((m) => ({ m, s: summarize(m.cells(res)) })).filter((r) => r.s.of);
  const head = lines(['Workloads on which no other tool measured did as well.'], 50);
  let body = text(16, 30, 'Where Pack comes first', 'h') + head.body;
  const top = head.y + 6, row = 44;
  rows.forEach(({ m, s }, i) => {
    const y = top + i * row;
    body += text(16, y + 12, m.title) + text(width - 16, y + 12, `${s.first} of ${s.of}`, 'b', 'end') + `<rect class="other" x="16" y="${y + 20}" width="${width - 32}" height="10" rx="4" opacity="0.35"/>` + (s.first ? bar(16, y + 20, (s.first / s.of) * (width - 32), 10, 'pack') : '');
  });
  const foot = lines(source(res, file), top + rows.length * row + 14);
  body += foot.body;
  const y = foot.y;
  return frame(y, `Where Rathkit Pack comes first: ${rows.map(({ m, s }) => `${m.title} ${s.first} of ${s.of}`).join(', ')}.`, body);
};

export const table = (res, file) => {
  const out = [`# Benchmark charts: the same figures as text`, '', `Source: \`${basename(file)}\`. ${source(res, file).slice(0, 2).join('. ')}.`, '', `Tools: ${Object.entries(res.tools ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}.`];
  for (const m of measures) {
    const s = summarize(m.cells(res));
    if (!s.of) continue;
    out.push('', `## ${m.title}`, '', `${m.what}. Pack is first on ${s.first} of ${s.of} workloads. Lower is better.${m.note ? ` ${m.note}` : ''}`, '', '| Tool | Times Pack\'s figure (geometric mean) | Workloads compared |', '|---|---|---|', ...s.bars.map((b) => `| ${labels[b.tool]} ${versionOf(res, b.tool)} | ${times(b.ratio)} | ${b.n} |`));
  }
  return out.join('\n') + '\n';
};

/** The figures the charts are drawn from, as data for a page that shows them another way: per chart its id (the SVG's file name without `.svg`), the
 *  count of workloads Pack is first on, the count compared, and the bars in the order they are drawn. `ratio` is the number, `shown` is the text on the chart. */
export const figures = (res, file) => ({
  source: basename(file),
  pack: versionOf(res, pack),
  date: res.date.slice(0, 10),
  charts: measures.map((m) => ({ m, s: summarize(m.cells(res)) })).filter(({ s }) => s.of).map(({ m, s }) => ({
    id: m.id,
    title: m.title,
    first: s.first,
    of: s.of,
    bars: s.bars.map((b) => ({ tool: b.tool, label: labels[b.tool], version: versionOf(res, b.tool), ratio: b.ratio, shown: times(b.ratio), workloads: b.n })),
  })),
});

const args = process.argv.slice(2);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (args.includes('--self-test')) {
    const cells = [['a', pack, 1], ['a', 'esbuild', 2], ['b', pack, 3], ['b', 'esbuild', 3], ['c', pack, 5], ['c', 'esbuild', null]].map(([name, tool, value]) => ({ name, tool, value }));
    const s = summarize(cells);
    // a win, a tie (not a win), and a workload nothing else finished (not counted)
    if (s.first !== 1 || s.of !== 2) throw new Error(`first places: ${s.first} of ${s.of}`);
    const other = s.bars.find((b) => b.tool === 'esbuild');
    if (other.n !== 2 || Math.abs(other.ratio - Math.SQRT2) > 1e-9) throw new Error(`ratio ${other.ratio} over ${other.n}`);
    const wrong = built({ rows: [{ name: 'a', mode: 'minify', tool: 'esbuild', med: 1, runs: 'DIFFERENT', failed: null }] }, 'minify', (x) => x.med);
    if (wrong[0].value !== null) throw new Error('a broken output was compared');
    const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'results3.json'), 'utf8'));
    const drawn = [scoreboard(fixture, 'results3.json'), ...measures.filter((m) => summarize(m.cells(fixture)).of).map((m) => chart(fixture, 'results3.json', m))];
    if (drawn.some((svg) => /NaN|undefined|Infinity/.test(svg))) throw new Error('a chart of the fixture holds a number that is none');
    // A results file with brotli sizes draws the brotli chart; one without them (older published runs) draws none.
    const measure = measures.find((m) => m.id === 'size-brotli');
    if (summarize(measure.cells(fixture)).of) throw new Error('a brotli chart of a file without brotli sizes');
    const withBrotli = structuredClone(fixture);
    for (const r of withBrotli.rows) if (r.size) r.size.brotli = Math.round(r.size.gzip * 0.88);
    const brotli = chart(withBrotli, 'results3.json', measure);
    if (!summarize(measure.cells(withBrotli)).of || /NaN|undefined|Infinity/.test(brotli) || !brotli.includes('brotli')) throw new Error('the brotli chart');
    const named = { pack: { version: 'rkp 1.2.3' }, tools: { esbuild: '0.1.0 (with more)' } };
    if (versionOf(named, pack) !== '1.2.3' || versionOf(named, 'esbuild') !== '0.1.0') throw new Error('versions');
    let silent = true;
    try { versionOf(named, 'vite'); } catch { silent = false; }
    if (silent) throw new Error('a tool without a version was drawn');
    // The data is the figures of the charts: the same counts and the same text as each chart's label.
    const data = figures(fixture, 'results3.json');
    if (!data.charts.length) throw new Error('no chart in the data');
    for (const c of data.charts) {
      const svg = chart(fixture, 'results3.json', measures.find((m) => m.id === c.id));
      if (!svg.includes(`Pack first on ${c.first} of ${c.of} workloads.`)) throw new Error(`${c.id}: the counts differ from the chart`);
      for (const b of c.bars) if (!svg.includes(`${b.label} ${b.version}: ${b.shown}`)) throw new Error(`${c.id}: the bar of ${b.tool} differs from the chart`);
    }
    console.log('charts: self-test ok');
  } else {
    const out = args.indexOf('--out') >= 0 ? args[args.indexOf('--out') + 1] : null;
    const file = args.find((a) => !a.startsWith('--') && a !== out);
    if (!file || !out) {
      console.error('usage: node tools/charts.mjs RESULTS.json --out DIR | --self-test');
      process.exit(2);
    }
    const res = JSON.parse(readFileSync(file, 'utf8'));
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'scoreboard.svg'), scoreboard(res, file));
    for (const m of measures) if (summarize(m.cells(res)).of) writeFileSync(join(out, `${m.id}.svg`), chart(res, file, m));
    writeFileSync(join(out, 'charts.md'), table(res, file));
    writeFileSync(join(out, 'charts.json'), `${JSON.stringify(figures(res, file), null, 1)}\n`);
  }
}
