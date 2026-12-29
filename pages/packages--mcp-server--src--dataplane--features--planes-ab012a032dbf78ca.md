<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/planes","sourcesHash":"82e7d672d400a66354754e3af82d97c2e1addee9acf1aea240443a8652ea91ba","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/planes/audit.ts","packages/mcp-server/src/dataplane/features/planes/chain.ts","packages/mcp-server/src/dataplane/features/planes/consolidation.ts","packages/mcp-server/src/dataplane/features/planes/fixtures.testkit.ts","packages/mcp-server/src/dataplane/features/planes/index.ts","packages/mcp-server/src/dataplane/features/planes/lease-view.ts","packages/mcp-server/src/dataplane/features/planes/meters.ts","packages/mcp-server/src/dataplane/features/planes/port.ts","packages/mcp-server/src/dataplane/features/planes/probes.ts","packages/mcp-server/src/dataplane/features/planes/reconcile.ts","packages/mcp-server/src/dataplane/features/planes/repair.ts","packages/mcp-server/src/dataplane/features/planes/restore.ts","packages/mcp-server/src/dataplane/features/planes/retention.ts","packages/mcp-server/src/dataplane/features/planes/shared.ts","packages/mcp-server/src/dataplane/features/planes/suspension.ts"]} -->
# packages/mcp-server/src/dataplane/features/planes

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the Continuum data plane's planes features, CF-PLANES-01 to CF-PLANES-17, as stateful feature records with sweeps, actions, queries, and supporting ledger/index reconciliation helpers.

## Interface

`packages/mcp-server/src/dataplane/features/planes/index.ts` exports `planesModules(suspensions)`, `PLANES_MODULES`, `readCopyRoutable`, `recordReconcileRun`, `PLANE_SUSPENSIONS`, `PlaneSuspensions`, and the `PlanesPort` and `ScratchStore` types. `planesModules()` returns, in order, modules from `consolidation.ts`, `suspension.ts`, `reconcile.ts`, `repair.ts`, `retention.ts`, `probes.ts`, `meters.ts`, and `restore.ts`, including chain, drift-repair, lease-repair, attestation, coverage, delivery/table retention, version-pin, mental-model, embed, eviction, funding, freshness, and restore modules.

`packages/mcp-server/src/dataplane/features/planes/audit.ts` exports `auditedEntries` and `auditedRows`; `reconcile.ts` coverage and `repair.ts` attestation call them. `packages/mcp-server/src/dataplane/features/planes/lease-view.ts` exports `holdOf`, `ledgerHold`, `rowHold`, and `differs`, used by coverage and lease repair. `packages/mcp-server/src/dataplane/features/planes/port.ts` exports `planesPort(deps)`, plus port-related types. `packages/mcp-server/src/dataplane/features/planes/shared.ts` exports record helpers including `stored`, `eachIsolated`, `newest`, `newestFirst`, `appendServer`, `sha`, `keyPart`, `sharedRead`, and `operatorRead`. `packages/mcp-server/src/dataplane/features/planes/fixtures.testkit.ts` exports test actors, time constants, `world`, `fakeSql`, `ledgerEvent`, `record`, `read`, and `actions`.

## Contracts

`auditedEntries` in `audit.ts` scans note, warning, and `planes.attestation.recorded` ledger filters over expanded time windows, accepts only events whose `writerOf(event)` is `null` or `"server"` with `payload.outcome === "accepted"` and a string `entry_id`, and throws `TruncatedRead` when any filter reads `max` events. `auditedRows` returns an empty map for no rows, uses an unbounded read for one row, and recursively halves the row span after `TruncatedRead`.

Feature modules in `chain.ts`, `consolidation.ts`, `meters.ts`, `probes.ts`, `reconcile.ts`, `repair.ts`, `restore.ts`, `retention.ts`, and `suspension.ts` enforce creation and action roles, source-state restrictions, Zod input bounds, and guards that re-read current ledger, index, SQL, or port state before transitions. Examples visible in the source include lease repair requiring ledger/index disagreement and epoch stability, attestation requiring matching recorded and computed hashes, delivery retention refusing cutoffs inside the port-provided horizon, restore accepting only schema names matching `^ledger_rehearsal_[a-z0-9_]{1,40}$`, and suspension applying only to planes classified as `derived`.

`shared.ts` treats keys beginning with `~` as sample records: `sharedRead` allows every actor to read non-sample records and only operators to read samples, while `operatorRead` allows only operators. `stored` throws on a non-ok outcome. `eachIsolated` continues after item failures and rethrows the first failure after the iteration.

Several port-dependent paths return or skip work when `planesPort(deps)` lacks a capability, while others throw, including delivery-retention counting without an outbox backend and restore scratch access without SQL or a configured scratch store.

## Connections

The module depends on `../../engine/types.ts` for feature construction, records, actions, ledger walking, and server context; on `../../catalogue/planes.ts` for catalogue data types; and on `zod` for input schemas. `port.ts` reads an optional `planesPort()` method from the substrate object obtained through `FeatureDeps`. Individual files also use `../../../service.ts`, `../../../config.ts`, `../../../types.ts`, `../../../drills.ts`, `../../../memory-write.ts`, `../../../event.ts`, `../../../ledger-archive.ts`, `@​substrate/ledger`, Bun SQL types, and Node `crypto`, `fs`, and `path` APIs. Direct SQL appears in `chain.ts`, `reconcile.ts`, `restore.ts`, and `retention.ts`.

## Review notes

Check changes to state names, `from` states, roles, guards, and sweep intervals together, because sweeps in `chain.ts`, `consolidation.ts`, `meters.ts`, `probes.ts`, `reconcile.ts`, `repair.ts`, `restore.ts`, `retention.ts`, and `suspension.ts` assume specific reachable states. Check key construction and prefix conventions in `shared.ts`, `reconcile.ts`, `meters.ts`, `probes.ts`, `restore.ts`, and `retention.ts`, since queries, newest-record lookups, pagination, and sample visibility depend on them. Check time-window, retry, staleness, page-size, and truncation constants against their guards and recursive or batched callers. Check any new `PlanesPort` capability for both present and absent behaviour, and check ledger-event filters for writer, outcome, action, and payload-field requirements.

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
- `packages/mcp-server/src/dataplane/features/planes/suspension.ts`
