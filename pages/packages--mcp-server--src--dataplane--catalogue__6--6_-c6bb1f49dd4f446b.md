<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (6/6)","sourcesHash":"08b8ceaf361133123cf35ae8e4e9fc8c2cf76784255f7e04d5af6b4a54c4d09d","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/dataplane/catalogue/substrate.ts","packages/mcp-server/src/dataplane/catalogue/swarm.ts","packages/mcp-server/src/dataplane/catalogue/threads.ts","packages/mcp-server/src/dataplane/catalogue/ultrathink.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (6/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of the catalogue declares typed feature specifications for the substrate, swarm, threads, and ultrathink surfaces, covering their data shapes, states, stores, and intended transitions.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/substrate.ts` exports `AuthoritativeStore`, `DatasetAuthority`, `PromotionEvidence`, `FlagChangeRecord`, `ToolQuarantine`, `ToolContractVersion`, `ToolCallClaim`, `DeadlineBudget`, `DerivedWriteItem`, `MigrationStep`, `ReleaseAttestation`, `BackfillLease`, `ResponseCompleteness`, the aggregate `SubstrateTypes`, and `SUBSTRATE_FEATURES` with 12 entries `CF-SUBSTRATE-01` to `CF-SUBSTRATE-12`.
- `packages/mcp-server/src/dataplane/catalogue/swarm.ts` exports 46 `Swarm*` types including `SwarmTaskSnapshot`, `SwarmSupervisorNode`, `SwarmHeartbeat`, `SwarmBid`, `SwarmAward`, `SwarmBudget`, `SwarmAmendment`, `SwarmMergeBatch`, `SwarmRegionLease`, `SwarmReplayFrame`, and `SwarmAdmissionTicket`, the aggregate `SwarmTypes`, and `SWARM_FEATURES` with 22 entries `CF-SWARM-01` to `CF-SWARM-22`.
- `packages/mcp-server/src/dataplane/catalogue/threads.ts` exports 24 thread and huddle types including `ThreadBinding`, `ThreadOutboxEntry`, `ThreadReadCursor`, `DurableWatch`, `WatcherLease`, `HuddleTimer`, `OrderedHuddle`, `RoomMembership`, `MessageTombstone`, `ThreadHandoff`, `ThreadAsk`, `WakeChain`, `OperatorInstruction`, `ArtefactRef`, and `RoomEscalation`, the aggregate `ThreadsTypes`, and `THREADS_FEATURES` with 24 entries `CF-THREADS-01` to `CF-THREADS-24`.
- `packages/mcp-server/src/dataplane/catalogue/ultrathink.ts` exports branded identifiers and times, entity types and their command and state unions for plan amendment, wave gates, assumptions, prompt work, ceiling requests, overlaps, contests, spec revisions, tracker sagas, drift, calibration, handoffs, finding disputes, constraints, criterion evidence, erasure, wave compensation, and follow-ups, the aggregate `UltrathinkTypes`, and `ULTRATHINK_FEATURES` with 18 entries `CF-ULTRATHINK-01` to `CF-ULTRATHINK-18`.
- No call sites for any exported name appear in the supplied source.

## Contracts

- Each feature array is declared `as const satisfies readonly FeatureSpec<​...Types>[]`, type-checking each entry against `FeatureSpec` parameterised by its file's aggregate types interface.
- Exported record fields are predominantly `readonly`, with nested collections typed as `readonly` arrays in `substrate.ts`, `swarm.ts`, and `ultrathink.ts`; `threads.ts` uses a mixture of mutable and `readonly` fields.
- `ultrathink.ts` defines `Brand<​T, B>` and uses discriminated unions keyed by `status` or `kind` for states and commands; the other files mostly use string fields, string-literal unions, and interfaces.
- Each feature entry carries `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status` fields, with `idempotencyKey` shown as `"[redacted]"` throughout.
- The supplied files contain no functions, I/O, exception handling, or runtime validation; state machines, authorisation, degradation, and acceptance behaviour exist only as string data inside feature entries and are not executed by this code.

## Connections

- All four files import the type `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`.
- `packages/mcp-server/src/dataplane/catalogue/threads.ts` additionally imports types from `packages/mcp-server/src/delta-rooms.ts`, `packages/mcp-server/src/huddle.ts`, `packages/mcp-server/src/room-record.ts`, `packages/mcp-server/src/room-wake.ts`, and `packages/mcp-server/src/room-watch.ts`, and several exported interfaces extend those types.
- Feature entries name external stores and derived targets as strings, spanning postgres, greptime, timescale, sqlite, dragonfly, spacetime, databend, hindsight, s3, and langfuse, and cross-reference other feature ids through `dependsOn`, including ids outside these four files such as `CF-STEERING-14` and `CF-LEDGER-14`.

## Review notes

- Check that renaming or removing a type is matched in its aggregate `*Types` interface and in every feature entry's `types` string list, since the strings are not compiler-linked to the types.
- Check `id` uniqueness and sequence, `surface` consistency, and that every `states` value appears consistently in `transitions`.
- Check `dependsOn` references resolve to intended feature ids, especially cross-surface references from `threads.ts`.
- For `threads.ts`, check changes to imported Delta, huddle, delivery, wake, and watch types, because exported interfaces extend or index into them.
- For `ultrathink.ts`, check that new state or command variants update both the union type and the corresponding feature entry's `states` and `transitions`.
- Treat changes to `store`, `derived`, `events`, `authz`, and `degradation` strings as contract changes for consumers outside the supplied source.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/features/collectors/capture.ts`
- `packages/mcp-server/src/dataplane/features/collectors/hosts.ts`
- `packages/mcp-server/src/dataplane/features/collectors/memory.ts`
- `packages/mcp-server/src/dataplane/features/collectors/sessions.ts`
- `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts`
- `packages/mcp-server/src/dataplane/features/core/anchor.ts`
- `packages/mcp-server/src/dataplane/features/core/breaker.ts`
- `packages/mcp-server/src/dataplane/features/core/budget.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/delivery.ts`
- `packages/mcp-server/src/dataplane/features/core/hitl.ts`
- `packages/mcp-server/src/dataplane/features/core/lease.ts`
- `packages/mcp-server/src/dataplane/features/core/outbox.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/rollback.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`

## Files

- `packages/mcp-server/src/dataplane/catalogue/substrate.ts`
- `packages/mcp-server/src/dataplane/catalogue/swarm.ts`
- `packages/mcp-server/src/dataplane/catalogue/threads.ts`
- `packages/mcp-server/src/dataplane/catalogue/ultrathink.ts`
