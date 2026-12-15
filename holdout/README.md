# Packages outside the benchmark

The benchmark shows where Rathkit Pack is behind. It cannot show that a change which helps there is general. This folder can:
it bundles packages the benchmark does not use with two Pack binaries, the one before a change and the one with it, and fails
when the newer one does worse.

```sh
pnpm install --frozen-lockfile --ignore-scripts   # in this folder, once
node compare.mjs --base PATH/TO/BASE/rkp --head PATH/TO/HEAD/rkp
```

It fails when, in either group, the total gzip size grows, or a package that built with the base no longer builds, or its
output no longer parses. It also prints raw sizes and every package that grew. Nothing from the packages is run: they are
only input text for the bundler.

## The set

`set.json` has 100 packages for each of two groups, with their version, place in the ranking and size when they were chosen.
`select.mjs` chooses them by rule:

1. Take npm packages in order of downloads in the last month, as ranked by the registry index at ecosyste.ms (`source` in
   `set.json`).
2. Leave out type-only packages and the benchmark's libraries and their relatives. Those libraries are also external when
   another package imports them, so their code cannot come in that way.
3. Bundle everything the package exports, minified, for Node. It is in the **node** group if the output imports a Node
   built-in; otherwise it is built again for the browser and is in the **browser** group.
4. Leave out what does not build, what gives less than 2,000 bytes, and output that does not parse (printed: a Pack bug).
5. Fill each group in ranking order until it has 100.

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
