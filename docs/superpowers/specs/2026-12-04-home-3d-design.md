# Home 3D — dollhouse view, build mode and design assistant — design

Approved by the user on 2026-12-04. Next step: the F1 plan (viewer).

Direction chosen by the user on 2026-12-04, from the ideas plan:
- **AI changes appear as ghosts plus Accept.** The assistant's changes stream in as translucent ghosts. The user then chooses Accept all, Discard or a step-by-step review. An accepted change set is a single undo step.
- **Visual style is stylized low-poly.** Furniture is parametric, the palette comes from the active theme, shadows are soft, and the scene must run well on mobile.
- **Order of work:** this global spec first, then F1 (viewer), then F2 (manual build mode), then F3 (design assistant), then F4 (extras).
- **The design assistant is its own copilot inside the 3D editor.** It is **not** the floating AI chat (`web/src/components/ai/AIChatbox.tsx`) and not the home agent.

## Problem

- **The 3D tab is a placeholder.** On `/homes/:id`, the 3D tab is an `EmptyState` that says "coming soon" (`web/src/pages/HomeMapPage.tsx:101-112`).
- **The platform has no model of a home's structure:**
  - A `Home` has a plan **image** (`Home.image`) and an untyped `attributes` JSONB. That JSONB is never read by the web app, and `PUT /homes/attributes/:id` replaces it whole without validating it.
  - A `Device` has `x`, `y` and `show_on_map`, stored as a % of a 5:3 image (`web/src/lib/map-geometry.ts`).
  - There are no rooms, walls, openings or furniture.
  - As a result, nothing can say "the living-room lights", show the home spatially, or let anyone (or an AI) design it.
- **The current AI channel can't do this job:**
  - It is a single blocking NATS request-reply call (`ai.generate`) with a 60 s timeout (`libs/nats-client/src/nats-client.service.ts:20`) and `maxSteps: 8` (`apps/ai-service/src/mastra/mastra.service.ts:236`).
  - It is not streamed, the browser never sees tool calls, and there is no `homeId` in its context.
  - Building a home takes tens of tool steps and needs live visual feedback.

## Solution overview

The 3D tab gets three things, built in phases. They share **one layout document** and **one operation language**.

1. **Viewer (F1):** an isometric "dollhouse" of the home in which devices are live.
2. **Build mode (F2):** manual editing of levels, rooms, walls, doors and windows, furniture and device placement.
3. **Design assistant (F3):** a chat panel docked in the editor. A dedicated agent edits the draft through semantic tools. Its changes stream in as ghosts that the user accepts or discards.

Both the manual editor and the assistant produce **`LayoutOp`s**. A **pure, dependency-free engine** (`libs/home-layout`) applies, validates and resolves them. The engine runs in three places:
- in **ai-service** (the tools);
- in the **API** (validation when saving);
- in **web**, through a vendor copy (the reducer, previews and ghosts).

Every path therefore uses the same rules.

---

## 1. Layout document (`libs/home-layout`)

### Units and frame

- **Units:** meters.
- **Axes:** right-handed with **Y up**. The floor plane is X/Z. In top view, X points right and Z points down, so it reads like the existing 2D plan.
- **Angles:** degrees, rotating around Y.
- **Snapping (done by the editor, not stored):** a 0.25 m grid, and rotation in steps of 15°. Holding Shift gives 90° steps.

### Shape (v1)

```ts
interface HomeLayoutDoc {
  schemaVersion: 1;
  levels: Level[];          // ≥1; [0] is the ground floor
  rooms: Room[];
  walls: Wall[];
  items: Item[];            // furniture & decor
  devices: DevicePlacement[];
}
interface Level { id: Id; name: string; elevation: number; height: number } // height = default wall height (2.6)
interface Room  { id: Id; levelId: Id; name: string; kind: RoomKind; polygon: Vec2[]; floor: FloorMaterial }
interface Wall  { id: Id; levelId: Id; a: Vec2; b: Vec2; thickness: number; height?: number; color?: Hex; openings: Opening[] }
interface Opening { id: Id; kind: 'door' | 'window' | 'gap'; offset: number; width: number; height: number; sill: number; hinge?: 'left' | 'right' }
interface Item  { id: Id; levelId: Id; catalogId: CatalogId; position: Vec3; rotation: number; color?: Hex }
interface DevicePlacement { deviceId: Uuid; levelId: Id; position: Vec3; mount: Mount; rotation: number }
type Mount = 'ceiling' | 'wall' | 'floor' | 'surface';
```

