<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (4/6)","sourcesHash":"380d0d0aad3da11c06da47d2216777b0691b5c305e90cbc3dfbce96db974d23a","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/dataplane/catalogue/operations.ts","packages/mcp-server/src/dataplane/catalogue/planes.ts","packages/mcp-server/src/dataplane/catalogue/planning.ts","packages/mcp-server/src/dataplane/catalogue/realm.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (4/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines typed catalogue specifications for operations, planes, planning and realm features in the Continuum data plane.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/operations.ts` exports 23 record interfaces, the `OperationsTypes` map and `OPERATIONS_FEATURES` with entries `CF-OPERATIONS-01` to `CF-OPERATIONS-16`.
- `packages/mcp-server/src/dataplane/catalogue/planes.ts` exports 26 record interfaces, the `PlanesTypes` map and `PLANES_FEATURES` with entries `CF-PLANES-01` to `CF-PLANES-17`.
- `packages/mcp-server/src/dataplane/catalogue/planning.ts` exports 34 record interfaces, the `PlanningTypes` map and `PLANNING_FEATURES` with entries `CF-PLANNING-01` to `CF-PLANNING-17`.
- `packages/mcp-server/src/dataplane/catalogue/realm.ts` exports branded ID and time types, state unions and record interfaces for 12 feature groups, the `RealmTypes` map and `REALM_FEATURES` with entries `CF-REALM-01` to `CF-REALM-12`.
- No call sites are shown in the given source. Each feature array ends with `as const satisfies readonly FeatureSpec<​...Types>`, which checks the array against the corresponding type map imported from `spec.ts`.

## Contracts

- Record fields are `readonly` throughout, and categorical fields use string-literal unions, for example `DeployAttempt.failedStage`, `GateCheckResult.status` and `BackupCoverageEntry.method`.
- Nullable fields mark absent values explicitly, for example `DeployAttempt.finishedAt`, `GateReceiptRecord.unavailable` and `ReadCopyFreshness.lagSeconds`.
- In `packages/mcp-server/src/dataplane/catalogue/realm.ts`, IDs use the local `Brand<​T, B>` helper, and state types are discriminated unions on `status` whose variants carry different payloads, for example `HeldWriteState` and `ExecControlState`.
- Each feature entry declares `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority` and `status` as data.
- The given source contains no functions, so no runtime validation, transition execution or failure handling is shown. `transitions`, `authz`, `degradation` and `acceptance` are string content in the entries, not code paths in these files.

## Connections

- The only code import shown in all four files is `import type { FeatureSpec } from "./spec.ts"` in each file.
- Feature `dependsOn` values reference other catalogue IDs. Within these files they include cross-references such as `CF-OPERATIONS-03` depending on `CF-OPERATIONS-01`, several planes entries depending on `CF-PLANES-03`, and `CF-PLANNING-09` depending on `CF-PLANNING-08`.
- `CF-OPERATIONS-03` also declares a dependency on `CF-SUBSTRATE-09`, which is not defined in the given source.
- Entries name stores and derived sources as strings, including `postgres:`, `timescale:`, `greptime:`, `dragonfly:`, `spacetimedb:` and `databend:` prefixes. No store client code is shown.

## Review notes

- When adding or renaming a record type, check that the interface, the corresponding entry in the `...Types` map and every feature `types` array stay in sync.
- When editing `states` or `transitions`, check that every state named in a transition appears in the entry's `states` list and that `types` still matches the declared state owner.
- Treat changes to `store`, `derived`, `events`, `authz`, `degradation` and `acceptance` as specification changes only; the given files do not execute them.
- Check `idempotencyKey` values, which appear as `[redacted]` in the given source, and the partially redacted `SecretLeaseId` and `SecretLeaseState` definitions in `packages/mcp-server/src/dataplane/catalogue/realm.ts`, against the unredacted file before relying on them.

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

- `packages/mcp-server/src/dataplane/catalogue/operations.ts`
- `packages/mcp-server/src/dataplane/catalogue/planes.ts`
- `packages/mcp-server/src/dataplane/catalogue/planning.ts`
- `packages/mcp-server/src/dataplane/catalogue/realm.ts`
