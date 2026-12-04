#!/usr/bin/env bash
# CI guard: fail if web/src/vendor/home-layout differs from what
# vendor-home-layout.sh generates from libs/home-layout (edited by hand, stale,
# or missing/extra files). Builds a fresh copy in a temp dir and compares; it
# never touches the working tree. Fix: run scripts/vendor-home-layout.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WEB_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMMITTED="$WEB_DIR/src/vendor/home-layout"
FRESH="$(mktemp -d)"
trap 'rm -rf "$FRESH"' EXIT

bash "$SCRIPT_DIR/vendor-home-layout.sh" "$FRESH/home-layout" >/dev/null

if [[ ! -d "$COMMITTED" ]] || ! diff -r -q "$FRESH/home-layout" "$COMMITTED" >&2; then
  echo "error: web/src/vendor/home-layout is out of date with libs/home-layout." >&2
  echo "       Run web/scripts/vendor-home-layout.sh and commit the result." >&2
  exit 1
fi

echo "home-layout vendor is in sync with libs/ ✓"
