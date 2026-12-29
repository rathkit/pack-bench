# The compiler that container/build-pack.sh builds Pack with: Rust 1.101.0, installed by rustup on top of the official 1.99.1 image
# (pinned by digest), because there was no official 1.101.0 image yet on 2026-12-25. Same Debian and glibc as the official image.
FROM docker.io/library/rust:1.99.1-trixie@sha256:bc2c4c21d4467cdbbac0ee7b95a6deb742a3467dfe0ff7647916c4b42ca56372
RUN rustup toolchain install 1.101.0 --profile minimal && rustup default 1.101.0 && rustup component add llvm-tools \
  && rustc --version | grep -F 'rustc 1.101.0 (4fe83d837 '
