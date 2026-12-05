#!/usr/bin/env bash
# Links aarch64-unknown-linux-gnu with the toolchain's own rust-lld and the
# glibc files of .sysroot/ (scripts/fetch-sysroot.sh): no cross gcc, no zig.
# rustc calls it like gcc; the gcc-style arguments are mapped to ld's.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
sysroot=${DISPLAY_SYSROOT:-$here/.sysroot}
lib=$sysroot/usr/lib/aarch64-linux-gnu
gcc=$(ls -d "$sysroot"/usr/lib/gcc/aarch64-linux-gnu/* | sort -V | tail -1)
lld=$(ls "$(rustc --print sysroot)"/lib/rustlib/*/bin/rust-lld | head -1)
args=()
pie=1
for a in "$@"; do
  case "$a" in
    -Wl,*) IFS=',' read -ra parts <<< "${a#-Wl,}"; args+=("${parts[@]}") ;;
    -nodefaultlibs | -m64 | -fuse-ld=* | -B*) ;;
    -no-pie) pie=0 ;;
    -pie) ;;
    -static | -static-pie | @*) echo "aarch64-linker: unsupported argument $a" >&2; exit 1 ;;
    *) args+=("$a") ;;
  esac
done
start=("$lib/Scrt1.o" "$lib/crti.o" "$gcc/crtbeginS.o")
end=("$gcc/crtendS.o" "$lib/crtn.o")
pie_flag=()
if [ "$pie" = 1 ]; then pie_flag=(-pie); else start[0]="$lib/crt1.o"; fi
exec "$lld" -flavor gnu --sysroot="$sysroot" -m aarch64linux --eh-frame-hdr \
  -dynamic-linker /lib/ld-linux-aarch64.so.1 "${pie_flag[@]}" \
  "${start[@]}" -L"$gcc" -L"$lib" "${args[@]}" "${end[@]}"
