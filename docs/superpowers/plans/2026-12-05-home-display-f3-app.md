# Plan: Home display — F3/F4 Rust app (cloud mode, plan and 3D)

Spec: `docs/superpowers/specs/2026-12-05-home-display-design.md` §4, §7, §10 (F3–F4).
Spike: `docs/status/2026-12-05-display-spike.md`. Branch `feat/home-display-app` (from `main`).

**Goal:** the `domotic-display` binary is a working cloud-mode display:
- it links to a home with its token;
- it draws the plan (image or polygons) and the 3D layout with live markers;
- it sends commands, turns the screen off, and wakes it on touch;
- it survives restarts and network loss from its cache.

## Deviations from the spec (from the spike, with reasons)

1. **Input:** evdev directly, not libinput. The panel is single-touch, so zoom is +/− buttons and
   double tap.
2. **EGL/GBM are loaded at run time**, and there is no `gbm` crate. The binary links only glibc.
3. **No tokio and no reqwest.**
   - The network runs on two plain threads, using `ureq` 3 (blocking): one for the snapshot and the
     stream, one for commands.
   - TLS is rustls with the **pure-Rust graviola provider**. `ring` and `aws-lc` need a C cross
     compiler, while graviola uses the Cortex-A53's AES/PMULL/SHA2 instructions, which the H618 has.
   - Roots come from `webpki-roots`.
4. **3D:** our own glow renderer instead of three-d, with one mesh per level.
5. **Dev backend:** headless screenshots (`DISPLAY_SCREENSHOT`) on the Pi itself, instead of winit.
   A desktop window is left for later.
6. **E2E:** against a fake display API on the Pi (fixtures, SSE, command echo), then against
   production with a real token.

## Tasks

### T1 — Contract types + vendored fixtures [display]
- `scripts/vendor-contract.sh` copies `libs/display-contract/fixtures` → `contract/fixtures`, plus a
  `--check` drift mode.
- `src/contract.rs`: serde types for snapshot, stream events and command. Unknown fields are ignored, and
  an unknown kind or role becomes `other`.
- Tests: every fixture deserializes; an unknown topic is skipped, not an error.

### T2 — Configuration [display]
- `src/config.rs`: `/etc/domotic-display/display.env` plus env overrides.
- Fail closed:
  - `https` is required except for loopback;
  - the token must look like `dsp_…`;
  - `CONNECTION=cloud` is the only mode in F3; `hub` and `auto` are refused until F5.
- Tests: valid, missing token, http to a remote host, unknown mode.

### T3 — Home state [display]
- `src/model.rs`: the snapshot plus live data.
  - Applies `sensor.data`, `device.availability`, `home.status` and `display.model.changed`.
  - Marker status: on, off, alert or offline.
  - Pending commands, with optimistic values cleared by data or a timeout.
- Tests: events applied, unknown device ignored, status rules.

### T4 — SSE parsing + stream thread [display]
- `src/sse.rs`:
  - a pure line parser for `data:` and `retry:` lines, comments and multi-line data;
  - a thread that reconnects with backoff (1→30 s).
- 401 or 403 → `Unlinked`.
- Tests: the parser covers chunk boundaries and `\r\n`.

### T5 — API client [display]
- `src/api.rs`, with limits on every call:
  - snapshot with `If-None-Match` (304 keeps the cache), at most 4 MB;
  - command POST;
  - plan image GET, at most 6 MB;
  - timeouts.
- Errors: `Unauthorized`, `Network`, `Server`.
- Tests: building requests and mapping status codes (no network).

### T6 — Cache [display]
- `src/cache.rs` in `/var/lib/domotic-display`:
  - `snapshot.json`, `plan.img`, `data.json`;
  - atomic writes (temp file + rename);
  - live data at most once a minute;
  - wiped on unlink.
- Tests with a temp dir.

### T7 — i18n [display]
- `locales/{en,es,fr}.json` embedded in the binary, with lookup and fallback to en.
- Test: the three files have the same keys.

