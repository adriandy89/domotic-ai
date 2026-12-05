#!/usr/bin/env bash
# Copies the display API contract fixtures (libs/display-contract, the
# platform's source of truth) into contract/, which the Rust tests read.
# Never edit contract/ by hand. `--check` fails when the copy drifted.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
src=$here/../../libs/display-contract/fixtures
dst=$here/contract/fixtures
if [ "${1:-}" = "--check" ]; then
  diff -r "$src" "$dst" && echo "contract: in sync"
  exit
fi
rm -rf "$dst" && mkdir -p "$dst"
cp "$src"/*.json "$dst"/
echo "contract: copied $(ls "$dst" | wc -l) fixtures"
