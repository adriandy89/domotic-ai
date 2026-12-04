# Plan: Home 3D — F1 viewer   (spec: docs/superpowers/specs/2026-12-04-home-3d-design.md)

**Scope:** F1 from §6 of the spec. That is:
- the minimal layout engine;
- the vendor copy to web with a drift check;
- the `HomeLayout` table;
- `GET`/`PUT /homes/:id/layout`, plus a body limit on those routes and an SSE event;
- a lazy-loaded R3F viewer with live devices, a device popover and a room card;
- an empty state with templates;
- i18n in en, es and fr.

**Not in F1:**
- manual editing (F2);
- the assistant (F3);
- `HomeLayoutRevision`;
- `DELETE`;
- `invertOps`.

**Branch:** `feat/home-3d-f1`. Commit only when the user asks (one commit per task or per small group of tasks). Do not push to `main`.

**Hard constraints for the lib.** `libs/home-layout` also compiles inside `web/`, which has these flags: `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUnusedLocals`, `noUnusedParameters` and bundler resolution. The backend uses `nodenext`. So the lib must follow these rules:
- **no `enum`**: use `as const` arrays and unions;
- **`import type`** for anything that is only a type;
- **extensionless** relative imports;
- **zero dependencies** and **no `node:` imports**;
- no class parameter properties.

## Status (2026-12-04)

**Done:**
- T2–T20 are implemented.
- T21 is done: the code and security reviews ran, and every verified finding was fixed.
- `make verify` is green: 927 backend jest tests, 414 web vitest tests, and both vendor drift checks.
- Web `tsc -b` is clean, and ESLint shows no new problems over HEAD.

**Pending:**
- **T1:** the migration SQL exists but has not been applied. Docker was not available in the working session, so `make dev-up` failed.
- **e2e:** blocked for the same reason. The visual checks were made with the harness and fake store data instead: light, dark, 390 px, the empty state, the template picker, the popover, the room card, rotation, zoom, and the 2D-plan popover after the extraction.

**Deviations from this plan:**
- **T7:** the test and the code were written together, so there was no red run first.
- **T13:**
  - The main chunk grew by +9.3 kB (+3.5 kB gzip), not by ±5 kB. All of it is the `home3d` i18n text in 3 locales, which is always bundled statically. three.js and the engine are verified to be absent from the main chunk.
  - The work is split into three chunks: `Home3DTab` (main), `Home3DContent` (engine + store, 13 kB gzip) and `Home3DViewer` (three.js, 258 kB gzip, within the 350 kB budget).
- **T14:**
  - SSE in the web goes through `sseService.on` from the lazy module, not through a case in `sse.ts`. The engine stays out of the main chunk.
  - `saveErrorKind` also returns `rateLimited` for 429s, because `api.ts` already shows its own toast.
- **T11:** `express` was added as a direct root dependency, because `body-limits.ts` imports it.
- **T10:** `mayEditLayout` lives in `libs/models/src/user/roles.ts`.
- **T5:** two rooms sharing an edge give 5 walls, not 7, because collinear exterior runs are joined.
- **T15:** `deviceKind(device)` takes no `data`, since a kind is static.
- **T15:** new pure helpers were added:
  - `colors.ts`: OKLCH→sRGB, because the theme tokens are OKLCH and three.js can't read them;
  - `scene-boxes.ts`: wall, furniture and opening boxes, plus `fitZoom`;
  - `live-effects.ts`: open doors, alert rooms and motion rooms;
  - `messages.ts`;
  - `webgl.ts`.
- **T18:** the toolbar has no list toggle. The device list is always in the side panel, as on the 2D plan, so the `toolbar.list` key was dropped.
- **T19:**
  - Device chips reuse the 2D `DeviceMarker` as DOM buttons over the canvas. `ChipProjector` moves them each frame. This keeps them focusable, keeps the app context, and lets them use the Radix popover; drei `Html` would render them in a separate root.
  - The chips float 0.45 m above their device, so bulbs and doors stay visible.
- **T19:** motion is a static floor tint, not a pulse. An animation would keep the GPU rendering for as long as someone is in the room.
- **T19:** covers (blinds) are not drawn, because the layout has no cover kind yet. Planned for F2.
- **T17/T18:** cutaway always lowers a wall that lies exactly on the level's centre line, so a central spine wall never hides half the home.
- **T20 (security review):** "Turn everything off" became **"Turn off the lights"**, which acts on lights only.
  - A relay or plug can drive a maglock, a gate, a valve or the fridge, and the name heuristic misses some of them, for example "Electroimán portal".
