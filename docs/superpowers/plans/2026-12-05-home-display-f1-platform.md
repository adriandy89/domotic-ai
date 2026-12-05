# Plan: Home display — F1 platform (backend + admin web)

Spec: `docs/superpowers/specs/2026-12-05-home-display-design.md`. Branch `feat/home-display-f1` (from
`main`).

**Goal:** everything the platform needs for displays, in **one deploy**. That covers:
- the token;
- the admin card;
- the display API (snapshot, stream, command);
- the platform half of hub mode: `displays` in the edge bundle and `POST /edge/display-commands`.

## Deviations from the spec (decided while planning, with reasons)

1. **`device-view` is built on the adapters' canonical model, not on the web heuristics.**
   - It reads `getAvailableActions` and `getReadableAttributes` and lives in
     `libs/models/src/display/device-view.ts`.
   - Moving ~1 600 lines of web helpers (`device-capabilities`, `device-primary`, `device-kind`,
     `device-filter`) into a lib would be a large, risky front-end refactor.
   - The canonical model is also what the command validator uses, so every control the display shows
     maps to a valid command. The web keeps its helpers unchanged; it can converge later.
2. **The contract is a zod schema plus shared JSON fixtures**, not JSON Schema.
   - zod is already a dependency; ajv is not.
   - TS types and schemas go in `libs/models/src/display/contract.ts`. The fixtures go in
     `libs/display-contract/fixtures/*.json`, and the Rust app will vendor them.
3. **`display.model.changed`** comes from the existing `home.layout.updated` event, plus the display
   revalidating the snapshot every 5 min with `ETag`/304. This avoids hooking every device and home
   mutation.
4. **Display auth is a middleware**, as MCP does, so the global throttler sees `req.display` and can count
   per token (`display:{tokenId}`). A guard then fails closed if the middleware did not run.
5. **New code goes under `libs/models`, not new `libs/*` packages**, to avoid registering new aliases in
   tsconfig, jest, nest-cli and webpack. Only `libs/display-contract/` is new, and it holds data files
   only.

## Tasks

### T1 — Migration: `display_tokens` and `command_executions.display_token_id`  [prisma]

- **Files:**
  - `prisma/schema.prisma`: model `DisplayToken` (`@@map("display_tokens")`) with relations on Home,
    Organization and User; `CommandExecution.display_token_id String?` with an FK (SetNull).
  - `prisma/migrations/20261205000000_display_tokens/migration.sql`, hand-written, additive,
    `IF NOT EXISTS`.
- **Test first:** none (schema). It is checked by `prisma generate` and `tsc`.
- **Done when:**
  - `pnpm exec prisma generate && pnpm exec tsc --noEmit -p tsconfig.json` passes;
  - `make dev-db` applies it, if Docker is reachable. Otherwise the step is reported as not run.

### T2 — Plan and scene geometry in `libs/home-layout`  [libs, web]

- **Files:**
  - Move `web/src/lib/home3d/plan-shapes.ts` to `libs/home-layout/src/plan.ts`.
  - Move `wallBoxes`, `itemBoxes`, `openingBoxes` and `SceneBox` from `web/src/lib/home3d/scene-boxes.ts`
    to `libs/home-layout/src/scene.ts`.
  - Add `sceneModel(doc)` in the same file. Per level it gives `{ id, name, elevation, height, floors
    [{roomId, kind, floor, polygon}], boxes [{p, r, s, role}] }`, where `role` is a `PartRole`, `wall`,
    `door` or `glass`. Doors are drawn closed.
  - Export both from `index.ts`.
  - Web: `plan-shapes.ts` and `scene-boxes.ts` re-export from `../../vendor/home-layout` and keep their
    web-only helpers. Re-vendor with `web/scripts/vendor-home-layout.sh`.
- **Test first:** `libs/home-layout/src/plan.spec.ts` (ported from `web/.../plan-shapes.test.ts`) and
  `scene.spec.ts`:
  - wall pieces around a door and a window;
  - item parts rotated;
  - floors per level;
  - an empty doc gives no levels' boxes;
  - an unknown `catalogId` is skipped.
