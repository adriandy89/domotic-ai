# Plan: Home 3D — F3 design assistant (spec: docs/superpowers/specs/2026-12-04-home-3d-design.md §5, §6 F3, §9 F3)

A dedicated copilot inside the 3D editor (agent `org-<orgId>-architect`, layout-only
tools, thread per home and user). It **never** writes the database: its tools change an
in-memory draft of the turn and stream the applied ops. The browser shows them as ghosts,
and the user accepts them (one undo step) and saves with the normal PUT.

Builds on F2 (branch `feat/home-3d-f2`): `applyOps`, the editor store (atomic
`dispatch`, snapshot undo), `Ghosts`, `toolGhost`, `scene-boxes`.

## Decisions taken inside the spec

1. **NATS multi-reply** is confirmed by reading `@nestjs/microservices` 12.3: a
   `@MessagePattern` handler that returns an `Observable` publishes one reply per
   emission on the request's inbox, and `ClientNats.send()` delivers them in order until
   `isDisposed`. A run on a real NATS server needs Docker, which is unavailable from WSL
   for now: that check moves to the e2e (T17).
2. **Cancel:** the browser aborts the fetch, and the API unsubscribes (it stops relaying).
   The ai-service turn ends on its own: `maxSteps: 30` and a 5-minute
   `AbortSignal.timeout`. The spec accepts this. No cancel event is sent (with a queue
   group it could reach another instance).
3. **Steps are atomic:** each tool call applies its ops all-or-nothing on the turn
   draft. If any op fails, nothing is applied and the tool returns the errors, so the
   model can retry. A step is therefore always a coherent unit that can be reviewed.
4. **"Adjust…":** a new message during review sends the current preview (base + checked
   steps) as the draft. The new steps add to the same review, and the base stays the doc
   from before the first turn.
5. **"Ask the assistant…"** is a button in the properties panel of the selected room,
   wall, opening or item, not a right-click menu (there is no context menu in the 3D view
   today). It sends the selection as context.
6. **HTTP code for disabled AI:** 403 `{ code: 'AI_DISABLED' }`. The daily limit is 429
   `{ code: 'AI_LAYOUT_DAILY_LIMIT' }` with `Retry-After`.
7. **Rooms never overlap** (added during T8): `validateLayout` allows overlapping
   rooms, so `add_room` and `resize_room` check `polygonsOverlap`
   (`libs/home-layout/src/geometry.ts`) and refuse, naming the room in the way.
   Touching along a wall or a corner is fine.
8. **`deviceKinds` is validated** by the DTO: a plain object of at most 300 entries,
   with UUID keys and short lowercase kinds.
9. **`layoutModel`:** an optional per-organization model for the architect (Settings →
   AI). The chat model is used when it is empty. OpenRouter needs the `vendor/`
   prefix, as for the chat model.
10. **The "assistant cursor" is simplified:** the panel shows the last step in bold,
    and the scene highlights what was added or moved in the accent colour. There is no
    floating cursor.
11. **"This" is a room** in assistant mode. A click selects a room, including one that
    only exists in the suggestion. Walls, openings, items and devices become "this"
    through the "Ask the assistant…" button of the other modes.
12. **The floating chat is hidden** while any edit mode is on screen (`onScreen` in the
    editor store), not only in assistant mode.
13. **Steps form a straight history:**
    - Every step was made on the base plus every step before it.
    - "Adjust…" drops the steps that are left out or blocked, because the new turn
      never saw them and may reuse their ids.
    - A checked step is blocked when it uses what a step that is not applied creates.
      This covers ids that are free again, and doors on the walls of a missing room.
    - A checked step is also blocked when it puts something inside a room that is not
      created.
    - `needs` names those steps.
14. **Saved elsewhere during a review:** `accept` notices that the clean draft changed
    under the suggestion (because of `rebase`). It then shows the suggestion again on
    the new draft and asks for another Accept (`errors.changed`).