- **T11 (security review):** the 512 KB JSON limit applies to `PUT` only, because bodies are parsed before auth.
- **T21 (code review):**
  - **Door hinges:** the swing sign was inverted, so doors opened into the wall. It is fixed and covered by a test for both hinges on two walls.
  - **Device height:** placements are drawn in world coordinates (`placementToWorld`). Their stored height is above their own floor, so devices on upper levels were drawn at ground height.
  - **Shadows:**
    - `PerformanceMonitor` is gone, so no hidden state switches the shadows off.
    - `ContactShadows` no longer remounts on every change; remounting leaked render targets.
    - The shadows are now `BakedShadows`, a memoized component that re-bakes only when the level, the wall mode, the azimuth, the open doors or the layout change.
    - Its plane covers the whole home, so its size never changes between levels.
  - **Locating a device:** the viewer passes a `focus` prop to `CameraRig`; there is no more imperative `centerOn` with an effect. The rig centres the device after re-framing the new level, then opens its popover.
  - **Live effects:** the sets of live effects keep their identity while their members stay the same (`useStableSet`). A sensor reading no longer rebuilds the meshes.
  - **Floor geometry:** it is disposed when it changes or unmounts.
  - **Engine (`libs/home-layout`):** `room.add` with `withWalls` and a broken outline (null, NaN, Infinity or 3-number vertices) threw. It now returns a validation error and the batch goes on. The vendor copy was redone.
  - **Store:**
    - An "updated" event that arrives during a load or a save is kept as `pending`. When that load or save ends, the store reloads if what it holds is older.
    - While our own save is in flight (`saving`), its own event shows no "updated elsewhere" toast.
    - This is covered by `useHomeLayoutStore.test.ts`.
  - **Room card:** the area is formatted for the locale (`24,5 m²` in es/fr).
- **Note for F2:** when a device is deleted or moved to another home, its placement stays in the layout. Every later PUT is then refused with `FOREIGN_DEVICE` (fail closed). The editor must drop such placements before saving. F1 only saves once, from a template.

## Tasks

### T1 — Migration for the `HomeLayout` table  [prisma]
- **Skill:** `prisma-migration`. Never `migrate dev`, `reset` or `db push`.
- **Files:**
  - `prisma/schema.prisma`: the `HomeLayout` model exactly as in spec §2, plus the back-relations `Home.layout HomeLayout?` and `Organization.home_layouts HomeLayout[]`.
  - `prisma/migrations/20261204000000_home_layout/migration.sql`: generated with `prisma migrate diff` against the **dev** database and reviewed by hand. Keep only the `CREATE TABLE home_layouts`, the unique and plain indexes and the two FKs with `ON DELETE CASCADE`; drop the ~32 known noise statements.
- **Test first:** none (DDL only). The check is applying the migration.
- **Done when:**
  - `make dev-db` reports "All migrations have been successfully applied";
  - `pnpm exec prisma generate` succeeds;
  - `pnpm exec tsc --noEmit -p tsconfig.json` passes.

### T2 — `libs/home-layout` skeleton, types and geometry  [libs]
- **Files:**
  - `libs/home-layout/src/{index,types,geometry}.ts`
  - aliases `@app/home-layout` and `@app/home-layout/*` in `tsconfig.json`
  - jest `moduleNameMapper` in `package.json`, next to `@app/rules-evaluator`
- **Contents:**
  - `types.ts`: `HomeLayoutDoc`, `Level`, `Room`, `Wall`, `Opening`, `Item`, `DevicePlacement`, `Vec2`, `Vec3`.
  - Const arrays `ROOM_KINDS`, `FLOOR_MATERIALS`, `OPENING_KINDS`, `MOUNTS` and `DEVICE_KINDS` (`light|switch|contact|motion|smoke|thermostat|ac|plug|media|other`).
  - `LIMITS` (levels 4, rooms 60, walls 400, items 800, devices 300, bytes 256 KB, coordinate ±100, name 64).
  - `geometry.ts`: `polygonArea`, `isSimplePolygon`, `pointInPolygon`, `segmentLength`, `polygonBounds`, `centroid`.