- `RoomKind`, `FloorMaterial` and `CatalogId` are closed enums.
- A room is a **simple polygon**. The tools create rectangles, but nothing requires one.
- **A device's room is derived** by a point-in-polygon test on its level, not stored. A placement therefore can never disagree with the geometry.

### Validation (`validateLayout(doc)`): fail closed

`validateLayout` returns `{ ok: true } | { ok: false, errors: LayoutError[] }`. Each error has a `code`, a `path` and a `message`.

| Check | Rule |
|---|---|
| Unknown values | Unknown keys, an unknown enum value, an unknown `catalogId` or a future `schemaVersion` → error. Never coerce to a default. |
| Ids | `^[a-z0-9_-]{1,40}$`, unique per collection. `deviceId` is a UUID and unique. |
| References | References (`levelId`, an opening on its wall) must resolve. |
| Numbers | Finite. Coordinates within ±100 m. Thickness 0.05–0.6 m. An opening must fit inside its wall (`offset + width ≤ length`). |
| Polygons | Rooms have ≥3 vertices, no self-intersection and an area of 1–500 m². |
| Limits | ≤4 levels, 60 rooms, 400 walls, 800 items, 300 devices. ≤256 KB of serialized JSON. Names 1–64 characters, plain text. |

Overlapping furniture and blocked doors are **warnings**, not errors. A home with a sofa in front of a door is still valid.

### Operations (`LayoutOp`)

```ts
type LayoutOp =
  | { op: 'level.add'; level: Level } | { op: 'level.remove'; id: Id }
  | { op: 'room.add'; room: Room; withWalls?: boolean }   // withWalls: create/merge its walls
  | { op: 'room.update'; id: Id; patch: Partial<Pick<Room,'name'|'kind'|'floor'|'polygon'>> }
  | { op: 'room.remove'; id: Id; withWalls?: boolean }
  | { op: 'wall.add'; wall: Wall } | { op: 'wall.update'; id: Id; patch: … } | { op: 'wall.remove'; id: Id }
  | { op: 'opening.add'; wallId: Id; opening: Opening } | { op: 'opening.remove'; wallId: Id; id: Id }
  | { op: 'item.add'; item: Item } | { op: 'item.update'; id: Id; patch: … } | { op: 'item.remove'; id: Id }
  | { op: 'device.place'; placement: DevicePlacement } | { op: 'device.unplace'; deviceId: Uuid };
```

- **`applyOps(doc, ops) → { doc, results }`** is pure:
  - Each result is `{ ok, id? }` or `{ ok: false, code, message, hint? }`.
  - A failed op leaves the document unchanged and the remaining ops still run. The caller decides whether to keep a partial batch.
  - Unknown ops are errors.
- **`invertOps(before, ops)`** produces the inverse ops. Undo and redo use them.

### Solver and helpers (pure, unit-tested)

- **`wallSegments(wall)`:** splits a wall into solid boxes around its openings. The renderer needs no CSG.
- **`mergeRoomWalls(rooms)`:** a shared edge becomes a single wall, and an exterior edge gets a thicker wall.
- **`placeAgainst(doc, roomId, catalogId, anchor)`:** returns a position and rotation, or an actionable error. Anchors:
  - `wall:<n|s|e|w>`, `center`, `corner:<ne|…>`, `facing:<itemId>`.
  - It honours the catalog **clearance**, so nothing is placed in front of doors or other items.
  - Example error: `NO_SPACE: 1.8 m free on west wall, sofa-3 needs 2.2 m`.
