#!/usr/bin/env bash
# Copies the glibc link files from a Pi (Armbian/Debian aarch64) into
# .sysroot/, so scripts/build-pi.sh can link without a cross gcc or zig.
# Only reads files on the Pi. Usage: scripts/fetch-sysroot.sh user@pi
# (SSH="my-ssh-wrapper" to use another ssh command).
set -euo pipefail
host=${1:?usage: $0 user@pi}
ssh_cmd=${SSH:-ssh}
dest=$(cd "$(dirname "$0")/.." && pwd)/.sysroot
lib=/usr/lib/aarch64-linux-gnu
files=(
  "$lib"/{Scrt1.o,crti.o,crtn.o,libc.so,libc.so.6,libc_nonshared.a,libm.so,libm.so.6,libmvec.so.1}
  "$lib"/{libdl.a,libdl.so.2,libpthread.a,libpthread.so.0,librt.a,librt.so.1,libutil.a,libutil.so.1}
  "$lib"/{libgcc_s.so.1,ld-linux-aarch64.so.1}
)
rm -rf "$dest" && mkdir -p "$dest"
# shellcheck disable=SC2029
$ssh_cmd "$host" "gcc=\$(ls -d /usr/lib/gcc/aarch64-linux-gnu/* | sort -V | tail -1);
  tar -chf - ${files[*]} \$gcc/crtbeginS.o \$gcc/crtendS.o \$gcc/libgcc.a \$gcc/libgcc_eh.a \$gcc/libgcc_s.so 2>/dev/null" \
  | tar -xf - -C "$dest"
ln -sfn usr/lib "$dest/lib"
ln -sfn aarch64-linux-gnu/ld-linux-aarch64.so.1 "$dest/usr/lib/ld-linux-aarch64.so.1"
ls "$dest"/usr/lib/gcc/aarch64-linux-gnu >/dev/null
echo "sysroot: $dest ($(du -sh "$dest" | cut -f1))"