- **Test first:** `libs/home-layout/src/geometry.spec.ts`.
  - Area of a square, an L shape and a counter-clockwise polygon.
  - A self-intersecting "bow-tie" is not simple.
  - Point on an edge, inside and outside.
  - Fewer than 3 vertices is not simple (fail closed).
- **Done when:** `pnpm test libs/home-layout` and the backend `tsc` both pass.

### T3 — Partial parametric catalog  [libs]
- **Files:** `libs/home-layout/src/catalog.ts`.
- **Contents:**
  - `CATALOG_IDS` (`as const`) and `CATALOG: Record<CatalogId, CatalogEntry>`.
  - Each entry has `{ w, d, h, clearanceFront, roomKinds, parts: Part[] }`.
  - A `Part` is a box `{ x, y, z, w, d, h, role: 'body'|'fabric'|'wood'|'metal'|'accent'|'screen' }`, positioned relative to the bounding box. The renderer only draws boxes.
  - The F1 subset is what the templates need, about 16 pieces: sofa-3, armchair, coffee-table, tv-unit, tv, dining-table-4, chair, bed-double, bed-single, nightstand, wardrobe, desk, kitchen-counter, fridge, toilet, shower, washbasin, plant.
- **Test first:** `catalog.spec.ts`.
  - Every entry has dimensions > 0 and ids that match `^[a-z0-9-]+$`.
  - Every part fits inside the entry's bounding box.
  - `roomKinds` contains only values from `ROOM_KINDS`.
  - `isCatalogId('xyz')` is `false`.
- **Done when:** `pnpm test libs/home-layout/src/catalog.spec.ts` passes.

### T4 — `validateLayout` and `migrateLayout` (fail closed)  [libs]
- **Files:** `libs/home-layout/src/validate.ts`.
- **Contents:**
  - `validateLayout(doc: unknown) → { ok: true; doc: HomeLayoutDoc } | { ok: false; errors: LayoutError[] }`.
  - `LayoutError` is `{ code, path, message }`.
  - It enforces every rule in the table in spec §1 and returns `warnings` separately (overlapping items).
  - `migrateLayout(doc)`: v1 passes through unchanged; any other `schemaVersion` gives the error `UNSUPPORTED_VERSION`.
- **Test first:** `validate.spec.ts`.
  - A minimal valid document passes.
  - One case per rejection:
    - unknown key at the root and in a room;
    - unknown `kind`, `floor` or `catalogId`;
    - `schemaVersion: 2`;
    - `levelId` that doesn't resolve;
    - duplicate id;
    - id with spaces;
    - `deviceId` that is not a UUID;
    - `NaN` or `Infinity`, and a coordinate of 101;
    - an opening longer than its wall;
    - a self-intersecting polygon, and an area of 0.5 m²;
    - 61 rooms;
    - a document over 256 KB;
    - a 65-character name;
    - `null`, an array or a string as the document.
  - Overlapping items give a warning, not an error.
- **Done when:** `pnpm test libs/home-layout/src/validate.spec.ts` passes.

### T5 — `wallSegments` and `mergeRoomWalls`  [libs]
- **Files:** `libs/home-layout/src/walls.ts`.
- **Contents:**
  - `wallSegments(wall) → Box[]`: solid pieces around each opening, including the lintel above it and, for a window, the sill section below it.
  - `mergeRoomWalls(rooms, { interior: 0.1, exterior: 0.25 })`: one wall per room edge. An edge shared by two rooms becomes a single interior wall; an edge with no neighbour becomes an exterior wall. Partially overlapping collinear edges are split.
- **Test first:** `walls.spec.ts`.
  - `wallSegments` with no openings gives 1 box.
  - A centred door gives 2 side boxes plus a lintel.
  - A window gives side boxes, a lintel and a sill.
  - An opening against an edge produces no zero-width box.
  - Two rooms sharing a full edge give 5 walls (the collinear outer edges join), one of them interior.
  - An L-shaped adjacency with a partial edge is handled.
  - Ids are deterministic.
- **Done when:** `pnpm test libs/home-layout/src/walls.spec.ts` passes.