- **`packProgram(program, footprint?)`:**
  - Input: a list of `{ name, kind, targetArea, adjacentTo[] }`.
  - Output: rectangular rooms (a deterministic strip/treemap packing with best-effort adjacency) plus the merged walls and default doors.
- **`mountFor(category)`:** default mount and height per device category:

  | Category | Mount and height |
  |---|---|
  | light | ceiling |
  | switch | wall, 1.1 m |
  | contact | frame, 2.0 m |
  | motion | wall corner, 2.2 m |
  | smoke | ceiling |
  | thermostat | wall, 1.5 m |
  | AC | wall, 2.2 m |
  | plug | wall, 0.3 m |
  | media | surface, 0.5 m |
  | other | surface, 0.8 m |

- **`projectPlanPlacement(x%, y%, bounds)`:** maps an existing 2D placement onto the layout's footprint, so homes that already have a plan get their devices for free.
- **`summarize(doc, devices)`:** a compact text and JSON digest for the AI: rooms with m² and adjacency, free wall lengths, items and devices per room.
- **`checkCoverage(doc, devices)`:** a smoke detector, motion sensor or light missing per room kind, as suggestions.
- **Catalog** (`catalog.ts`): about 25 **parametric** pieces. Each piece has `w/d/h`, a back-to-wall anchor, a front clearance, the room kinds it suits and its colourable parts. Pieces include sofas, beds, tables, chairs, kitchen runs, bathroom fixtures, wardrobes, desks, plants and rugs. **Geometry is generated by code, so there are no third-party assets in v1.**

### Sharing

- **Location:** `libs/home-layout/src`, path alias `@app/home-layout` (tsconfig + jest `moduleNameMapper`).
- **Dependencies:** none, and no `node:` imports, because the code also runs in the browser.
- **Web copy:** `web/scripts/vendor-home-layout.sh` copies it, excluding specs, into `web/src/vendor/home-layout/`. That directory is committed with a "DO NOT EDIT" README.
- **Drift check:** `web/scripts/check-home-layout-drift.sh` is added to `make verify` and CI, following the `stack-client/edge/rules-engine/scripts/vendor-libs.sh` precedent.
- **Not shared with `stack-client/`:** the edge does not need it.

---

## 2. Persistence and API

### Prisma (skill `prisma-migration`, hand-written SQL, never `migrate dev`)

```prisma
model HomeLayout {
  id              String       @id(map: "pk_home_layout_id") @default(uuid())
  home_id         String       @unique(map: "uq_home_layout_home")
  home            Home         @relation(fields: [home_id], references: [id], onDelete: Cascade, onUpdate: NoAction)
  organization_id String
  organization    Organization @relation(fields: [organization_id], references: [id], onDelete: Cascade, onUpdate: NoAction)
  schema_version  Int          @default(1)
  version         Int          @default(1)     // optimistic concurrency
  data            Json         @db.JsonB
  updated_by      String?                      // user id
  created_at      DateTime     @default(now()) @db.Timestamptz(6)
  updated_at      DateTime     @updatedAt @db.Timestamptz(6)
  @@index([organization_id], map: "idx_home_layout_organization")
  @@map("home_layouts")
}
```

- **Why not `Home.attributes`:**
  - it is replaced whole on every write, with no validation and no versioning;
  - it is mixed with other concerns;
  - the layout can reach 256 KB, and it would then ride along on every `/homes/me`.
- **`HomeLayoutRevision`** (F2):
  - Fields: `layout_id`, `version`, `data`, `source: manual|assistant|template`, `created_by`, `created_at`.
  - The last 20 per home are kept, which enables "restore Tuesday's version".

### Endpoints (`apps/api`, module `home-layout`)

