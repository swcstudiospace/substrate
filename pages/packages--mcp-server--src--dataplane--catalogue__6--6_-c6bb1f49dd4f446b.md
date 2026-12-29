<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (6/6)","sourcesHash":"f706baf528b02da585b849167fdf17f42a002de360ce5c5eb3cc2d38aa8a0ddc","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/catalogue/substrate.ts","packages/mcp-server/src/dataplane/catalogue/swarm.ts","packages/mcp-server/src/dataplane/catalogue/threads.ts","packages/mcp-server/src/dataplane/catalogue/ultrathink.ts","packages/mcp-server/src/dataplane/catalogue/waves.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (6/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a catalogue of typed feature specifications for the substrate, swarm, threads, and ultrathink surfaces, plus a function that orders features into delivery waves.

## Interface

`packages/mcp-server/src/dataplane/catalogue/substrate.ts` exports `AuthoritativeStore`, twelve record interfaces including `DatasetAuthority`, `PromotionEvidence`, `ToolQuarantine`, and `ResponseCompleteness`, the aggregate `SubstrateTypes`, and `SUBSTRATE_FEATURES` (`CF-SUBSTRATE-01` to `CF-SUBSTRATE-12`).

`packages/mcp-server/src/dataplane/catalogue/swarm.ts` exports swarm record types such as `SwarmTaskSnapshot`, `SwarmSupervisorNode`, `SwarmBid`, `SwarmBudget`, and `SwarmAdmissionTicket`, the aggregate `SwarmTypes`, and `SWARM_FEATURES` (`CF-SWARM-01` to `CF-SWARM-22`).

`packages/mcp-server/src/dataplane/catalogue/threads.ts` exports interfaces including `ThreadBinding`, `ThreadOutboxEntry`, `DurableWatch`, `HuddleTimer`, `ThreadDigest`, and `RoomEscalation`, several extending imported Delta, huddle, delivery, wake, or watch types. It also exports `ThreadsTypes` and `THREADS_FEATURES` (`CF-THREADS-01` to `CF-THREADS-24`).

`packages/mcp-server/src/dataplane/catalogue/ultrathink.ts` exports branded string types such as `PlanSessionId`, `ActorId`, and `Sha256`, discriminated command and state unions, records including `PlanAmendment`, `WaveGate`, `Assumption`, and `FollowUp`, the aggregate `UltrathinkTypes`, and `ULTRATHINK_FEATURES` (`CF-ULTRATHINK-01` to `CF-ULTRATHINK-18`).

`packages/mcp-server/src/dataplane/catalogue/waves.ts` exports `WaveFeature`, `CatalogueCycleError`, and `planWaves(features)`, which returns `string[][]`. No call sites for these exports are shown in the supplied sources.

## Contracts

The four catalogue files shown contain type declarations and feature data arrays, with each array declared `as const satisfies readonly FeatureSpec<​...>`. Their `states`, `transitions`, `store`, `derived`, `events`, `authz`, `degradation`, and `acceptance` entries are literal specification data in these files, not state machines executed by these files.

Most exported record fields are `readonly`. Several types constrain values through unions, including `AuthoritativeStore`, `MigrationStep["stage"]`, `SwarmWaitReason`, `SwarmRestartStrategy`, `ThreadBinding["state"]`, and the ultrathink state and command discriminated unions.

In `packages/mcp-server/src/dataplane/catalogue/waves.ts`, `planWaves` rejects a `dependsOn` entry that is not among the supplied feature ids by throwing a generic `Error`. It converts an unsuccessful result from the imported layering function into `CatalogueCycleError`, whose `cycle` property is the supplied readonly string array and whose message joins that array with ` -> `.

`planWaves` sorts the pending features by `id`, repeatedly selects features whose dependencies are already placed, and puts only the lexicographically lowest ready priority (`P0` before `P1` before `P2`) into each wave. Features placed in a wave are removed from pending before the next iteration.

## Connections

All four catalogue files import `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`. `packages/mcp-server/src/dataplane/catalogue/threads.ts` additionally imports types from `../../delta-rooms.ts`, `../../huddle.ts`, `../../room-record.ts`, `../../room-wake.ts`, and `../../room-watch.ts`.

`packages/mcp-server/src/dataplane/catalogue/waves.ts` imports `planWaves` as `layerGraph` from `../../loop-wave-plan.ts` and uses it for cycle detection or layering input before applying its own priority-wave selection.

Feature entries also declare cross-feature dependencies through `dependsOn` id strings, including dependencies within the same surface and, in `packages/mcp-server/src/dataplane/catalogue/threads.ts`, ids outside the threads list such as `CF-STEERING-14`, `CF-LEDGER-14`, and `CF-STEERING-18`.

## Review notes

When adding or renaming a type, check that it is also added to the corresponding aggregate `*Types` interface and that any feature `types` array names match exported types. When changing a feature `id`, `priority`, or `dependsOn`, check every other feature entry that references that id.

When passing features to `planWaves` from `packages/mcp-server/src/dataplane/catalogue/waves.ts`, check that the supplied set is closed under `dependsOn`; a cross-surface dependency will throw if its target feature is not included. Check duplicate feature ids separately, because the shown code builds a `Set` of ids but does not explicitly reject duplicates.

When changing `planWaves`, preserve the dependency-before-dependent ordering, the id ordering inside the initial pending list, the one-priority-per-wave rule, the generic error for a missing dependency, and `CatalogueCycleError` for a cycle reported by `layerGraph`.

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
- `packages/mcp-server/src/dataplane/catalogue/waves.ts`
