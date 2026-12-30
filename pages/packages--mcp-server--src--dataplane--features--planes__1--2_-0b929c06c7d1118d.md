<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/planes (1/2)","sourcesHash":"a32eee25cb5569cdf16f243ff5b70489be0ace45ab60f8f24e79c9263f72215e","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/planes/audit.ts","packages/mcp-server/src/dataplane/features/planes/chain.ts","packages/mcp-server/src/dataplane/features/planes/consolidation.ts","packages/mcp-server/src/dataplane/features/planes/fixtures.testkit.ts","packages/mcp-server/src/dataplane/features/planes/index.ts","packages/mcp-server/src/dataplane/features/planes/lease-view.ts","packages/mcp-server/src/dataplane/features/planes/meters.ts","packages/mcp-server/src/dataplane/features/planes/port.ts","packages/mcp-server/src/dataplane/features/planes/probes.ts","packages/mcp-server/src/dataplane/features/planes/reconcile.ts","packages/mcp-server/src/dataplane/features/planes/repair.ts","packages/mcp-server/src/dataplane/features/planes/restore.ts","packages/mcp-server/src/dataplane/features/planes/retention.ts","packages/mcp-server/src/dataplane/features/planes/shared.ts"]} -->
# packages/mcp-server/src/dataplane/features/planes (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the planes features CF-PLANES-01 to CF-PLANES-17 as stateful feature records with server sweeps, operator actions, and queries over the ledger, index, and external backends.

## Interface

`packages/mcp-server/src/dataplane/features/planes/index.ts` exports `planesModules(suspensions)`, `PLANES_MODULES`, `readCopyRoutable`, `recordReconcileRun`, `PLANE_SUSPENSIONS`, and the types `PlanesPort` and `ScratchStore`. The modules are `consolidationModule` in `packages/mcp-server/src/dataplane/features/planes/consolidation.ts`, `chainModule` in `packages/mcp-server/src/dataplane/features/planes/chain.ts`, `embedModule`, `evictionModule`, `fundingModule`, and `freshnessModule` in `packages/mcp-server/src/dataplane/features/planes/meters.ts`, `versionPinModule` and `mentalModelModule` in `packages/mcp-server/src/dataplane/features/planes/probes.ts`, `discrepancyModule` and `coverageModule` in `packages/mcp-server/src/dataplane/features/planes/reconcile.ts`, `leaseRepairModule`, `attestationModule`, and `driftRepairModule` in `packages/mcp-server/src/dataplane/features/planes/repair.ts`, `restoreModule` in `packages/mcp-server/src/dataplane/features/planes/restore.ts`, and `deliveryRetentionModule` and `tableRetentionModule` in `packages/mcp-server/src/dataplane/features/planes/retention.ts`. Internal callers use `auditedEntries` and `auditedRows` from `packages/mcp-server/src/dataplane/features/planes/audit.ts`, `holdOf`, `ledgerHold`, `rowHold`, and `differs` from `packages/mcp-server/src/dataplane/features/planes/lease-view.ts`, `planesPort` from `packages/mcp-server/src/dataplane/features/planes/port.ts`, and helpers from `packages/mcp-server/src/dataplane/features/planes/shared.ts`. `recordDrillRuns` and `recordReconcileRun` in `packages/mcp-server/src/dataplane/features/planes/reconcile.ts` record reconcile and drill results. `packages/mcp-server/src/dataplane/features/planes/fixtures.testkit.ts` exports test actors, `ledgerEvent`, `world`, `fakeSql`, `record`, `read`, and `actions`.

## Contracts

