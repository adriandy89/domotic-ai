# Plan: Home 3D — F2 build mode   (spec: docs/superpowers/specs/2026-12-04-home-3d-design.md)

**Scope:** F2 from §4 and §6 of the spec:
- every `LayoutOp`, plus pure editing helpers in `libs/home-layout`;
- the full catalog;
- `HomeLayoutRevision` (the last 20 versions), the revision endpoints and `DELETE`;
- the editor store with undo and redo;
- the mode bar with the Build, Decorate and Devices tools;
- saving with the 409 dialog;
- history and reset;
- i18n in en, es and fr.

**Not in F2:**
- the assistant (F3): its mode is shown disabled, as "coming soon";
- image → walls, lenses and replay (F4).

**Branch:** `feat/home-3d-f1` for now, because F2 builds on F1 and F1 is not committed yet. Commit only when the user asks, ideally F1 first, then F2 on a branch of its own.

**Constraints for the lib (unchanged from F1):**
- no `enum`;
- `import type`;
- extensionless imports;
- no dependencies and no `node:` imports;
- re-vendor with `bash web/scripts/vendor-home-layout.sh` after every lib task (the drift check runs in `make verify`).

## Deviations from the spec (decided while planning)

1. **Undo and redo keep immutable snapshots of the draft, not inverted op batches.**
   - Why snapshots:
     - Documents share structure, so a snapshot costs little.
     - Undo is correct by construction: there are no ordering hazards when restoring, for example, a wall together with its openings.
     - F3's "accept as one undo batch" is one more snapshot.
   - So `invertOps` is not written.
   - The spec's round-trip criterion is replaced by the undo and redo tests of the store (T8).
2. **Unsaved changes:**
   - The web uses `BrowserRouter`, which has no navigation blocker.
   - Instead, the draft lives in a store keyed by home, so it **survives in-app navigation**. Going back to the home finds the draft as it was.
   - `beforeunload` guards a reload or a closed tab.
3. **`opening.update`** (`offset`, `width`, `height`, `sill`, `kind`, `hinge`) is added to the op union. The editor moves and resizes doors with it.
4. **Furniture and devices are placed by "pick, then click on the floor"**, not by HTML drag and drop. This works the same with a mouse and with a finger, and a ghost follows the pointer.
5. **Revisions:** the `source` values are `manual | template | assistant | restore`. `DELETE` takes `?baseVersion=` (compare-and-swap, 409), like `PUT`. Deleting the layout also deletes its revisions (FK cascade, as in the spec).

