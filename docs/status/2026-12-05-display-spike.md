# F0 spike — home display on the Orange Pi (2026-12-05)

Spec: `docs/superpowers/specs/2026-12-05-home-display-design.md` (§4, §10 F0).
Code: `stack-client/display/` (`domotic-display info | spike`).
Device: 192.168.1.71 — Orange Pi Zero3 (H618), Armbian 26.11 trixie, kernel 6.18 sunxi64,
969 MB RAM, glibc 2.41, HDMI panel with a WCH `1a86:e5e3` USB touch controller.

## Results (measured on the device)

| Check | Result |
|---|---|
| GPU | **Panfrost, Mali-G31 MC1, OpenGL ES 3.1, Mesa 27.0** (enabled out of the box) |
| KMS output | `card0` (sun4i-drm) HDMI-A-1, **preferred mode 1024×600@60**; `card1` is the render-only GPU. (The sysfs `modes` file listed fbcon's 800×600 first: misleading.) |
| Touch | `wch.cn USB2IIC_CTP_CONTROL`, `/dev/input/event1`, **single touch only** (`ABS_X`/`ABS_Y` 0..2048 + `BTN_TOUCH`, no multi-touch) |
| RSS | **77–81 MB** max (most of it is Mesa/Panfrost mappings). At the edge of the 80 MB budget |
| Plan view (egui, 6 markers, rooms) | **57.7 fps** (vsync-bound), 3.8–4.0 ms CPU per frame |
| 3D, one lit cube | **58.2 fps** (vsync-bound), 3.1 ms CPU per frame |
| 3D, 64 separate draw calls | **31.7 fps**, 3.3 ms CPU per frame: per-draw cost on the GPU |
| Idle | **0 % CPU**, no frames (rendering on demand works) |
| Screen off, DPMS | Works: sysfs `dpms` goes `Off` / `On`; back on in **33 ms** |
| Screen off, CRTC disabled | Works; the mode set on wake costs ~75 ms |
| egui ↔ 3D | egui 0.38 + egui_glow 0.38 use **glow 0.17**, the same as three-d 0.19 |

Screenshots (read back from the GPU) showed the plan, the 3D scene and the screen after waking
drawn correctly.

## Decisions for F3/F4

- **Input: evdev directly, not libinput.** One less native library; the panel only has one
  contact. **No pinch on this panel**: zoom is +/− buttons and double tap (pinch stays for
  multi-touch panels).
- **EGL and GBM are loaded at run time** (`khronos-egl` "dynamic", a 150-line dlopen GBM
  module instead of the `gbm` crate). The binary links only glibc, so it cross-compiles
  without the Pi's graphics libraries.
- **3D: our own small glow renderer**, not three-d: the spike's renderer is enough, keeps the
  binary at 4.1 MB, and the house is low-poly. **Batch each level into one mesh** (one draw
  call): 64 separate draws already halve the frame rate.
- **Icons are drawn**, not glyphs: egui's default fonts have no ⏻ (it rendered as a box).
- **RSS:** keep the font atlas and textures small (one plan image, no extra fonts); re-measure
  in F3 with real data.
- **Toolchain:** `rust-toolchain.toml` pins Rust 1.100.1 (rustup installs it next to the
  default; it also updated rustup itself to 1.29.3).
- **Local cross build:** `scripts/fetch-sysroot.sh` copies the Pi's glibc link files and
  `scripts/aarch64-linker.sh` links with the toolchain's own `rust-lld` (no cross gcc, no zig).
  CI can use `cargo-zigbuild` (`scripts/build-pi.sh` picks it when installed).

## The touch controller drops off the bus

On 192.168.1.71 the WCH controller re-enumerated **9 times since boot**. It sits behind a
cheap USB 2.0 hub (`214b:7260`). Once it came back with a **corrupt descriptor**: no
interface, so no input device. Toggling `authorized` on the device did not help; toggling it
on the parent hub (`/sys/bus/usb/devices/1-1/authorized` 0 → 1) did.

- The app now **reopens the touchscreen every 2 s** after losing it, even when it comes back as
  another `eventN`. It also lifts a finger that was down.
- **Pending (F6):** a small root helper (systemd unit) that resets the hub when no touchscreen
  appears for N seconds. Recommend connecting the touch cable straight to the Pi, or through a
  powered hub.

## Still to check by a person at the panel

- [ ] What the panel shows with DPMS off: asleep or a "No signal" banner. If it shows a banner,
      use `SCREEN_OFF=black`.
- [ ] That touch events arrive while the screen is off, and that the first touch only wakes it.
- [ ] Touch orientation: a tap lands under the finger. Otherwise use `TOUCH_SWAP_XY` /
      `TOUCH_INVERT_X` / `TOUCH_INVERT_Y`.
- [x] Touch after a cold boot. **Cause found (2026-12-05): power.** The panel, backlight included,
      was fed from the Pi's USB port through the passive hub. Each brownout shows in `dmesg` as an
      HDMI `plugout`/`plugin` together with the touch controller's `USB disconnect`. That accounts
      for the `-22` probe failures at boot, for the drops every 20–70 s, and for a hang (`error -110`)
      that hub resets could not clear; cutting VBUS did clear it. With the panel on its own power
      cable: no `-22` at boot and no drops.

How to run it on the Pi:

```bash
SCREEN_IDLE_SECONDS=60 ./domotic-display spike   # taps, drag in 3D, ⏻, auto-off after 60 s
SPIKE_AUTOPILOT=1 SPIKE_SHOTS=/tmp ./domotic-display spike   # unattended measurements
```
