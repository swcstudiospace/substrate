<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (4/6)","sourcesHash":"aa60a670775db6bf4c257754459c5255f32cd88c55938a4c1e177f1ab787dbd9","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/catalogue/operations.ts","packages/mcp-server/src/dataplane/catalogue/planes.ts","packages/mcp-server/src/dataplane/catalogue/planning.ts","packages/mcp-server/src/dataplane/catalogue/realm.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (4/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase declares the operations, planes, planning, and realm feature catalogues for the Continuum data plane as typed, readonly specification data.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/operations.ts` exports 23 record interfaces, the `OperationsTypes` map, and `OPERATIONS_FEATURES` with entries `CF-OPERATIONS-01` to `CF-OPERATIONS-16`.
- `packages/mcp-server/src/dataplane/catalogue/planes.ts` exports 26 record interfaces, the `PlanesTypes` map, and `PLANES_FEATURES` with entries `CF-PLANES-01` to `CF-PLANES-17`.
- `packages/mcp-server/src/dataplane/catalogue/planning.ts` exports 34 record interfaces, the `PlanningTypes` map, and `PLANNING_FEATURES` with entries `CF-PLANNING-01` to `CF-PLANNING-17`.
- `packages/mcp-server/src/dataplane/catalogue/realm.ts` exports branded string types such as `SessionId`, `ActorId`, and `Sha256`, record interfaces paired with discriminated state unions, the `RealmTypes` map, and `REALM_FEATURES` with entries `CF-REALM-01` to `CF-REALM-12`.
- No callers of these exports appear in the given source.

## Contracts

- Each feature array is declared `as const satisfies readonly FeatureSpec<​…Types>[]`, so entries are readonly at the type level and must match the corresponding type map shape.
- Every feature entry carries `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status` fields; the given entries use `status: "built"`.
- Record fields are `readonly`; several fields are closed string unions, for example `DeployAttempt.failedStage`, `GateCheckResult.status`, and `BackupCoverageEntry.method` in `packages/mcp-server/src/dataplane/catalogue/operations.ts`, and `ReconcileDiscrepancy.comparison` in `packages/mcp-server/src/dataplane/catalogue/planes.ts`.
- `packages/mcp-server/src/dataplane/catalogue/realm.ts` models lifecycle state differently: as discriminated unions keyed by `status`, where some variants carry extra fields such as `reviewer`, `by`, or `why`.
- The given files contain type declarations and constant data only; `transitions`, `authz`, `degradation`, and `acceptance` are string data inside entries, not executable logic in these files.

## Connections

- All four files import the type `FeatureSpec` from `./spec.ts`.
- Entries name backing stores as strings, predominantly `postgres:…`, with some `timescale:…`, and list `derived` targets such as `dragonfly:…`, `greptime:…`, `databend:…`, and `spacetimedb:…`.
- Cross-references appear only as `dependsOn` id strings, for example `CF-OPERATIONS-03` depends on `CF-SUBSTRATE-09` and `CF-OPERATIONS-01`, `CF-PLANES-04` on `CF-PLANES-03`, `CF-PLANNING-09` on `CF-PLANNING-08`, and `CF-OPERATIONS-15` on `CF-OPERATIONS-12` and `CF-OPERATIONS-13`. Several referenced ids are not defined in the given source.

## Review notes

- Check that each entry's `types` array matches keys in its file's type map, and that new interfaces are added to both.
- Check that every transition endpoint names a value present in that entry's `states` array, and that `surface` matches the file's surface string.
- Check `dependsOn` ids resolve to intended entries, especially ids defined outside the given files.
- Check `store`, `derived`, and `events` strings for naming consistency when adding entries, since they are plain strings in these files.
- In `packages/mcp-server/src/dataplane/catalogue/realm.ts`, preserve the discriminated-union shape and branded id types rather than copying the flat-interface style of the other files.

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
