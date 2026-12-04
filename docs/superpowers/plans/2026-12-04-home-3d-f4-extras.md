# Plan: Home 3D — F4 extras (spec: docs/superpowers/specs/2026-12-04-home-3d-f4-extras-design.md)

Branch `feat/home-3d-f4` (from `feat/home-3d-f3`). Each sub-phase ends green
(`make verify`) and gets its own commits.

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