15. **Placements of other homes' devices:** the API refuses them with 400
    `FOREIGN_DEVICE`, as the PUT does. The editor first drops the placements of devices
    the home no longer has, as saving does.
16. **Keepalive:** ai-service sends `{ type: 'keepalive' }` every 20 s while a turn
    runs. The API's 90 s idle timeout therefore only fires when ai-service is gone. The
    keepalive is never sent to the browser.

## Status (2026-12-04)

- **Done:**
  - T1–T17, tests first;
  - `make verify-full` exit 0:
    - backend 1151 tests in 93 suites;
    - web 541 tests in 57 files;
    - both vendor drifts in sync;
    - the 7 app builds and the web build;
    - the 3D chunk is 274 KB gzip (budget 350);
  - ESLint: no new problems (`web/src` still 126; touched backend files at or below
    their baseline);
  - harness screenshots:
    - review, running, idle with hints and chips, and the empty state;
    - before/after and accepted;
    - dark mode, and mobile 390 px in French.
- **Security review:** no critical or high findings. Applied, with tests:
  - **The API never noticed the browser leaving:** it listened to `req.on('close')`,
    which Node 24 fires once the body is read. Now `streamAssistant` listens to
    `res.on('close')`. The test uses a real Express server that hangs up.
  - **A chat could squat a design thread:** Mastra ties a thread to its first user, so
    a chat message on `layout:<home>:<user>` locked the owner out. The chat DTO and
    `MastraService.generateResponse` now refuse the `layout:` prefix
    (`isLayoutThreadId`).
  - **The stream was cacheable:** it is now `Cache-Control: no-store`.
- **Code review:** 3 medium and 7 low findings, all fixed with tests:
  - **Medium:**
    - an unchecked step whose id was reused made a later step act on the wrong entity;
    - furniture of an unchecked room was left floating in the void;
    - a room of the suggestion could not be "this".
  - **Low:**
    - the 5-minute cap ended in `done` instead of `ASSISTANT_TIMEOUT` (an aborted
      Mastra stream just ends);
    - `move_item` to another level's room now refuses;
    - created ids are only those of `*.add` ops and the walls of `room.add`;
    - the draft's devices are checked (T12.4);
    - the keepalive;
    - accepting after a save elsewhere;
    - a stale comment.
- **Not verified (Docker is unavailable in this WSL session):**
  - the real NATS multi-reply and SSE through the real API;
  - the e2e below;
  - the quality of a real model's layouts.
- **Known and accepted:**
  - the browser's cancel stops the API's relay, not the ai-service turn (bounded by
    `maxSteps` 30 and 5 min);
  - a chat `conversationId` equal to another user's id still locks that user's default
    chat. This existed before F3: fixing it means namespacing chat threads, which
    changes existing conversations.

## Tasks

### T1 — `NatsClientService.stream()` [libs/nats-client]

- Files: `libs/nats-client/src/nats-client.service.ts`, `nats-client.service.spec.ts`
  (new).
- Test first, with a fake `ClientNats` whose `send()` returns a `Subject`:
  - emissions arrive in order and the stream completes;
  - no emission within `idleMs` gives a `TimeoutError`;
  - more than `totalMs` gives an error, even while chunks keep arriving;
  - unsubscribing releases the source.
- Done when: `pnpm test libs/nats-client` is green and `tsc` is clean.

### T2 — `summarize(doc, devices)` [libs/home-layout]

- File: `libs/home-layout/src/assist.ts` (new) + `assist.spec.ts`.
- Output: a compact JSON digest per level.
  - Each room: id, name, kind, m², bounds, neighbours (shared wall).
  - Free length of each side (n/s/e/w).
  - Doors and windows, items (catalog id + id), devices (id, name ≤ 40, kind).
  - Unplaced devices.
- Test: a template, an empty doc, names cut, neighbour detection.