- **Done when:**
  - `pnpm test libs/home-layout` passes;
  - `pnpm -C web exec vitest run src/lib/home3d` passes unchanged;
  - `web/scripts/check-home-layout-drift.sh` is clean.

### T3 — Shared command policy  [libs/models, api]

- **Files:**
  - New `libs/models/src/device/command-policy.ts`:
    `commandPolicy({ mayControl, mayCritical, actions, command, deviceName })` →
    `{ ok: true } | { ok: false, code: 'FORBIDDEN_ROLE', error }`.
  - `DeviceService.sendCommand` uses it, with identical behaviour.
- **Test first:** `command-policy.spec.ts`:
  - no control → forbidden;
  - no critical with empty actions → forbidden (fail closed);
  - a lock command → forbidden;
  - a normal command → ok;
  - `mayCritical` → ok even with empty actions.
- **Done when:** `pnpm test libs/models/src/device apps/api/src/device` passes.

### T4 — `'display'` command source in mqtt-core  [libs/models, mqtt-core]

- **Files:**
  - `libs/models/src/device/command-source.ts`: `CommandSource` union.
  - mqtt-core `PublishCommandPayload` and `publishCommand` use `CommandSource` and accept
    `displayTokenId?`.
  - `recordCommandExecution` writes `display_token_id`.
- **Test first:** the existing `device-command.service.spec.ts` gets a case where a display command
  records `source:'display'` and `display_token_id`.
- **Done when:** `pnpm test apps/mqtt-core` passes.

### T5 — Display contract and device view  [libs/models, libs/display-contract]

- **Files:**
  - `libs/models/src/display/contract.ts`: zod schemas and types for `DisplaySnapshot`,
    `DisplayStreamEvent`, `DisplayCommandRequest/Response` and `EdgeDisplayCommandUpload`.
  - `libs/models/src/display/device-view.ts`:
    `deviceView({ protocol, attributes, name, category })` → `{ kind, icon, critical, primary, controls,
    readings }`.
  - `libs/models/src/display/palette.ts`: fixed display palette (rooms, roles, floors).
  - `libs/display-contract/fixtures/{snapshot,stream-events,command}.v1.json` and a `README.md`.
- **Test first:** `device-view.spec.ts`, covering:
  - a zigbee light (primary state ON/OFF, brightness control, kind light);
  - a lock (critical, lock control);
  - a temperature sensor (readings with °C, no primary);
  - a cover (position control);
  - an HA switch;
  - unknown attributes → `other` with no controls.

  `contract.spec.ts`: every fixture parses with its schema; unknown fields are tolerated; a wrong type
  fails.
- **Done when:** `pnpm test libs/models/src/display` passes.

### T6 — Display tokens: service and admin endpoints  [api]

- **Files:**
  - `apps/api/src/display/display-token.service.ts`: `list`, `create` (`dsp_` + 32 bytes, sha256,
    prefix 12), `revoke`, `authenticate` and throttled `touchLastUsed`.
  - `apps/api/src/display/display-admin.controller.ts`: `GET|POST|DELETE /homes/:id/displays[/:displayId]`,
    session-based, ADMIN or member MANAGER, `@RateLimit(10)` on create, DTO with `class-validator`.
  - Create and revoke call `EdgeSyncNotifier.notifyByHomeId`.
- **Test first:** `display-token.service.spec.ts`, with a fake `DbService`, covering:
  - only the hash is stored and the raw value is returned once;
  - the list never selects the hash;
  - a MANAGER of another home gets 404;
  - a GUEST/USER is refused by the controller permissions;
  - `authenticate` refuses: revoked, wrong prefix, disabled home, inactive org, token org ≠ home org;
  - revoke is scoped to the home.
- **Done when:** `pnpm test apps/api/src/display` passes.

### T7 — Display auth middleware, guard and rate-limit tracker  [api]

- **Files:**
  - `display-auth.middleware.ts`: Bearer only; `?token=` → 401 without lookup; sets `req.display`.
  - `display-token.guard.ts`: 401 if `req.display` is missing.
  - `security/rate-limit.ts`: `RateLimitedRequest.display`, and the tracker uses `display:{tokenId}`.
  - `display.module.ts` mounts the middleware on `display/*` and is imported in `app.module.ts`.
