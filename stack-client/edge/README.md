# Edge Stack (offline-first) — opt-in

The **edge stack** makes a home keep working when it loses internet. It runs a local
MQTT broker (**mosquitto**) plus an autonomous **edge-rules-engine**, so rules marked
`run_offline`, schedules and the care watchdog keep firing without the central backend.

> ⚠️ **This is the only non-upstream component of `stack-client`.** The rest of
> `stack-client/` is just docker-compose + config over official upstream images (see
> [../README.md](../README.md)). The `edge-rules-engine` is Domotic-AI code, kept as a
> **self-contained project** under [`./rules-engine`](./rules-engine) so it never mixes
> with the central platform (`apps/`, `libs/`). It reuses the platform's pure evaluation
> logic via a vendored copy (see that project's README).

Deploy this **only** on homes with `edge_enabled = true`.

## How it changes the data flow

```
Before (central-only):
  zigbee2mqtt ──(internet)──▶ TBMQ ──▶ mqtt-core ──▶ rules-engine (central)

After (edge):
  zigbee2mqtt ──▶ mosquitto (LOCAL) ──▶ edge-rules-engine (local rules)
                       │
                       └──bridge store-and-forward──▶ TBMQ (central, when online)
```

`mosquitto` uses the **same topics** zigbee2mqtt used directly against TBMQ
(`home/id/{unique_id}/...`), so the central `mqtt-core` needs no changes — only _who_
talks to TBMQ from the home changes (the bridge instead of zigbee2mqtt directly).

## Setup

1. **Credentials + config.** Copy `.env.example` → `.env` and fill the per-home values
   from the dashboard (Integrations → Edge).

2. **Local broker passwords.** Create the mosquitto password file with the engine's
   local client, then **add** every client that will publish locally — at minimum
   zigbee2mqtt's user (the home `unique_id`, with the same password it already used
   against TBMQ). Do this **before** `docker compose up`: the compose bind-mounts
   `./mosquitto/passwords`, and if it doesn't exist docker creates a _directory_ in its
   place and mosquitto crash-loops with `Error: Unable to open pwfile`.

   ```bash
   # engine user — -c CREATES the file (and overwrites it if it exists!)
   docker run --rm -it -v "$PWD/mosquitto:/m" eclipse-mosquitto:2-openssl \
     mosquitto_passwd -c /m/passwords "$EDGE_MQTT_USER"
   # zigbee2mqtt user — no -c, APPENDS to the file
   docker run --rm -it -v "$PWD/mosquitto:/m" eclipse-mosquitto:2-openssl \
     mosquitto_passwd /m/passwords "$HOME_UNIQUE_ID"

    # Important: only the broker's user (uid 1883 in the image) may read it.
    # mosquitto_passwd leaves it owned by root: run this again after each change.
    chown 1883:1883 mosquitto/passwords && chmod 600 mosquitto/passwords
   ```

3. **Bridge credentials.** In `mosquitto/mosquitto.conf`, replace `HOME_UNIQUE_ID`,
   `HOME_MQTT_PASSWORD` and `your-tbmq-server.com` with the home's values (the same
   `unique_id`/password zigbee2mqtt already used against TBMQ).

4. **Repoint zigbee2mqtt to the local broker.** In
   `../zigbee/zigbee2mqtt-data/configuration.yaml` change:

   ```yaml
   mqtt:
     server: mqtt://mosquitto:1883 # was: mqtt://your-tbmq-server.com:1883
   ```

   Keep the same `user`/`password`/`client_id`/`base_topic`, and make sure that user is
   in the local password file (step 2) — mosquitto has `allow_anonymous false`.

   The container name `mosquitto` only resolves if both containers share a docker
   network, so join zigbee2mqtt to the `edge` network with the override shipped in the
   zigbee stack:

   ```bash
   cd ../zigbee
   cp docker-compose.edge.yml docker-compose.override.yml
   ```

   This is **reversible**: delete `docker-compose.override.yml`, point `server` back at
   TBMQ and recreate to disable the edge path.