### T3 — `placeAgainst(doc, roomId, catalogId, anchor)` [libs/home-layout]

- Anchors: `wall:n|s|e|w`, `center`, `corner:ne|nw|se|sw`, `facing:<itemId>`.
- Returns `{ ok: true, item }` or `{ ok: false, code, message }`:
  - `NO_SPACE` with the free length and the length needed;
  - `NOT_FOUND`;
  - `NOT_IN_ROOM`.
- Honours the catalog clearance, the door swing zones and `itemCollisions`. It tries
  positions along the side and keeps the first one that is free.
- Test: each anchor, rotation facing into the room, `NO_SPACE` with metres, a door
  blocking the middle of a wall, determinism.

### T4 — `packProgram(program, options)` → ops [libs/home-layout]

- Input: `{ name, kind, area, adjacentTo[] }[]` (1–12 rooms, 2–200 m² each), plus an
  optional level id and origin.
- Algorithm: deterministic strip packing (a corridor-free squarified treemap) on a
  footprint of about the total area, with the rooms with the most adjacencies first.
- Output:
  - `room.add withWalls` for each room;
  - a door on each shared wall between rooms that list each other;
  - an entry door on the exterior wall of the living room or hall.
- Test:
  - the result validates;
  - areas within ±15 %;
  - requested adjacencies that are met share a wall with a door;
  - an entry door exists;
  - the same input gives the same ops;
  - limits → `OUT_OF_RANGE`.

### T5 — `checkCoverage` + `autoPlaceDevices` [libs/home-layout] + re-vendor

- `checkCoverage(doc, devices)`:
  - suggestions per room: smoke in the kitchen, hall and bedrooms; motion in the hall
    and living room; a light in every room except terrace, garden and storage;
  - no suggestion when a placed device of that kind is in the room.
- `autoPlaceDevices(doc, devices)`:
  - matches room names and kinds against device names (es/en/fr keywords, accents
    folded): "Luz salón" → living room, "Sensor baño" → bathroom;
  - placement through `mountFor` in that room;
  - devices that match nothing stay unplaced, with a reason.
- Re-vendor with `bash web/scripts/vendor-home-layout.sh`.
- Done when: `pnpm test libs/home-layout` passes and the drift check is clean.

### T6 — Assistant contract [libs/models]

- `LayoutAssistantDto`:
  - `message` 1–2000 characters;
  - `draft` an object;
  - `baseVersion` an int ≥ 0;
  - `selection` ≤ 50 ids matching `ID_PATTERN`;
  - optional `levelId`.
- `AssistantChunk` union:
  - `step { id, label }`
  - `ops { stepId, ops }`
  - `text { delta }`
  - `error { code, message }`
  - `done { usage }`
- `isAssistantChunk()` guard.
- Test: the DTO through `class-validator`, including too long, too many ids and a bad id.

### T7 — Turn draft and read tools [libs/ai-tools/src/layout]

- `LayoutTurn`, held in the request context under the new `RC` keys `homeId`,
  `layoutTurn` and `emitLayoutChunk`:
  - holds `doc` and the home's devices;
  - `apply(label, ops)` is all-or-nothing and emits `step` then `ops`.
- `layoutGuard(ctx, write)`:
  - user, org and home present;
  - `mayEditLayout(role)` for writes;
  - fails closed with `{ success: false, error }`.
- Read tools:
  - `layout_summary`;
  - `inspect_entity`;
  - `catalog_search` (kind, room, max width);
  - `list_home_devices`, scoped with `memberDeviceWhere` + `home_id`.
- Test: USER and GUEST get `{ success: false }`; another org's device is not listed;
  summaries come from the draft.

### T8 — Structure tools [libs/ai-tools/src/layout]

- `create_from_program` (`packProgram`), `add_room`, `resize_room`, `add_opening`
  (wall by room + side, or wall id), `add_level`, `remove_entity`.
- Test: expected ops and chunks, solver errors pass through as actionable text, nothing
  is applied when one op fails.

