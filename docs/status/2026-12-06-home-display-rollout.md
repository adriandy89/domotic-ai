# Home display: rollout of hub mode (2026-12-05/06)

Spec: `docs/superpowers/specs/2026-12-05-home-display-design.md`.
Plan: `docs/superpowers/plans/2026-12-05-home-display-f5-hub.md`.
How-tos: `stack-client/edge/README.md` ("Display hub") and `stack-client/display/README.md`.

## What to deploy, per change

| Commit | Platform | Edge (the zigbee Pi) | Display Pi |
|---|---|---|---|
| `6be617d` F5 hub mode | **api + mqtt-core**: `displayDevices` in the bundle, republished on device changes; `validateCommand` fix | new engine image (hub code, off by default) | new `.deb` (hub client, ACL check) |
| `6e4e756` settings off the panel, no echo flicker | **api** (the display view) | nothing (vendored types only) | new `.deb` |
| `feat/display-device-photos`: device pictures, popover on tap | **api** (`image` in the snapshot) | nothing | new `.deb` |
| `feat/display-devices-tab`: the devices tab (cards by room, filters) | **api** (`room` in the snapshot) | nothing | new `.deb` |
| `feat/display-sensor-states`: sensor states in words and glows, translations, 3D lenses, plugs no longer "locks" | **api**: `on`/`off` of binary readings; the kind `plug` | nothing (vendored protocols only, re-vendored) | new `.deb` |

No Prisma migration in any of them. Order: the platform first, then the edge, then the display. The
steps for the edge are in its README ("Updating an edge that already runs", "Order of a
rollout").

## State

- Platform: `6be617d` deployed. `6e4e756` still to deploy (api): until then the panel still shows
  device settings such as power-on behaviour.
- Edge, in production:
  - the engine is built from `6be617d`;
  - the ACL is on, and zigbee2mqtt, lan-bridge, the engine and the cloud bridge were checked after it;
  - the display's user exists, and `DISPLAY_HUB_ENABLED=true`;
  - its compose uses the external `zigbee` network, so only the two hub lines were added to it.
- Display Pi:
  - runs the `.deb` from `feat/display-devices-tab` with `CONNECTION=auto`:
    - the popover and the devices tab work;
    - the markers keep their icons until the api sends `image`;
    - the cards are one grid until the api sends `room`;
  - its log says the hub is healthy, and states and commands go through it;
  - its old, unrelated `kiosk.service` was disabled.

## Rollback

Every file changed on the Pis has a copy next to it:
- `*.prehub`;
- `rules-engine.prehub`;
- an `edge-backup-20261205-prehub.tar.gz` tarball;
- the image tag `edge-edge-rules-engine:pre-hub`;
- on the display, `display.env.prehub`.

The README rollbacks apply as they are:
- **ACL:** remove `acl_file` and recreate mosquitto;
- **hub:** `DISPLAY_HUB_ENABLED` unset, then recreate the engine;
- **display:** the old `display.env`, then restart it.

## Open

- Deploy the api (`6e4e756` and the pictures), then check from the display:
  - a light: one change, no flicker;
  - the pictures on the markers;
  - the devices tab grouped by room.
- Decide `isLockAction` for zigbee `child_lock`:
  - plugs with a child lock are "locks", so critical;
  - since `feat/display-sensor-states` they show as plugs, but they still need a MANAGER/ADMIN
    and the display's confirmation.
- F7: per-display credentials (dynsec) and TLS to the hub. Until then:
  - critical actions go through the platform only;
  - a display's password lets anyone act as that display on the hub.
- 48 h memory soak on the display Pi.
- PRs for the display branches.