5. **Start it** — the edge stack **first** (it creates the `edge` network the override
   declares as external), then recreate zigbee2mqtt:
   ```bash
   docker compose up -d
   cd ../zigbee && docker compose up -d --force-recreate
   ```

## What works offline

| Feature                                       | Offline                                       |
| --------------------------------------------- | --------------------------------------------- |
| Rules `run_offline` with a **COMMAND** result | ✅ local                                      |
| Schedules `run_offline`                       | ✅ local cron                                 |
| Watchdog (care/absence)                       | ✅ local — no false positives from the outage |
| Manual control from the dashboard             | ❌ needs the backend                          |
| Notifications (Telegram/email)                | ❌ delegated to central on reconnect          |
| AI assistant                                  | ❌ needs the backend                          |
| Historical telemetry                          | ⏳ buffered, delivered on reconnect           |

## Display hub (home touchscreens) — optional

With `DISPLAY_HUB_ENABLED=true` in `.env`, the engine also serves the home's touch displays
(`stack-client/display`) over the local broker. A display with `CONNECTION=auto` uses the hub
while it is up, so states and commands keep working without internet, and the platform
otherwise. **Off by default:** without the variable the engine publishes nothing new and
installs no LWT.

What the hub does (all topics under `home/id/{home}/edge/display/`):

| Topic | Direction | Payload |
| --- | --- | --- |
| `hub/status` | hub → displays, retained, LWT | `{"status":"online","version":1}` / `{"status":"offline"}` |
| `state/{protocol}/{uniqueId}` | hub → displays, retained | `{data, online, updatedAt}` |
| `{displayId}/cmd` | display → hub | `{requestId, protocol, uniqueId, command}` |
| `{displayId}/res/{requestId}` | hub → that display | `{requestId, ok, code?}` |

- **Devices:** the platform lists, in the signed bundle (`displayDevices`), the home's enabled
  devices a display may see and use. The hub publishes states and runs commands for those only;
  their attributes come from the retained `zigbee/bridge/devices` and `discovery/#`. States are
  normalised as mqtt-core does (zigbee, HA per entity and aggregate, availability), and one over
  32 KiB is not published. A device disabled or removed in the web drops out with the next
  bundle: the platform republishes it on every device change. **This needs the platform
  version that sends `displayDevices`:** with an older bundle the hub serves no device at all
  (`DEVICE_NOT_FOUND`), never every device.
- **Commands**, checked in this order:
  1. the display is in the signed bundle (`UNKNOWN_DISPLAY`);
  2. a `requestId` already answered within 60 s gets the same answer again, and one still
     running gets none (its answer is on its way);
  3. at most 20 commands per 10 s per display (`RATE_LIMITED`);
  4. the request is well formed: short ids, at most 8 keys, 8 levels and 16 KiB, no
     `__proto__`-style keys (`INVALID_REQUEST`);
  5. a `requestId` is taken once for 24 h, across restarts (SQLite; `DUPLICATE_REQUEST`);
  6. no `toggle`, only absolute values (`INVALID_COMMAND`);
  7. the device is in `displayDevices` and known locally (`DEVICE_NOT_FOUND`);
  8. the display's permissions from the bundle, with the platform's own policy, vendored
     (`FORBIDDEN_CONTROL`). **Nothing critical (locks, alarms) runs through the hub**, even for
     a display allowed to: its password crosses the LAN in clear. The hub answers
     `HUB_NO_CRITICAL` and the display sends those through the platform, or tells the user it
     cannot while offline (`FORBIDDEN_CRITICAL` if the display may not at all);
  9. every topic stays inside the home and outside `edge/` (`INVALID_COMMAND`).

  The command is then published with PUBACK, waiting 5 s at most, and never queued while the
  broker is away (`PUBLISH_FAILED`). Retained commands are ignored.