### T9 — Decor, device and check tools [libs/ai-tools/src/layout]

- Decor: `furnish_room` (kind + style → a piece list → `placeAgainst`), `place_item`,
  `move_item`, `rotate_item`, `set_material`.
- Devices: `place_device`, `auto_place_devices`.
- Checks: `validate_layout`, `check_coverage`.
- Test:
  - `NO_SPACE` with metres;
  - a device of another home → error;
  - **no tool calls any `dbService` write** (a fake DB whose writes throw).

### T10 — Architect agent + `layoutModel` [ai-service, models, web settings]

- `MastraAgentFactory`:
  - a second agent `org-<id>-architect` with designer instructions (read
    `layout_summary` first, semantic tools, retry on solver errors, never invent ids,
    reply in the user's language, short summary at the end);
  - only the layout tools;
  - `Memory` with `lastMessages: 10` and a working-memory template for style
    preferences;
  - model `layoutModel ?? model`.
- `layoutModel` (optional) in `AIProviderConfigSchema` and `OrgAiConfigDto`, plus a
  field in `AiConfigCard` (i18n).
- Test: the factory registers both agents, and the architect has only layout tools.

### T11 — `ai.layout.run` [ai-service]

- `LayoutAssistantRunner.run(req)` returns an `Observable<AssistantChunk>`.
- Re-checks before running:
  - the user is usable;
  - the role may edit;
  - the user is a member of the home;
  - the org has AI enabled;
  - the draft validates.
- Run:
  - request context;
  - `agent.stream(message, { maxSteps: 30, memory: { thread: 'layout:<homeId>:<userId>', resource: userId }, abortSignal: AbortSignal.timeout(5 min) })`;
  - `textStream` → `text` chunks;
  - `done { usage }`;
  - `AiUsage` with `conversation_id = layout:<homeId>`.
- `@MessagePattern('ai.layout.run')` in the controller.
- Test with `MockLanguageModelV3` (scripted): "create a 2-bedroom flat" →
  `create_from_program` tool call → `step` and `ops` chunks whose ops, applied to the
  draft, validate; then `text` and `done`. Also: a non-member gets one `error` chunk,
  and AI disabled gets `AI_DISABLED`.

### T12 — `POST /homes/:id/layout/assistant` [api]

- Service `startAssistant(id, user, dto)`, checked in this order:
  1. `assertMayEdit` (403);
  2. home membership (404);
  3. `validateLayout(draft)` (400);
  4. the draft's devices belong to the home (400);
  5. AI enabled (403 `AI_DISABLED`);
  6. daily quota `ai:layout:daily:<user>:<date>` with `AI_LAYOUT_DAILY_MESSAGES = 60`
     (429). An unavailable counter fails closed with 503.
- Then `natsClient.stream('ai.layout.run', …)`.
- Controller:
  - `@RateLimit(10)` and `@Permissions([Role.MANAGER])`;
  - writes `text/event-stream` (`data: <json>\n\n`, with a heartbeat comment every
    15 s);
  - the response's `close` unsubscribes (`res.on('close')`: Node fires the request's
    once its body is read);
  - a NATS error or timeout becomes an `error` chunk.
- The 512 KB body limit covers `POST …/layout/assistant`.
- Test: chunks relayed in order, ends on `done`, unsubscribes when the client closes,
  each error above, and the rate-limit metadata in `rate-limit.spec.ts`.

### T13 — Stream client [web/lib/home3d]

- `assistant-stream.ts`:
  - `parseSse(buffer)`, pure: complete events plus the rest of the buffer;
  - `runAssistant({ homeId, body, signal, onChunk })` with `fetch`, `credentials`,
    `ReadableStream` and `TextDecoder`;
  - HTTP errors → typed `{ kind: 'limit' | 'forbidden' | 'disabled' | 'invalid' | 'network' }`;
  - unknown chunks are ignored.
