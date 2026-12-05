# domotic-display

The home touch display for the Orange Pi: a native Rust app (egui + OpenGL ES through
glow) that draws straight to the screen with DRM/KMS. It needs no X11, no Wayland and no
browser. Design: `docs/superpowers/specs/2026-12-05-home-display-design.md`.
Hardware spike results: `docs/status/2026-12-05-display-spike.md`.

Standalone project: it imports nothing from `apps/` or `libs/`.

## Build

```bash
cargo test                        # host tests (no GPU needed)
scripts/fetch-sysroot.sh root@pi  # once: the Pi's glibc link files into .sysroot/
scripts/build-pi.sh               # target/aarch64-unknown-linux-gnu/release/domotic-display
```

The binary links only glibc. libEGL and libgbm are loaded at run time, so the Pi needs
Mesa (`libegl1`, `libgbm1`) and nothing else.

## Run on the Pi

```bash
./domotic-display info    # outputs, modes, touchscreen
./domotic-display spike   # F0 spike: plan/3D tabs, markers, ⏻, wake on touch
```

| Variable | Meaning |
|---|---|
| `SCREEN_OFF` | `dpms` (default), `crtc` or `black` |
| `SCREEN_MODE` | `WxH`, when the preferred mode is not the panel's sharp one |
| `TOUCH_DEVICE` | `/dev/input/eventN`, when the one found is wrong |
| `TOUCH_SWAP_XY`, `TOUCH_INVERT_X`, `TOUCH_INVERT_Y` | `1`, to match a rotated panel |