- **Audit:** executions are kept in SQLite (5000 at most) and uploaded to
  `/api/v1/edge/display-commands`.
- **Liveness:** a display counts the hub as up only while `hub/status` says `online`. The LWT
  turns it `offline` when the engine dies, even if mosquitto is still up (keepalive 10 s with
  the hub on).
- **Nothing goes up to TBMQ:** none of these topics matches the bridge's `in`/`out` patterns
  (test `rules-engine/src/display-hub/topics.spec.ts`).

**Setup.** The web admin generates everything (Homes → Displays → New display → "Through the
home hub"): the display's `display.env`, and these steps for this Pi, in this order:

1. `mosquitto/acl`: the engine (`EDGE_MQTT_USER`, `edge-rules` by default) and the home's own
   user keep `readwrite home/id/{home}/#`. The display may only read `…/edge/display/state/#`,
   `…/edge/display/hub/status` and its own `…/edge/display/{displayId}/res/#`, and write its
   own `…/edge/display/{displayId}/cmd`.
2. `acl_file /mosquitto/config/acl` in `mosquitto.conf`, and the `./mosquitto/acl` volume in
   `docker-compose.yml`.
3. `DISPLAY_HUB_ENABLED=true` in `.env`.
4. The display's user in `mosquitto/passwords`: `mosquitto_passwd` without `-b` (it asks for
   the password, so it stays out of the shell history) and without `-c`. Then give both files
   to the broker's user: `chown 1883:1883 mosquitto/passwords mosquitto/acl && chmod 600
   mosquitto/passwords mosquitto/acl`.
5. `docker compose up -d --force-recreate mosquitto edge-rules-engine`.

**Careful with the ACL.** With an `acl_file`, mosquitto checks *every* local user: a user
missing from it can no longer publish or subscribe, and zigbee2mqtt or lan-bridge go deaf. List
the users first (`cut -d: -f1 mosquitto/passwords`) and give each one its entry. After turning
it on, check that:

- zigbee2mqtt still publishes (the dashboard updates);
- a command from the dashboard still reaches a device (the bridge's `in` direction);
- the engine logs `Subscribed`.

Rollback: remove `acl_file` and recreate mosquitto. **Without the ACL, displays stop using the
hub:** on connecting, a display publishes a probe to its own answer topic, which the ACL
forbids. If the probe comes back, the broker has no ACL (anyone could answer for the hub), so
the display logs it once and stays on the platform.

**Security.** The hub uses plain MQTT on the LAN, with a password and the ACL. The hub checks a
display's permissions again on every command, so a compromised display cannot exceed them, and
critical commands never take this path. Known limits until TLS and per-display credentials
(F7):

- anyone who can sniff the LAN can read the states and a display's password;
- with a display's password, another client can act as that display (the hub cannot tell them
  apart) and read its answers;
- if the engine freezes while mosquitto stays up, a command it had already taken may still run
  after the display has given up on it (non-critical only).

**Updating an edge that already runs.** The engine image is built on the Pi itself, so
`docker compose pull` does not update it. In `stack-client/edge` on the Pi:

```bash
# 1. Keep what runs now, to roll back
tar -czf ../edge-backup-$(date +%F).tar.gz -C .. edge
docker image tag edge-edge-rules-engine:latest edge-edge-rules-engine:previous
# 2. Put the new rules-engine/ in place (from the repo: git archive, scp…), old one aside
mv rules-engine rules-engine.previous && mv /path/to/new/rules-engine rules-engine
# 3. Build while the old engine keeps running, then swap only the engine
docker compose build edge-rules-engine
docker compose up -d --no-deps edge-rules-engine
docker logs --since 1m edge-rules-engine   # "Subscribed …", the bundle applied, no ERROR
```

Rollback: `docker image tag edge-edge-rules-engine:previous edge-edge-rules-engine:latest`,
put `rules-engine.previous` back, then `docker compose up -d --no-deps edge-rules-engine`.

**An older `docker-compose.yml`.** Edges installed before the display hub have a compose without
the hub's lines, and some use the external `zigbee` network shared with zigbee2mqtt. **Do not
replace that file with the repo's one**: zigbee2mqtt would lose its broker. Add the two lines by
hand instead:

- under `edge-rules-engine` → `environment`:
  `- DISPLAY_HUB_ENABLED=${DISPLAY_HUB_ENABLED:-false}` (without it, `DISPLAY_HUB_ENABLED=true`
  in `.env` never reaches the engine, and the hub stays off);
- under `mosquitto` → `volumes`: `- ./mosquitto/acl:/mosquitto/config/acl:ro`.

Check with `docker compose config | grep -n "DISPLAY_HUB\|acl"`.

**Order of a rollout.**

1. The platform: the **api** and **mqtt-core** (the bundle with `displayDevices`, republished on
   device changes). With an older platform the hub refuses every device.
2. The new engine image, with the hub still off (above).
3. The ACL, then the checks of "Careful with the ACL".
4. `DISPLAY_HUB_ENABLED=true`, the display's user (`docker kill -s HUP mosquitto` reloads users and
   ACL without a restart), and `docker compose up -d --no-deps edge-rules-engine`. The log says
   `Display hub on`, and `…/edge/display/hub/status` is `online`.
5. The display: `CONNECTION=auto` and its `HUB_*` lines (`../display/README.md`, "Hub mode").

**Revoking.** Revoking a display in the web republishes the bundle without it, and the hub
refuses it from then on (`UNKNOWN_DISPLAY`). While the hub is offline, the revocation waits for
it. Also remove the display's user from `passwords` and `acl`.

## Notes

- **TBMQ persistent session** must be enabled for client id `{unique_id}-bridge`, or the
  store-and-forward queue is lost on reconnect.
- **Do NOT set `bridge_protocol_version mqttv50`.** TBMQ 2.2.0 does not honour a bridge
  SUBSCRIBE that carries the MQTT v5 _no-local_ option: with v5 the **downlink silently
  stops** (commands from the dashboard and the retained rules bundle never reach the
  home) while the uplink telemetry keeps working. Stay on mosquitto's 3.1.1 default.
- **Echo/loop is prevented by the directional `topic` map, not by no-local.** The bridge
  subscribes on TBMQ only to `.../+/+/set` and `.../edge/rules` (the DOWN traffic) and
  publishes UP only telemetry (never `/set`). in-set and out-set don't overlap, so a
  command the edge engine runs locally is never shipped up and can't bounce back and
  re-execute. See the comments in `mosquitto/mosquitto.conf`.
- **Passwords and ACL permissions:** `mosquitto_passwd` run via `docker run` leaves the file
  owned by root, and an edited `acl` is root's too; the in-container `chown` fails on the `:ro`
  mount. Give both to the broker's user (uid 1883 in the image) after each change:
  `chown 1883:1883 mosquitto/passwords mosquitto/acl && chmod 600 mosquitto/passwords mosquitto/acl`.
  Root-only, mosquitto dies with `Unable to open pwfile` (it reads them as uid 1883, also on a
  `HUP`); world-readable (`644`), it warns that future versions will refuse to load them.
- **Clock:** local schedules depend on the device clock — run NTP/chrony on the host.

EXAMPLE:

cd stack-client/edge
docker compose down
rmdir mosquitto/passwords # el directorio fantasma que creó Docker
docker run --rm -it -v "$PWD/mosquitto:/m" eclipse-mosquitto:2-openssl \
  mosquitto_passwd -c /m/passwords edge-rules
docker run --rm -it -v "$PWD/mosquitto:/m" eclipse-mosquitto:2-openssl \
 mosquitto_passwd /m/passwords home_id_here_as_user # password de TBMQ

# pon la password de edge-rules en EDGE_MQTT_PASS del .env (sigue en placeholder)

chown 1883:1883 mosquitto/passwords && chmod 600 mosquitto/passwords
docker compose up -d
