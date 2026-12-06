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
the same. With `CONNECTION=cloud` the display talks only to the platform. With `auto`, it uses the
home's hub while it is up (see "Hub mode").

**Updating:** `apt install ./domotic-display_<version>_arm64.deb` over the old one. It keeps
`display.env` and the cache, and restarts both services.

**Logs:** `journalctl -u domotic-display -u domotic-display-touch`.

**Names on the maps.** The «Aa» button, above the zoom buttons of the plan and the 3D view,
shows or hides the devices' names under their markers, for both views at once. Hidden, only
the icons and pictures are left, and tapping a marker still opens its popover. The choice is kept
across restarts and updates (`prefs.json` in the cache directory), and unlinking keeps it.

**What a marker's colour says.** Under each marker there is only its name. What is going on is
the soft glow around it and its ring, as on the web:

| Glow and ring | When |
|---|---|
| warm yellow | switched on |
| amber | open (a door, a window) |
| blue | someone there, a vibration |
| red, beating | smoke, a leak, gas, tampering |
| dim grey | offline |
| none, grey ring | all calm: closed, nobody, OK, off |

Only an alarm beats, so only then does the screen repaint by itself. The popover, the cards and
«Details» say the state in words: «Abierto», «Cerrado», «Detectado», «Despejado», «¡Fuga!»,
«¡Alarma!», «OK». A zigbee2mqtt `contact` is open when `false`. The platform sends a binary
reading's on/off values when the device declares them (zigbee2mqtt, an HA `payload_on`). A value
that is neither of them, such as `true` stored for a declared "ON", is read as before: smoke that
is `true` is never «OK». A platform from before them still gets the contact right. Settings and
values are translated, for example «Sensibilidad: Medio» and «Batería baja: No». An unknown value
shows readable, never a symbol the font lacks.

**Lenses in 3D.** The layers button, above «Aa», picks a lens:
- «Presencia» paints blue the floor of each room where someone is;
- «Seguridad» paints red each room with a door or window open, a lock unlocked, smoke, a leak or gas.

A legend at the top left says what the colour means now, for example «Hay alguien» or «Todo
cerrado, sin alertas». A device tints the room it stands in, so only devices placed in a room of
the 3D layout tint a floor. The legend looks at the whole home: a window open outside every room
still makes it say «Abierto o alarma», never «Todo cerrado». The lens is off by default; once
picked, it is kept like the names.

**Tapping a device** on the plan, in 3D or in the strip opens a small popover by it, as in the web:
- its name and state;
- its main button, or a sensor's main value;
- «Details».

The popover goes above the marker, else below its name, else beside it, always on screen. A tap
elsewhere, the same marker, another tab or the screen going off closes it. Critical actions still
ask for confirmation (and the PIN).

**The devices tab** shows every device as a card, by room. The rooms come from the web's
layout, and the devices outside every room come last, under "No room". A row of chips above
filters them: On, Alerts, Offline, and by kind (Lights, Plugs, Blinds, Climate, Media, Security,
Sensors). Each chip shows its count, and only the chips that match some device appear.

A card shows:
- the device's picture or icon, its name and its state;
- its control: a switch, an action button for locks and blinds, or a sensor's value;
- «Details», which opens the side panel.

Behaviour:
- Tapping the card itself opens the panel too. Only the switch or the action button send
  anything, and critical actions still ask first.
- Three cards fit across the screen, two when the panel is open.
- A home without a plan opens on this tab.
- When the screen turns off, the filter goes back to «All» and the panel closes.
- Platforms older than the rooms send none: one grid without headings.

**Device pictures.** A zigbee device's marker shows its model's picture from zigbee2mqtt.io: the
platform sends the URL in the snapshot's `image`, and older platforms send none. Without a picture
(wifi, Home Assistant, unknown model, failed download) the marker shows its icon.
- Pictures are downloaded once, https only, without the token, at most 512 KB each.
- They are cached in `photos/` under the cache directory, so hub mode shows them without internet.
- Pictures no longer in the snapshot are deleted; at most 200 are kept.
- A failed download is tried again after 30 minutes.

**The panel** opens from «Details». It shows a device's main button (on/off, lock/unlock, open/close), then its controls
(brightness, colour temperature, position…). Device settings that zigbee2mqtt marks as `config`
(power-on behaviour, do not disturb, indicator mode…) stay in the web: their "on"/"off" read as the
device's own switch. A sent value shows until the device reports that same value, or for 10 s at
most. A report of another value does not undo it at once (some bulbs echo their old state first);
after the wait, what the device says stands.

**A colour light** (zigbee) shows the web's swatches under its brightness: six colours, then three
whites. A tap sends `{"color": {"hex": …}, "state": "ON"}`, so a light that was off turns on in
that colour. The platform turns the hex into the bulb's own format (`x`/`y`…), and any report of
the colour confirms it. Only the swatch on its way is ringed; the bulb's current colour is not
guessed. Home Assistant lights have no colour yet: their adapter does not read it.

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

## Hub mode (without internet)

The home's edge (`stack-client/edge` with `DISPLAY_HUB_ENABLED=true`) can serve the display over
MQTT on the LAN: states and commands keep working when internet or the platform is down. The hub
can run on the same Pi or another one. The web admin generates both halves when the display is
created with "Through the home hub":

- the display's `display.env` (`CONNECTION=auto` and the `HUB_*` lines);
- the steps for the hub (its broker user and the ACL: see `../edge/README.md`, "Display hub").

**Which path.** Only one path is in use at a time:

| `CONNECTION` | Hub up | Hub down, platform up | Both down |
|---|---|---|---|
| `auto` | hub ("Local") | platform ("Nube") | read-only, from the cache |
| `hub` | hub ("Local") | read-only | read-only |
| `cloud` | platform | platform | read-only |

- "Up" means connected, with the engine's retained `hub/status` saying `online`, and the broker's
  ACL on. The engine's LWT turns `hub/status` `offline` within seconds when the engine dies.
- **ACL check.** Right after subscribing, the display publishes a probe to its own answer topic,
  which the hub's ACL forbids it to write. A broker that drops it is guarded. One that sends it
  back has no ACL, so anyone on it could answer for the hub: the display logs it once, leaves,
  and stays on the platform (it tries again every 30 s).
- While the hub is the path, the platform's live events are ignored. Between the hub's state and
  a snapshot's, the newer one wins by its timestamp, so a snapshot that arrives late does not
  undo what the hub said.
- Moving from the hub to the platform fetches a fresh snapshot.
- The home's layout, names and permissions always come from the platform's snapshot, cached on disk.

**Commands through the hub.**

- They carry absolute values (never `toggle`) and a `requestId`; the hub takes each `requestId`
  once (for 24 h, across restarts), so a retry does not act twice.
- The hub checks the display's permissions again (from the signed bundle), whatever the display
  asked for, and only for the devices the platform lists for displays.
- **Locks and alarms never go through the hub**, whose password crosses the LAN in clear. With the
  platform up they go through it; offline the display says it cannot (`HUB_NO_CRITICAL`).
- An answer not back within 8 s shows "uncertain", since the device may have acted.
- A command is sent only while the hub is up; it is never queued for later.

**Not yet.**

- Finding the hub by mDNS: set `HUB_HOST`.
- TLS to the hub: plain MQTT with a password on the LAN. Anyone with a display's password can act
  as that display on the hub.
- The platform handing the display its hub settings (spec F7).

**An existing display.** The web shows the hub lines only when a display is created with
"Through the home hub". To move a display that already runs:

1. A password for it: `openssl rand -base64 24`, or the web's lines for a new display.
2. On the hub, its user and ACL entry (`../edge/README.md`, "Display hub"). The user is
   `display-` and the first 8 characters of the display's id, which is in the edge's bundle.
3. In `/etc/domotic-display/display.env`: `CONNECTION=auto` and the lines
   `HUB_HOST`, `HUB_PORT`, `HUB_MQTT_USER`, `HUB_MQTT_PASS`. Keep a copy of the old file.
4. `systemctl restart domotic-display`. Rollback: the old file and a restart.

**What the log says.**

| Line | Meaning |
|---|---|
| `hub: connected to …` | the broker took the password |
| `hub: healthy, states and commands go through it` | the engine is up and the ACL is on: the pill says "Local" |
| `hub: its broker lets this display write what it must not (no ACL): not used` | the hub's mosquitto has no `acl_file`: the display stays on the platform |
| `hub: not healthy, now …` | the engine stopped (its LWT) or the LAN dropped; the display moved to the platform, or to read-only |
| `hub: <error>` (logged once until it reconnects) | the broker's error: a refused connection is a wrong `HUB_HOST`/`HUB_PORT`, "not authorized" a user or password the hub's `passwords` does not have |

**Test against a real hub.** An ignored test drives a hub end to end: it subscribes, receives the
states, and sends a command:

```bash
HUB_E2E=host:port:user:pass:homeUniqueId:displayId cargo test hub_e2e -- --ignored --nocapture
```

## display.env

Unknown or malformed values stop the app with an error on screen; it never guesses a default.

| Variable | Meaning |
|---|---|
| `CENTRAL_API_URL` | The platform origin: https (http only for `localhost`) |
| `DISPLAY_TOKEN` | `dsp_…`, from the web admin |
| `CONNECTION` | `cloud` (default), `auto` (the hub while it is up, else the platform) or `hub` (the hub only). `auto` without `HUB_HOST` is `cloud`; `hub` without it is an error |
| `HUB_HOST` | The hub: a name or an IP (`[::1]` for IPv6), no scheme, no port |
| `HUB_PORT` | Default 1883 |
| `HUB_MQTT_USER`, `HUB_MQTT_PASS` | The display's user on the hub's broker: both or neither |
| `DISPLAY_LANG` | `en`, `es` or `fr` |
| `DISPLAY_PIN` | 4–8 digits, asked before locks and alarms. After 3 wrong tries the dialog waits 30 s, doubling up to 5 min |
| `SCREEN_IDLE_MINUTES` | Turn the screen off after this long without touches (default 5, `0` = never) |
| `SCREEN_OFF` | `dpms` (default), `crtc`, or `black` if the panel shows "No signal" |
| `KMS_MODE` | `WxH`, when the preferred mode is not the panel's sharp one |
| `TOUCH_DEVICE` | `/dev/input/eventN`, when the one found is wrong |
| `TOUCH_SWAP_XY`, `TOUCH_INVERT_X`, `TOUCH_INVERT_Y` | `1`, to match a rotated panel |
| `TOUCH_USB_RESET` | The USB hub to re-enumerate when the touchscreen has been missing for 20 s (`1-1`: see `lsusb -t`). Retries wait 60 s, doubling up to 15 min. **Not a hub that also carries the Zigbee coordinator**: resetting the hub disconnects everything on it |
| `DISPLAY_STATE_DIR` | The cache (default `/var/lib/domotic-display`) |
