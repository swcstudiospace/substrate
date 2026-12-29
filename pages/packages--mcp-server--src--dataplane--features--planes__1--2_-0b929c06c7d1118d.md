<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/planes (1/2)","sourcesHash":"b05ceb6c57f0d62a559c07cda1c1b337465ed994dc11be2dfe93381acdea5017","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/dataplane/features/planes/audit.ts","packages/mcp-server/src/dataplane/features/planes/chain.ts","packages/mcp-server/src/dataplane/features/planes/consolidation.ts","packages/mcp-server/src/dataplane/features/planes/fixtures.testkit.ts","packages/mcp-server/src/dataplane/features/planes/index.ts","packages/mcp-server/src/dataplane/features/planes/lease-view.ts","packages/mcp-server/src/dataplane/features/planes/meters.ts","packages/mcp-server/src/dataplane/features/planes/port.ts","packages/mcp-server/src/dataplane/features/planes/probes.ts","packages/mcp-server/src/dataplane/features/planes/reconcile.ts","packages/mcp-server/src/dataplane/features/planes/repair.ts","packages/mcp-server/src/dataplane/features/planes/restore.ts","packages/mcp-server/src/dataplane/features/planes/retention.ts","packages/mcp-server/src/dataplane/features/planes/shared.ts"]} -->
# packages/mcp-server/src/dataplane/features/planes (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the planes features as state-machine records that watch, verify, and repair ledger, index, and backend state.

## Interface

- `packages/mcp-server/src/dataplane/features/planes/index.ts` exports `planesModules()`, `PLANES_MODULES`, `readCopyRoutable`, `recordReconcileRun`, `PLANE_SUSPENSIONS`, and types `PlanesPort` and `ScratchStore`.
- Feature modules exported for the engine: `consolidationModule` in `packages/mcp-server/src/dataplane/features/planes/consolidation.ts`, `chainModule` in `packages/mcp-server/src/dataplane/features/planes/chain.ts`, `discrepancyModule` and `coverageModule` in `packages/mcp-server/src/dataplane/features/planes/reconcile.ts`, `leaseRepairModule`, `attestationModule`, and `driftRepairModule` in `packages/mcp-server/src/dataplane/features/planes/repair.ts`, `embedModule`, `evictionModule`, `fundingModule`, and `freshnessModule` in `packages/mcp-server/src/dataplane/features/planes/meters.ts`, `versionPinModule` and `mentalModelModule` in `packages/mcp-server/src/dataplane/features/planes/probes.ts`, `restoreModule` in `packages/mcp-server/src/dataplane/features/planes/restore.ts`, and `deliveryRetentionModule` and `tableRetentionModule` in `packages/mcp-server/src/dataplane/features/planes/retention.ts`.
- Direct helpers: `auditedEntries` and `auditedRows` in `packages/mcp-server/src/dataplane/features/planes/audit.ts`; `holdOf`, `ledgerHold`, `rowHold`, and `differs` in `packages/mcp-server/src/dataplane/features/planes/lease-view.ts`; `recordDrillRuns` and `recordReconcileRun` in `packages/mcp-server/src/dataplane/features/planes/reconcile.ts`; `planesPort` in `packages/mcp-server/src/dataplane/features/planes/port.ts`; and helpers in `packages/mcp-server/src/dataplane/features/planes/shared.ts`.
- Test support in `packages/mcp-server/src/dataplane/features/planes/fixtures.testkit.ts` exports `world`, `fakeSql`, `ledgerEvent`, `record`, `read`, `actions`, and actor/time constants.

## Contracts

- `auditedEntries` in `packages/mcp-server/src/dataplane/features/planes/audit.ts` counts only events whose writer is `null` or `"server"` and whose `outcome` is `"accepted"`; it throws `TruncatedRead` when a filtered walk reaches `max`. `auditedRows` returns an empty map for no rows, retries truncated spans by halving, and uses an unbounded read for a single row.
- `ledgerHold` in `packages/mcp-server/src/dataplane/features/planes/lease-view.ts` returns the first lease transition found by `walkLedger`, or `undefined` if none; client-written events are ignored by `holdOf`.
- State changes are gated by role, source state, and guards that re-read external state: for example, discrepancy `resolve` in `packages/mcp-server/src/dataplane/features/planes/reconcile.ts` requires a later complete run from the same source that no longer finds the key, waivers are limited to 90 days, and coverage resolution is skipped for memory rows older than a windowed run's `windowStart`.
- Repairs require fresh agreement checks: lease repair in `packages/mcp-server/src/dataplane/features/planes/repair.ts` checks epoch, holder, and ledger/index agreement before append and verify; attestation checks content hash via `hashMatches`; drift repair re-inspects through the port and withdraws forgotten or superseded entries.
- Failures are recorded as states rather than success: chain verification maps errors to `unprovable` in `packages/mcp-server/src/dataplane/features/planes/chain.ts`, restore failures move to `failed` and attempt schema drop in `packages/mcp-server/src/dataplane/features/planes/restore.ts`, and `readCopyRoutable` in `packages/mcp-server/src/dataplane/features/planes/meters.ts` returns `false` on exception, non-`fresh` state, missing measurement, or stale measurement.

## Connections

- All features depend on `FeatureDeps`, `FeatureModule`, `walkLedger`, `walkRecords`, and related engine types from `packages/mcp-server/src/dataplane/features/planes/shared.ts` imports via `../../engine/types.ts`.
- Optional backend capabilities are reached through `PlanesPort` in `packages/mcp-server/src/dataplane/features/planes/port.ts`; when a capability is `undefined`, several sweeps return without acting, including consolidation, drift, outbox, read-copy, and reconcile paths.
- Persistence and external reads use `deps.ledger`, `deps.sql`, `deps.substrate`, `deps.config`, and `deps.now()` across `packages/mcp-server/src/dataplane/features/planes/chain.ts`, `packages/mcp-server/src/dataplane/features/planes/reconcile.ts`, `packages/mcp-server/src/dataplane/features/planes/restore.ts`, and `packages/mcp-server/src/dataplane/features/planes/retention.ts`.
- Catalogue types are imported from `../../catalogue/planes.ts`; service types come from `../../../service.ts`.

## Review notes

- Check any changed action for correct `from` states, role, guard, `data` update, lock key, and emitted event name.
- Check sample records under the `~` prefix in `packages/mcp-server/src/dataplane/features/planes/shared.ts`: `sharedRead` hides them from non-operators, while `operatorRead` hides all records from non-operators.
- Check uses of `stored`, which throws on a non-ok outcome, and `eachIsolated`, which continues other items and rethrows the first failure.
- Check time-window and pagination constants when touching sweeps, especially chain budget and rotation limits, coverage paging, restore paging, and retention batch limits.
- Check key construction and length bounds, including hashed key parts, graph-id limits, bank keys, and scratch-schema validation.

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