### T6 — `applyOps` (F1 subset)  [libs]
- **Files:** `libs/home-layout/src/ops.ts`.
- **Contents:**
  - The `LayoutOp` type (the full union from the spec, typed now).
  - **`applyOps(doc, ops) → { doc, results }`**, pure and never mutating its input. It implements:
    - `level.add`
    - `room.add` (with `withWalls` through `mergeRoomWalls`)
    - `wall.add`
    - `opening.add`
    - `item.add`
    - `device.place`
    - `device.unplace`
  - Each op is validated against the resulting document. If it fails, that op's result is `{ ok: false, code, message, hint? }` and the document stays as it was before that op; the remaining ops still run.
  - An unknown op, or one that is typed but not implemented in F1, gives `UNSUPPORTED_OP`.
- **Test first:** `ops.spec.ts`.
  - Each implemented op on a base document.
  - The input object is not mutated (`Object.freeze` in the tests).
  - A failed op in the middle: its result is not ok, and the ops before and after it are applied.
  - `{ op: 'nuke' }` → `UNSUPPORTED_OP`.
  - `device.place` of the same device twice replaces the first placement.
  - `room.add` with `withWalls` next to an existing room shares the wall.
- **Done when:** `pnpm test libs/home-layout/src/ops.spec.ts` passes.

### T7 — Placement helpers  [libs]
- **Files:** `libs/home-layout/src/placement.ts`.
- **Contents:**
  - `mountFor(kind) → { mount, height }`, using the table in spec §1. An unknown kind gives `surface` at 0.8 m.
  - `layoutBounds(doc, levelId)`.
  - `projectPlanPlacement({ x, y }, bounds) → Vec2`. Percentages are clamped to 0–100.
  - `roomAt(doc, levelId, point) → roomId | null`.
- **Test first:** `placement.spec.ts`.
  - `mountFor` for every `DEVICE_KINDS` value, plus an unknown kind.
  - Projection at the corners (0,0) and (100,100), at the centre, and with out-of-range or negative inputs (clamped).
  - `roomAt` inside a room, on a shared wall (deterministic: the first room by id), and outside every room (`null`).
- **Done when:** `pnpm test libs/home-layout/src/placement.spec.ts` passes.

### T8 — Templates built with ops  [libs]
- **Files:** `libs/home-layout/src/templates.ts`.
- **Contents:**
  - `TEMPLATE_IDS = ['studio','flat-2br','house-3br']`.
  - `buildTemplate(id) → HomeLayoutDoc`, built **with `applyOps`**, so the templates also exercise the engine. Each room includes its doors, windows and furniture.
  - An unknown id throws.
- **Test first:** `templates.spec.ts`.
  - Every template passes `validateLayout` with no errors.
  - Total area is within the expected range (about 40, 75 and 110 m² ±15%).
  - Every room has at least one door.
  - Every `applyOps` result while building is ok.
  - Building twice gives a deep-equal result.
  - `buildTemplate('x')` throws.
- **Done when:** `pnpm test libs/home-layout` passes as a whole.

### T9 — Vendor copy to `web/` and drift check  [web, ci]
- **Files:**
  - `web/scripts/vendor-home-layout.sh`: copies `libs/home-layout/src/**/*.ts` except `*.spec.ts` into `web/src/vendor/home-layout/` and writes a "DO NOT EDIT" `README.md`.
  - `web/scripts/check-home-layout-drift.sh`: re-vendors, then fails on `git diff` **or** on untracked files (`git status --porcelain`).
  - `Makefile` `verify`: one more line.
  - `.github/workflows/ci.yml`: the drift check in the `web` job.
  - `web/eslint.config.js`: ignore `src/vendor/**`, as with generated code.
- **Model:** `stack-client/edge/rules-engine/scripts/vendor-libs.sh` and `check-vendor-drift.sh`.
- **Test first:** run the drift check by hand in both directions:
  - a hand edit in `web/src/vendor/home-layout/ops.ts` → exit 1;
  - re-running the vendor script → exit 0.
- **Done when:**
  - `pnpm -C web exec tsc --noEmit -p tsconfig.app.json` compiles the vendor copy under the web flags;
  - `make verify` is green.