### T8 — Commands + PIN [display]
- `src/command.rs` builds absolute commands from a toggle, slider or enum, with a fresh `requestId`.
- Critical actions need confirmation, plus the PIN when `DISPLAY_PIN` is set.
- Refused without `allowControl` or `allowCritical`.
- Tests.

### T9 — Screen power [display]
- `src/power.rs`, a pure state machine:
  - an idle timeout;
  - the off button;
  - the first touch while off wakes the screen and the whole touch is swallowed.
- Tests.

### T10 — UI shell [display]
- Theme from `palette.ui`.
- Top bar: tabs, connection pill (Cloud / Offline), the drawn ⏻ button.
- Screens: "linking…", "unlinked".
- `src/ui/*`.

### T11 — Plan view [display]
- Image mode: JPEG or PNG decoded with `image` (pure Rust), markers at `pos2d` %.
- Layout mode: rooms filled by ear-clipping (concave rooms), walls, openings, labels, markers at
  `shapes.devices`.
- Pan by drag; +/−, double tap, fit.
- Level picker.

### T12 — Quick panel [display]
- Primary toggle, numeric slider (sent on release), enum buttons, readings.
- Feedback: pending, error code.
- Confirmation dialog for critical actions, with a PIN keypad.

### T13 — App loop + wiring [display]
- `src/app.rs`: the network and command threads feed the UI loop through a channel.
- Redraws only on events.
- 401 → unlinked: wipe the cache and show it.
- Starts from the cache.

### T14 — 3D view (F4) [display]
- `src/scene3d.rs`:
  - one mesh per level (floors triangulated, boxes as cuboids with role or explicit colours);
  - an orthographic camera with 4 azimuths, + drag and +/− zoom;
  - markers projected from `place3d`;
  - level filter.
- Tests for the mesh build (pure).

### T15 — Verify on the Pi
- A fake API on the Pi (`scripts/fake-api.py`, loopback http).
- Run with `DISPLAY_SCREENSHOT`, check each screen.
- Measure RSS, fps and idle CPU.
- Then production with a real token from the web, once the user has deployed F1.

## Verification
- `cargo fmt --check`, `cargo clippy --all-targets -D warnings` and `cargo test` in `stack-client/display`.
- Contract drift: `scripts/vendor-contract.sh --check`.
- Budgets on the Zero3: RSS ≤ 90 MB (the spike baseline is 80, mostly Mesa), 0 % CPU idle, ≥ 20 fps in 3D.

## Risks
- **graviola is newer than ring.** It is limited to the TLS client, against our own API with webpki
  roots. If it fails, fall back to ring built with zig in CI.
- **Concave rooms:** ear-clipping handles simple polygons. Self-intersecting ones are drawn as outline
  only.

## Status (2026-12-05)

T1–T15 are done, except the production run, which needs a real token after F1 is deployed.

**Verified on the Zero3 (192.168.1.71) against `scripts/fake-api.py`, with screenshots from the app's
debug hooks:**
- Plan in layout mode and in image mode; the strip shows devices that are not on the plan.
- Quick panel. Commands: the optimistic pending state, then the device's report on the stream.
- Critical action: confirmation, PIN keypad, right PIN → `UNLOCK` sent; wrong PIN → nothing sent.
- After 3 wrong PINs the dialog waits 30 s (doubling up to 5 min), with a countdown.
- 3D: cutaway walls facing the camera; rotation.
- Revoking the token (401) → the "unlinked" screen, and the cache is wiped.
- Start without network → draws from the cache and reconnects with backoff.
- Idle: RSS 84 MB (budget 90; mostly Mesa), CPU 0.1 % (3 ticks in 30 s), 712 MB free on the Pi.

**Additions found while testing:**
- The PIN attempt guard (`command::PinGuard`).
- Cache files are 0600 inside the 0700 dir.
- Housekeeping readings (battery, link quality, voltage) are not shown as chips on the map.

**Not verified:** a real touch on the panel. The USB touch controller of the test unit drops off the
bus, so the tests used injected taps through `DISPLAY_DEBUG_DIR/tap`. Also not verified: the HDMI
power-off behaviour on the real screen, and fps while dragging in 3D (the spike measured the
pipeline).

## Review (methodology phase 4)

