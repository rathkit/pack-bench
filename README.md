# Rathkit Pack benchmarks

**Report problems with the benchmarks as an issue in [rathkit/pack](https://github.com/rathkit/pack) (label `benchmarks`).**
Issues and pull requests are turned off in this repository, and outside pull requests are not taken.

This repository holds the benchmark runner for [Rathkit Pack](https://github.com/rathkit/pack), the tools Pack is compared
with at pinned versions, and a container recipe that runs everything in isolation, so a published figure can be checked by
anyone. The published figures live in Pack's [`docs/benchmarks.md`](https://github.com/rathkit/pack/blob/main/docs/benchmarks.md),
each with the machine, the load, the tool versions and the commits of both repositories.

Names of other tools appear only to identify them. Measured, on one machine. Other machines, versions and inputs give other
numbers. Nothing here is a claim about inputs that were not measured, and a better configuration of any tool may do better.

## Why a container

The compared tools are third-party code with native binaries. A run happens only in a throwaway container: the base image is
pinned by digest, the packages are installed from the lockfile only with no install scripts, and the run has no network,
a read-only root, a read-only Pack binary, all capabilities dropped, a non-root user, and one writable results folder. A
container on Docker Desktop (WSL2) is isolation, not a security boundary against a determined attacker. Never run the
benchmark, or `pnpm install`, outside it.

## Method

- **What is timed:** the whole command from start to exit, start-up included (`/usr/bin/time`), after one warm-up run; the
  median of 7 runs is shown. Peak memory is the largest resident set of one process (`%M`).
- **Taking turns:** in the build tables the tools run one after another in rounds, one run each, and every round starts with the next tool. No
  tool does all its runs first (until December 24, 2026 each tool did all of its runs before the next one started).
- **What is compared:** the same entry, producing one ES module file for Node, with `process.env.NODE_ENV` defined as
  `"production"` in every tool (`--env none` leaves it out), in three modes: plain, minified, and minified with a source map.
- **Do the outputs work:** each output that can run is run, and what it prints is compared with the first tool's output
  (`same` / `fails` / `DIFFERENT`). lodash-es is a library that prints nothing, so the names its output exports are compared instead
  (an output that exports nothing is `fails`). three.js needs a browser, so it is timed but not run.
- **Parcel:** both versions build from the `targets` in `package.json` (Node, ES module, `node_modules` included). Parcel 2 is
  run with `--no-cache`. Parcel 3 is run as its native executable. Without `--optimize` Parcel neither minifies nor scope-hoists.
  `parcel watch` of Parcel 3 does that only when it is given `--optimize`, so the minified rebuild is run with it; even so its watch
  builds with development package exports, so some of its watch outputs are a few percent larger than its build's.
- **Other tools** use the options in `run.mjs` (for rspack, a config with `builtin:swc-loader` for TypeScript; for Vite,
  library mode), not tuned beyond that.
- **webpack and Rollup:** webpack runs in production mode with `swc-loader` for TypeScript and its own default minimizer
  (terser). Rollup runs with `@rollup/plugin-node-resolve`, `@rollup/plugin-commonjs`, `@rollup/plugin-replace` (the
  `NODE_ENV` define), `@rollup/plugin-typescript` and, for the minified cases, `@rollup/plugin-terser`, because Rollup has no
  minifier of its own. So their minified times partly measure terser. Neither tool checks types: `swc-loader` only strips
  them, and `@rollup/plugin-typescript` runs with `noCheck`, because by default it type-checks and would add that to its time.
- **Launch:** every tool is started through its own entry point, never through the package manager's shell shim in
  `node_modules/.bin` (which would add a shell and a Node start-up to its time): esbuild and Parcel 3 as their native
  executables, and rolldown, rspack, Vite, webpack, Rollup and Parcel 2 as `node <the package's bin file>`, so those six include Node's own
  start-up. `launch` in the results records this (`direct`; `shim` is the older method).
- **Cold:** every benchmark is one fresh container (`--rm`), so no cache is left from an earlier one. The warm-up and the timed
  builds share that container, so Pack's minifier cache, which is on by default, is turned off for them (`RATHKIT_CACHE=off`). The operating
  system's page cache is warm, because the single warm-up run is part of the method. Outputs go to a RAM disk, so disk speed is out of the timing for every tool alike.
- **Workloads (15):** the TypeScript 5.9 compiler, three.js, lodash-es (`export *`), React with react-dom/server, an rxjs
  pipeline, and these, each written for this repository and installed with its framework from the lockfile:
  a Preact app (TSX, hooks and context, rendered with preact-render-to-string), a Vue 3 app (render functions, so no compiler
  plugin; server-rendered), a Solid app (no JSX, so no compiler plugin; server-rendered), a Svelte 5 app (the components
  are compiled to server code by Svelte's own compiler when the image is built, so the compiler's time is not measured), a
  monorepo-style TypeScript app (four workspace packages linked into `node_modules/@mono` that name their TypeScript source in
  `exports`, and one app), and three library programs (date-fns, Zod, D3), plus two generated apps (1,500 JavaScript modules
  and 500 TypeScript modules, `generate.mjs`, deterministic). The framework apps are small programs that use the framework
  the way an application does; they are not open-source applications taken from elsewhere. Solid is built for the `node`
  export condition (Pack and Vite are given it; the others add it for a Node build). Parcel 2 is run with its
  `packageExports` resolver option on (`package.json`), without which it cannot resolve packages that only have `exports`.
- **Warm rebuild (`--rebuild`):** each tool runs in its own watch mode on a writable copy of the project (in plain and in minified
  mode); the first build is waited for, then one project file is changed again and again (7 times), and the time from writing the
  file to the output file changing is taken, once the file is seen to hold the change (its time and size are looked at about every
  0.1 ms). Reading the file and searching it for the change is not part of the time. The file must then stay unchanged for
  50 ms, and the time is that of its last change, so a tool that writes its output in pieces is timed to the last piece. (Results
  from before 2026-12-24 looked every 2 ms and counted the reading and searching, of the old output too: 7 to 10 ms for the
  TypeScript compiler, more than the rebuild itself took in Pack or Parcel 3. They cannot be compared with later ones.) After the
  last change the output's size is recorded and it is run and compared as in the build table (`runs`); the report marks a time
  whose output does not do what the others do. Each tool uses its default watcher: Pack, Parcel and the Node tools use the
  operating system's file events, and esbuild scans for changes in rounds. Parcel 2 has no minified
  watch mode and shows n/a there.
- **First build in watch mode (with `--rebuild`):** from starting the tool in its watch mode to its first complete output, `--starts` times
  each (7), after one round that is not counted. The tools run in turn, as in the build tables, and every start has a new copy of the
  project and an empty output folder. The file is looked at about every 0.1 ms and must then stay unchanged for 50 ms; the time is that of
  its last change. (Results from before 2026-12-30 have one time per tool, `start`, from looking every 2 ms: too coarse for tools that are
  a millisecond apart.)
- **Server start and HMR latency (`--dev`):** for the tools that have a development server (Pack `serve --hmr`, esbuild
  `--serve`, Vite, webpack with webpack-dev-server, rspack with `rspack serve`, Parcel 2 and Parcel 3 `serve`; rolldown and Rollup
  have none). No browser is used: a page load is imitated by asking for the page, the scripts it names and (for Vite, which does not bundle) every module those
  import, six requests at a time; the server is started when all are answered. HMR latency is from writing a change to a module that
  already accepts its own update to the update notice on the tool's own event channel; what the page then does with it is not
  measured, and the served code is not run.
  **An update notice** is, for every tool, the first message after the change, on the channel the tool's own browser client listens to,
  that makes that client act on it: `update` or `full-reload` (Vite), `update` or `reload` (Parcel), `ok`, `warnings` or
  `static-changed` (webpack, rspack), `change` (esbuild), and `hmr`, `css-update` or `full-reload` (Pack). The clock stops when it arrives.
  The notices still differ in kind: Pack's holds the new code, where esbuild's only says that a build finished and the page fetches it.
  Pack is given the workload's `tsconfig.json` where the build is. The TypeScript compiler workload is not served: it is a library for Node with no page, it needs `fs`, `path`, `os` and other
  Node modules, and each tool would have to be set up to stub them in its own way. Parcel is given the `packageExports` resolver
  setting the build uses (without it it cannot resolve packages that only have `exports`). webpack and rspack leave `node:` imports
  as empty externals (webpack cannot read them for a browser target, and Svelte's server runtime names one), and the
  notice that ends a rebuild with warnings (`warnings`) counts like `ok`, since the dev server's client applies the update after either.
  Until the server answers, the page is asked for again 1 ms after each refusal, for every tool. Results from before 2026-12-24 waited 5 ms, which gave
  servers that were ready within about 7 ms the same figure: starts from before and after are not comparable.
- **Build plus type check (`--typecheck`):** for the TypeScript workloads only, a separate table. Each tool is set up the way it is commonly used:
  a separate `tsc --noEmit` (esbuild, rolldown, Parcel 2 and 3; Vite's starter template runs `tsc -b` before `vite build`), the
  checker plugin of its own bundler (`ts-checker-rspack-plugin` for rspack, `fork-ts-checker-webpack-plugin` for webpack, both
  with `async: false`, which is their production-build default, so the build waits for the check), or `@rollup/plugin-typescript`
  with checking on (its default). The build is the minified one. Wall time is from the start of the first process to the exit of the
  last, and peak memory is the largest sum of the resident sizes of every process of the setup at one moment (sampled every 10 ms, and never
  less than the kernel's peak of the largest process); shared pages count once per process, so it is an upper bound. The build-only
  column of the same table is measured the same way, from the same inputs and the project's own tsconfig, so the difference is the cost of the
  check. Pack has no type checker, so its row says so and has no figure.

## Caveats

- One machine. Docker Desktop's engine runs in the same WSL2 virtual machine as the distribution; `--cpuset-cpus` pins to the
  VM's virtual CPUs, which Hyper-V can still move across physical cores. Load on the Windows side is invisible inside the VM.
  The default cpuset is `2-9` (8 logical CPUs) and stays fixed across published runs; multithreaded tools behave differently
  with fewer CPUs.
- Each measurement (the builds of one workload in one mode, or one tool's rebuilds, server or type check) runs in a process of its own. Starting a
  program takes longer the more memory the process that starts it holds, so one process for a whole run would add to every figure as the run goes on.
- The overlay file system, the tmpfs outputs and the seccomp filter move times a little against a run on the host. Do not mix
  figures from host runs and container runs in one table.
- Parcel 3 is an alpha. Sizes depend on the entry point a tool picks (rxjs has an ES and a CommonJS build).
- **Numbers from CI are smoke tests only.** Shared runners are noisy; they show that the recipe works, never a figure to publish.

## Run it

You need Docker (or Podman) and a Pack binary built for glibc 2.41 or older.

```sh
# 1. Build Pack from a commit, offline, in a pinned Rust image (Rust 1.101.0, container/rust.Containerfile). WORK_DIR must be a folder the engine can see.
container/build-pack.sh ../pack <commit> <out-dir> <work-dir>

# 2. Run. Everything after -- goes to run.mjs.
HOST_NOTE="WSL2, Docker Desktop 29.9.2, laptop on AC" \
  container/run.sh --pack-bin <out-dir>/rkp -- --tools rathkit,esbuild,rolldown,rspack,vite,webpack,rollup,parcel2,parcel3 --markdown
```

`run.mjs` options: `--runs N`, `--tools`, `--env`, `--modes`, `--markdown`, `--work DIR`, `--results FILE`, `--list-tools`, and
workload names (`ts5 three lodash react rxjs app1500 tsapp500 preact vue solid svelte monorepo datefns zod d3`), and the extra measurements
`--rebuild` (with `--rebuild-modes plain,minify`), `--dev`, `--typecheck` and `--edits N` (default 7); `--no-build` leaves out the build table.
The results file is rewritten after every workload, so a crash keeps what was measured. Results go to `results/<stamp>.json`.

`CONTAINER=podman` works with the same flags (rootless: `--userns=keep-id`). If Podman refuses `--cpuset-cpus`, remove that flag from
`container/run.sh` in your copy and say so in `HOST_NOTE`. `CPUSET` sets the CPUs (default `2-9`); `HOST_NOTE` goes into the results.

### A publishable run

`container/run.sh --publish` refuses unless the working tree is clean, `--runs` is 7 or more, the Pack binary came from
`container/build-pack.sh` (its `COMMIT` file sits beside it), and the 1-minute load is below 1.0. Before it: AC power, the
Windows power plan on best performance, other apps closed. It also pins the Debian package snapshot date. Commit the results
file to `published/` as `YYYY-MM-DD-<pack sha>-<bench sha>.json`, then:

```sh
node tools/check-results.mjs published/<file>.json
node tools/report.mjs published/<file>.json --into ../pack/docs/benchmarks.md
```

### On several AWS machines

The `bench-publish` workflow is started by hand and runs `container/run.sh --publish` on one or three separate machines of one
exact type. With three, `tools/run-spread.mjs` reports how much the runs differ. It keeps the results as artifacts and publishes nothing.

### Charts

```sh
node tools/charts.mjs published/<file>.json --out <folder>
```

writes `scoreboard.svg` (on how many workloads Pack comes first, per measure), one SVG per measure, `charts.md` with the
same figures as text, and `charts.json` with them as data (per chart: its id, the count of workloads Pack is first on, the count compared, and the bars in drawn order with their ratio and the text shown). A bar is the geometric mean of a tool's figure divided by Pack's, over the workloads where both have a
comparable result; a tie is not a first place. Each row names the tool with the version the results file records, and a tool
without one stops the run. The tables and the charts share the rules for what is compared
(`tools/compare.mjs`). The SVGs follow `prefers-color-scheme`; a `data-theme` attribute on the page reaches them only when
they are inlined, not when they are loaded with `<img>`.

### Reproduce a published figure

Check out the bench commit named in the figure, build Pack at the commit it names, and run with the same `--tools` and the same
`CPUSET`. Output sizes are deterministic and must match cell for cell; times should keep their order.

## Packages outside the benchmark

[`holdout/`](holdout/README.md) bundles popular packages the benchmark does not use with two Pack binaries, to see that a
change which helps the benchmark does not make other code worse.

## Results schema (`schema: 5`)

`date`, `pack.{version,sha256,commit}`, `bench.{commit,imageId,launch,rootfs}`, `node`, `tools.{esbuild,rolldown,rspack,vite,parcel2,parcel3}` (and `tools.{webpack,rollup}` when those were run),
`machine.{cpu,logicalCpus,cpuset,memoryLimit,kernel,note}`, `load.{before,after}` (`/proc/loadavg`), `env`, `runs`, `modes`, `argv`, `rows`,
and, when the flags were given, `rebuild` (with `rebuildModes`, `edits`), `dev` (with `devNotes`) and `typecheck`, each with the versions of what it used
(`tools.{typescript,tsCheckerRspackPlugin,forkTsCheckerWebpackPlugin,webpackDevServer,rspackDevServer}`). Schema 4 adds `bytes` and `runs` to every finished rebuild row. Schema 5 adds `starts` (how many) and, to every rebuild row, `starts` (the times), `startMed` and, if it did not finish, `startFailed`; `start` is still the one look of before, made every 2 ms. Schema 2 files (build tables only) and schema 3 files are still
accepted.
`tools/check-results.mjs` fails on any missing field, on fewer than 7 runs, or on a `bench.commit` that is not on `origin/main`.

## Bumping a version or a digest

A version or digest changes the benchmark, so it comes with a full rerun. Edit `package.json`, then prune the lockfile in a
container (`pnpm install --lockfile-only --ignore-scripts` in a pnpm 12.14.0 image; never on the host). To find a new image
digest: `docker buildx imagetools inspect <image:tag> --format '{{json .Manifest.Digest}}'`. Pnpm itself is the standalone
build, checked against the digest GitHub shows for the release.

## License

Apache-2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)). See [CONTRIBUTING.md](CONTRIBUTING.md) for how a change is made.