### T10 — `HomeLayoutService`  [api]
- **Files:** `apps/api/src/home-layout/home-layout.service.ts`.
- **Reuse:** the `assertAutomationScope` pattern (`libs/db/src/scopes.ts`) for membership plus organization, and `NatsClientService.emit`.
- **Contents:**
  - **`get(homeId, user)`:**
    - membership check: `userHome.findFirst({ user_id, home_id, home: { organization_id } })`, otherwise `NotFoundException`;
    - returns `{ layout: { data, version, updated_at } | null }`.
  - **`put(homeId, user, { data, baseVersion })`:**
    1. Membership check.
    2. `validateLayout(data)`. On failure → `BadRequestException({ code: 'INVALID_LAYOUT', errors })`.
    3. Device ownership: `device.count({ id in ids, home_id, organization_id }) === ids.length`, otherwise 400 `FOREIGN_DEVICE`.
    4. Write the row:
       - **`baseVersion === 0`:** `create`. On P2002 → `ConflictException({ currentVersion })`.
       - **Otherwise:** `updateMany({ where: { home_id, version: baseVersion }, data: { data, version: { increment: 1 }, updated_by } })`, an atomic compare-and-swap. A count of 0 → 409 with the current version.
    5. Emit `home.layout.updated { homeId, version, userIds }`, with `userIds` from `userHome.findMany`.
  - The layout body is never logged.
- **Test first:** `home-layout.service.spec.ts`, with a fake `DbService` in the style of `apps/api/src/home/home.service.spec.ts`.
  - **GET:** a member with a layout; a member without one (`null`); a non-member → 404; another organization → 404.
  - **PUT:**
    - an invalid document → 400 with errors, and **no write**;
    - a device from another home → 400, and no write;
    - `baseVersion` 0 creates the row;
    - a stale `baseVersion` → 409 `{ currentVersion }`;
    - a successful PUT increments the version and emits the event with the members' `userIds`;
    - the emitted payload never includes `data`.
- **Done when:** `pnpm test apps/api/src/home-layout` passes.

### T11 — Controller, DTO, module and route body limit  [api]
- **Files:**
  - `libs/models/src/home/dtos/put-home-layout.dto.ts`: `@IsObject() data`, `@IsInt() @Min(0) baseVersion`. Export it from the barrel.
  - `apps/api/src/home-layout/home-layout.{controller,module}.ts`:
    - `GET :id/layout` behind `AuthenticatedGuard`;
    - `PUT :id/layout` with `@Permissions([Role.MANAGER])` + `PermissionsGuard`, like `home.controller.ts:81`;
    - controller prefix `homes`.
  - `app.module.ts`: register the module.
  - `apps/api/src/security/body-limits.ts`: `configureBodyParsers(app)`, which:
    - mounts `json({ limit: '512kb' })` **only** on `/api/v1/homes/:id/layout`;
    - then the global `json` (100 KB) and `urlencoded`.
  - `main.ts`: `NestFactory.create(AppModule, { bodyParser: false })` plus `configureBodyParsers(app)` before the routes.
- **Test first:** `apps/api/src/security/body-limits.spec.ts`, using supertest on a bare express app configured by `configureBodyParsers`.
  - A 300 KB JSON body is accepted on `/api/v1/homes/h1/layout`.
  - A 300 KB JSON body gets 413 on `/api/v1/homes/h1/attributes`.
  - A 50 KB body is accepted on both.
  - `urlencoded` still parses.
- **Done when:**
  - `pnpm test apps/api/src/security/body-limits.spec.ts` passes;
  - the backend `tsc` passes;
  - `pnpm exec nest build api` succeeds.

### T12 — SSE topic `home.layout.updated`  [api]
- **Files:** `apps/api/src/sse/sse.controller.ts`:
  - a new `@EventPattern('home.layout.updated')` that forwards to the subject;
  - `case 'home.layout.updated'` filtered by `userIds`, like `home.status`.
- **Test first:** add `apps/api/src/sse/sse.controller.spec.ts`. Instantiate the controller with a fake `AuthService` and subscribe to `stream()` as user u1.
  - An event with `userIds: ['u1']` is delivered, without `userIds`.
  - An event with `userIds: ['u2']` is not delivered.
  - An unknown topic is still discarded.
- **Done when:** `pnpm test apps/api/src/sse` passes.

