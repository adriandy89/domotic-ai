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

## Install on the Pi

Tested on an Orange Pi Zero 3 with Armbian trixie minimal (kernel 6.18, Mesa 27, Panfrost).

1. **GPU:** `ls /dev/dri` must list `card0` and `renderD128`. If `renderD128` is missing, enable
   the GPU in `armbian-config` (some images ship with it off).
2. **Memory:** keep zram on (Armbian's default), since the board is shared with zigbee2mqtt and the edge.
3. **Power:** give the panel its own 5 V supply. Powered from the Pi's USB port it browns out: `dmesg`
   shows HDMI `plugout`/`plugin` and the touch controller drops off the bus.
4. **Package:** CI builds `domotic-display_<version>_arm64.deb` (artifact `domotic-display-deb`),
   or build it with `scripts/build-pi.sh && scripts/package-deb.sh`. Then
   `apt install ./domotic-display_<version>_arm64.deb`. It needs `libegl1`, `libegl-mesa0` and
   `libgbm1`, all from Mesa.
5. **Link:** in the web admin, Homes → the home → Displays → New display. Paste the `display.env`
   it shows (once) into `/etc/domotic-display/display.env` with `chmod 600`. Then
   `systemctl restart domotic-display`.

What the package installs:
- `domotic-display.service` runs the app as the `domotic-display` user (groups `video`, `render`,
  `input`), with no capabilities. It can reach only the GPU, the touchscreen and the network.
  - It takes tty1 over from the login prompt, and does not start until `display.env` exists.
  - systemd hands it a private copy of `display.env` (`LoadCredential`), so the token stays root-only.
  - The cache is in `/var/lib/domotic-display` (0700).
  - Memory is capped at 256 MB.
- `domotic-display-touch.service` (root, no network) is the touchscreen watchdog: see `TOUCH_USB_RESET`.
- A udev rule that turns off USB autosuspend for the WCH `1a86:e5e3` touch controller.
- `apt purge domotic-display` deletes the token and the cache too.

**Topologies.** Same Pi as zigbee2mqtt and the edge (T1), or a Pi of its own (T2): the install is
the same. In both cases the display talks only to the platform (`CONNECTION=cloud`). The local hub
mode comes later (spec F5).

**Logs:** `journalctl -u domotic-display -u domotic-display-touch`.

## Run by hand (development)

```bash
./domotic-display               # the display (config: /etc/domotic-display/display.env)
./domotic-display info          # outputs, modes, touchscreen
./domotic-display spike         # F0 spike: plan/3D tabs, markers, ⏻, wake on touch
./domotic-display touch-watch   # the touchscreen watchdog (root)
python3 scripts/fake-api.py contract/fixtures/snapshot.v1.json [--image]   # a fake platform on 127.0.0.1:8099
```

`DISPLAY_ENV_FILE` points at another `display.env`.

**Test hooks.** A build with `FEATURES=debug-hooks scripts/build-pi.sh` reads `DISPLAY_DEBUG_DIR=dir`.
`dir` must be absolute, `chmod 700`, and owned by the user running the app. Then:
- `touch dir/shot` saves the screen to `dir/screen.ppm`;
- `echo "0.5 0.5" > dir/tap` taps there, in normalised x y.

Whoever can write that directory drives the touchscreen, locks included. So the `.deb` and CI builds
leave the hooks out, and ignore the variable.

## display.env

Unknown or malformed values stop the app with an error on screen; it never guesses a default.

| Variable | Meaning |
|---|---|
| `CENTRAL_API_URL` | The platform origin: https (http only for `localhost`) |
| `DISPLAY_TOKEN` | `dsp_…`, from the web admin |
| `CONNECTION` | `cloud` (`auto` behaves as cloud until the hub mode exists) |
| `DISPLAY_LANG` | `en`, `es` or `fr` |
| `DISPLAY_PIN` | 4–8 digits, asked before locks and alarms. After 3 wrong tries the dialog waits 30 s, doubling up to 5 min |
| `SCREEN_IDLE_MINUTES` | Turn the screen off after this long without touches (default 5, `0` = never) |
| `SCREEN_OFF` | `dpms` (default), `crtc`, or `black` if the panel shows "No signal" |
| `KMS_MODE` | `WxH`, when the preferred mode is not the panel's sharp one |
| `TOUCH_DEVICE` | `/dev/input/eventN`, when the one found is wrong |
| `TOUCH_SWAP_XY`, `TOUCH_INVERT_X`, `TOUCH_INVERT_Y` | `1`, to match a rotated panel |
| `TOUCH_USB_RESET` | The USB hub to re-enumerate when the touchscreen has been missing for 20 s (`1-1`: see `lsusb -t`). Retries wait 60 s, doubling up to 15 min. **Not a hub that also carries the Zigbee coordinator**: resetting the hub disconnects everything on it |
| `DISPLAY_STATE_DIR` | The cache (default `/var/lib/domotic-display`) |
