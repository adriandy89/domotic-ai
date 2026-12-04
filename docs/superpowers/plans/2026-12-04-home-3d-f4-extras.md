# Plan: Home 3D — F4 extras (spec: docs/superpowers/specs/2026-12-04-home-3d-f4-extras-design.md)

Branch `feat/home-3d-f4` (from `feat/home-3d-f3`). Each sub-phase ends green
(`make verify`) and gets its own commits.

## Status (2026-12-04)

- **Done:**
  - T1–T16, tests first; one or more commits per sub-phase (F4a–F4f) and
    one per layer for the review fixes.
  - `make verify-full` exit 0 before the review fixes:
    - backend 1209 tests in 97 suites;
    - web 582 tests in 63 files;
    - both vendor drifts in sync;
    - the 7 app builds and the web build;
    - stack-client 44 + 56 tests.
  - After the review fixes:
    - backend `tsc` clean, 1226 tests in 99 suites;
    - web `tsc -b` clean, 590 tests in 63 files;
    - edge `tsc` and 44 tests on the re-vendored protocols.
  - ESLint: `web/src` still 126 problems; touched backend files at or below
    their baseline (`hadiscovery.adapter.ts` 3 → 1).
  - Harness screenshots:
    - lenses (temperature, security in dark mode, Zigbee signal);
    - derived plan (light, dark, 390 px);
    - replay bar;
    - room action dialog;
    - image attach (a 3000×2000 PNG becomes a 1600×1067 JPEG of 39 KB).
- **Deviations from this plan:**
  - **Replay:** no `DISTINCT ON` query for the state before `from`. Each
    logged change carries `prev_value`, and a property with no change in the
    window keeps its live value.
  - **`REPLAY_FIELDS`:** adds `brightness` and `position` (lights and
    covers).
  - **Hourly readings:** read newest first, so a cut drops the oldest hours.
    `truncated` covers both caps.
  - **Image errors:** two new codes, `IMAGE_EXPIRED` (the key was read or
    expired) and `IMAGE_UNREADABLE` (the model failed or returned no plan).
    The plan reads that `INVALID_LAYOUT` covers both.
  - **The vision step** is a third agent, `org-<id>-plan-reader`, with no
    tools and no memory, not a bare model call.
    - The model gets an unbounded schema (`MODEL_PLAN_SCHEMA`).
    - `readImagePlan` trims names and notes, clamps areas to the layout
      limits, and drops extra rooms and neighbours.
  - **Storing the image:**
    - The API stores the image **before** it counts the message. A refused
      message (quota or counter) deletes it, and a 503 spends nothing.
    - The API also drops it when the turn ends.
    - The TTL is 120 s, not 600.
- **Security review:** fixed with tests.
  - **High:**
    - **"Turn off the entrance" could unlock the door.** The zigbee and
      HA-discovery normalizers turned `"off"` into a lock's `UNLOCK`.
    - **Now a lock takes LOCK/UNLOCK literally:** `"off"`, `"on"` and
      `"toggle"` fail validation. This lives in `protocols/shared/lock.ts`
      and is re-vendored to the edge.
    - **`get-rooms` marks critical devices.** Locks, sirens, alarms and
      unknown protocols get `critical: true`, and its description says never
      to include them in a room-wide action and that names are data. The
      cause predates F4 (it is also on `main`).
  - **Medium:** covers in room actions included garage doors, gates and
    valves. Now only a zigbee `cover` state counts, and `isSafetyDevice`
    leaves out locks, alarms, sirens, doors, gates and valves.
  - **Low:**
    - the image no longer outlives a failed turn in the shared Redis;
    - `get-rooms` locates only the user's own placements;
    - `get-rooms` checks the layout's organization;
    - the replay leaves out disabled devices.
- **Code review:** fixed with tests.
  - **Medium:**
    - the security lens missed non-zigbee locks;
    - "all closed / nobody home" read as "no data": `LensView.sources`
      separates them;
    - covers (as above).
  - **Low:**
    - a failed image read was recorded twice in `ai_usage`;
    - the 503 that spent quota;
    - the strict schema that lost a whole plan;
    - the replay redrew the view on every tick: `replayFrameTime` keys it
      on scene changes;
    - the room action dialog never retried and kept a stale layout: it now
      reloads on every opening and offers a retry;
    - the hourly cut was silent;
    - a lens hid an alert's red floor: `roomFloorColor` puts the alert
      first.
