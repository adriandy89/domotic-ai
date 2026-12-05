# Home display — touchscreen panel on an Orange Pi (native Rust app) — design

Approved by the user on 2026-12-05 ("hazlo todo como recomiendas"). Next step: the F1 plan (skill `plan`), then the F0 spike.

Decisions taken by the user on 2026-12-05 (from the ideas plan
`~/.claude/plans/quisiera-investigaras-alternativas-moder-adaptive-lantern.md`):

- **Hardware:** Orange Pi **Zero 3 / Zero 2W** (Allwinner H618, Mali‑G31 on Panfrost, **1 GB**) with an
  **HDMI panel and USB touch**.
- **Technology:** a **native Rust app** (egui + glow + three-d) drawing straight to DRM/KMS with no
  compositor. This was chosen after comparing it with web engines on the same board:
  - WPE ≈ 230–270 MiB and Chromium ≈ 390–450 MiB, measured on a 1 GB ARM Allwinner device;
  - egui + glow ≈ 30–80 MB.
- **Auth:** **a token generated in the web admin**, per home and per display, pasted into the display's
  config, as is done for the edge. There is no pairing-code flow.
- **Permissions:** **full control**, locks and alarms included. `allow_critical` defaults to true per
  display, and an optional local PIN guards critical actions.
- **Topologies:** the display can run **on the same Pi** as zigbee2mqtt, mosquitto and the edge engine, or
  **on another Pi** in the LAN, or talk **only to the platform**. The code is the same in every case; only
  the configuration changes.

## Problem

- **No way to use a wall display today:**
  - The home page (`web/src/pages/HomeMapPage.tsx`) needs an OAuth session (Google, Microsoft or GitHub
    only, `apps/api/src/auth/strategies/*`), and that session expires after 3 idle days.
  - It also needs a full browser. The main bundle is about 2 MB and the 3D chunk about 1 MB.
  - On a 1 GB board shared with zigbee2mqtt, mosquitto, the edge engine and the lan-bridge, any browser
    takes half the RAM.
- **No machine credential scoped to one home:**
  - MCP tokens belong to a user and act with that user's role (`apps/api/src/mcp/mcp-token.service.ts`).
  - The edge token is the **HMAC key of the offline-rules bundle** (`libs/edge-bundle/src/derive-token.ts`,
    `libs/rules-evaluator/src/hmac.ts`). Handing it to a screen would let a leaked copy forge rules. It
    also cannot be revoked per home.
  - The home's MQTT credentials can publish to `home/id/<home>/#` directly
    (`apps/api/src/home/mqtt-connection.service.ts`). That skips roles, the critical-device checks and the
    audit trail.
- **Nothing local can serve a map:**
  - The signed edge bundle carries only the devices used by offline rules, with no names, positions or
    layout (`libs/edge-bundle/src/edge-bundle.serializer.ts:178-195`).
  - The edge engine has no local command API (`stack-client/edge/rules-engine/src/main.ts`).
  - Mosquitto has no ACL (`stack-client/edge/mosquitto/mosquitto.conf`).
- **Live updates are cookie-only:** they are filtered per user (`apps/api/src/sse/sse.controller.ts`), so
  nothing can follow one home with a token.

## Solution overview

```
 display Pi (same Pi as the hub, or another Pi in the LAN)
 ┌──────────────────────────────────────────────────────────────┐
 │ domotic-display (Rust, one binary, systemd)                  │
 │  kms (DRM/KMS+GBM+EGL, libinput, CRTC off)                   │
 │  ui (egui+glow) · 3D (glow / three-d) · cache · connection   │
 └───────┬───────────────────────────────────────┬──────────────┘
         │ MQTT (hub mode)                       │ HTTPS, Bearer dsp_…
         ▼                                       ▼
 hub = mosquitto + edge rules-engine        platform apps/api
       + DisplayHub (TS, optional)           /api/v1/display/*
```

There are five parts. **The Rust app is a dumb renderer**: all domain logic stays in TypeScript, in one
place.
- The **platform** computes a *render model*: plan shapes, 3D boxes, and each device's icon, main control,
  readings and controls.
- The **edge** validates and runs local commands with the protocol adapters it already vendors.

Nothing is ported from TypeScript to Rust.

1. **Display token** (platform) and a **Displays** card in the homes admin (web).
2. **Display API**: render-model snapshot, live stream and commands (contract v1).
3. **Shared pure logic** for the render model, so web, API and display agree.
4. **Rust app** `stack-client/display/`.
5. **DisplayHub**: an optional module of `stack-client/edge/rules-engine` that runs commands and publishes
   normalized states for displays on the same Pi or in the LAN.

