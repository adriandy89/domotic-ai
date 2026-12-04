# Spec: Home 3D — F4 extras

Global spec: `docs/superpowers/specs/2026-12-04-home-3d-design.md` (§6 F4: "separate specs"). Built on F3 (branch `feat/home-3d-f3`).

**Approval:** on 2026-12-04 the user asked to finish every phase without stopping ("al finalizar guarda y continua las siguientes fases hasta completar todo"). The decisions below are Claude's recommended options, taken under that instruction. They are listed in **Decisions to review** so the user can change any of them later.

## Problem

Rooms exist only in the 3D layout document (`home_layouts.data`). Nothing else in the platform uses them:

- The home agent cannot act on "the bedroom". Its tools only resolve devices by name (`libs/ai-tools/src/tools/devices.tool.ts`).
- Rules and schedules point at single devices (`Condition.device_id`, `Result.device_id`).
- The 2D plan keeps its own `Device.x/y` over an arbitrary image, so it diverges from the 3D placements.
- The 3D view only shows live state. There is no lens (heat, energy, security, signal, presence) and no way to look back at the last day.
- The design assistant only reads text. A photo or sketch of a floor plan cannot be the starting point.

## Solution — six sub-phases

Each sub-phase is shipped and committed on its own, in this order.

### F4a — Rooms for the home agent

- **Pure helper in `libs/home-layout`:** `deviceRooms(doc)` gives the room of each placed device (`roomAt` of its position on its level).
- **New shared read tool `get-rooms`** in `libs/ai-tools/src/tools/rooms.tool.ts`.
  - **Input:** `{ homeId?, room? }`.
  - **Output:** for each home of the user, every room with:
    - name, kind, level and m²;
    - its devices: id, name, category and online.
  - **Room names:** `room` filters by name, case- and accent-insensitive. An ambiguous name returns the candidates; an unknown one returns the rooms there are.
  - **Homes without a layout:** they say so.
- **Scope** (same as `get-devices-list`):
  - the layout and devices are scoped by organization and by the user's membership of the home;
  - disabled devices are left out;
  - placements of devices outside that scope are ignored.
- **Read-only.** Control goes through the existing tools (`bulk-send-device-command`), so roles and the critical-device checks (`mayRunCriticalActions`) stay exactly as they are.
- **Registered in all three lists:** the Mastra home agent, MCP (`TOOL_KEYS`) and xiaozhi.
- **Agent instructions:**
  - for a named room, call `get-rooms` first, then act on its devices;
  - in a room-wide command, never include locks, alarms or valves unless they are named.

### F4b — Rooms in rules (expanded when edited)

- **"Add a room action"** in the results card of `RuleFormPage`:
  - **Room:** one of the layout of the rule's home. It is disabled when there is no layout.
  - **Action:** lights on, lights off, everything off, covers open or covers close.
  - **Result:** it appends one COMMAND result per eligible device of the room.
- **Eligible devices:** they need a publishable expose for the action. Locks, alarms, sirens and valves are never included (`getPrimaryToggle` already excludes them).
- **Why expand:** no schema change, the rules engine and the edge work unchanged (the edge bundle only knows device ids), and the agent's `create-rule` can do the same with `get-rooms`.
- **Trade-off (documented in the UI):** a rule does not follow later changes to the room. Moving a device does not update it.
- **Pure helper:** `roomActionResults(devices, action)` in `web/src/lib/rules/room-actions.ts`.

### F4c — Lenses in the 3D view

- **Selector** in the view toolbar (view mode only, not while editing): Off · Temperature · Humidity · Energy · Security · Signal · Presence.
- **Pure function:** `lensView(lens, doc, levelId, devices, devicesData)` returns:
  - a colour and a label per room (the floor tint);
  - a colour and a label per device (a ring on the marker);
  - a legend.
- **What each lens shows:**

  | Lens | Rooms | Devices |
  |---|---|---|
  | Temperature | average, blue 16 °C → green 21 °C → red 28 °C | — |
  | Humidity | average, 30 % → 70 % | — |
  | Energy | sum of `power`, 0 → 2 kW | — |
  | Security | alert when a contact is open, a lock unlocked, or water, smoke or gas is detected | each of those devices is marked |
  | Signal | — | LQI colour (`lqiToSignal`); devices without LQI are left out |
  | Presence | rooms with occupancy, presence or motion now | — |

- **Mesh lines are out:** mqtt-core never asks Zigbee2MQTT for its network map, so there is no topology. The presence "trail" comes with the replay (F4e).
- **`LevelMeshes`** gets `roomColors`, a per-room floor tint.

### F4d — 2D plan derived from the layout

