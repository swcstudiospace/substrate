<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (2/3)","sourcesHash":"a1bbdf9d5029b5dff0c502853ce3db25e1d15b612515ab41119069c6c155731f","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/catalogue/observability.ts","packages/mcp-server/src/dataplane/catalogue/realm.ts","packages/mcp-server/src/dataplane/catalogue/spec.ts","packages/mcp-server/src/dataplane/catalogue/steering.ts","packages/mcp-server/src/dataplane/catalogue/substrate.ts","packages/mcp-server/src/dataplane/catalogue/swarm.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a type-level catalogue of specified Continuum data-plane features, defining their data shapes, lifecycle declarations, and delivery metadata without runtime implementations in the shown files.

## Interface

`packages/mcp-server/src/dataplane/catalogue/spec.ts` exports `FEATURE_SURFACES`, `FeatureSurface`, `FEATURE_PHASES`, `FeaturePhase`, and the generic `FeatureSpec<​Types>` interface used to constrain every surface array. `packages/mcp-server/src/dataplane/catalogue/observability.ts` exports 24 `Obs*` interfaces, the `ObservabilityTypes` map, and `OBSERVABILITY_FEATURES` with 12 entries. `packages/mcp-server/src/dataplane/catalogue/realm.ts` exports branded identifiers such as `SessionId`, `ActorId`, `IsoTime`, and `Sha256`, discriminated state unions and record interfaces for 12 features, the `RealmTypes` map, and `REALM_FEATURES`. `packages/mcp-server/src/dataplane/catalogue/substrate.ts` exports `AuthoritativeStore`, 12 record interfaces, `SubstrateTypes`, and `SUBSTRATE_FEATURES` with 12 entries. `packages/mcp-server/src/dataplane/catalogue/swarm.ts` exports swarm task, supervision, scheduling, budget, merge, replay, and admission types, the `SwarmTypes` map, and `SWARM_FEATURES` with 22 entries. `packages/mcp-server/src/dataplane/catalogue/steering.ts` exports 18 steering interfaces, `SteeringTypes`, and `STEERING_FEATURES` with 18 entries. No functions or runtime callers appear in the shown sources; consumption shown is compile-time use through `satisfies readonly FeatureSpec<​...>[]`.

## Contracts

Each feature entry must satisfy `FeatureSpec<​Types>`: `id` follows the `CF-<​SURFACE>-<​suffix>` template type, `surface` is a key of `FEATURE_SURFACES`, `types` is a non-empty tuple whose members are keys of that surface’s types map, `states` contains at least three strings, `transitions` and `acceptance` each contain at least two strings, `events` contains at least one string, `phase` is a key of `FEATURE_PHASES`, `priority` is `P0`, `P1`, or `P2`, and `status` is one of `catalogued`, `specified`, `built`, or `verified`. Surface arrays are declared `as const satisfies readonly FeatureSpec<​...>[]`, making their literal entries read-only at the type level. All feature entries shown use `status: "catalogued"`. `packages/mcp-server/src/dataplane/catalogue/realm.ts` additionally uses branded string types and discriminated `status` unions, so several state-specific fields exist only on the corresponding variant. Most interfaces in `packages/mcp-server/src/dataplane/catalogue/observability.ts`, `packages/mcp-server/src/dataplane/catalogue/realm.ts`, `packages/mcp-server/src/dataplane/catalogue/substrate.ts`, and `packages/mcp-server/src/dataplane/catalogue/swarm.ts` use `readonly` fields, whereas those in `packages/mcp-server/src/dataplane/catalogue/steering.ts` are mutable. The declared feature counts for the shown surfaces match `FEATURE_SURFACES`: observability 12, realm 12, substrate 12, swarm 22, and steering 18.

## Connections

Every shown surface module imports `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`. `packages/mcp-server/src/dataplane/catalogue/steering.ts` also imports types from `../../planning/steering-sessions-store.ts`, `../../planning/steering.ts`, `../../planning/steering-subscriptions.ts`, `../../loop-steering.ts`, and `../../steering-messaging.ts`, reusing them in `UnifiedDirective`, `InboxProjection`, `DeliveryReceipt`, `PauseGate`, `LivenessView`, `DirectiveRetarget`, and `ConditionalDirective`. Feature entries declare cross-feature relationships as plain `dependsOn` string arrays, declared authoritative and derived stores as strings, and emitted or proposed events as strings; these values are data in the catalogue entries.

## Review notes

Check that any added or renamed data type is added to the surface’s types map and referenced by a feature’s `types` tuple, because `satisfies` only validates names against that map. Manually compare feature `states` strings with corresponding state unions or interface fields, since the compiler does not connect those strings to the exported types. Likewise manually verify `transitions`, `dependsOn` identifiers, `store`, `derived`, `events`, and `idempotencyKey` values, since they are unconstrained strings beyond tuple-length requirements. Update `FEATURE_SURFACES` in `packages/mcp-server/src/dataplane/catalogue/spec.ts` whenever a shown surface gains or loses features, and preserve valid `FeaturePhase`, priority, and status values.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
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
- `packages/mcp-server/src/dataplane/features/core/windows.ts`
- `packages/mcp-server/src/dataplane/features/events/causality.ts`
- `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`
- `packages/mcp-server/src/dataplane/features/events/gap.ts`
- `packages/mcp-server/src/dataplane/features/events/health.ts`

## Files

- `packages/mcp-server/src/dataplane/catalogue/observability.ts`
- `packages/mcp-server/src/dataplane/catalogue/realm.ts`
- `packages/mcp-server/src/dataplane/catalogue/spec.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
- `packages/mcp-server/src/dataplane/catalogue/substrate.ts`
- `packages/mcp-server/src/dataplane/catalogue/swarm.ts`