6. **`level.update`** (`name`, `height`) is added to the op union: the level panel renames a floor and changes its wall height. A level's elevation is not patchable.
7. **Revisions list:** each entry carries `author: string | null` (the author's name, resolved inside the organization) instead of `created_by: { id, name }`. User ids are not exposed.
8. **Pointing at walls:** in the isometric view, the floor point under a wall's face lies 1–2 m behind the wall. So the door, window and gap tools, and a device in hand, aim at the point where the ray meets the wall (`FloorPointer` picks on move and release), not at the floor behind it.
9. **Picking:** in edit modes, a single `FloorPointer` handles every tool. It listens on the element the camera controls listen on, so their pointer capture never hides a drag. It does two things:
   - casts the ray against the level's plane for floor points;
   - casts it against keyed meshes (`userData.keys` per instance, `userData.key` for a room's floor) for selection.

   R3F's event propagation plays no part in editing.
10. **Placing furniture:** a click puts the piece down and selects it. Shift+click keeps it in hand to put down several.
11. **History is for managers:** `GET …/revisions` and `…/revisions/:version` need MANAGER/ADMIN (T6 said any member). Only the editor shows the history, so the least privilege is enough (security review).
12. **`FOREIGN_DEVICE` names the devices:** the 400 carries `deviceIds`, and the editor drops those placements and retries once, so a device deleted elsewhere never blocks saving.

## Status (2026-12-04)

- **Done:**
  - T1–T18: tests first;
  - `make verify` green: backend 995, web 501, both vendor drifts;
  - `make verify-full` exit 0 (chunk 3D 268 KB gzip, budget 350);
  - ESLint: no new problems (`web/src` 126, as before; 0 in the 3D code);
  - harness screenshots: every mode, history, reset, and mobile 390 px in dark, in French.
- **Review (T18):**
  - **Security:** no critical or high findings. Applied:
    - rate limits on `PUT` (20/min, burst 5), `DELETE` (10/min) and `GET revisions/:version` (60/min), tested in `rate-limit.spec.ts`;
    - `isVersion` capped at 2e9 (int4);
    - history restricted to MANAGER/ADMIN (least privilege: only the editor shows it).
  - **Code:** 1 medium and 12 low findings, all fixed with tests:
    - `FOREIGN_DEVICE` now names the ids, and the editor drops those placements and retries once. Before, an orphan placement in a home whose device list was empty blocked saving.
    - A clean editor closes when its layout is reset elsewhere (back to the empty state, toast `resetElsewhere`).
    - `setMode` forgets the selection, so Delete never acts on something hidden.
    - The wall tool ends instead of drawing the last wall back on itself.
    - `NumberField` is a text input with `inputMode="decimal"`, so "2,5" or "1e" no longer clear the value.
    - Picking the current colour again makes no undo step.
    - A restore that lands after the history dialog closed is ignored.
    - The template is saved as `source: 'template'`.
    - The draft's source is tracked per snapshot: undoing a restore saves as `manual`.
    - The level centre depends on the rooms only, so dragging a piece does not rebuild the walls.
    - The zoom limits follow the box framed at the last `frameKey`, so drawing does not zoom the view.
    - The layout store records whether the last news was a deletion: a delete and recreate during a load reloads.
    - The transaction test checks the writes go through the transaction's client.
- **Pending:** applying the migrations and the e2e (Docker unavailable in this WSL session).

## Tasks

### T1 — The remaining ops  [libs]
- **File:** `libs/home-layout/src/ops.ts`. Remove `UNSUPPORTED_OP` for the spec ops, and keep it for anything unknown.
- **Ops:**
  - `level.remove`:
    - `NOT_EMPTY` if a room, wall, item or placement still uses the level;
    - the last level is refused by validation.
  - `room.update`: patch `name`, `kind`, `floor` and `polygon`.
  - `room.remove`:
    - `withWalls` also removes the walls on its edges that no other room of the level shares;
    - the result carries `removed: string[]`.
  - `wall.update`: patch `a`, `b`, `thickness`, `height` and `color`. A patch that leaves an opening outside the wall is refused by validation.
  - `wall.remove`.
  - `opening.update`: new; patch `offset`, `width`, `height`, `sill`, `kind` and `hinge`.
  - `opening.remove`.
  - `item.update`: patch `position`, `rotation`, `color` and `catalogId`.
  - `item.remove`.
- **For every op:**
  - unknown fields on the op or on the patch → `INVALID_OP`;
  - an empty patch → `INVALID_OP`;
  - an unknown id → `NOT_FOUND`;
  - `null` in a patch removes an optional field (`height` and `color` only); anywhere else it is `INVALID_OP`.
- **Test first:** `ops.spec.ts`.
  - The happy path of each op.
  - `NOT_FOUND`, unknown patch keys and an empty patch.
  - A self-intersecting polygon patch is refused, and the next op still runs.
  - Shortening a wall below its door is refused.
  - Removing a room with walls keeps a wall shared with its neighbour.
  - `level.remove` on a non-empty level → `NOT_EMPTY`.
  - The input is never mutated (frozen doc).
- **Done when:**
  - `pnpm test libs/home-layout` passes;
  - backend `tsc` passes;
  - the re-vendor shows no drift.

### T2 — Pure editing helpers  [libs]
- **Files:** `libs/home-layout/src/edit.ts` (exported from the index) and `edit.spec.ts`.
- **Helpers:**
  - Ids and snapping:
    - `freshId(doc, prefix)`
    - `snapToGrid(v, step = 0.25)`
    - `snapAngle(deg, step = 15)`
    - `snapPoint(doc, levelId, p, radius = 0.2)`: to a wall endpoint or room vertex within the radius, else the grid.
  - Shapes:
    - `rectPolygon(a, b)`: a normalized rectangle from the two corners of a drag; `null` under 1 m² or under 0.5 m on a side.
    - `itemFootprint(item)`: its rotated corners.
  - Walls and openings:
    - `nearestWall(doc, levelId, p, maxDistance)`: `{ wall, offset, distance }` or `null`.
    - `fitOpening(wall, centre, width)`: an offset clamped inside the wall that clears the other openings, or `{ error: 'NO_SPACE', free }`.
  - Lookups:
    - `roomAt(doc, levelId, p)`.
    - `itemCollisions(doc, item)`: the ids of overlapping items and of walls crossing the footprint.
  - Op builders:
    - `removeOps(doc, ref)`: ops that delete a room (± walls), a wall, an opening, an item, a placement or a whole level, children first.
    - `duplicateItemOp(doc, itemId)`: offset by 0.5 m, snapped, with a fresh id.
    - `addLevelOp(doc, name)`: on top of the highest level, at its height.
    - `emptyLayout(levelName)`.
- **Test first:** every helper, including the fail-closed cases:
  - an unknown ref → `null` or `[]`, never a guess;
  - a degenerate rectangle → `null`;
  - a wall too short for the opening → `NO_SPACE` with the free length.
- **Done when:** the lib tests pass, the backend `tsc` passes, and the vendor shows no drift.

### T3 — Full catalog  [libs]
- **File:** `libs/home-layout/src/catalog.ts`. Add 10 pieces, bringing the catalog to 31:
  - `sofa-2`
  - `sideboard`
  - `dresser`
  - `kitchen-island`
  - `dishwasher`
  - `dining-set-6`
  - `floor-lamp`
  - `outdoor-set`
  - `workbench`
  - `storage-rack`

  The last two give the garage and the laundry two pieces each.
- **Test first:** `catalog.spec.ts`.
  - There are at least 30 pieces.
  - The existing invariants cover the new ones: positive sizes, parts inside the box, known room kinds.
  - Every room kind except `other` and `storage` has at least 2 pieces.
- **Done when:** the lib tests pass and the vendor shows no drift.

### T4 — `HomeLayoutRevision` table  [prisma]
- **Skill:** `prisma-migration` (never `migrate dev`, `reset` or `db push`).
- **Model:**
  - `id`
  - `layout_id`: FK → `home_layouts`, ON DELETE CASCADE
  - `home_id`
  - `organization_id`
  - `version`
  - `data` (JSONB)
  - `source` (`VARCHAR(16)`, whitelisted by the API)
  - `created_by` (no FK, like `updated_by`)
  - `created_at`
  - `@@unique([layout_id, version])`
  - `@@index([home_id, version])`
  - back-relation `HomeLayout.revisions`
- **Migration:** `prisma/migrations/20261204120000_home_layout_revisions/migration.sql`.
  - Generate it offline with `prisma migrate diff --from-schema <HEAD schema> --to-schema prisma/schema.prisma --script`.
  - Review it by hand.
- **Test first:** none (DDL only).
- **Done when:**
  - `prisma generate` and the backend `tsc` pass;
  - `make dev-db` applies the migration once Docker works. **Pending while Docker is down.**

### T5 — `PUT` writes a revision  [api]
- **Files:**
  - `apps/api/src/home-layout/home-layout.service.ts`
  - `libs/models/src/home/dtos/put-home-layout.dto.ts`: optional `source`, `@IsIn(['manual','template','assistant','restore'])`, default `manual`
- **Behaviour:**
  - The save, the revision insert and the pruning run in **one interactive transaction**:
    - the CAS `updateMany` or the `create`;
    - then `homeLayoutRevision.create({ version, data, source, created_by })`;
    - then `deleteMany({ layout_id, version: { lte: version - 20 } })`.
  - A failed CAS writes nothing.
- **Test first:** `home-layout.service.spec.ts` (fake `DbService` with `$transaction: jest.fn((fn) => fn(tx))`).
  - A revision is written with the new version and the source.
  - The prune keeps 20.
  - A stale `baseVersion` → 409 and no revision.
  - The DTO refuses an unknown `source` (class-validator `validate`).
- **Done when:** `pnpm test apps/api/src/home-layout` and `tsc` pass.

### T6 — Revisions and `DELETE` endpoints  [api]
- **Routes:**
  - `GET /homes/:id/layout/revisions`:
    - any member;
    - returns `[{ version, source, created_at, created_by: { id, name } | null }]`, newest first, without `data`;
    - names are resolved inside the organization.
  - `GET /homes/:id/layout/revisions/:version`:
    - any member;
    - `ParseIntPipe`, a positive integer;
    - returns `{ data, version, created_at }`;
    - 404 if the revision is missing.
  - `DELETE /homes/:id/layout?baseVersion=n`:
    - MANAGER, member;
    - CAS `deleteMany({ home_id, organization_id, version })`;
    - 0 rows deleted → 409 `{ currentVersion }`;
    - success → SSE `home.layout.updated` with `version: 0`.
- **Scope:** every query is filtered by `organization_id` and by membership. A non-member gets 404.
- **Test first:** service spec.
  - A member lists revisions; a non-member or another organization → 404.
  - The revision data of another organization's home is unreachable.
  - USER on `DELETE` → 403.
  - A stale `DELETE` → 409.
  - A missing or invalid `baseVersion` → 400.
  - A successful `DELETE` notifies with `version: 0`.
- **Done when:** the api jest tests and `tsc` pass.

### T7 — Web layout store: delete, revisions, source  [web]
- **File:** `web/src/store/useHomeLayoutStore.ts`.
  - `saveLayout(…, source?)`
  - `deleteLayout(homeId, baseVersion)`
  - `fetchRevisions(homeId)`
  - `fetchRevision(homeId, version)`: checks the result with `validateLayout` and fails closed.
  - `invalidate(homeId, 0)` reloads a home whose layout was deleted elsewhere.
- **Test first:** `useHomeLayoutStore.test.ts`.
  - delete → `null`;
  - delete conflict → `{ kind: 'conflict' }`;
  - a revision the engine refuses → error;
  - `invalidate(…, 0)` reloads.
- **Done when:** `pnpm -C web exec vitest run` passes.

### T8 — Editor store  [web]
- **Files:** `web/src/store/useLayoutEditorStore.ts` and its test.
- **State per open home:**
  - `homeId`
  - `base` (`{ doc, version }`)
  - `draft`
  - `past` and `future` (snapshots, cap 100)
  - `selection` (`{ kind: 'room'|'wall'|'opening'|'item'|'device'|'level', id, wallId? } | null`)
  - `mode`, `tool`, `placing` (a catalog piece or a device in hand)
  - `conflict` (`{ currentVersion } | null`)
- **Actions:**
  - `open(homeId, entry | null, labels)`: `null` gives `emptyLayout`.
  - `dispatch(ops)`: **atomic**. Any failed op → the draft is unchanged, and the result carries the codes.
  - `preview(doc | null)`: a transient drag state that never enters undo.
  - `undo`, `redo`, `select`, `setMode`, `setTool`, `discard`.
  - `rebase(entry)`: only when the draft is clean.
  - `save(homeDeviceIds)`:
    - drops placements of devices that left the home (spec note on `FOREIGN_DEVICE`), and only when the device list is loaded;
    - returns how many were dropped.
  - `resolveConflict('reload' | 'overwrite')`: overwrite = PUT on top of `currentVersion`.
- **Test first:**
  - Undo and redo:
    - restore the draft;
    - a new edit clears redo;
    - the cap holds.
  - `dispatch` of a batch with one bad op changes nothing.
  - `preview` never enters undo.
  - Save:
    - a successful save clears dirty and moves the base;
    - a 409 opens `conflict`;
    - overwrite re-PUTs with `currentVersion`;
    - reload takes the server copy.
  - Foreign placements are dropped.
  - `rebase` is ignored while dirty.
- **Done when:** vitest passes.

### T9 — Mode bar, save bar, conflict dialog, Draw  [web]
- **Files:**
  - `components/home3d/editor/EditorModeBar.tsx`: View, Build, Decorate, Devices, plus Assistant disabled as "coming soon". Shown only when `canEditPlan`.
  - `components/home3d/editor/SaveBar.tsx`: unsaved indicator, undo, redo, discard and save.
  - `components/home3d/editor/ConflictDialog.tsx`
  - `lib/home3d/shortcuts.ts`: pure `editorShortcut(event)` → `undo|redo|delete|rotate|rotateBack|duplicate|cancel|null`.
  - `Home3DContent.tsx` and `Home3DViewer.tsx`:
    - when the editor is open, the scene draws the draft;
    - the side panel hosts the tool panels;
    - View shows the draft too, with the save bar, while it is dirty.
  - `Home3DEmptyState.tsx`: **Draw** becomes active and opens Build on an empty layout (`baseVersion 0`).
  - `beforeunload` while dirty.
  - i18n en, es and fr.
- **Test first:** `shortcuts.test.ts`, covering Ctrl and ⌘, Shift for redo, and keys typed in inputs being ignored.
- **Done when:**
  - vitest, `tsc -b` and eslint (no new problems) pass;
  - harness screenshot of the mode bar and the save bar.

### T10 — Picking and pointer plumbing  [web]
- **Files:**
  - `scene/InstancedBoxes.tsx`: optional `ids[]` and `onPick(id, event)` per instance.
  - `scene/LevelMeshes.tsx`: walls, openings and items carry their ids; the selection is highlighted (accent emissive) and so are collisions (red).
  - `scene/FloorPointer.tsx`: an invisible plane at the level's elevation that emits snapped floor points (down, move, up, leave). Mouse and touch.
  - `scene/CameraRig.tsx` in edit modes:
    - the left button and one finger go to the tool;
    - the right or middle button and two fingers pan and zoom.
  - `lib/home3d/scene-boxes.ts`: boxes carry their entity id.
- **Test first:** `scene-boxes.test.ts`. Every box of a wall, opening or item carries its id, and wall pieces around a door keep the wall's id.
- **Done when:** vitest and `tsc -b` pass; harness: clicking a wall selects it.

### T11 — Build: room tool and measurements  [web]
- **Interaction:**
  - Drag a rectangle: a preview slab plus the label `W × D m · A m²`, projected like the chips.
  - On release, `room.add` with walls.
  - Under 1 m² → a hint, nothing created.
  - The room kind is chosen in the tool options (default `other`); the name is "<kind> n".
- **Test first:** pure `lib/home3d/measure.ts`: format the label for the locale, and the default room name.
- **Done when:** vitest passes; harness: two adjacent rooms share one wall.

### T12 — Build: wall tool  [web]
- **Interaction:**
  - Clicks build a polyline that snaps to endpoints and the grid, with a preview segment and its length.
  - Esc, Enter or a double click ends it.
  - Each segment is a `wall.add` with an interior thickness of 0.12 m.
- **Test first:** `lib/home3d/wall-tool.ts`, a pure state machine: start, add a point, a zero-length segment is ignored, end.
- **Done when:** vitest passes; harness.

### T13 — Build: doors, windows and gaps  [web]
- **Interaction:**
  - Hovering near a wall shows a ghost opening fitted with `fitOpening`. A click adds it.
  - Defaults:
    - door 0.9 × 2.1, sill 0;
    - window 1.2 × 1.2, sill 0.9;
    - gap 0.9 × 2.1.
  - `NO_SPACE` → a toast with the free length.
- **Test first:** `lib/home3d/opening-defaults.ts`, the defaults by kind, and the ghost: fitted offset or error.
- **Done when:** vitest passes; harness.

### T14 — Build: properties panel  [web]
- **Panels:**
  - **Room:** name, kind, floor material, m² and perimeter, delete (with or without its walls).
  - **Wall:** length, thickness, height, colour swatches, delete, list of its openings.
  - **Opening:** kind, width, height, sill, hinge, slide along the wall, delete.
  - **Level:** name, height, add level, delete level (with a confirm dialog and `removeOps`).
- **Errors:** an op that fails shows the i18n message for its code (`home3d.edit.errors.<CODE>`, with a generic fallback).
- **Test first:** `lib/home3d/edit-errors.ts`, code → i18n key, with unknown → generic.
- **Done when:** vitest, `tsc` and eslint pass; harness.

### T15 — Decorate  [web]
- **Catalog panel:**
  - grouped by room kind and filtered by the selected room;
  - catalog names in en, es and fr.
- **Placing:** pick a piece; its ghost follows the pointer, snapped; R rotates; a click places it (`item.add`).
- **Selected item:**
  - drag to move (one op when released);
  - R or Shift+R rotates;
  - Ctrl+D duplicates;
  - Del deletes;
  - colour swatches;
  - collisions show red and are allowed.
- **Test first:** `lib/home3d/catalog-groups.ts`: grouping and filtering, and every catalog id has an i18n key in the 3 locales.
- **Done when:** vitest passes; harness.

### T16 — Devices  [web]
- **Panel:** the home's unplaced devices and the placed ones (reusing `groupByRoom`).
- **Placing:** pick a device; a ghost follows the pointer; a click places it with `mountFor(deviceKind)`.
- **Selected device:** mount, height slider, rotate, move, unplace.
- **In edit modes**, a chip selects its device instead of opening the popover.
- **Test first:** `lib/home3d/device-placing.ts`: the placement for a floor point (mount and height per kind, the level), and devices of another home are never offered.
- **Done when:** vitest passes; harness.

### T17 — History and reset  [web]
- **"More" menu:**
  - **History:** a dialog with the revisions (date, author, source). **Restore** loads the revision into the draft as one undo step; it is saved with `source: 'restore'`.
  - **Reset layout:** confirm, then `DELETE`, then back to the empty state.
- **SSE `version: 0`:** others go back to the empty state; an open, dirty editor keeps its draft as a new layout.
- **Test first:** the store tests for restore → dirty plus one undo step.
- **Done when:** vitest passes; harness.

### T18 — Review and verification  [all]
- **Review:** `code-reviewer` and `security-reviewer` in parallel; fix the verified findings.
- **Commands:** `make verify`, then `make verify-full` before the PR.
- **Harness screenshots:** every mode, light and dark, 390 px.
- **e2e:** pending Docker.

## Order and dependencies

```
T1 → T2 → T3 ─┬→ T7 → T8 → T9 → T10 → T11 → T12 → T13 → T14 → T15 → T16 → T17 → T18
T4 → T5 → T6 ─┘
```

T4–T6 (api) do not share files with T1–T3 (lib), except that T5 imports the lib.

## Final verification (e2e)

All of this runs on `make dev-*`, never `.env`.

1. **As a MANAGER, on an empty home:**
   1. Pick Draw.
   2. Draw two adjacent rooms; one wall is shared.
   3. Add a door between them and a window.
   4. Decorate with a sofa.
   5. Place a light from the Devices panel.
   6. Save.
2. **In a second session:** reload. The layout is identical, the light glows when it is turned on, and the SSE event updated the open viewer.
3. **Conflict:** two managers edit, the first saves, the second saves → the conflict dialog. Overwrite works, and so does reload.
4. **History:** restore an earlier version, then save. The history has a `restore` entry and never more than 20.
5. **Reset:** the layout and its revisions are gone, and other viewers return to the empty state.
6. **`curl`:**
   - `DELETE` as USER → 403;
   - from another organization → 404;
   - with a stale `baseVersion` → 409;
   - revisions of another organization's home → 404.

## Risks and rollback

- **Migration:** purely additive (a new table). To roll back, write a new migration that drops it; never edit the applied one.
- **The interactive transaction** is new in this repo (Prisma 7 with the pg adapter supports it). If it misbehaves, fall back to the array form: the CAS outside the transaction, then the revision insert and the prune, accepting a tiny window.
- **Pointer conflicts with `MapControls`:** edit modes remap the buttons. If a gesture is lost on a device, the tool can be cancelled with Esc or a two-finger gesture.
- **Bundle:** all the editor code lives in the lazy 3D chunk. The budget stays 350 KB gzip.
- **Feature rollback:** hide the mode bar (`canEditPlan` → false in the 3D tab). The viewer keeps working.