### T13 — Web: dependencies, lazy shell and `home3d` namespace  [web]
- **Dependencies:** `pnpm -C web add three @react-three/fiber @react-three/drei` and `pnpm -C web add -D @types/three`. Check that their peer ranges accept React 19.3 (R3F 9 and drei 10, or whatever is current). If they don't, stop and report.
- **Files:**
  - `web/src/components/home3d/Home3DTab.tsx`. It is not lazy: it loads the layout, detects WebGL and chooses between the empty state and the viewer through `React.lazy(() => import('./Home3DViewer'))`, with a `Suspense` fallback `Skeleton aspect-[5/3]`.
  - `web/src/pages/HomeMapPage.tsx`: replace the `EmptyState` placeholder with `<Home3DTab home={home} />`.
  - i18n: a new namespace `home3d` in `web/src/i18n/locales/{en,es,fr}/home3d.ts`. `en` defines the `Home3DNS` type. Register it in each `index.ts`. Move the `map.threeD.*` keys there and remove the old ones.
- **Test first:** none for wiring. The existing vitest suite stays green.
- **Done when:**
  - `pnpm -C web exec tsc -b` and `pnpm -C web lint` pass with no new errors;
  - `pnpm -C web exec vite build` shows **the main chunk unchanged (±5 KB)** and a separate 3D chunk.

### T14 — `useHomeLayoutStore` and SSE in the web  [web]
- **Files:**
  - `web/src/store/useHomeLayoutStore.ts`, a zustand store:
    - state: `layouts[homeId] = { data, version, updated_at } | null`, `loading`, `error`;
    - actions: `fetchLayout(homeId)`, `saveLayout(homeId, data, baseVersion)`, which returns `{ ok } | { ok: false, kind: 'conflict'|'invalid'|'forbidden'|'network', currentVersion? }`, and `invalidate(homeId)`.
  - `web/src/lib/home3d/save-error.ts`: the pure function `saveErrorKind(status, body)`.
  - `web/src/lib/sse.ts`: `case 'home.layout.updated'` calls `useHomeLayoutStore.getState().invalidate(homeId)`, and re-fetches if the tab is open.
- **Test first:** `web/src/lib/home3d/save-error.test.ts`.
  - 409 → `conflict`, carrying `currentVersion`.
  - 400 → `invalid`.
  - 403 → `forbidden`.
  - Any other status, or no response → `network`.
- **Done when:** `pnpm -C web test` and `tsc` pass.

### T15 — Pure scene helpers  [web]
- **Files:** in `web/src/lib/home3d/`:
  - `camera.ts`: `AZIMUTHS = [45,135,225,315]`, `rotateAzimuth(i, ±1)`, `isoCameraPosition(i, target, distance)` at an elevation of about 35°.
  - `cutaway.ts`: `wallRenderHeight(wall, mode, azimuthIndex, levelCentroid)` returns the full height, or 0.3 m if the wall's outward normal faces the camera in Cutaway mode, or 0.3 m always in Down mode.
  - `lights.ts`: `brightestLights(placements, devices, data, max = 8)`, active lights ordered by brightness.
  - `device-kind.ts`: `deviceKind(device, data) → DeviceKind`, built on `deviceCategory()` (`web/src/lib/device-filter.ts`) and the exposes (contact, occupancy, smoke, thermostat, power).
  - `room-summary.ts`: `roomSummary(doc, roomId, devices, devicesData)` returns `{ area, devices, avgTemp, avgHumidity, toggles }`.
    - It uses `roomAt` from the vendor copy.
    - `toggles` comes from `getPrimaryToggle()` (`web/src/lib/device-primary.ts`), which already excludes locks, alarms and valves.
- **Test first:** `*.test.ts` next to each file.
  - Cutaway for all 4 azimuths on a square room: the two walls facing the camera drop.
  - `brightestLights` with 10 lights on and 2 off: returns 8, ordered.
  - `deviceKind`: covers every kind, and unknown → `other`.
  - `roomSummary`: averages, a room with no sensors, and a lock in the room that does not appear in `toggles`.
- **Done when:** `pnpm -C web test` passes.

### T16 — Empty state and templates  [web]
- **Files:**
  - `web/src/lib/home3d/from-template.ts`: `layoutFromTemplate(templateId, devices)`. It calls `buildTemplate`, then turns each device with `show_on_map` into a `device.place` op, using `projectPlanPlacement`, `mountFor(deviceKind)` and level 0, and applies them with `applyOps`.
  - `web/src/components/home3d/Home3DEmptyState.tsx`:
    - three cards: **Template** (active if `planPermissions(role).canEditPlan`), **Draw** and **Describe to the assistant** (both disabled, "coming soon");
    - a template picker with a mini preview (the lazy viewer in read-only mode);
    - **Save**, which is `saveLayout(homeId, doc, 0)`;
    - GUEST and USER see "ask a manager".
