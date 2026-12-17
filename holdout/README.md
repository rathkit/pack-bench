# Packages outside the benchmark

The benchmark shows where Rathkit Pack is behind. It cannot show that a change which helps there is general. This folder can:
it bundles packages the benchmark does not use with two Pack binaries, the one before a change and the one with it, and fails
when the newer one does worse.

```sh
pnpm install --frozen-lockfile --ignore-scripts   # in this folder, once
node compare.mjs --base PATH/TO/BASE/rkp --head PATH/TO/HEAD/rkp
```

It fails when, in either group, the total gzip size grows (it also reports the brotli totals, and notes when they grow: brotli is what most servers send, but gzip decides), or the average package's gzip size grows (the geometric mean, so a
few large packages cannot hide what happens to the rest), or a package that built with the base no longer builds or its
output no longer parses. A change with a reason to add bytes, such as a fix for wrong output, is run with `--allow-growth`,
which keeps only the build and parse check. It also prints raw sizes and every package that grew. Nothing from the packages is run: they are
only input text for the bundler.

## The set

`set.json` has 100 packages for each of two groups (half of the browser group are UI libraries), with their version, place in the ranking and size when they were chosen.
`select.mjs` chooses them by rule:

1. Take npm packages in order of downloads in the last month, as ranked by the registry index at ecosyste.ms (`source` in
   `set.json`).
2. Leave out type-only packages and the benchmark's libraries and their relatives. Those libraries are also external when
   another package imports them, so their code cannot come in that way.
3. Bundle everything the package exports, minified, for Node, with its peer dependencies and the UI frameworks external. It is in the **node** group if the output imports a Node
   built-in; otherwise it is built again for the browser and is in the **browser** group.
   A browser package is a **UI library** if its `peerDependencies` name a UI framework (`FRAMEWORKS` in `lib.mjs`).
4. Leave out what does not build, what gives less than 2,000 bytes, and output that does not parse (printed: a Pack bug).
5. Fill each group in ranking order until it has 100, the browser group with 50 UI libraries and 50 others. A group takes at
   most 3 packages of one npm scope, and no package that only wraps, or is only wrapped by, one already taken.

"Browser" therefore means code that needs nothing from Node, not only libraries for pages. Downloads count installs for
development as much as for shipping, so parsers and build helpers are well represented in both groups. A few large packages
carry much of each total, which is why every package that grew is listed.

## Changing the set

The set changes only at a minor release of Pack, in a commit of its own, never together with a change in Pack. Selection needs
the network and installs third-party packages, so it runs in a container:

```sh
node select.mjs --rkp PATH/TO/rkp
```

Before a release, also compare on a sample nobody has worked with, taken by the same rule from further down the ranking:

```sh
node select.mjs --rkp PATH/TO/rkp --fresh out/fresh
cd out/fresh && pnpm install --frozen-lockfile --ignore-scripts && cd ../..
node compare.mjs --set out/fresh --base PATH/TO/BASE/rkp --head PATH/TO/HEAD/rkp
```