`auditedEntries` in `packages/mcp-server/src/dataplane/features/planes/audit.ts` accepts only events whose writer is `null` or `"server"` and whose `outcome` is `"accepted"`; it throws `TruncatedRead` when a walk reaches `max`. `auditedRows` returns an empty map for no rows, retries a truncated span by halving, and reads a single row with an infinite limit. Actions are constrained by `from` states, `to` states, roles, Zod inputs, and guards that re-read current state; for example lease repair approval rejects the proposer, expiry, or changed holders, discrepancy resolution requires a complete later run missing the key, and waivers are limited to 90 days in `packages/mcp-server/src/dataplane/features/planes/reconcile.ts`. `stored` in `packages/mcp-server/src/dataplane/features/planes/shared.ts` throws on a non-ok outcome, `eachIsolated` runs remaining items and then throws the first failure, and `appendServer` throws when an emit is neither stored nor buffered. Chain verification maps exceptions to `unprovable` in `packages/mcp-server/src/dataplane/features/planes/chain.ts`, and `readCopyRoutable` in `packages/mcp-server/src/dataplane/features/planes/meters.ts` returns `false` on any exception. Sweeps return without acting when required capabilities are absent, such as `deps.sql === null` or an undefined port capability.

## Connections

Features depend on `feature`, `action`, `creation`, `walkLedger`, `walkRecords`, and `FeatureDeps` from the engine types imported in each file, catalogue types, Zod schemas, and `budgetedRotation` and `deadline` from the rotation module used in `packages/mcp-server/src/dataplane/features/planes/chain.ts` and `packages/mcp-server/src/dataplane/features/planes/repair.ts`. `planesPort` in `packages/mcp-server/src/dataplane/features/planes/port.ts` reads `deps.substrate.planesPort?.()` and falls back to `{}`. Modules read through `deps.ledger`, `deps.sql`, `deps.substrate.index`, `deps.substrate.verifyGraph`, `deps.substrate.insightEmbeddingPlanes`, `deps.config`, and `deps.now`. `packages/mcp-server/src/dataplane/features/planes/reconcile.ts` depends on `packages/mcp-server/src/dataplane/features/planes/audit.ts` and `packages/mcp-server/src/dataplane/features/planes/lease-view.ts`; `packages/mcp-server/src/dataplane/features/planes/restore.ts` depends on ledger archive verification, `hashRecord`, and `ScratchStore`.

## Review notes

Check state transitions together with role, guard, `data`, and `effect`, especially server-only moves that write externally after storing state. Check record keys and the `~` sample prefix in `packages/mcp-server/src/dataplane/features/planes/shared.ts`, since `sharedRead` hides samples from non-operators and several features store runs, pages, windows, samples, and measurements as separate records. Check pagination and truncation paths: `WALK_MAX`, halving in `auditedRows`, `MAX_FOUND` forcing incomplete runs, sweep budgets such as `VERIFY_BUDGET_MS`, `CHAINS_PER_RUN`, `ATTESTATIONS_PER_RUN`, and `PAGES_PER_RUN`. Check writer filtering in audit and lease code, timestamp and cursor handling in coverage and restore, horizon checks in `packages/mcp-server/src/dataplane/features/planes/retention.ts`, and schema-name validation in `packages/mcp-server/src/dataplane/features/planes/restore.ts` before any SQL interpolation.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/server/planes-port.ts`

## Files

- `packages/mcp-server/src/dataplane/features/planes/audit.ts`
- `packages/mcp-server/src/dataplane/features/planes/chain.ts`
- `packages/mcp-server/src/dataplane/features/planes/consolidation.ts`
- `packages/mcp-server/src/dataplane/features/planes/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/features/planes/index.ts`
- `packages/mcp-server/src/dataplane/features/planes/lease-view.ts`
- `packages/mcp-server/src/dataplane/features/planes/meters.ts`
- `packages/mcp-server/src/dataplane/features/planes/port.ts`
- `packages/mcp-server/src/dataplane/features/planes/probes.ts`
- `packages/mcp-server/src/dataplane/features/planes/reconcile.ts`
- `packages/mcp-server/src/dataplane/features/planes/repair.ts`
- `packages/mcp-server/src/dataplane/features/planes/restore.ts`
- `packages/mcp-server/src/dataplane/features/planes/retention.ts`
- `packages/mcp-server/src/dataplane/features/planes/shared.ts`