- **Test first:** `from-template.test.ts`.
  - Two devices on the plan and one unplaced → 2 placements.
  - A light placed at the centre of the plan ends up at the centre of the bounds, on the ceiling.
  - The result passes `validateLayout`.
  - A `templateId` that doesn't exist throws.
- **Done when:** vitest passes. The visual harness shows the empty state in light and dark mode.

### T17 — Static scene: floors, walls, openings and furniture  [web]
- **Files:**
  - `web/src/components/home3d/Home3DViewer.tsx`: the `Canvas`, with:
    - an orthographic camera;
    - `frameloop="demand"`;
    - `dpr={[1, 1.5]}`;
    - hemisphere plus directional lighting and `ContactShadows`;
    - `PerformanceMonitor`, which turns shadows off on slow devices.
  - `scene/Floors.tsx`: room polygons, coloured by `floor`.
  - `scene/Walls.tsx`: `wallSegments` plus `wallRenderHeight`.
  - `scene/Openings.tsx`: door leaves and window frames.
  - `scene/Items.tsx`: catalog parts drawn as boxes, **instanced** per part role.
  - `web/src/lib/home3d/theme-palette.ts`: reads the CSS tokens and re-reads them when `data-theme` or `data-style` changes (`MutationObserver`).
- **Test first:** none (rendering). The logic is already covered by T5, T15 and the vendor copy.
- **Done when:** screenshots from the visual harness of `flat-2br` in Cutaway mode, light and dark, at desktop and 390 px. Store them in the scratchpad, not the repo.

### T18 — Camera, controls, wall modes and levels  [web]
- **Files:**
  - `web/src/components/home3d/ViewerControls.tsx`: a toolbar with rotate left and right, zoom + and −, fit, the wall mode (Up, Cutaway, Down; persisted in `localStorage` `home3d-walls`) and the level picker when there is more than one level.
  - `useIsoCamera.ts`: animated rotation, which is skipped under `prefers-reduced-motion`; pan by dragging; zoom with the wheel and pinch, limited to 0.5–4.
  - Shortcuts: Q and E, `+` and `-`, the arrow keys, and `0` to fit. Only while the canvas has focus.
  - Without WebGL: `EmptyState` with "Open the floor plan".
- **Test first:** `camera.test.ts`. `rotateAzimuth` wraps round (3 + 1 → 0, and 0 − 1 → 3), and the camera position is symmetric across the 4 azimuths.
- **Done when:** checked by hand in the harness (rotation, the 3 wall modes, the keyboard), and `tsc` and lint pass.

### T19 — Live devices and their popover  [web]
- **Files:**
  - Extract `MarkerQuickActions` from `web/src/components/map/HomeMap.tsx:78` into `web/src/components/map/MarkerQuickActions.tsx`, with no behaviour change, so the 2D plan and the 3D view share it.
  - `scene/DeviceTokens.tsx`:
    - a token per `deviceKind`;
    - a drei `Html` chip with `markerState()` (offline, battery, alert, reading);
    - lights that are on are emissive, and `brightestLights` decides which ones get a `pointLight`;
    - a door with an open contact shows its leaf open;
    - an alarm or smoke tints the room red;
    - motion makes the floor pulse;
    - it calls `invalidate()` whenever the store's `devicesData` changes for this home.
  - A DOM popover over the canvas with `MarkerQuickActions`, using `sendDeviceCommand` and `devicePermissions`. "Details" opens `PlanDetailsPanel`.
- **Test first:** none new (rendering). The 2D plan must behave the same after the extraction; the existing vitest suite stays green.
- **Done when:**
  - in the harness, with a light on (glowing) and an open contact sensor (door open), screenshots in light and dark;
  - the 2D plan still opens its popover the same way.