| Method | Path | Who | Behaviour |
|---|---|---|---|
| GET | `/homes/:id/layout` | any member of the home (GUEST+) | `{ layout: { data, version, updated_at } \| null }` |
| PUT | `/homes/:id/layout` | MANAGER/ADMIN, member | Body `{ data, baseVersion }` (baseVersion `0` = create). See the steps below. |
| DELETE | `/homes/:id/layout` | MANAGER/ADMIN, member | Reset (F2). |
| POST | `/homes/:id/layout/assistant` | MANAGER/ADMIN, member | F3, streamed (§5). |

The PUT handler, in order:
1. Runs `validateLayout`. On failure → **400** with the errors.
2. Checks that **every `deviceId` belongs to this home and organization** (one query). On failure → **400**.
3. Checks the version. A mismatch → **409** `{ currentVersion }`.
4. Saves the layout with `version + 1`.
5. Emits the SSE event `home.layout.updated { homeId, version, userIds }`.

**Scope (rule 4):**
- Every query is filtered by `organization_id` **and** by membership (`home.users.some.user_id`).
- A home you are not a member of gives **404**, not 403, so its existence is not revealed.

**Body size:** Express defaults to 100 KB. Only the layout routes raise it, to 512 KB (route-scoped `json({ limit })`). The global limit is unchanged.

**SSE:** a new `home.layout.updated` case in `apps/api/src/sse/sse.controller.ts`, filtered by `userIds`, and in `web/src/lib/sse.ts`. Open viewers reload, and an open editor shows "updated by someone else".

---

## 3. Viewer (F1)

### Loading and rendering

- **Code splitting:**
  - `three`, `@react-three/fiber` and `@react-three/drei` (versions compatible with React 19) are new web dependencies.
  - They load through `React.lazy` **only inside the 3D tab**. Radix tabs don't mount hidden content, so the main chunk is unchanged.
  - Budget: the 3D chunk stays ≤ 350 KB gzip.
- **Camera:**
  - **Orthographic isometric** (elevation about 35°, azimuth 45° + k·90°).
  - Rotate with buttons or **Q/E** (animated, snapping to 90°).
  - Zoom 0.5–4× with the wheel or pinch, and pan by dragging.
  - Free orbit is disabled.
- **Wall modes:**
  - **Up**, **Cutaway** (walls whose outward normal faces the camera drop to 0.3 m) and **Down** (all at 0.3 m).
  - The default is Cutaway, and the choice persists in localStorage.
- **Levels:** a level picker. Levels above the active one are hidden; those below are dimmed.
- **Look:**
  - The palette comes from the active theme's CSS tokens (`getComputedStyle`), re-read on theme or style change.
  - Lighting is soft hemisphere plus directional, with contact shadows.
  - `frameloop="demand"` (render only on change). Repeated furniture is instanced.
  - On mobile: DPR capped at 1.5, and drei's `PerformanceMonitor` drops shadows on slow devices.
- **Fallbacks:**
  - No WebGL → an `EmptyState` with "Open the plan".
  - `prefers-reduced-motion` → no animations.

### Live devices (from `useDevicesStore`, already updated over SSE)

- **Device token:** a small token per category plus an HTML chip that reuses `markerState()` (`web/src/lib/map-markers.ts`) for offline, low battery, alert and reading.
- **Effects:**
  - **Lights that are on:** an emissive bulb with the device's colour and brightness. Only the **8 brightest** also get a real `pointLight`, for performance.
  - **Contact sensor:** the door leaf or window frame shows open or closed.
  - **Motion:** a pulse on the room floor.
  - **Smoke, water or alarm:** the room tints red.
  - **Covers:** the blinds lower to the reported position.
  - **Media on:** a glowing screen.
- **Click a device:** a DOM popover with `DevicePrimary` (`web/src/components/device/DevicePrimary.tsx`) and `sendDeviceCommand` (`web/src/lib/device-commands.ts`), using the same permissions as the plan (`device-permissions.ts`). "Details" opens `PlanDetailsPanel`.
- **Click a room: the room card**, which shows:
  - name, kind and m²;
  - mean temperature and humidity from the room's devices (`getKeyReadings`);
  - the room's devices;
  - **"Turn off the lights"**: only for roles that `canControl`, and **lights only**. It takes the primary toggle from `getPrimaryToggle()` of devices whose `deviceKind` is `light`.
    - Changed after the security review (2026-12-04). The original "turn everything off" would also have reached relays and plugs.
    - A relay's name does not reliably tell whether it drives a maglock, a gate, a valve or the fridge, so the action fails closed.