---

## 1. Display token

### Prisma (skill `prisma-migration`; hand-written SQL, never `migrate dev`)

```prisma
model DisplayToken {
  id              String    @id @default(uuid()) @db.Uuid
  organization_id String    @db.Uuid
  home_id         String    @db.Uuid      // FK → Home, onDelete: Cascade
  name            String    @db.VarChar(80)
  token_hash      String    @unique @db.VarChar(64)   // sha256 hex of the raw token
  token_prefix    String    @db.VarChar(12)           // shown in lists
  allow_control   Boolean   @default(true)
  allow_critical  Boolean   @default(true)
  created_by      String?   @db.Uuid      // FK → User, onDelete: SetNull
  last_used_at    DateTime?
  revoked_at      DateTime?
  created_at      DateTime  @default(now())
  @@index([home_id, revoked_at])
}
```

`CommandExecution` gains `display_token_id String? @db.Uuid` (FK SetNull) so each command can be traced
to the display that sent it.

### Token

- **Format:** `dsp_` plus 32 random bytes in base64url.
- **Storage:** only the SHA-256 hex is stored. The raw value is returned **once**, at creation.
- **Same pattern as MCP:** `token_prefix` for display, soft revoke with `revoked_at`, and `last_used_at`
  written at most once a minute per token.

### Admin endpoints

Session-based, under `HomesController` or a new `DisplayAdminController`.

- **Who:** an ADMIN, or a MANAGER who is a member of the home (the same rule as
  `GET /homes/edge/token/:uniqueId`).
- `GET /homes/:id/displays` returns `{id, name, token_prefix, allow_control, allow_critical,
  last_used_at, revoked_at, created_at}`. It **never** returns the token.
- `POST /homes/:id/displays {name, allow_control?, allow_critical?}` returns `{ token, display }` once.
  `@RateLimit(10)`.
- `DELETE /homes/:id/displays/:displayId` sets `revoked_at`.
- Creating or revoking a display republishes the edge bundle (`EdgeSyncNotifier`, §5).

### `DisplayTokenGuard` (all `/display/*` routes)

1. Reads `Authorization: Bearer dsp_…` only. A token in the query string is **rejected, never read**.
2. Looks the token up by hash.
3. Rejects unless all of these hold: not revoked, the home exists and is not disabled, the organization is
   usable (`isAccountUsable`-style check), and `token.organization_id === home.organization_id`.
4. Sets `req.display = { tokenId, homeId, homeUniqueId, organizationId, allowControl, allowCritical }`.
5. Fails closed: if `req.display` is missing, the controller returns 401.

### Rate limit and CSRF

- `rateLimitTracker` learns `display:{tokenId}` (`apps/api/src/security/rate-limit.ts`). The stream is
  `@NoRateLimit`, with **at most 2 open streams per token**.
- CSRF: the display is a server-to-server client and sends no `Origin`, so `cross-site-guard.ts` lets it
  through without changes.

---

## 2. Display API — contract v1

The contract is specified once, as JSON Schema plus example fixtures, in **`libs/display-contract/`**.
- Platform tests check that the snapshot they produce validates against the schema.
- A vendor script copies the schema and fixtures into `stack-client/display/contract/`, with a drift check
  in CI, as the edge does. Rust tests deserialize every fixture.
- **Compatibility rules:** a reader ignores unknown fields. A breaking change bumps `contract`.

### `GET /api/v1/display/snapshot`

A versioned **render model**. Supports `ETag`/`If-None-Match`, so an unchanged model costs a 304. Target
size: at most 512 KB.

