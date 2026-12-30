<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (6/6)","sourcesHash":"f7cbced32032ccce547ba70cda21ee23740877b24a6a407ffd46194593f0fb7f","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/catalogue/substrate.ts","packages/mcp-server/src/dataplane/catalogue/swarm.ts","packages/mcp-server/src/dataplane/catalogue/threads.ts","packages/mcp-server/src/dataplane/catalogue/ultrathink.ts","packages/mcp-server/src/dataplane/catalogue/waves.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (6/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines typed catalogue specifications for the substrate, swarm, threads, and ultrathink surfaces, plus a planner that orders catalogue features into delivery waves.

## Interface

`packages/mcp-server/src/dataplane/catalogue/substrate.ts` exports `AuthoritativeStore`, twelve record interfaces including `DatasetAuthority`, `PromotionEvidence`, `ToolQuarantine`, and `ToolCallClaim`, the aggregate `SubstrateTypes`, and `SUBSTRATE_FEATURES` with entries `CF-SUBSTRATE-01` to `CF-SUBSTRATE-12`.

`packages/mcp-server/src/dataplane/catalogue/swarm.ts` exports swarm record types including `SwarmTaskSnapshot`, `SwarmSupervisorNode`, `SwarmHeartbeat`, `SwarmBid`, `SwarmBudget`, and `SwarmRegionLease`, the aggregate `SwarmTypes`, and `SWARM_FEATURES` with entries `CF-SWARM-01` to `CF-SWARM-22`.

`packages/mcp-server/src/dataplane/catalogue/threads.ts` exports types including `ThreadBinding`, `ThreadOutboxEntry`, `HuddleTimer`, `HuddlePosition`, `WakeChain`, and `ArtefactRef`, the aggregate `ThreadsTypes`, and `THREADS_FEATURES` with entries `CF-THREADS-01` to `CF-THREADS-24`. Several interfaces extend imported types, including `RoomThreads`, `RoomDelivery`, `Huddle`, and `WatchedThread`.

`packages/mcp-server/src/dataplane/catalogue/ultrathink.ts` exports branded string types such as `PlanSessionId`, `PlanNodeId`, `ActorId`, `IsoTime`, and `Sha256`, state and command unions, records including `PlanAmendment`, `WaveGate`, `Assumption`, and `PlanContest`, the aggregate `UltrathinkTypes`, and `ULTRATHINK_FEATURES` with entries `CF-ULTRATHINK-01` to `CF-ULTRATHINK-18`.

`packages/mcp-server/src/dataplane/catalogue/waves.ts` exports `WaveFeature`, `CatalogueCycleError`, and `planWaves(features)`, which returns feature ids grouped as `string[][]`. No call sites for the feature constants are shown in the given source; within it, only `planWaves` consumes feature-shaped values.

## Contracts

Each feature array is declared `as const satisfies readonly FeatureSpec<​...Types>[]`, type-checking entries against the imported spec shape and its corresponding aggregate type map. Entries declare fields including `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`; some swarm, threads, and ultrathink entries also declare `when`. These are data declarations in the given source, not runtime enforcement code.

Most exported record fields are `readonly`, and ultrathink identifiers use a local `Brand<​T, B>` intersection. Several threads and ultrathink state fields are string-literal unions or discriminated unions.

`planWaves` in `packages/mcp-server/src/dataplane/catalogue/waves.ts` throws a plain `Error` when a `dependsOn` id is absent from the input, and throws `CatalogueCycleError` carrying the `cycle` array when layering reports a cycle. It repeatedly selects features whose dependencies are already placed, emits only the lexicographically smallest ready priority (`"P0"` before `"P1"` before `"P2"` as strings), and sorts pending features by id.

## Connections

All four catalogue files import `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, whose definition is not shown. `packages/mcp-server/src/dataplane/catalogue/threads.ts` also imports types from `../../delta-rooms.ts`, `../../huddle.ts`, `../../room-record.ts`, `../../room-wake.ts`, and `../../room-watch.ts`. `packages/mcp-server/src/dataplane/catalogue/waves.ts` imports `planWaves` as `layerGraph` from `../../loop-wave-plan.ts`.

Entries also declare cross-feature `dependsOn` ids, including dependencies within the same surface and references such as `CF-STEERING-14`, `CF-STEERING-18`, and `CF-LEDGER-14` from threads entries. Declared `store` and `derived` strings name locations such as postgres, greptime, timescale, sqlite, dragonfly, and s3 buckets or tables.

## Review notes

Check that every name in an entry's `types` list exists in the matching aggregate type map, and that renamed types are updated in both places. Check that `states` and every endpoint named in `transitions` remain consistent when either is edited. When changing `dependsOn`, verify the target id exists, no cycle is introduced, and priority ordering in `planWaves` still produces the intended wave separation. For `packages/mcp-server/src/dataplane/catalogue/waves.ts`, review changes to ready-selection, priority comparison, and id sorting together, since they jointly determine wave membership and order.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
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

## Files

- `packages/mcp-server/src/dataplane/catalogue/substrate.ts`
- `packages/mcp-server/src/dataplane/catalogue/swarm.ts`
- `packages/mcp-server/src/dataplane/catalogue/threads.ts`
- `packages/mcp-server/src/dataplane/catalogue/ultrathink.ts`
- `packages/mcp-server/src/dataplane/catalogue/waves.ts`