- **Source switch** in the Plan tab, when the home has a layout: Image (today's plan) | From 3D. The choice is kept per home in `localStorage`.
- **"From 3D"** is an SVG top view of one level:
  - room floors tinted by kind, with name and m²;
  - walls with their openings cut out (a door shows its swing);
  - device markers (`DeviceMarker`, `markerState`) at their 3D placement, with live state;
  - a click opens the same device popover as the 3D view;
  - a level switch when there is more than one level.
- **Read-only:** placements are edited in 3D. A link opens the 3D editor.
- **Pure geometry:** `planShapes(doc, levelId)` returns the viewBox, rooms, wall polygons, openings and labels. It is unit-tested.

### F4e — 24 h replay

- **API:** `GET /homes/:id/layout/replay?hours=1..24`.
  - **Access:** member of the home. Rate limit 10/min.
  - **Devices:** those placed in the layout, at most 300, scoped like F4a.
  - **`initial`:** the last `device_state_events` value of each device and property before `from` (`DISTINCT ON`).
  - **`events`:** the state events in `[from, now]`, oldest first, capped at 20 000 (`truncated: true` beyond that).
  - **`hourly`:** `sensor_field_hourly` averages of `temperature`, `humidity` and `power` in the window.
- **Web:** a Replay button in the view toolbar opens a bar with:
  - play/pause;
  - a time slider;
  - speed ×60 / ×600 / ×3600;
  - the time shown.
- **Pure fold:** `replayData(replay, t)` turns `initial`, `events` and `hourly` into a `devicesData` map at time `t`. While replaying, the viewer (lights, doors, motion, alerts and lenses) uses that map instead of the live one. Device commands are disabled during the replay.

### F4f — Photo or sketch → layout

- **In the assistant panel:** an attach-image button.
  - The browser scales the image down to at most 1600 px as JPEG, and refuses it above 1 MB of base64.
  - The thumbnail shows in the message being written.
- **Body:** `image?: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp', data: base64 }`, validated by the DTO. The assistant POST may now be up to 2 MB. Every other route keeps its limit.
- **Transport:** the API keeps the image in Redis, `ai:layout:image:<requestId>`, for 10 min, and sends only that key over NATS. NATS payloads stay small (the default max is 1 MB). ai-service reads the key and deletes it; a missing key → `INVALID_LAYOUT` ("the image expired").
- **Vision step:** before the turn, ai-service asks the layout model one question with the image: structured output `{ rooms: [{ name, kind, area, adjacentTo[] }], notes }`.
  - No memory and no tools, so the image is **never stored** in the Mastra thread.
  - The architect then gets the user's text plus the plan it read, as JSON, and builds it with its usual tools (`create_from_program`).
- **Cost:**
  - Both calls go into `AiUsage`, and the message counts once against the daily quota.
  - The layout model must support images. When it does not, the turn ends in `ASSISTANT_FAILED`, and the panel says that the model may not support images.

## Out of scope

- Live room groups in the rules engine or the edge. Rooms are expanded into device ids.
- A Zigbee network map: no topology is collected.
- Writing `Device.x/y` from the layout. The image plan stays as it is.
- Storing uploaded images.
- Voice input.

## Impact by layer

- **Prisma:** none. No new table; the replay reads the existing hypertables and aggregates.
- **libs:**
  - `home-layout`: `deviceRooms`, re-vendored to web (`planShapes` lives in `web/src/lib/home3d`: only the web draws plans);
  - `ai-tools`: `get-rooms`;
  - `models`: the replay DTO and the assistant `image`.
- **API:**
  - the replay endpoint;
  - the assistant image in Redis;
  - the body limit of the assistant POST.
- **ai-service:**
  - `get-rooms` in the home agent;
  - the vision step.
- **integrations (xiaozhi) and MCP:** `get-rooms` in their tool lists.
- **web:**
  - rules room action;
  - lenses;
  - derived plan;
  - replay bar;
  - image attach;
  - i18n en/es/fr for everything.
- **Edge:** unchanged. Rules expanded into device ids already work offline.

## Security and multi-tenant

- **Scoping:**
  - `get-rooms` and the replay scope the layout and every device by `organization_id` and by the user's membership of the home;
  - devices of other homes in a layout are ignored, never shown.
- **Control:** room-wide control goes through `executeOneCommand`, with its roles and critical-device rules.
- **The image:**
  - it is validated by type and size before it is stored;
  - it lives only 10 min in Redis;
  - it is read once;
  - it is never logged.
- **Replay limits:** window ≤ 24 h, ≤ 300 devices, ≤ 20 000 events, rate-limited.

## Risks

- **Vision quality** depends on the organization's model. The result is a suggestion with ghosts, reviewed like any other turn.
- **Replay size:** busy homes can hit the event cap. The bar then says the replay is truncated.
- **Expanded rules drift** from the room. The UI says it when adding.

## Acceptance criteria

- **F4a:**
  - jest for `get-rooms`: scoping (other organization, non-member, disabled device, foreign placement), name match, ambiguity, a home without a layout;
  - the tool is present in the agent, MCP and xiaozhi lists.
- **F4b:** vitest for `roomActionResults` (lights on/off, covers, everything off excludes locks/alarms/valves, devices without the expose); the form appends the results.
- **F4c:** vitest for `lensView` per lens (averages, scales, alerts, LQI, missing data); harness screenshots.
- **F4d:** vitest for `planShapes` (viewBox, wall cut-outs, labels); harness screenshots light/dark/mobile.
- **F4e:**
  - jest for the replay service: scope, window bounds, `initial`/`events`/`hourly` shape, caps;
  - vitest for `replayData` at several times.
- **F4f:**
  - jest: DTO image validation (type, size, base64);
  - jest: the API stores the image and sends only the key;
  - jest: ai-service reads and deletes it, refuses a missing key, never stores the image in memory, and feeds the read plan to the turn;
  - vitest for the downscale guard.
- **Every sub-phase:** `make verify` green (`make verify-full` at the end), no new ESLint problems, i18n complete.

## Decisions to review

1. **F4b:** rooms in rules are **expanded into device results when edited**, not live groups. A live group would need a schema change, rules-engine indexing and an edge change; the global spec keeps the edge out of scope.
2. **F4c:** the Signal lens shows per-device LQI without mesh lines, because there is no topology.
3. **F4d:** the derived plan is a read-only alternative view; the image plan and `Device.x/y` stay.
4. **F4e:** the replay covers state events plus hourly averages, not raw numeric samples, and at most 24 h.
5. **F4f:** a separate vision call reads the image into a room programme, so the image is never kept in the conversation memory. Redis carries the image between the API and ai-service.