### Empty state (no layout yet)

There are three cards:
- **Template:** active in F1. 2–3 templates: studio of about 40 m², two-bedroom flat of about 75 m², three-bedroom house of about 110 m².
- **Draw:** shown as "coming soon" until F2.
- **Describe it to the assistant:** shown as "coming soon" until F3.

Choosing a template:
1. The template is cloned.
2. Devices already on the 2D plan are projected onto it with `projectPlanPlacement` and `mountFor`.
3. A preview is shown, and the user saves it (PUT, `baseVersion: 0`).
4. Devices that are not on the plan stay unplaced.

**Roles:** GUEST and USER see "ask a manager to set up the 3D view". The rules match `planPermissions().canEditPlan`.

**Keyboard and accessibility:**
- Q/E rotate, `+`/`-` zoom, the arrows pan.
- Every device is also reachable from the side list (`PlanDeviceList`), grouped by room, so nothing is canvas-only.

---

## 4. Build mode (F2)

A mode bar appears in the 3D tab for MANAGER and ADMIN: **View · Build · Decorate · Devices · Assistant**.

- **Build:**
  - Room tool: drag a rectangle to get a room plus its walls (merged with neighbours).
  - Wall tool: polyline that snaps to the grid and to endpoints.
  - Door and window: drop onto a wall.
  - Add level.
  - Paint walls and floors.
- **Decorate:** catalog by room kind. Drag to place. **R** rotates. Move, duplicate and delete. Collisions show red but are allowed.
- **Devices:** drag from the unplaced list (`PlanDeviceList`). `mountFor` sets the mount and height. The room is derived.
- **Draft model** (`useLayoutEditorStore`, zustand):
  - state: `base` (the saved version), `draft`, `selection`, `tool`, `undo`/`redo` stacks of op batches (built with `invertOps`) and `pendingChangeset` (F3);
  - every edit goes through `dispatch(ops)`, which calls `applyOps`.
- **Save:**
  - PUT with `baseVersion`.
  - A **409** opens a dialog: reload (and lose the changes) or overwrite (re-PUT on top of the current version).
  - An unsaved-changes guard runs on route change and `beforeunload`.
- **Undo** (and redo) is Ctrl+Z / Ctrl+Shift+Z. Measurements are shown in m and m².
- **2D plan vs 3D placements:** in F1–F3 the 2D plan keeps its own `Device.x/y`. A 3D placement does **not** write them, because the plan image is arbitrary. F4 derives the 2D plan from the layout.

---

## 5. Design assistant (F3)

### What it is

- **A separate agent, `org-<orgId>-architect`,** registered in the **same per-org Mastra instance**, so it shares the cache, provider config and disposal (`apps/ai-service/src/mastra/mastra-agent.factory.ts`).
- **Instructions:** an interior designer who works in meters and the user's language.
- **Behaviour the instructions ask for:**
  - always read `layout_summary` first;
  - prefer the semantic tools;
  - retry on solver errors;
  - never invent device ids;
  - finish with a short summary of the change.
- **No confirmation step:** unlike the home agent, it does **not** ask before acting, because the ghosts are the confirmation.
- **Its tools are layout-only.** It cannot control devices or touch rules. It is **not** registered in MCP (`apps/api/src/mcp/mcp.server.ts`) or xiaozhi.
- **Memory:** thread `layout:<homeId>:<userId>`, resource `userId`, `lastMessages: 10`, plus a working-memory template for style preferences.
- **Model:** the org's configured provider and model by default. An optional `ai.layoutModel` in the org AI settings lets admins pick a stronger model for spatial work.