```jsonc
{
  "contract": 1,
  "revision": "sha256…",            // changes whenever anything below changes
  "generatedAt": "2026-12-05T10:00:00Z",
  "home": { "id": "uuid", "uniqueId": "uuid", "name": "Casa", "timezone": "Europe/Madrid" },
  "display": { "id": "uuid", "name": "Cocina", "allowControl": true, "allowCritical": true },
  "palette": { "rooms": { "kitchen": "#…" }, "roles": { "wood": "#…" }, "floor": { "tile": "#…" } },
  "plan":
    { "kind": "layout", "levels": [ { "id": "l0", "name": "Planta baja", "shapes": PlanShapes } ] }
    // or { "kind": "image", "imageUrl": "https://…/homes/home-3.jpg", "aspect": [5, 3] }
    // or { "kind": "none" }
  "scene": null | { "levels": [ { "id": "l0", "elevation": 0, "height": 2.6,
      "floors": [ { "roomId": "r1", "kind": "kitchen", "polygon": [[0,0],[4,0],[4,3],[0,3]] } ],
      "boxes":  [ { "p": [x,y,z], "r": 0.0, "s": [w,h,d], "role": "wall" } ] } ] },
  "devices": [ {
      "id": "uuid", "uniqueId": "0x00…", "protocol": "zigbee", "name": "Luz salón",
      "kind": "light", "icon": "light", "critical": false, "online": true,
      "pos2d": { "x": 41.5, "y": 63.0 } | null,          // % of the image plan
      "place3d": { "levelId": "l0", "position": [2.1, 2.5, 1.4] } | null,
      "primary": { "property": "state", "type": "binary", "on": "ON", "off": "OFF" } | null,
      "readings": [ { "property": "temperature", "unit": "°C" } ],
      "controls": [ { "property": "brightness", "type": "numeric", "min": 0, "max": 254, "step": 1 } ],
      "data": { "state": "ON", "brightness": 120 }, "updatedAt": "…" } ]
}
```

- **What it contains:**
  - Devices are those of `token.home_id` with `disabled: false`, scoped by
    `{ organization_id, home_id }`. There is no user scope, because a display is not a user.
  - `plan.kind` follows the home's chosen plan source, the same choice as `PlanTab`.
  - `scene` is null when the home has no 3D layout.
- **Plan image URL:** made absolute and https-only by the API. Bundled `/homes/home-N.jpg` paths are
  resolved against the configured public web origin.
- **No secrets** in the snapshot.
- **Level 2 only:** a `hub` block (§6.3).

### `GET /api/v1/display/stream` (SSE)

- **Events:** the existing event bus filtered by `payload.homeId === req.display.homeId`, sending only:
  - `sensor.data {deviceId, timestamp, data}`;
  - `device.availability {deviceId, online}`;
  - `home.status {connected}`;
  - `display.model.changed {revision}`, emitted when the layout, the home or its devices change. The
    display then refetches the snapshot.
- **Never sent:** `user.*` topics or `userIds`.
- **Ends** when the token is revoked, within about 15 s, using `sessionRevoked$`
  (`apps/api/src/sse/session-revoked.ts`) with a "token still valid" check.
- **Keep-alive:** a ping every 15 s, as today.

### `POST /api/v1/display/command`

- **Request:** `{ requestId (uuid), deviceId, command: { [property]: value } }`. Values are **absolute**
  (`ON`/`OFF`, `brightness: 120`, `position: 40`); the display never sends a "toggle".
- **Checks:** the same as `DeviceService.sendCommand` (`apps/api/src/device/device.service.ts`). That
  logic is extracted into a shared executor, so REST and display cannot drift apart.
  - The device must belong to the token's home and org, and not be disabled.
  - Without `allowControl` the request is refused.
  - Critical actions (`libs/models/src/device/critical-actions.ts`) need `allowCritical`.
  - **Unknown actions are refused** (fail closed).
- **Execution:** NATS `mqtt-core.publish-command` with `source: 'display'` and `displayTokenId`.
- **Response:** `{ requestId, ok, code? }`.
- **Idempotency:** a `requestId` seen in the last 60 s returns the first result without sending again.
  The key lives in Redis, scoped to the token.

---

## 3. Shared pure logic (one source of truth)

| What | Today | Moves to | Used by |
|---|---|---|---|
| Plan shapes (`planShapes`) | `web/src/lib/home3d/plan-shapes.ts` | `libs/home-layout` | API snapshot, web (through the existing vendor copy) |
| Scene as floors and boxes (`sceneModel`) | `web/src/lib/home3d/scene-boxes.ts` + floor extrusion in `LevelMeshes.tsx` | `libs/home-layout` (no three.js; floors stay polygons) | API snapshot, web |
| Device view: kind, icon key, main control, readings, controls, safety flag | `web/src/lib/home3d/device-kind.ts`, `web/src/lib/device-primary.ts`, pure parts of `web/src/lib/device-capabilities.ts` | **new `libs/device-view`** working on a minimal `DeviceLike` type | API snapshot, web (new vendor copy) |
| Critical actions | `libs/models/src/device/critical-actions.ts` | stays; also **vendored into the edge** | API, edge (DisplayHub) |

