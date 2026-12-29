<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/threads/late","sourcesHash":"1ac0a7f73bdaa3f62b3131b4e08c703d446f8cde1d6edf439f1db5c9e705702f","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/dataplane/features/threads/late/artefact.ts","packages/mcp-server/src/dataplane/features/threads/late/context.ts","packages/mcp-server/src/dataplane/features/threads/late/forget.ts","packages/mcp-server/src/dataplane/features/threads/late/handoff.ts","packages/mcp-server/src/dataplane/features/threads/late/index.ts","packages/mcp-server/src/dataplane/features/threads/late/reconcile.ts","packages/mcp-server/src/dataplane/features/threads/late/retention.ts","packages/mcp-server/src/dataplane/features/threads/late/shared.ts","packages/mcp-server/src/dataplane/features/threads/late/testkit.ts","packages/mcp-server/src/dataplane/features/threads/late/wake.ts"]} -->
# packages/mcp-server/src/dataplane/features/threads/late

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the late thread features `CF-THREADS-13` to `CF-THREADS-24` as engine `FeatureModule`s for governed forgetting, commitments, reconciliation, handoffs, asks, context slices, digests, wake control, instructions, artefacts, retention, and escalation.

## Interface

- `packages/mcp-server/src/dataplane/features/threads/late/index.ts` exports `LATE_MODULES`, concatenating `forgetModules()`, `reconcileModules()`, `HANDOFF_MODULES`, `CONTEXT_MODULES`, `WAKE_MODULES`, `artefactModules()`, and `RETENTION_MODULES`.
- `packages/mcp-server/src/dataplane/features/threads/late/forget.ts` exports `FORGET`, `COMMITMENT`, `WITHHELD`, `r2Store(bucket)`, `isForgotten(features, messageId)`, `forgetModules(ports?)`, and types `MessageRemover`, `RemoverFor`, `StoreFor`. `r2Store` caches one R2 client per config object per bucket and returns `null` when R2 is unconfigured.
- `packages/mcp-server/src/dataplane/features/threads/late/context.ts` exports `SLICE`, `DIGEST`, `fitBudget(messages, tokenBudget)`, and `CONTEXT_MODULES`. `packages/mcp-server/src/dataplane/features/threads/late/artefact.ts` exports `ARTEFACT`, `ARTEFACT_BYTES_MAX` (1,048,576), and `artefactModules(storeFor?)`.
- `packages/mcp-server/src/dataplane/features/threads/late/handoff.ts` exports `HANDOFF`, `ASK`, `HANDOFF_MODULES`; `packages/mcp-server/src/dataplane/features/threads/late/reconcile.ts` exports `DIVERGENCE` and `reconcileModules(send = fetch)`; `packages/mcp-server/src/dataplane/features/threads/late/retention.ts` exports `RETENTION`, `ESCALATION`, `RETENTION_MODULES`; `packages/mcp-server/src/dataplane/features/threads/late/wake.ts` exports `WAKE`, `INSTRUCTION`, `WAKE_HOP_LIMIT` (6), and `WAKE_MODULES`.
- `packages/mcp-server/src/dataplane/features/threads/late/shared.ts` exports validators `id`, `graphId`, `surfaceName`, `sha256`, `nothing`, plus `digest`, `guarded`, `mayRead`, `recordedMessage`, `recordedMessages`, `readRoom`, `deliveredText`, and types `RecordedMessage`, `ReadMessage`, `RoomReadResult`. `packages/mcp-server/src/dataplane/features/threads/late/testkit.ts` exports test actors, `config`, `event`, `delivered`, `message`, `fakeRooms`, `memoryStore`, and `recordsOf`.

## Contracts