### UI

- **A docked side panel** in the Assistant mode. The floating chat button is hidden while the editor is open.
- **Context chips:**
  - "Create it from a description"
  - "Furnish this room"
  - "Place my N unplaced devices"
  - "Check sensor coverage"
  - "Make it cosier"
- **"Ask the assistant…"** from the context menu of a room, wall or item. It sends the **selection** as context, so "this" and "here" resolve.
- **Live run:**
  - Ghosts appear as ops arrive: accent translucent for added, red translucent for removed, ghost plus arrow for moved.
  - An assistant cursor marks the entity being worked on.
  - The panel lists the steps ("Living room 24 m² ✓").
  - **Editing is locked during a run. Cancel** aborts it.
- **The change card at the end:** **Accept all**, **Discard**, or a **step-by-step review** with checkboxes.
  - Unchecking a step recomputes the preview. A step whose ops depend on an excluded step is disabled and explains why.
  - There is a before/after toggle, and "Adjust…" keeps the conversation going.
- **Accepting** puts the result into the draft as **one undo batch**. The user still **saves** with the normal PUT.
- **Proactive suggestions** when the panel opens: unplaced devices, coverage gaps from `checkCoverage`.

### Tools (`libs/ai-tools/src/layout/`, zod inputs, run on the in-memory draft)

| Kind | Tools |
|---|---|
| Read | `layout_summary`, `inspect_entity`, `catalog_search`, `list_home_devices` (scoped with `memberDeviceWhere` + `homeId`) |
| Structure | `create_from_program` (→ `packProgram`), `add_room`, `resize_room`, `add_opening`, `add_level`, `remove_entity` |
| Decor | `furnish_room` (kind + style → several `placeAgainst` calls), `place_item`, `move_item`, `rotate_item`, `set_material` |
| Devices | `place_device`, `auto_place_devices` (name and category heuristics, e.g. "Luz salón" → Salón) |
| Check | `validate_layout`, `check_coverage` |

- Every tool turns intent into `LayoutOp`s through the solver and applies them to the **turn's draft** (held in the request context).
- It **emits** the applied ops as one step to the stream and returns a compact result or an actionable error.
- **Write tools need MANAGER/ADMIN** (new `mayEditLayout(role)` in `libs/models/src/user/roles.ts`), re-checked inside each tool, which fails closed.
- **Tools never write the database.** The only way to persist is the user's own PUT after accepting. A prompt injection (for example through a device name) can therefore at most propose ghosts.

### Transport

1. **The browser** calls `POST /homes/:id/layout/assistant` with:
   - `{ message ≤ 2000 chars, draft, baseVersion, selection ≤ 50 ids, levelId?, camera? }`
   - It reads the reply as a **`text/event-stream` response through `fetch` and `ReadableStream`** (POST with a body, so not `EventSource`).
2. **The API** checks, in order:
   - the session, MANAGER role and home membership;
   - `validateLayout(draft)`;
   - org AI enabled;
   - `@RateLimit(10)`;
   - its own daily cap `AI_LAYOUT_DAILY_MESSAGES`, a separate Redis counter from the chat's 300.

   It then calls ai-service.
3. **NATS: `ai.layout.run` is a `@MessagePattern` that returns an `Observable<AssistantChunk>`.**
   - NestJS sends each emission as its own reply on the request's inbox.
   - A new `NatsClientService.stream()` exposes them with a **per-chunk** inactivity timeout of 60 s and an overall cap of 5 min.
   - **Spike in F3 task 1.** If multi-reply over NATS does not behave, the fallback is a raw subscription on `ai.layout.chunk.<requestId>`.
4. **ai-service** runs `agent.stream()` with `maxSteps: 30`. Its tools push chunks through a callback in the request context. New keys go into `libs/ai-tools/src/request-context-keys.ts`: `homeId`, `layoutDraft`, `emitLayoutChunk`.
5. **Chunks:**
   - `step { id, label }`
   - `ops { stepId, ops }`
   - `text { delta }`
   - `error { code, message }`
   - `done { usage }`