- **Behaviour must not change in web.**
  - The existing web tests for these helpers must pass unchanged after the move.
  - Web keeps thin wrappers where it needs React or lucide types. Icons become a key (`light`, `lock`, …)
    that web maps to lucide and the display maps to its own glyphs.
- **Floor triangulation** happens in the Rust app (ear clipping on simple polygons). It is geometry, not
  domain logic.

---

## 4. Rust app — `stack-client/display/`

### Project

- **A standalone Cargo project**, like the other `stack-client/*` projects: it imports nothing from
  `apps/` or `libs/`. The only shared input is the vendored `contract/` folder.
- **Crates** (exact versions fixed by the spike):
  - UI: `egui` + `egui_glow`;
  - display and input: `drm`, `gbm`, `khronos-egl`, `input` (libinput);
  - desktop backend for development: `winit` + `glutin`;
  - 3D: `three-d`, or a small `glow` renderer;
  - network: `tokio`, `reqwest` (rustls), `rumqttc`, `mdns-sd`;
  - data and images: `serde`/`serde_json`, `image` (jpeg/png).
- **Licences:** MIT/Apache crates only; **no GPL** crates (`stack-client` is `UNLICENSED`).
- **Toolchain:** Rust ≥ 1.95, which egui 0.38 requires. The local toolchain is 1.93 and must be updated.

### Screens and behaviour (for 800×480 and 1024×600)

- **Top bar:**
  - tabs **Plan | 3D** (the 3D tab is hidden when `scene` is null or the GPU cannot run it);
  - a **connection pill**: Local / Cloud / Offline;
  - the **screen-off button** in the top-right corner.
- **Plan:**
  - Shows the image or the polygons with **device markers**: icon, a halo for on, alert or offline, and a
    value chip.
  - One-finger pan and pinch zoom. Taps allow 20 px of slop.
- **Tapping a marker** opens a **quick panel** built from `primary` and `controls` (toggle, slider, lock and
  unlock) with large touch targets.
  - Critical actions ask for confirmation, and the **PIN** when `DISPLAY_PIN` is set.
  - Without `allowControl` the panel is read-only.
- **3D:**
  - Orthographic camera with 4 azimuths (the web `CameraRig` angles), one-finger pan and pinch zoom.
  - Floors and boxes come from `scene`. Lighting is flat; there are no shadows and no MSAA.
  - Markers are projected into the view.
  - A level picker appears when the home has several levels.
- **Rendering:** on demand only, after a touch, a data change or an animation. The app draws nothing while
  idle.
- **Screen power:**
  - The off button, or `SCREEN_IDLE_MINUTES` without touches, turns the CRTC off (atomic `ACTIVE=0`, or
    legacy DPMS).
  - **The first touch while off only wakes the screen and is discarded.**
  - `SCREEN_OFF=crtc|black`. `black` keeps the signal and draws black, for panels that show
    "No signal".
- **Revoked token:** a 401 from the platform clears the cache and shows "This display was unlinked".
- **i18n:** `locales/{en,es,fr}.json`, picked by `DISPLAY_LANG`. The web pre-fills it with the creator's
  language.

### Configuration

`/etc/domotic-display/display.env`, mode 0600:

| Variable | Meaning |
|---|---|
| `CENTRAL_API_URL` | The platform URL |
| `DISPLAY_TOKEN` | The display's token |
| `CONNECTION` | `auto` (default), `hub` or `cloud` |
| `HUB_HOST` | The hub's address; empty means the app finds it through mDNS. `127.0.0.1` for the same Pi |
| `HUB_PORT`, `HUB_MQTT_USER`, `HUB_MQTT_PASS` | MQTT access to the hub |
| `DISPLAY_LANG`, `DISPLAY_PIN`, `SCREEN_IDLE_MINUTES`, `SCREEN_OFF` | Language, critical-action PIN, idle timeout and screen-off method |

### Cache

- **Path:** `/var/lib/domotic-display/`.
- **Contents:** the snapshot (by `revision`) and the plan image, plus the last data per device, written at
  most once a minute to spare the SD card.
- **On boot:** the app draws the cached model at once, then refreshes it.

### Budgets (checked on the Zero 3)

| Measure | Target |
|---|---|
| RSS | ≤ 80 MB |
| CPU while idle | ≈ 0 |
| 3D while dragging | ≥ 20 fps |
| Cold start to a drawn map from cache | ≤ 5 s |

