<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ultrathink (2/2)","sourcesHash":"bca4de233cdac0159b023ab4458a25f59d2db9ea52c1ec1d4494b10999abd3a3","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/dataplane/features/ultrathink/tracker.ts"]} -->
# packages/mcp-server/src/dataplane/features/ultrathink (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements tracker write sagas and plan record erasure for ultrathink in `packages/mcp-server/src/dataplane/features/ultrathink/tracker.ts`.

Interface

- `SagaData` and `trackerModule` (`CF-ULTRATHINK-09`): `trackerModule` is created via `feature` with a `creation` named `write`, actions `claim`, `reconcile`, `fail`, `retry`, and `compensate`, a `pending` query, and an `observe` handler. Callers invoke these through the feature engine; `retry` may itself call `context.features.act(SAGA, key, "reconcile")`, and `observe` may call `retry`, `reconcile`, or `fail`.
- `ErasureData`, `ERASURE_SURFACES`, `ErasureSurface`, and `erasureModule` (`CF-ULTRATHINK-16`): `erasureModule` exposes a creation, actions `approve`, `start`, `complete`, `block`, and `unblock`, and a `sweep` every 60 seconds. `ERASURE_SURFACES` is `["memory", "tracker", "local", "ledger"]`.

Contracts

- Tracker creation requires `planSessionId`, `system` in `linear|notion|plane`, `nodeKey`, `title` of 1–500 characters, and `repo`; its key is `recordKey(planSessionId, system, nodeKey)` and its initial data holds `planSessionId`, `target`, and `title`.
- `credentialRefusal` returns null for server actors, otherwise null only when the loaded graph surface equals the actor surface; tracker creation also applies `repoRefusal`, `claim` applies `credentialRefusal`, and `compensate` applies it before other checks.
- State transitions are fixed: `claim` `intended→writing` sets `worker` and `claimedAt`; `reconcile` `writing→reconciled` refuses when no external id is found in `ultrathink.tracker.result` or `ultrathink.tracker.lookup` events and otherwise stores that `externalId`; `fail` `writing→partial` refuses when an external id exists or when no `ultrathink.tracker.result` event with an `error` at or after `claimedAt` exists, and sets `failedAt`.
- `retry` `partial→writing` refuses, when no external id exists, unless a `ultrathink.tracker.lookup` at or after `failedAt` has `found === false`; it then applies `credentialRefusal`, refreshes `worker`/`claimedAt`, copies any found `externalId`, and triggers `reconcile` when `externalId` is set. `compensate` `partial→compensated` refuses when an external row exists without a matching `ultrathink.tracker.closed` event.
- `pending` returns only records in `intended`, `writing`, or `partial`, mapped to key, state, target fields, `title`, and `externalId` when present.
- Erasure creation requires 1–4 surfaces, at most 200 `memoryEntryIds`, and rejects `memory` in `surfaces` with empty `memoryEntryIds`; its key uses sorted surfaces and entry ids, `requestedBy` is the actor surface, and surfaces are deduplicated.
- `approve` `requested→approved` requires the graph surface to equal the actor surface and sets `approvedBy`. `start` `approved→erasing` requires an operator whose surface differs from `approvedBy`, sets `secondApprover`, and runs `settleErasure`. `complete` `erasing→erased` is server-only, requires every requested surface in the confirmed set, and sets `tombstone` to `digest([key, now])`. `block` `erasing→blocked` is server-only with `why` at most 200 characters. `unblock` `blocked→erasing` requires `ownerRefusal` to pass and `eraseServerSurfaces` to return null.
- `eraseServerSurfaces` confirms `memory` only after `memoryForget` reports zero missing and zero `plane_pending`; a thrown error, missing entries, or pending documents return a block. It confirms `ledger` only when `ledgerHoldsContent` is false, which scans up to the walk bound for `prompt` kind or string `prompt`/`content`/`text` payload fields. A matching `ultrathink.erasure.surface_unreachable` event for an unconfirmed requested surface also returns a block.

Connections

- The module depends on `zod` for input schemas, `SubstrateEvent` and `Surface` from `../../../types.ts`, `action`, `creation`, `feature`, `query`, `WALK_MAX`, `walkLedger`, `walkRecords`, and `writerOf` from `../../engine/types.ts`, and `allRecords`, `digest`, `facts`, `loadGraph`, `ownerFacts`, `ownerRefusal`, `payloadString`, `planIdSchema`, `recordKey`, `repoRefusal`, `repoSchema`, `shortDigest`, and `tokenSchema` from `./shared.ts`.
- It reads and emits substrate events, calls `context.deps.substrate.memoryForget`, and drives other feature records through `context.features.get` and `context.features.act`.

Review notes

- Check any change to guards for bypasses: server actors skip `credentialRefusal`, while `complete` and `block` rely on role `server`, `start` relies on `isOperator` plus surface inequality, and `unblock` relies on `ownerRefusal`.
- Check timestamp comparisons in `fail` and `retry`, which compare event `ts` strings against `claimedAt` and `failedAt`, and the writer checks in `confirmed`, which accept `local`/`tracker` only from the graph owner and other surfaces only from `server`.
- Check idempotency paths: external id lookup across result and lookup events, adoption on `retry` and in `observe`, and confirmation reuse in `eraseServerSurfaces` and the 60-second sweep over `erasing` and `blocked` records.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ultrathink/tracker.ts`
