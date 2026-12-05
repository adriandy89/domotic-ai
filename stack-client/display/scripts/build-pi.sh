#!/usr/bin/env bash
# Release build for the Pi (aarch64, glibc). With cargo-zigbuild installed
# (CI) it uses it; otherwise it links with rust-lld + .sysroot/.
set -euo pipefail
cd "$(dirname "$0")/.."
target=aarch64-unknown-linux-gnu
if command -v cargo-zigbuild >/dev/null; then
  cargo zigbuild --release --target "$target.2.36"
else
  [ -d .sysroot ] || { echo "no .sysroot: run scripts/fetch-sysroot.sh user@pi first" >&2; exit 1; }
  CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER="$PWD/scripts/aarch64-linker.sh" \
    cargo build --release --target "$target"
fi
ls -l "target/$target/release/domotic-display"