### Delivery

- An aarch64 binary built in CI (`cargo-zigbuild`) and packaged as a `.deb` (`cargo-deb`).
- The package includes:
  - a systemd unit running as user `domotic-display`, in groups `video`, `input` and `render`;
  - a udev rule;
  - an example `display.env`.
- An **Armbian trixie minimal** guide: enabling Panfrost (device tree), zram, and no desktop.

---

## 5. DisplayHub — `stack-client/edge/rules-engine` (optional, `DISPLAY_HUB_ENABLED`)

### Topics (local broker; all under `home/id/{home}/edge/display/`)

| Topic | Direction | Payload |
|---|---|---|
| `{displayId}/cmd` | display → hub | `{requestId, protocol, uniqueId, command}` |
| `{displayId}/res/{requestId}` | hub → that display | `{requestId, ok, code?}` |
| `state/{protocol}/{uniqueId}` | hub → displays, retained | `{data, online, updatedAt}`, normalized |
| `hub/status` | hub, retained, LWT | `{"status":"online","version":…}`; LWT `{"status":"offline"}` |

- **Not forwarded to the platform:** none of these topics match the mosquitto bridge `out` patterns
  (`+/+`, `+/+/state`, `+/bridge/#`, `+/+/availability`, `discovery/#`). A test pins this against the real
  bridge config and the template in `web/src/lib/integration-templates.ts`.

### How a command is handled

> Amended after the review (2026-12-05): only the devices the bundle lists in `displayDevices`,
> nothing critical through the hub (`HUB_NO_CRITICAL`, it goes through the platform), a `requestId`
> taken once for 24 h, and a display that refuses a broker without the ACL. Details in the edge
> README ("Display hub") and the F5 plan ("Revisión").

1. The `displayId` is taken from the topic. It must be in the bundle's `displays` list (see below), or the
   command is refused (fail closed).
2. The device is resolved by `(protocol, uniqueId)` in the **local registry**. That registry is built with
   `parseDiscovery`/`mergeDiscovery` from the retained `zigbee/bridge/devices` and `discovery/#`, so every
   device can be commanded, not only those used by rules.
3. `CommandService` validates and builds the command with the vendored adapters, applies the critical
   policy (`allowCritical` from the bundle; `critical-actions.ts` is vendored) and publishes it.
4. The execution goes into the SQLite buffer and is uploaded to
   **`POST /api/v1/edge/display-commands`**, which takes `X-Edge-Token` and dedupes like
   `/edge/executions`. It lands in `CommandExecution` with `source: 'display'`.
5. `requestId` dedup over 60 s.

### Bundle change and normalized states

- **Bundle change** (`libs/edge-bundle`, plus the bundle type in `libs/rules-evaluator`, re-vendored):
  - The bundle adds `displays: [{ id, allowCritical, allowControl }]` for non-revoked displays.
  - It is republished when a display is created or revoked, so **revoking in the web also cuts the
    display off locally** as soon as the hub is online.
  - Old edge engines ignore the field. The HMAC covers the whole canonical JSON, so verification still
    works.
- **Normalized states:** the hub republishes each device's merged state on `state/…`. On the way it fixes
  today's ingest quirks: discovery configs stored as state, Z-Wave per-value topics and the missing
  availability (`stack-client/edge/rules-engine/src/ingest/ingest.service.ts`).

### Mosquitto ACL (part of hub mode)

- Each display gets **its own user**, `display-<id8>`, with:
  - `topic read home/id/{home}/#`;
  - `topic write home/id/{home}/edge/display/<displayId>/cmd`.
- `acl_file` applies to **every** user, so the generated ACL also lists the engine, zigbee2mqtt and
  lan-bridge users with what they have today.
- The web Displays card generates the passwd line, the ACL file and the `display.env` (level 1, manual).
- **Opt-in:** the ACL only goes in when a home turns hub mode on. It is tried on the local stack before the
  docs recommend it.

---

## 6. Topologies and connection

### 6.1 Topologies

| # | Topology | Configuration | Without internet |
|---|---|---|---|
| T1 | Everything on one Pi | `HUB_HOST=127.0.0.1` | ✅ fully |
| T2 | Display on another Pi, same LAN as the hub | `HUB_HOST=<ip>` or mDNS | ✅ while the LAN is up |
| T3 | Home without an edge, or a display on another network | `CONNECTION=cloud` | ❌ read-only from the cache |
| T4 | Several displays in one home | one token and one MQTT user each | as T1/T2 |
| T5 | Display without internet (isolated IoT VLAN) | hub only; metadata relayed by the hub (level 2) | ✅ |