- **Visual check:**
  - lens room labels sat under the device markers (now z 20);
  - lens values ignored the page language (`19.6` in Spanish);
  - the derived plan crushed its markers at 390 px: it now keeps
    36 rem and scrolls sideways.
- **Open decisions:**
  - `bulk-send-device-command` still accepts critical devices. The reviewer
    suggested refusing them in bulk, but that changes a tool on `main` ("lock
    every lock" would need one call per lock). Not done.
  - The plan JSON read from an image stays in the architect's thread memory,
    as the user's message does. The image itself is never stored.
  - An image sent straight to the API (not through the browser canvas) keeps
    its EXIF on its way to the model provider.
- **Not verified (Docker is unavailable in this WSL session):**
  - the e2e below;
  - a real vision model's reading of a sketch;
  - `structuredOutput` against providers with strict JSON schema;
  - a component test of the room action dialog (web has no component test
    set-up; its logic is in `room-actions.ts`, tested).

## Tasks

### F4a — Rooms for the home agent

#### T1 — `deviceRooms(doc)` [libs/home-layout]
- **File:** `libs/home-layout/src/placement.ts`. Returns `Map<deviceId, roomId | null>` from `roomAt` on the placement's level. Re-vendor to web.
- **Test first:** `placement.spec.ts`.
  - A device inside a room.
  - A device on another level.
  - A device outside every room → `null`.
  - A device on the shared border → the smaller id (as `roomAt`).

#### T2 — `get-rooms` tool [libs/ai-tools]
- **File:** `libs/ai-tools/src/tools/rooms.tool.ts`.
- **Input:** `{ homeId?: uuid, room?: string ≤ 80 }`.
- **Queries:**
  - layouts by `organization_id` and `home.users.some.user_id`, with `homeId` if given;
  - devices by `memberDeviceWhere` + `home_id` + `disabled: false`.
- **Output:** per home, `{ homeId, homeName, rooms: [{ id, name, kind, level, area, devices: [{ id, name, category, online }] }], unplaced }`.
- **The `room` filter:** `roomForName`.
  - Ambiguous → `{ success: false, error, candidates }`.
  - No match → `{ success: false, error, rooms }`.
- **Missing context** → error.
- **Test first:** `rooms.tool.spec.ts`.
  - The `where` clauses.
  - A foreign placement ignored.
  - A disabled device left out.
  - A home without a layout.
  - Name match, ambiguity, no match.
  - No `userId` or `organizationId`.

#### T3 — Register `get-rooms` [ai-service, api MCP, integrations]
- **Lists:**
  - `mastra-agent.factory.ts` tools;
  - `mcp.server.ts` `TOOL_KEYS`;
  - `xiaozhi-tool-dispatcher.ts`.
- **Agent instructions:** rooms → `get-rooms`, then `bulk-send-device-command`; never locks, alarms or valves in a room-wide command unless named.
- **Test:** extend the existing list tests (factory spec, MCP and xiaozhi specs if present) so that `get-rooms` is present.

### F4b — Rooms in rules

#### T4 — `roomActionResults(devices, action)` [web/lib/rules]
- **Actions:** `lightsOn`, `lightsOff`, `allOff`, `coversOpen`, `coversClose`.
- **Uses:** `getPublishableExposes` / `getPrimaryToggle`; never locks, alarms or valves.
- **Returns** `Omit<Result,'id'>[]` (COMMAND, attribute, data `{ value }`).
- **Test first:** `room-actions.test.ts`.

#### T5 — "Add a room action" in `RuleFormPage` [web]
- **Dialog:** room (from the rule home's layout, loaded through `useHomeLayoutStore`) + action, then appends the results.
- **Disabled** without a layout or without eligible devices.
- **A note:** the rule does not follow later room changes.
- **i18n:** en/es/fr.

### F4c — Lenses

#### T6 — `lensView(lens, doc, levelId, devices, devicesData)` [web/lib/home3d]
- **Test first:** `lenses.test.ts`.
  - Room averages and colour scale ends.
  - Energy sum.
  - Security alerts (contact, lock, leak/smoke/gas).
  - LQI per device.
  - Presence.
  - Missing data → no colour.

#### T7 — Lens UI [web/components/home3d]
- **Mesh and markers:** `LevelMeshes` `roomColors`, plus a device marker ring.
- **`LensBar`:** a SegmentedControl in the view toolbar, with a legend.
- **Off while editing.**
- **i18n.** Harness screenshots.

### F4d — Derived 2D plan

#### T8 — `planShapes(doc, levelId)` [web/lib/home3d]
- **Returns** the viewBox, room polygons with labels and m², wall polygons with openings cut out, door swings, and device points.
- **Test first:** `plan-shapes.test.ts`.

#### T9 — `DerivedPlan` + source switch [web]
- **The Plan tab:** Image | From 3D (localStorage per home).
- **The SVG:** with `DeviceMarker`, a popover, the level switch and an "Edit in 3D" link.
- **i18n.** Harness screenshots.

### F4e — 24 h replay

#### T10 — `GET /homes/:id/layout/replay` [models, api]
- **DTO:** `hours` 1..24, default 24.
- **Service:**
  - **Scope:** member of the home; placed devices ∩ the home's devices (≤ 300).
  - **`initial`:** `DISTINCT ON (device_id, property)` before `from`.
  - **`events`:** ≤ 20 000, oldest first, plus a `truncated` flag.
  - **`hourly`:** from `sensor_field_hourly` for temperature, humidity and power.
- **Rate limit:** 10/min.
- **Test first:** service spec with a fake `DbService`. Covers scope, bounds, caps, and that no layout gives an empty replay.

#### T11 — Replay in the viewer [web]
- **Fold:** `replayData(replay, t)`, test first.
- **Store:** `useReplayStore` (fetch, play, speed, time).
- **`ReplayBar`.** The viewer uses the folded data, and commands are disabled while replaying.
- **i18n.**

### F4f — Photo or sketch → layout

#### T12 — The image in the contract [models, api body limits]
- **`LayoutAssistantDto.image?`:**
  - `mediaType` one of jpeg/png/webp;
  - base64 charset;
  - ≤ 1 MB of base64.
- **`LayoutAssistantRun.imageKey?`.**
- **Body limit:** the assistant POST → 2 MB.
- **Tests:** DTO spec and body-limits spec.

#### T13 — The API keeps the image in Redis [api]
- **`prepare`:** `cache.set('ai:layout:image:<requestId>', …, 600 s)`; the run carries only `imageKey`.
- **The cache cannot store it** → 503.
- **Test:** the NATS payload has no image data.

#### T14 — Vision step [ai-service]
- **Read once:** read and delete the key; missing → `INVALID_LAYOUT`.
- **One call:** `agent.generate` with the image part and structured output (zod `ImagePlan`), with no memory and no tools.
- **The architect message:** the user's text + `Plan read from the image: <json>`.
- **Usage:** recorded.
- **Tests:** `MockLanguageModelV3` `doGenerate`.
  - The key is deleted.
  - The plan reaches the turn.
  - The architect's memory call never gets the image.
  - A missing key.

#### T15 — Attach an image [web]
- **Panel:** an attach button, client downscale (canvas, ≤ 1600 px, JPEG 0.85), the 1 MB guard, a thumbnail and a remove button.
- **Store:** sends `image`.
- **Hints:** model support.
- **Test:** `image-attach.test.ts` covers the guard and the size maths. i18n.

### T16 — Review and verify
- `code-reviewer` + `security-reviewer`.
- `make verify-full`.
- Plan status, memory, commits.

## Order and dependencies

- **The sub-phases** run in order: F4a → F4b → F4c → F4d → F4e → F4f.
- **F4b** uses the layout store like F4a's rooms.
- **F4c and F4e** share the viewer's `devicesData` input.

## Final verification (e2e, when Docker is back)

- **"Apaga el dormitorio"** in the chat turns off the bedroom's lights.
- **A rule with a room action** fires its commands.
- **A replay of the last hours** shows lights switching.
- **A sketch photo** gives a ghost layout to accept.

## Risks / rollback

- **No migrations.**
- **Each sub-phase is additive.** Rolling back means reverting its commits.