6. **Usage:** recorded in `AiUsage` with `conversation_id = layout:<homeId>`. No schema change is needed.
7. **Client disconnect:** the API unsubscribes. ai-service is bounded by `maxSteps` and the 5-minute cap.

---

## 6. Scope by phase

| Phase | In | Out |
|---|---|---|
| **F1 Viewer** | `libs/home-layout` (types, `validateLayout`, `applyOps` for the ops templates need, `wallSegments`, `mergeRoomWalls`, `mountFor`, `projectPlanPlacement`, catalog subset, templates), vendor copy and drift check, `HomeLayout` table, GET/PUT, SSE `home.layout.updated`, lazy R3F viewer (camera, wall modes, levels, live devices, device popover, room card), empty state with templates, i18n | manual editing, assistant, revisions |
| **F2 Build** | all ops, `invertOps`, editor store, Build/Decorate/Devices tools, save with 409 handling, `HomeLayoutRevision`, DELETE, full catalog | assistant |
| **F3 Assistant** | architect agent, layout tools, `ai.layout.run` streaming, assistant endpoint, quota, panel, ghosts, step review, chips, coverage suggestions, `ai.layoutModel` | image to layout |
| **F4 Extras** (separate specs) | photo or sketch → walls (vision), lenses (heat map, energy, security, Zigbee mesh LQI, presence), 24 h replay from `sensor_data`, 2D plan derived from the layout, rooms in rules and in the home agent ("turn off the bedroom") | — |

**Out of scope for the whole effort:**
- Assets from any existing game. The look is our own and parametric.
- Free-form curved walls.
- Real-time multi-user co-editing. Concurrency is optimistic with 409.
- The edge (`stack-client/`).

## 7. Impact by layer

- **Prisma:**
  - New `HomeLayout` table (F1) and `HomeLayoutRevision` table (F2), through the `prisma-migration` skill.
  - Back-relations go on `Home` and `Organization`.
  - No TimescaleDB objects are touched.
- **API:**
  - New `home-layout` module (controller, service, DTOs).
  - Route-scoped body limit.
  - SSE topic.
  - F3 assistant endpoint and `NatsClientService.stream()`.
- **ai-service (F3):** architect agent and `ai.layout.run` handler.
- **libs:**
  - new `libs/home-layout`;
  - `libs/ai-tools/src/layout/*` (F3);
  - `mayEditLayout` in `libs/models`.
- **mqtt-core, rules-engine, edge:** untouched. No re-vendoring of `rules-evaluator` or protocols.
- **web:**
  - `components/home3d/*`, `store/useLayoutEditorStore.ts` (F2), `vendor/home-layout/`;
  - `HomeMapPage` swaps the placeholder for the lazy viewer;
  - new i18n namespace `home3d` in **en/es/fr**;
  - new dependencies: `three`, `@react-three/fiber`, `@react-three/drei` (plus `@types/three`).
- **Security and multi-tenancy:**
  - org plus membership on every query;
  - MANAGER for writes;
  - device-ownership check on PUT;
  - validation that fails closed;
  - size caps;
  - assistant tools draft-only;
  - quota and rate limits;
  - layout bodies are never logged.

## 8. Risks and compatibility

- **Spatial quality of the orgs' models** (defaults: gpt-4.1-mini, gemini-2.5-flash).
  - Mitigations: semantic tools, a deterministic solver, actionable errors and validation.
  - The optional `ai.layoutModel` override covers the rest.
  - Acceptance tests use a scripted fake model, so they don't depend on model quality.
- **Bundle and mobile performance:** the lazy chunk, the 350 KB budget, `frameloop="demand"`, instancing, capped lights and `PerformanceMonitor`.
- **NATS multi-reply streaming:** unproven in this repo. It gets a spike, and there is a fallback design.
- **The 2D plan and 3D placements diverge** until F4. This is documented in the UI ("the plan and 3D placements are independent").
- **Schema evolution:**
  - `schemaVersion` plus `migrateLayout(doc)` in the lib.
  - A newer, unknown version is rejected (fail closed), never truncated.