- **Test first:**
  - `display-auth.middleware.spec.ts`: missing → 401; query token → 401 and no DB call; invalid → 401;
    valid → `req.display` set and touch called.
  - `rate-limit.spec.ts` case: `display:<id>`.
- **Done when:** `pnpm test apps/api/src/display apps/api/src/security` passes.

### T8 — Snapshot  [api]

- **Files:**
  - `display-snapshot.service.ts`. It builds the snapshot from the home, `HomeLayout`, devices
    (`disabled:false`, home + org scope), `sensorDataLast`, `deviceView`, `planShapes` per level,
    `sceneModel`, and the image URL made absolute and https with `WEB_PUBLIC_URL`, else dropped.
  - `revision = sha256(stable JSON without generatedAt)`.
  - `display.controller.ts` `GET /display/snapshot`: `ETag: "<revision>"`, and `If-None-Match` → 304.
- **Test first:** `display-snapshot.service.spec.ts`:
  - the snapshot validates with the zod schema;
  - the device query is scoped `{organization_id, home_id, disabled:false}`;
  - plan levels when the layout has rooms; image plan when only `Home.image` is set; `none` otherwise;
  - a relative image path becomes absolute; an `http:` URL is dropped;
  - the revision is stable for the same data and changes when a device changes.
- **Done when:** `pnpm test apps/api/src/display` passes.

### T9 — Live stream  [api, sse]

- **Files:**
  - `apps/api/src/sse/live-events.service.ts`: an injectable Subject.
  - `SSEController` publishes into it instead of its private Subject, with identical behaviour.
  - `display.controller.ts` `GET /display/stream`, `@NoRateLimit`. It:
    - filters on `payload.homeId === req.display.homeId`;
    - maps `sensor.data` / `device.availability` / `home.status`, and `home.layout.updated` →
      `display.model.changed`;
    - strips `userIds`;
    - adds a ping every 15 s;
    - stops on `sessionRevoked$(() => tokens.stillValid(tokenId), 15000)`;
    - allows at most 2 open streams per token (a 3rd gets 429).
- **Test first:** `display-stream.spec.ts`:
  - another home's event is not sent;
  - `user.*` topics are never sent;
  - `userIds` is removed;
  - the layout event is mapped;
  - the stream completes when the token becomes invalid;
  - the 3rd connection is refused.

  `sse.controller.spec.ts` stays green.
- **Done when:** `pnpm test apps/api/src/sse apps/api/src/display` passes.

### T10 — Commands  [api]

- **Files:**
  - `display-command.service.ts`, behind `POST /display/command`, with DTO validation (`requestId` uuid,
    `deviceId`, `command` object). It:
    - looks the device up in the token's home and org (not disabled);
    - applies `commandPolicy(allowControl, allowCritical)`;
    - dedupes `requestId` in Redis for 60 s, returning the stored result;
    - publishes on NATS `mqtt-core.publish-command` with `source:'display'` and `displayTokenId`.
  - `@RateLimit(120)`.
- **Test first:** `display-command.service.spec.ts`:
  - a foreign device → `DEVICE_NOT_FOUND`;
  - `allowControl=false` → forbidden;
  - a critical command with `allowCritical=false` → forbidden;
  - empty actions with `allowCritical=false` → forbidden;
  - a valid command → the NATS payload has `source:'display'` and the token id;
  - a repeated `requestId` → the first result, with no second NATS call.
- **Done when:** `pnpm test apps/api/src/display` passes.

### T11 — `displays` in the edge bundle  [libs/rules-evaluator, libs/edge-bundle, edge vendor]

- **Files:**
  - `libs/rules-evaluator/src/bundle.ts`: `EdgeDisplay { id, allowControl, allowCritical }` and optional
    `displays?`.
  - `serializeEdgeBundle` selects the home's non-revoked display tokens.
  - Re-vendor `stack-client/edge/rules-engine` (skill `edge-vendor`).
- **Test first:** `edge-bundle.serializer.spec.ts`:
  - only non-revoked displays are included;
  - a bundle with `displays` still verifies with the vendored `verifyBundle` (old shape compatible).