- Test (vitest): events split across reads, several events in one read, comments and
  heartbeats, error mapping.

### T14 — Review and ghost diff [web/lib/home3d]

- `assistant-review.ts`:
  - `previewSteps(base, steps, included)` applies the checked steps in order;
  - a step whose ops fail because an earlier one was unchecked is `blocked`, with the
    step it needs;
  - `acceptedOps` gives the ops to accept.
- `ghost-diff.ts`: `diffDocs(before, after)` → `added`, `removed` and `moved` scene keys.
- Test: an added room → its keys; an unchecked step that created the room → a blocked
  furnishing step; a moved item.

### T15 — `useAssistantStore` [web/store]

- Per home: `messages`, `phase` (`idle` | `running` | `review`), `steps`, `included`,
  `base`, `error`, `abort`.
- Actions: `send(text, context)`, `cancel`, `toggleStep`, `accept`, `discard`,
  `setCompare`.
- `accept` → `editor.dispatch(homeId, acceptedOps)`, which is one undo step.
- Test: accept makes one undo step; a stream error goes to `error`; `send` during review
  uses the preview as the draft.

### T16 — Assistant UI [web/components/home3d]

- `EditorMode` gains `assistant`, and `EditorModeBar` enables it.
- `AssistantPanel`:
  - chips (create, furnish the selected room, place N unplaced, check coverage, cosier);
  - proactive suggestions (unplaced devices, `checkCoverage`);
  - conversation;
  - live steps;
  - review with checkboxes, Accept all / Discard / Before ⇄ After;
  - Cancel while running.
- Editing tools locked during a run and during review.
- Scene:
  - preview doc with ghosts: added in accent, removed in alert;
  - before/after;
  - the "assistant cursor" highlights the entities of the last step.
- The floating chat is hidden while the editor is open.
- "Ask the assistant…" in the selection panels.
- Empty-state "Describe it" card enabled: opens the editor in assistant mode.
- i18n in en/es/fr.

### T17 — Visual check, reviews and verify

- Harness `web/preview.local` with a scripted stream (mocked fetch): running, review,
  blocked step, accept → undo, at 390 px, dark mode and French.
- `code-reviewer` + `security-reviewer`, then `make verify` and `make verify-full`.
- e2e on `make dev-*` when Docker is back: the real NATS multi-reply, "Create a
  2-bedroom flat with an open kitchen" → ghosts → Accept → Save → reload.

## Order and dependencies

- **Engine and transport:** T1 has no dependencies. T2 → T3 → T4 → T5 is the engine, then
  the re-vendor.
- **Server side:** T6 → T7 → T8 → T9, then T10 → T11 → T12.
- **Web:** T13 and T14 only need T5 and T6, then T15 → T16 → T17.

## Final verification (e2e)

On the dev stack (`make dev-up`, `dev-db`, `dev-api`, plus ai-service with `.env.dev`),
signed in as a MANAGER with an org provider key:

1. In the empty state, choose "Describe it": "Piso de 2 dormitorios con cocina abierta".
2. Steps and ghosts stream in.
3. Uncheck a furnishing step, then Accept, Save and reload.
4. Check that the doc persisted, that history shows `source: assistant`, and that a GUEST
   gets 403.

## Risks / rollback

- **Model quality:** semantic tools, a deterministic solver and actionable errors. The
  admin can set `layoutModel`.
- **Cost:** a daily cap (60) separate from the chat's, `@RateLimit(10)`, `maxSteps: 30`
  and a 5-minute cap.
- **Prompt injection** (device or room names): the tools only touch the draft, and
  nothing persists without the user's Accept and Save.
- **NATS multi-reply** has not been run against a real server: it is in the e2e. The
  fallback is a raw subscription on `ai.layout.chunk.<requestId>` (spec §5).
- **Rollback:** no migration. Disabling it means removing `assistant` from
  `EditorModeBar` and the endpoint.