- **Existing data:** nothing changes for homes without a layout. Existing `x/y` values are only read, through projection.
- **Production safety:** all manual testing runs on `make dev-*` (`.env.dev`), never `.env`.

## 9. Acceptance criteria

### F1

- **`libs/home-layout`** has jest tests that cover:
  - `validateLayout` accepts every template;
  - it rejects unknown keys, ops and enums, a future `schemaVersion`, references that don't resolve, out-of-range numbers, self-intersecting polygons, oversize docs and duplicate ids;
  - `wallSegments` with 0, 1 and 2 openings, and an opening at the edge;
  - `mergeRoomWalls` on shared edges;
  - `projectPlanPlacement` at the corners and the centre;
  - `mountFor` for every category, with unknown → `surface`.
- **Vendor:** `check-home-layout-drift.sh` fails after a hand edit of `web/src/vendor/home-layout`, and `make verify` runs it.
- **API** jest tests with a fake `DbService` cover:
  - GET by a member → layout or null;
  - GET by a non-member or another org → 404;
  - PUT by USER → 403;
  - PUT with an invalid doc → 400 with errors;
  - PUT with a `deviceId` from another home or org → 400;
  - PUT with a stale `baseVersion` → 409 `{ currentVersion }`;
  - a successful PUT bumps the version and emits `home.layout.updated` with the members' `userIds`;
  - a 300 KB body is accepted on the layout route, and the global limit is unchanged elsewhere.
- **Web** vitest tests cover:
  - the template + projection pipeline;
  - the wall-cutaway selection for each of the 4 camera azimuths;
  - choosing the brightest 8 lights;
  - the room-card aggregation.
- **Visual check** with the visual harness (`web/preview.local`): screenshots of the 3D tab with a template, in light and dark mode and at mobile width, with a light on and a door open.
- **i18n:** all copy is in en/es/fr, and the web lint passes with no new literals.
- **Bundle:** `vite build` shows the main chunk unchanged (±5 KB) and the 3D chunk ≤ 350 KB gzip.
- **End to end** on `make dev-*`, as a MANAGER:
  1. Pick a template and save.
  2. Reload: it persists.
  3. Toggle a light from the room card.
  4. The light glows in 3D.
- **Commands:** `make verify` is green, and `make verify-full` passes before the PR.

### F2

- `applyOps`/`invertOps` round-trip property: `apply(apply(d, ops), invert(d, ops)) ≡ d` for every op kind.
- The editor store covers undo/redo, the dispatch → draft path and the 409 dialog flow.
- The revision cap is 20.
- e2e: draw two rooms, add a door, place a sofa and a device, save, and reload in a second session.

### F3

- **Tools** are tested with a fake draft:
  - role GUEST or USER → `{ success: false }`;
  - another org's device → not listed;
  - each tool produces the expected ops and errors (for example `NO_SPACE` with free length);
  - no tool calls `dbService` writes.
- **Streaming:** the API test with a fake NATS stream relays the chunks in order, ends on `done`, and cancels on client disconnect. The quota returns 429 `AI_LAYOUT_DAILY_LIMIT`.
- **ai-service:** a scripted fake model drives "create a 2-bedroom flat" and yields a valid layout.
- **Web:** applying the ghost diff (added, removed, moved), accepting one undo batch, and step review with the dependency check.
- **e2e:** on the dev stack with a real provider key from the org settings, "Create a 2-bedroom flat with an open kitchen" → ghosts stream → Accept → Save → reload.

## Decisions log

- 2026-12-04: ghosts plus Accept, stylized low-poly, spec first then F1 (user).
- The assistant is a dedicated editor copilot, not the existing chat (user correction).
- `libs/home-layout` stays dependency-free (no zod) so the vendor copy to web needs no new runtime dependency. zod is only used for the tool inputs in `libs/ai-tools`.