- Creations, actions, and queries enforce role, state-from, strict Zod input, and composite `|`-separated keys; guards return a reason string to refuse or `null` to allow. `guarded` in `packages/mcp-server/src/dataplane/features/threads/late/shared.ts` converts a thrown dependency error into `` `${dependency} did not answer; nothing was changed` ``.
- `mayRead` requires guest-room access, memory-scope read on `graph:<​id>`, and no scoped-graph refusal. `readRoom` maps 401/403 to `refused: true`, other failures to `delta-unavailable`. `recordedMessage` accepts only server-written `room.message` ledger events with string thread/message/from/to.
- Artefacts move `declared -> stored -> verified|missing`: upload requires byte length and SHA-256 to match the declaration and `redact(text) === text`; `reference` returns only `stored`/`verified` records whose object still exists. Forget creation requires a writer-stamped `memory.forget` ledger event and a recorded message; commitment `erase` requires `isForgotten` and verifies salt deletion. Digest `cite` requires every claim to cite items inside the recorded range; `confirm` requires participation, no forgotten cites, and writes memory.
- Handoff `accept` requires the named recipient, unexpired offer, and current lease at the offered epoch; `moveNodes` returns moved nodes to the sender on partial failure and names stranded nodes. Slice creation requires `newest_item_id` to be the room's newest non-forgotten message; `fitBudget` always keeps instructions, then newest-first at `ceil(len/4)` per message. Wake `limitBroken` triggers at more than 6 hops or more than 3 posts by one surface. Retention `seal` requires an accepted digest at or after `closedAt`; `expire` requires `retentionDays` elapsed since `sealedAt`. Escalation `drop` and `relay` are complementary on `audienceWider`; `relay` holds a per-key lock, posts `redact(...)` truncated to 4000 chars, and is idempotent by marker lookup.

## Connections

- All modules depend on `../../../engine/types.ts` (`feature`, `creation`, `action`, `query`, `walkRecords`, `walkLedger`, `writerOf`) and catalogue types in `../../../catalogue/threads.ts`. `packages/mcp-server/src/dataplane/features/threads/late/shared.ts` depends on `guest-tenants.ts`, `memory-scope.ts`, `repo-scope.ts`, and `deps.substrate` for room reads, memory scope, and graph refusal.
- `packages/mcp-server/src/dataplane/features/threads/late/forget.ts` and `packages/mcp-server/src/dataplane/features/threads/late/artefact.ts` use `r2.ts`/`blob-store-s3.ts` object stores and `redact.ts`; `packages/mcp-server/src/dataplane/features/threads/late/reconcile.ts` reads SpacetimeDB via `planes/spacetime.ts`; `packages/mcp-server/src/dataplane/features/threads/late/retention.ts` reads `CF-THREADS-01` bindings via `../early/bindings.ts`, `CF-THREADS-19` digests, and `CF-THREADS-04` watches; context, handoff, wake, and retention modules cross-reference other feature ids (`CF-THREADS-03`, `CF-THREADS-04`, `CF-THREADS-19`, `CF-THREADS-22`) through `features.list/get/act/create`.

## Review notes

- Check the `WeakMap` guard-to-`data` hand-offs in `packages/mcp-server/src/dataplane/features/threads/late/context.ts` and `packages/mcp-server/src/dataplane/features/threads/late/forget.ts`: `data` falls back to empty values or throws when the guard did not populate them, so guard/data pairing and re-creation short-circuits must stay in sync.
- Check every new state transition against sweep and observe handlers, which call `features.act` unconditionally on walked records and rely on guards to refuse; verify role checks (`surface`/`peer`/`owner`/`operator`/`server`), `actor.isServer` bypasses in artefact `verify` and ask `answer`, and time comparisons using `deps.now()`.
- Check bounded scans: artefact `reference` lists at most 500, `readRoom` limits to 50, ledger anchor lookup limits to 50, and several queries walk all records of a feature. Check key construction where ids are user-supplied, since `id` forbids `|` but `binding_id`/thread ids in `packages/mcp-server/src/dataplane/features/threads/late/reconcile.ts` use length-only validation while keys are digest- or newline-joined.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/threads/index.ts`
- `packages/mcp-server/src/dataplane/hooks/rooms.ts`

## Files

- `packages/mcp-server/src/dataplane/features/threads/late/artefact.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/context.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/forget.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/handoff.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/index.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/reconcile.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/retention.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/shared.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/testkit.ts`
- `packages/mcp-server/src/dataplane/features/threads/late/wake.ts`