### T20 — Room card and list by room  [web]
- **Files:**
  - `web/src/components/home3d/RoomCard.tsx`, shown when a floor is clicked:
    - name, kind and m²;
    - mean temperature and humidity;
    - its devices;
    - **"Turn off the lights"** (lights only, after the security review): one `sendDeviceCommand` per `toggles` entry that is on, only when `devicePermissions(role).canControl`. Errors appear as toasts, as they already do.
  - `web/src/components/home3d/RoomDeviceList.tsx`, a side panel. Devices are grouped by room, with a "Not placed" group; clicking one centres it and opens its popover. This keeps everything reachable without the canvas (a11y).
- **Test first:** already covered by `room-summary.test.ts` (T15). Add one case: "turn everything off" with only toggles that are already off sends nothing.
- **Done when:** checked by hand in the harness, and vitest and lint pass.

### T21 — Review and verification  [all]
- **Review:** `code-reviewer` and `security-reviewer` agents in parallel over the branch diff. Areas to look at:
  - multi-tenant scoping of GET and PUT;
  - 404 rather than 403;
  - device ownership;
  - the body limit only on the layout routes;
  - the SSE event not leaking `userIds`;
  - the vendor copy not being edited by hand.
- **Fix** the confirmed findings, each with a regression test.
- **Verify** (skill `verify`): `make verify` → `make verify-full`, plus the e2e below.

## Order and dependencies

```
T1 (prisma) ──────────────────────────────┐
T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 ──┐ │
                                        │ └→ T10 → T11 → T12
                                        └────→ T13 → T14 → T15 → T16 → T17 → T18 → T19 → T20
                                                                                    T21 (last)
```

- **Parallel work:** T1 has no dependency on T2–T9. T10–T12 (API) and T13–T20 (web) can run in parallel once T9 is done. They share no files apart from i18n, which only the web side touches. Worktrees are optional.
- **Ordering:** T13 only needs T9 because the shell imports `buildTemplate` for the preview. T14 needs T11 to be deployed in dev to try it by hand, but its tests are pure.

## Final verification (e2e)

All of this runs on the isolated stack (`make dev-up` → `make dev-db` → `make dev-api`, plus `pnpm -C web dev`), never with `.env`.

1. **As a MANAGER** in a home that has devices on the 2D plan:
   1. Open the 3D tab → the empty state.
   2. Pick "2-bedroom flat" → preview → **Save**.
   3. Reload → it persists, and the devices on the plan appear in their projected rooms.
2. **In a second session in the same home**, as a MANAGER: saving from the first session makes the second one reload the layout (SSE `home.layout.updated`).
3. **As a GUEST:** sees the layout and cannot save. `curl` PUT with the GUEST session → 403. The same `curl` with a session from **another organization** → 404.
4. **With `curl`, as a MANAGER:**
   - PUT with a `deviceId` from another home → 400 `FOREIGN_DEVICE`;
   - PUT with a stale `baseVersion` → 409 `{ currentVersion }`;
   - a 300 KB body on the layout route → 200 or 400 by validation, but **not 413**;
   - the same 300 KB body on `PUT /homes/attributes/:id` → 413.
5. **Live device:** turn on a light from the room card (with a real or simulated Zigbee device on the dev Mosquitto, `local-stack` skill) → the bulb glows in 3D, and "Turn off the lights" switches it off.
6. **Bundle:** `vite build` → the main chunk is unchanged (±5 KB) and the 3D chunk is ≤ 350 KB gzip.
7. **Commands:** `make verify-full` is green.

## Risks and rollback

- **Migration:** purely additive (a new table). To roll back, drop `home_layouts`, write a new migration that undoes it, and never edit the applied one. Nothing reads the table outside the new module.
- **`bodyParser: false` in `main.ts`** affects every route.
  - Mitigated by T11's supertest test (100 KB global, 512 KB only on layout, `urlencoded` OK).
  - Rollback: revert `main.ts` and `body-limits.ts`. The layout routes then accept 100 KB at most, and the documents are smaller than 256 KB anyway.
- **R3F and React 19.3 peers:** if they are not compatible, T13 stops and the user decides (pin versions or wait).
- **Bundle:** `React.lazy` plus a Radix tab with no `forceMount` keep `three` out of the main chunk, and T13 checks this before any scene code is written.
- **2D plan and 3D are independent.** F1 only *reads* `Device.x/y` to project placements, and never writes them.
- **Feature rollback:** restore the `EmptyState` in `HomeMapPage.tsx`. The API and the table can stay without affecting anything.