**Recommendation when the display is on its own Pi:** keep the hub on the Pi with the Zigbee coordinator
(zigbee2mqtt, mosquitto and the edge engine), so a broken display never touches automations.

### 6.2 Path selection in `auto`

- **The hub is healthy** when MQTT is connected **and** `hub/status` is `online` (LWT-backed). A
  reachable broker alone does not count.
- **Choice:** if the hub is healthy, states and commands go through the hub. Otherwise, if the cloud stream
  is connected, they go through the platform. Otherwise the display is read-only, from the cache, with
  commands disabled.
- **One active path at a time.** Commands carry a `requestId` and absolute values, so a retry on the
  other path has no double effect, and both ends dedupe.
- **Metadata:** from the platform when it is reachable; otherwise from the cache, or the hub relay in T5.
- **Failure matrix:**

| Failure | T1 | T2 (`auto`) | T3 |
|---|---|---|---|
| Internet or platform down | ✅ local | ✅ local over LAN | ❌ read-only |
| Edge engine down (mosquitto, bridge and zigbee2mqtt still up) | ⚠️ falls back to cloud → TBMQ → bridge → zigbee2mqtt | ⚠️ same | ✅ |
| Hub Pi down (it has the coordinator) | everything down | the cloud cannot reach Zigbee | same |
| Display's network down | ✅ (localhost) | ❌ | ❌ |

### 6.3 Provisioning level 2 (later phase, F7)

1. The edge reports its LAN address and TLS certificate fingerprint to the platform:
   `POST /edge/hub-info`, `X-Edge-Token`.
2. Each display's MQTT password is **derived**, not stored: `HMAC(edgeToken, "display:" + displayId)`.
   The snapshot hands the display `hub: { host, port, tlsFingerprint, mqttUser, mqttPass }`; the edge
   computes the same password on its side.
3. The edge creates and deletes display clients with mosquitto **Dynamic Security**
   (`$CONTROL/dynamic-security/v1`), one role per display.
4. With this, the display needs only its token.
5. This requires migrating every mosquitto user from `password_file` to dynsec, and adds a TLS listener on
   8883 with a pinned fingerprint. Both happen in their own phase, with a rollback path.

---

## 7. Scope by phase

| Phase | Scope |
|---|---|
| **F0 Spike** (on the Zero 3) | Rust skeleton with KMS + EGL + egui + a three-d cube + touch + CRTC off. Measure RSS, fps while dragging, the HDMI panel's behaviour when off, touch while off, and glow compatibility between three-d and egui_glow. Results go in `docs/status/2026-12-xx-display-spike.md` and may adjust F3/F4 |
| **F1 Platform** | `DisplayToken` + migration, admin endpoints, guard, rate-limit tracker, `/display/snapshot`, `/display/stream`, `/display/command`, shared command executor, `source:'display'`, `libs/display-contract` (schema and fixtures), `libs/device-view`, `planShapes`/`sceneModel` moved to `libs/home-layout` |
| **F2 Admin web** | Displays card (list, create, show once, revoke) with `display.env` in cloud mode; i18n en/es/fr |
| **F3 Rust app, cloud mode** | KMS and desktop backends, tabs, plan (image and polygons), markers, quick panel, PIN, screen off and wake, cache, stream, commands, i18n |
| **F4 3D view** | `scene` rendering, camera, levels, projected markers, GPU fallback |
| **F5 Hub mode (level 1)** | DisplayHub (RPC, registry, normalized states, heartbeat), bundle `displays`, `/edge/display-commands`, ACL and manual snippets in the web, `auto` path selection, mDNS/`HUB_HOST` |
| **F6 Packaging** | CI job for Rust (fmt, clippy, test, aarch64 build, `.deb`), systemd and udev, Armbian guide for T1 and T2 |
| **F7 Provisioning level 2** | `hub-info`, derived MQTT passwords, dynsec migration, TLS 8883, metadata relay (T5) |
| **F8 Extras** | Display as a device (HA discovery `screen` switch for rules, Alexa and AI), wake on critical alerts, night schedule |

Out of scope: video and cameras, on-screen text input, editing the plan or layout from the display,
charts and history, displays outside an organization's homes, and pairing codes.

## 8. Impact by layer

- **Prisma:**
  - new `DisplayToken` table;
  - `CommandExecution.display_token_id`;
  - one migration with the skill `prisma-migration`.
