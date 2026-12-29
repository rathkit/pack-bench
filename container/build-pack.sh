#!/bin/sh
# Builds the Pack binary (rkp) from one commit, offline, in a pinned Rust image.
#   container/build-pack.sh PACK_REPO_DIR COMMIT OUT_DIR WORK_DIR
# WORK_DIR is a folder the container engine can see (not mktemp: under WSL2 the Docker Desktop daemon may not see the distro's /tmp).
# The Rust image is made from container/rust.Containerfile, which needs the network the first time (it installs the compiler).
# The build is the one of Pack's releases: with a profile of what runs often, from commits that have tools/profile.sh (Pack makes it from its own scripts).
# Pack has no dependencies, so `cargo build --locked` needs no network. OUT_DIR gets rkp and a COMMIT file, which container/run.sh --publish requires.
# Uses $CONTAINER (docker, the default, or podman).
set -eu
[ "$#" -eq 4 ] || { echo "usage: $0 PACK_REPO_DIR COMMIT OUT_DIR WORK_DIR" >&2; exit 2; }
engine=${CONTAINER:-docker}
repo=$1 commit=$2 out=$3 work=$4
here=$(cd "$(dirname "$0")" && pwd)
full=$(git -C "$repo" rev-parse --verify "$commit^{commit}")
src="$work/pack-src-$full"
rm -rf "$src" && mkdir -p "$src"
git -C "$repo" archive "$full" | tar -x -C "$src"
mkdir -p "$out"
# Rust 1.101.0, the compiler of the published run
"$engine" build -t pack-bench-rust:1.101.0 - < "$here/rust.Containerfile"
"$engine" run --rm --network none --user "$(id -u):$(id -g)" -e CARGO_HOME=/tmp/cargo \
  -v "$src":/src:ro -v "$out":/out:rw \
  pack-bench-rust:1.101.0 \
  sh -c 'rustc --version && cp -r /src /tmp/p && cd /tmp/p && if [ -f tools/profile.sh ]; then tools/profile.sh /tmp/rkp.profdata && export RUSTFLAGS=-Cprofile-use=/tmp/rkp.profdata; fi && cargo build --release --locked && cp target/release/rkp /out/rkp && /out/rkp --version'
printf '%s\n' "$full" > "$out/COMMIT"
rm -rf "$src"
echo "built rkp from $full into $out"