The `code-reviewer` and `security-reviewer` agents ran on the F3/F4 diff. Every finding was fixed,
with a test where the logic is pure.

**Security:**
- **High:** a small image file claiming huge dimensions decoded to about 1 GB, and because it was
  cached before decoding, the app crashed in a loop.
  - Fix: `image::Limits` (8192 px, 96 MiB); `thumbnail` instead of `resize`; cache only after the
    image decodes; a cached image that fails is dropped.
- **Medium:** a typed PIN survived the screen turning off.
  - Fix: the confirmation is cleared when the screen goes off, and expires after 60 s.
- **Medium:** the debug hooks had no guards.
  - Fix: cargo feature `debug-hooks`, off in the .deb (checked: the release binary has no hook
    code); a private 0700 directory owned by the process's user; values outside 0..1 refused; a
    0600 screenshot written with `create_new`.
- **Low:**
  - The PIN lockout reset on reboot. The failure count is now persisted (no clock to trust at boot:
    a restart starts the full wait again).
  - Userinfo was accepted in the image URL.
  - The SSE parser buffered without a limit; events are now capped at 1 MiB and dropped whole.
  - A critical `Set` did not say which value it would send.
- **Hardening:** no proxy from the environment; `Config`'s `Debug` hides the token and the PIN;
  `wipe` removes temp files; an image download in flight cannot write the cache after an unlink.

**Code:**
- **High:** the same PIN finding as above.
- **M1:** the strip of devices not on the plan only showed 4. It now scrolls by dragging (egui only
  does that on `Event::Touch`, so `ScrollSource::ALL`), and a home with no plan shows every device
  in a grid.
- **M2:** numeric `moisture` / `gas` readings raised false alerts; only binary readings alert now.
- **M3:** a failed plan image was never retried; now with backoff from 30 s to 10 min, and https
  redirects are followed (images carry no token).
- **M4:** an older snapshot overwrote newer stream data; the newer `updatedAt` wins.
- **M5:** the pending state expired before the command's timeout.
  - It now stays while the command is in flight, plus 5 s for the report.
  - Commands time out after 8 s.
  - A command that waited more than 10 s in the queue is dropped.
  - A loss after sending reads as "uncertain", not "not sent".
- **B1:** rotation ran backwards; it now uses the web's convention.
- **B2:** an expired command error now asks for a redraw, and pings no longer redraw.
- **B3:** pending values add up per device and are cleared by `requestId`.
- **B4:** the snapshot is cached from the fetch thread, so no fsync on the UI thread.
- **B6:** the app no longer crashes without the 3D renderer; the tab is hidden.
- **B7:** with no home to draw, the snapshot is retried every 15 s.

**Left as is:** a test harness for `Runtime::handle` with channels (B8). The pure parts it calls are
tested; the wiring was checked on the device.

## F6 packaging (2026-12-05)

- `scripts/package-deb.sh` builds `domotic-display_<v>_arm64.deb` with `dpkg-deb`.
- `packaging/`: two systemd units, a udev rule (no autosuspend for the WCH touch), maintainer
  scripts, `display.env.example`.
- The app runs as `domotic-display` with no capabilities, `DevicePolicy=closed` (DRM and input
  only), `LoadCredential` for the 0600 `display.env`, and `MemoryMax=256M`.
- `domotic-display touch-watch` (root, no network): re-enumerates the USB hub named in
  `TOUCH_USB_RESET` when the touchscreen has been missing for 20 s, with retries from 60 s to 15 min.
- CI job `display`: contract drift, fmt, clippy, tests, an aarch64 build with cargo-zigbuild
  (glibc 2.36), and the .deb as an artifact. `make verify-display` (also in `verify-full`).
- **Verified on 192.168.1.71:**
  - `dpkg -i` worked; both units ran, without root and with the GPU.
  - A remote cold boot brought the units up and tty1 handed over.
  - The watchdog brought the touch back.
  - Cache files were 0600 under `/var/lib/domotic-display`; the cgroup held 28 MB at start.
- **Pending:** the 48 h RSS soak; CI's first run (zigbuild + .deb on GitHub's runner).

