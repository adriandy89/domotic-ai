# Home display contract — example fixtures

Example payloads of the home display API, contract v1
(spec: `docs/superpowers/specs/2026-12-05-home-display-design.md` §2).

- The **schemas** live in `libs/models/src/display/contract.ts` (zod).
  `contract.spec.ts` checks that every fixture here parses with its schema.
- The **Rust app** (`stack-client/display`) vendors this folder and its tests
  deserialize every fixture, so both sides agree on the wire format.

| File                             | What                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `fixtures/snapshot.v1.json`      | `GET /api/v1/display/snapshot` (generated from the real `planShapes`, `sceneModel` and `deviceView`)           |
| `fixtures/stream-events.v1.json` | `data:` lines of `GET /api/v1/display/stream`                                                                  |
| `fixtures/command.v1.json`       | `POST /api/v1/display/command` request and responses, and the edge upload `POST /api/v1/edge/display-commands` |

Compatibility: readers ignore unknown fields and treat an unknown `kind` or
`role` as `other`. A breaking change bumps `contract`.
