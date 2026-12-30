<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (6/6)","sourcesHash":"354ba97d5af6af07ad4ee2b3c0a81e16f1a5994ed946b71b20848df7588947dd","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/dataplane/catalogue/substrate.ts","packages/mcp-server/src/dataplane/catalogue/swarm.ts","packages/mcp-server/src/dataplane/catalogue/threads.ts","packages/mcp-server/src/dataplane/catalogue/ultrathink.ts","packages/mcp-server/src/dataplane/catalogue/waves.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (6/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the declarative catalogue of data-plane features, their types, lifecycles, stores, and delivery ordering.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/substrate.ts` exports `AuthoritativeStore`, twelve record interfaces including `DatasetAuthority`, `PromotionEvidence`, `ToolQuarantine`, and `ResponseCompleteness`, the `SubstrateTypes` map, and `SUBSTRATE_FEATURES` (`CF-SUBSTRATE-01` to `CF-SUBSTRATE-12`).
- `packages/mcp-server/src/dataplane/catalogue/swarm.ts` exports swarm record and union types such as `SwarmTaskSnapshot`, `SwarmSupervisorNode`, `SwarmBudget`, and `SwarmAdmissionTicket`, the `SwarmTypes` map, and `SWARRM_FEATURES`-equivalent `SWARM_FEATURES` (`CF-SWARM-01` to `CF-SWARM-22`).
- `packages/mcp-server/src/dataplane/catalogue/threads.ts` exports interfaces including `ThreadBinding`, `ThreadOutboxEntry`, `DurableWatch`, `HuddleTimer`, `WakeChain`, and `RoomEscalation`, the `ThreadsTypes` map, and `THREADS_FEATURES` (`CF-THREADS-01` to `CF-THREADS-24`).
- `packages/mcp-server/src/dataplane/catalogue/ultrathink.ts` exports branded ID and hash types, command and state unions, interfaces such as `PlanAmendment`, `WaveGate`, `Assumption`, and `FollowUp`, the `UltrathinkTypes` map, and `ULTRATHINK_FEATURES` (`CF-ULTRATHINK-01` to `CF-ULTRATHINK-18`).
- `packages/mcp-server/src/dataplane/catalogue/waves.ts` exports `WaveFeature`, `CatalogueCycleError`, and `planWaves(features)`.
- No caller of the feature arrays is shown in the supplied sources, apart from their `satisfies readonly FeatureSpec<​...>` checks. Within `waves.ts`, `planWaves` is the only function shown consuming catalogue-shaped input.

## Contracts

- Each feature entry is a constant object containing `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`. The supplied catalogue files define types and data only; no runtime implementation of those lifecycles appears in them.
- Exported record fields are `readonly`, and several collections are `readonly` arrays. `ultrathink.ts` additionally distinguishes identifiers through branded string types and models lifecycle values as discriminated unions.
- `planWaves` in `waves.ts` rejects a dependency ID absent from the input with an `Error`. It converts a layered-graph cycle into `CatalogueCycleError`, whose message joins the cycle IDs with ` -> `.
- `planWaves` returns IDs grouped into waves. A feature becomes ready only after every entry in its `dependsOn` has been placed, and each emitted wave contains only ready features sharing the lexicographically smallest ready priority.

## Connections

- All four catalogue data files import `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, whose contents were not supplied.
- `threads.ts` also imports types from `../../delta-rooms.ts`, `../../huddle.ts`, `../../room-record.ts`, `../../room-wake.ts`, and `../../room-watch.ts`; several exported interfaces extend or reference those types.
- `waves.ts` imports `planWaves` as `layerGraph` from `../../loop-wave-plan.ts`.
- Feature `dependsOn` arrays reference other feature IDs in the same surface and, in places, IDs outside the supplied files, including `CF-STEERING-*` and `CF-LEDGER-14`. `store` and `derived` fields name external stores as strings; no store access code is shown.

## Review notes

- When adding a type, update the corresponding `*Types` map and the feature entry’s `types` list together; check that state names in interfaces match the entry’s `states` and `transitions`.
- Keep feature IDs unique, `dependsOn` entries resolvable for `planWaves`, and the dependency graph acyclic. Changes to priority or dependencies can reorder waves.
- For `threads.ts`, verify that changes to imported Delta, huddle, wake, watch, and delivery types still compile through the extending interfaces.
- For `waves.ts`, check unknown-dependency errors, cycle reporting, same-priority grouping, and that no feature is emitted before its dependencies.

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
