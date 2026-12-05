#!/usr/bin/env bash
# Packages the aarch64 build as a .deb with dpkg-deb (no cargo-deb needed):
#   scripts/build-pi.sh && scripts/package-deb.sh  →  target/domotic-display_<version>_arm64.deb
set -euo pipefail
cd "$(dirname "$0")/.."
bin=target/aarch64-unknown-linux-gnu/release/domotic-display
[ -x "$bin" ] || { echo "no $bin: run scripts/build-pi.sh first" >&2; exit 1; }
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
chmod 0755 "$root"

install -D -m 0755 "$bin" "$root/usr/bin/domotic-display"
install -D -m 0644 packaging/domotic-display.service "$root/usr/lib/systemd/system/domotic-display.service"
install -D -m 0644 packaging/domotic-display-touch.service "$root/usr/lib/systemd/system/domotic-display-touch.service"
install -D -m 0644 packaging/60-domotic-display.rules "$root/usr/lib/udev/rules.d/60-domotic-display.rules"
install -D -m 0644 packaging/display.env.example "$root/usr/share/doc/domotic-display/display.env.example"
install -D -m 0644 README.md "$root/usr/share/doc/domotic-display/README.md"
install -d "$root/DEBIAN"
install -m 0755 packaging/debian/postinst packaging/debian/prerm packaging/debian/postrm "$root/DEBIAN/"
size=$(du -sk --exclude=DEBIAN "$root" | cut -f1)
cat > "$root/DEBIAN/control" <<CONTROL
Package: domotic-display
Version: $version
Architecture: arm64
Maintainer: Domotic AI <noreply@domotic.invalid>
Installed-Size: $size
Depends: libc6 (>= 2.36), libegl1, libegl-mesa0, libgbm1, adduser
Section: misc
Priority: optional
Description: Domotic AI home touch display
 Draws a home's plan and 3D view with live devices on an HDMI touchscreen,
 straight to the screen with DRM/KMS (no X11, Wayland or browser), and
 controls the devices through the platform with a per-display token.
CONTROL
out="target/domotic-display_${version}_arm64.deb"
dpkg-deb --root-owner-group --build "$root" "$out" >/dev/null
echo "$out"