- **API:**
  - new `display` module (guard, admin, snapshot builder, stream, command);
  - command executor extracted from `DeviceService.sendCommand`;
  - `EdgeController` `POST /edge/display-commands`;
  - `EdgeSyncNotifier` triggers on display changes;
  - `display.model.changed` emitted where the layout, the home or devices change.
- **mqtt-core:** `source` union gains `'display'` (`mqtt-core.controller.ts`, `device-command.service.ts`)
  and stores `display_token_id`. `libs/ai-tools/.../send-device-command.tool.ts` keeps its own sources.
- **libs:**
  - `home-layout` gains `planShapes` and `sceneModel`;
  - new `device-view` and `display-contract`;
  - `edge-bundle` gains `displays`;
  - the bundle type in `rules-evaluator` changes;
  - re-vendor web and the edge (skill `edge-vendor`).
- **Edge:**
  - `DisplayHubModule`;
  - `vendor-libs.sh` also copies `critical-actions.ts`;
  - ingest fixes;
  - mosquitto ACL template.
- **Web:**
  - Displays card in `HomesTable` (modelled on `McpEndpointCard`);
  - templates;
  - i18n en/es/fr;
  - imports move to the shared libs, with behaviour unchanged.
- **stack-client/display:** new Rust project and its CI job. `make verify-full` runs its checks.
- **AI tools:** no change.
- **Multi-tenant security:**
  - every query is scoped by the token's `organization_id` and `home_id`;
  - the stream is filtered per home and never carries `user.*` topics;
  - critical checks run on the server and on the hub, never only in the display;
  - Bearer only; tokens are hashed at rest and shown once;
  - revocation ends the stream and drops the display from the bundle.

## 9. Risks and compatibility

| Risk | Mitigation |
|---|---|
| **Hardware unknowns** (Panfrost off in the device tree, HDMI "No signal", touch while off, fps) | F0 spike with decision gates: <20 fps → simpler mesh or a static 3D view; "No signal" → `SCREEN_OFF=black`; three-d incompatible → own glow renderer |
| **Web refactor of device helpers** | The helpers move with their tests; the web tests must pass unchanged; no UI change is allowed in F1 |
| **Bundle field added** | Old edge engines ignore it. A test proves the bundle with `displays` still verifies on the current edge code |
| **ACL lock-out** | ACL is opt-in with hub mode; the generated file covers every existing user; tried on the local stack; rollback is removing `acl_file` |
| **Topic collision with the bridge** | Test against the real `mosquitto.conf` and template patterns |
| **New language (Rust)** | Own CI job, pinned toolchain, cross-compilation, `.deb`. Nothing else in the repo depends on it |
| **SD-card wear and memory leaks** | Throttled writes; a 48 h soak with RSS sampling before declaring F6 done |
| **Production** | All additive: homes without displays see no change; new endpoints only; the edge module is off by default |
| **Flaky touch controller at boot** (on 192.168.1.71 the WCH `1a86:e5e3` failed to probe with `-22` at boot and only bound after re-enumerating) | The app watches libinput for a touch device. If none shows up within N seconds, it re-binds or resets that USB device (udev rule or `usbreset`). The spike confirms which works |
| **The panel's EDID mode list** (800×600, 848×480, 640×480 on 192.168.1.71) may not include its native resolution | The spike checks which mode is sharp. A `KMS_MODE=WxH` override picks the KMS mode |

## 10. Acceptance criteria

### F0

The spike report records, on the real Zero 3 with the real panel:
- RSS of the skeleton;
- fps while dragging the cube;
- what the panel shows with the CRTC off;
- whether touch events arrive while it is off;
- which glow and egui versions work with three-d;
- that touch is available after a cold boot, with the workaround if it is not;
- the panel's sharp KMS mode.

### F1 (jest, `make verify` green)

- **Guard:**
  - a valid token passes;
  - revoked, disabled home, inactive org and cross-org tokens get 401;
  - a token in the query string gets 401 and is not looked up;
  - `last_used_at` is throttled.
- **Admin:**
  - only an ADMIN or a member MANAGER can manage displays;
  - the list never contains the token;
  - create returns the token once and stores only its hash;
  - revoke sets `revoked_at` and republishes the bundle.
- **Snapshot:**
  - validates against `libs/display-contract` and only has devices of the token's home and org;
  - `plan.kind` follows the plan source;
  - the image URL is absolute and https;
  - `ETag` gives a 304 when nothing changed.