- **Done when:**
  - `pnpm test libs/edge-bundle libs/rules-evaluator` passes;
  - `pnpm -C stack-client/edge/rules-engine test` passes;
  - `stack-client/edge/rules-engine/scripts/check-vendor-drift.sh` is clean.

### T12 — `POST /edge/display-commands`  [api]

- **Files:**
  - `EdgeController` + `EdgeService.ingestDisplayCommands(homeUniqueId, items[])`. Each item is
    `{ requestId, displayId, protocol, uniqueId, command, ok, code?, executedAt }`.
  - The device is resolved by `(unique_id, home)` and the display by `(id, home)`. Writes
    `CommandExecution` with `source:'display'`.
  - Redis dedup `edge:display-cmd:{homeId}:{requestId}` for 24 h. Returns `{accepted, duplicates}`.
  - Unknown device or display → accepted but skipped and logged, so the edge does not retry forever.
- **Test first:** `edge.service.spec.ts` (new):
  - accepted;
  - duplicates;
  - unknown device skipped;
  - a display of another home is ignored;
  - a DB error releases the dedup key.
- **Done when:** `pnpm test apps/api/src/edge` passes.

### T13 — Displays card in the homes admin  [web, i18n]

- **Files:**
  - `web/src/components/access/DisplaysPanel.tsx`, modelled on `McpEndpointCard.tsx`:
    - list (name, prefix, last use, permissions, revoked);
    - create dialog (name; checkboxes for control and critical, default on);
    - reveal-once dialog with the token and the ready `display.env`;
    - revoke confirmation.
  - Mounted in `HomesTable.tsx` under `IntegrationsPanel`, for MANAGER/ADMIN.
  - `web/src/lib/display-env.ts`: `buildDisplayEnv({ apiBase, token, homeUniqueId, lang })`.
  - i18n `access.displays.*` in en, es and fr.
- **Test first:** `web/src/lib/display-env.test.ts`, covering:
  - the env lines;
  - `CENTRAL_API_URL` stripped of `/api/v1`;
  - `CONNECTION=cloud` by default.
- **Done when:**
  - `pnpm -C web exec vitest run src/lib/display-env.test.ts` passes;
  - `pnpm -C web exec tsc -b` passes;
  - web lint shows no new i18n literals.

### T14 — Review and verify

- Agents `code-reviewer` and `security-reviewer` in parallel on the branch diff; fix the confirmed
  findings.
- `make verify`, then `make verify-full` (as CI).
- Prettier on the touched files.

## Order and dependencies

1. T1, before anything that uses the Prisma client types.
2. T2, T3, T4, T5, which are independent libs.
3. T6, then T7, T8, T9, T10, which share the module.
4. T11, then T12.
5. T13.
6. T14.

Commits are layered per group on `feat/home-display-f1`, with no push.

## Final verification (e2e, skill `local-stack`, if Docker is reachable from WSL)

1. `make dev-up`, `make dev-db` (applies T1), then `make dev-api` and `make dev-core`.
2. `make dev-session` as a MANAGER, then create a display with `POST /homes/:id/displays`.
3. `curl -H "Authorization: Bearer dsp_…" /api/v1/display/snapshot`: 200, then 304 with `If-None-Match`.
   `?token=` → 401.
4. `curl -N …/display/stream` while publishing a zigbee state on the dev mosquitto → a `sensor.data`
   event for that home only.
5. `POST /display/command` → `CommandExecution` with `source=display` and `display_token_id`.
6. Revoke → the stream ends within about 15 s and the snapshot returns 401.

If Docker is unreachable, unit tests plus `tsc` plus builds are the evidence, and the e2e is reported as
not run.

## Risks / rollback

- **Migration:** additive (a new table, a nullable column). Rollback is
  `DROP TABLE display_tokens; ALTER TABLE command_executions DROP COLUMN display_token_id;`.
- **`SSEController` refactor:** behaviour pinned by `sse.controller.spec.ts`; the Subject is only moved.
- **`DeviceService.sendCommand` refactor:** behaviour pinned by existing tests plus `command-policy.spec`.
- **Bundle field:** optional; old edge engines ignore it; the HMAC covers the canonical JSON.
- **Web re-exports:** web tests and the drift check pin them.
