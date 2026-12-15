// What the selection and the comparison share: which packages may not be in the set, and how one package is bundled.
import { execFile } from 'node:child_process';
import { readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { join } from 'node:path';

/** The benchmark's libraries and their relatives: never selected, and external when another package imports them. */
export const BENCHMARK = /^(typescript|three|lodash(-es|\..+)?|react|react-dom|scheduler|rxjs|preact(-.+)?|vue|@vue\/.+|solid-js|svelte|date-fns|zod|d3(-.+)?)$/;
const EXTERNAL = ['typescript', 'three', 'lodash', 'lodash-es', 'react', 'react-dom', 'scheduler', 'rxjs', 'preact', 'vue', 'solid-js', 'svelte', 'date-fns', 'zod', 'd3'];

const builtins = builtinModules.map((name) => name.replace(/^node:/, '')).join('|');
const BUILTIN_IMPORT = new RegExp(`(\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\(\\s*)["'](node:[a-z_/]+|(${builtins}))["']`);
export const importsBuiltin = (code) => BUILTIN_IMPORT.test(code);

const run = (file, args) => new Promise((done) => execFile(file, args, { maxBuffer: 1 << 26, timeout: 120000 }, (error) => done(!error)));

/** What makes a package a UI library: it expects one of these from the program it is in. */
export const FRAMEWORKS = ['react', 'react-dom', 'vue', 'preact', 'svelte', 'solid-js', '@angular/core'];

/** The installed package.json of `name`. */
export const manifestOf = async (root, name) => JSON.parse(await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'));

/** Bundles everything `name` exports, minified. Resolves from `root/node_modules`. Returns the output, or null if the build fails. */
export async function bundle(rkp, root, name, platform, tag) {
  const work = join(root, 'out');
  await mkdir(work, { recursive: true });
  const entry = join(work, `${tag}.entry.mjs`), out = join(work, `${tag}.mjs`);
  await writeFile(entry, `import * as m from ${JSON.stringify(name)};\nconsole.log(m);\n`);
  await rm(out, { force: true });
  const args = ['bundle', entry, '--outfile', out, '--format=esm', `--platform=${platform}`, '--minify', '--no-config', '--define', 'process.env.NODE_ENV="production"'];
  // Peers come from the program that uses the package, so they are not part of it.
  const peers = Object.keys((await manifestOf(root, name)).peerDependencies ?? {});
  for (const external of new Set([...EXTERNAL, ...FRAMEWORKS, ...peers])) args.push('--external', external);
  if (!(await run(rkp, args))) return null;
  const code = await readFile(out).catch(() => null);
  return code && { code, path: out };
}

/** Parses the output without running it. */
export const parses = (path) => run(process.execPath, ['--check', path]);

export async function pool(items, size, work) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async (_, worker) => {
    while (next < items.length) { const i = next++; await work(items[i], i, worker); }
  }));
}