- **Stream:**
  - only the token home's events are sent, and no `user.*` topics;
  - revoking ends it within about 15 s;
  - a third stream for the same token is refused.
- **Command:**
  - foreign device → refused;
  - `allowControl=false` → refused;
  - critical with `allowCritical=false` → refused;
  - unknown actions → refused;
  - a valid command reaches NATS with `source:'display'` and the token id;
  - a repeated `requestId` within 60 s does not send twice.
- **Shared logic:**
  - `planShapes`, `sceneModel` and `device-view` keep the outputs of today's web tests;
  - the web tests pass unchanged.

### F2

- Creating a display shows the token and the ready `display.env` once.
- The list shows the prefix, last use and permissions; revoking asks for confirmation.
- All text is in en/es/fr, and web lint is clean.

### F3–F4

**Rust tests (`cargo test`):**
- every contract fixture deserializes;
- the state model applies stream events;
- path selection follows the §6.2 rules;
- the wake-up touch is discarded;
- commands carry absolute values and a `requestId`.

**End to end with the desktop backend against `.env.dev`** (skill `local-stack`):
- live state changes the marker;
- a command switches a device;
- revoking the token unlinks the display;
- the 3D tab renders the layout and its markers.

### F5

- **Edge tests:**
  - an unknown display is refused;
  - a critical command needs `allowCritical`;
  - an unknown action is refused;
  - the registry is built from retained discovery;
  - no new topic matches a bridge `out` pattern.
- **Local e2e:**
  - with the API stopped, commands still work in T1 and T2;
  - stopping the edge engine flips the pill to Cloud and back to Local when the heartbeat returns;
  - stopping both makes the display read-only;
  - executions are uploaded with `source:'display'` after reconnecting.

### F6

- The `.deb` installs, and the service starts at boot on Armbian trixie minimal.
- The 48 h soak stays within the RSS budget.

## 11. Test devices and rollout

The user's real setup is **T2**. Credentials are given by the user when needed; they are never written to
the repo or to memory.

| Host | What it is | What may be done |
|---|---|---|
| **192.168.1.71** | Display Pi: Orange Pi Zero3, Armbian 26.11 trixie, kernel 6.18 sunxi64, Panfrost Mali‑G31 (Mesa 27), 969 MB RAM plus 1.9 GB zram, glibc 2.41, HDMI panel with a WCH USB touch controller; runs Docker with Portainer only | Free to use for the spike and the app (install, run, reboot) |
| **192.168.1.47** | **Production** hub: zigbee2mqtt plus the edge rules-engine, connected to the production platform | **Read-only by default.** Any change (new edge image, `DISPLAY_HUB_ENABLED`, mosquitto users or ACL) needs the user's explicit OK, step by step, with a rollback ready (CLAUDE.md rule 1) |

### Order of testing

1. **Desktop backend on the dev machine** against the local stack (`make dev-*`): contract, UI, cloud mode
   and hub mode, with a hub from the local stack.
2. **192.168.1.71 standalone:** the KMS backend drawing a fixture snapshot from the cache, with no
   network. This covers rendering, touch, screen off and wake, fps and RSS (F0 and F3/F4 on hardware).
3. **192.168.1.71 against the dev API.** The dev machine runs in WSL2, so the LAN must reach it (WSL
   mirrored networking or a port proxy); otherwise this step is skipped and reported.
4. **192.168.1.71 against production, cloud mode (T3):** only after the user deploys F1 to the platform
   and creates a display token there.
5. **Hub mode against 192.168.1.47 (T2):** only with the user's OK.
   - First the new edge image with `DISPLAY_HUB_ENABLED` off, which must change nothing.
   - Then the hub turned on with **no ACL**, read-only for the display (states and heartbeat).
   - Then commands.
   - Then the ACL, keeping the previous `mosquitto.conf` for rollback.

## Decisions log

- 2026-12-05: native Rust app (egui + glow + three-d) on DRM/KMS; no browser on the device.
- 2026-12-05: token generated in the web admin (no pairing code); full control by default; optional PIN.
- 2026-12-05: same code for the same Pi, another Pi or cloud only; `auto` prefers a healthy hub; the
  DisplayHub lives in the edge rules-engine; level-2 provisioning is a later phase.
- 2026-12-05: test devices: 192.168.1.71 is the display Pi (free to use) and 192.168.1.47 is the
  production hub (changes only with explicit OK).
