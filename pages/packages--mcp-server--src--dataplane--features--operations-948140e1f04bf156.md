<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/operations","sourcesHash":"6a636bcdfe600ce2211180eb1e1f602a384d5c488507e9bcd324c13d64af98c5","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/operations/alerts.ts","packages/mcp-server/src/dataplane/features/operations/backup.ts","packages/mcp-server/src/dataplane/features/operations/bake.ts","packages/mcp-server/src/dataplane/features/operations/deploy.ts","packages/mcp-server/src/dataplane/features/operations/disk.ts","packages/mcp-server/src/dataplane/features/operations/host.ts","packages/mcp-server/src/dataplane/features/operations/index.ts","packages/mcp-server/src/dataplane/features/operations/shared.ts","packages/mcp-server/src/dataplane/features/operations/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/operations

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the CF-OPERATIONS-01 to 16 feature records — deploy, gate, rollback, bake, freeze, maintenance, alert, incident, job, unit, HTIL, backup, restore, coverage, recovery, and disk — as state machines over the substrate ledger.

## Interface

`packages/mcp-server/src/dataplane/features/operations/index.ts` exports `OperationsPorts`, `operationsModules(ports?)`, and prebuilt `OPERATIONS_MODULES`; it composes `deployModules`, `bakeModules`, `alertModules`, `hostModules`, `backupModules`, and `diskModules` in that order. `packages/mcp-server/src/dataplane/features/operations/shared.ts` exports validators `Name`, `Commit`, `Sha256`, `Iso`, `Reason`, `Empty`, feature ids `F`, report names `REPORT`, report schemas, `hostJob`, `trusted`, `reports`, `latestReport`, `latestTransitions`, `iso`, `secondsSince`, and `warn`. `packages/mcp-server/src/dataplane/features/operations/alerts.ts` exports `MAX_WINDOW_SECONDS`, `ESCALATE_AFTER_SECONDS`, `DeliveryPorts`, `maintenanceHolds`, `maintenanceHold`, `AlertData`, `IncidentData`, and `alertModules`; no caller of `maintenanceHolds` appears in the given files. `packages/mcp-server/src/dataplane/features/operations/deploy.ts` exports `GATE_VALID_SECONDS`, `runningRelease`, `publishedAttempts`, `GateData`, `RollbackData`, `rollbackBlockers`, and `deployModules`; `publishedAttempts` is called from `packages/mcp-server/src/dataplane/features/operations/bake.ts`. `packages/mcp-server/src/dataplane/features/operations/bake.ts` exports `BAKE_SECONDS`, `BAKE_MIN_SAMPLES`, `HostRestarts`, `localRestarts`, `Sample`, `BakeData`, `BudgetReading`, `FreezeData`, and `bakeModules`. `packages/mcp-server/src/dataplane/features/operations/backup.ts` exports `GenerationData`, `ProofData`, `CoverageData`, and `backupModules`. `packages/mcp-server/src/dataplane/features/operations/host.ts` exports `JobData`, `unitVerdict`, `HTIL_INTERVAL_SECONDS`, `HTIL_SWEEP_LOCK`, `HtilRunData`, and `hostModules`. `packages/mcp-server/src/dataplane/features/operations/disk.ts` exports `APPROVAL_SECONDS`, `ReclaimResult`, `OrderData`, and `diskModules`. `packages/mcp-server/src/dataplane/features/operations/testkit.ts` exports test actors, `START`, `commit`, `digest`, and `setup`.

## Contracts

Record keys join fields with `|`; `Name` forbids `|` and most punctuation. Creates and actions enforce `from`/`to` states, roles (`operator`, `server`, `surface`, `owner`, `peer`), and guards returning an error string or `null`. `hostJob` accepts server actors or the `substrate` surface. Ledger reads in `reports` skip events whose writer is not `server` or `substrate` and skip payloads failing their schema. Maintenance windows must last 1–86400 seconds and end in the future; window `close` clamps `endsAt` to now and records held transitions. Alert creation requires the named event to be the objective's latest non-recovered transition and no current maintenance hold; escalation uses `nextEscalationAt`, a per-record lock, webhook timeout 5000 ms, retries after 1000 and 4000 ms, and an inbox delivery only when no delivery has outcome `sent`. Incident counting prefers alert failures over unit-run failures when any alert failure exists, caps `alertEventIds` at 50, requires one success for `recovering` and more than one since the last failure for `resolve`. Deploy `publish` requires `releaseCommit()` to equal the attempt commit; `revert` requires it to equal `previousCommit`. Gate `verdict` counts only authoritative receipts (operator or `hostJob` creator). Backup `verify` requires a listing at or after record creation with matching digest; `retire` requires absence plus a later listing naming the blob in `pruned`. Restore `restore` writes `-1` for manifest tables absent from the input, then self-acts `fail` or `prove` by row-count comparison. Disk orders allow one open order per host under a lock, expire approval after 86400 seconds, and require execution to report exactly the approved targets.

## Connections

All features depend on `../../engine/types.ts` (`feature`, `creation`, `action`, `query`, `walkRecords`, `ServerContext`) and types from `../../catalogue/operations.ts`. `shared.ts` reads the ledger via `walkLedger` and emits warnings via `context.deps.substrate.emit`. `bake.ts` calls `context.deps.substrate.health()`, optionally `sloBudgets()` on the substrate, `Bun.spawn(["systemctl", ...])` in `localRestarts`, and `hostname` from `node:os`. `backup.ts` imports `ARCHIVE_TABLES` and queries `context.deps.sql` for the catalogue sweep. `host.ts` uses `htilEventInput` and `context.deps.substrate.index?.htilBus`. `alerts.ts` posts through injected `DeliveryPorts.fetch`/`sleep`, defaulted in `index.ts` to global `fetch` and `Bun.sleep`.

## Review notes

Check key formats and `keyPrefix` filters together; a changed separator breaks lookups across files. Check in-memory state: the maintenance `cached` map is replaced only after a full sweep read, bake `sampled`, freeze `healthy`, and HTIL `failures` maps live only in the module closure, while persisted record data is written only on transitions via `kept`-style data functions. Check sweep ordering in `index.ts` and within each sweep, since later acts depend on earlier ones. Check time comparisons for inclusive versus exclusive bounds (`<​`, `<​=`, `>=`) at window, bake, approval, and sustain boundaries. Check that new ledger consumers keep the `trusted` writer filter and schema parsing, and that role or `hostJob` guards are present on every new create and action.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/hooks/operations.ts`
- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/observe.ts`

## Files

- `packages/mcp-server/src/dataplane/features/operations/alerts.ts`
- `packages/mcp-server/src/dataplane/features/operations/backup.ts`
- `packages/mcp-server/src/dataplane/features/operations/bake.ts`
- `packages/mcp-server/src/dataplane/features/operations/deploy.ts`
- `packages/mcp-server/src/dataplane/features/operations/disk.ts`
- `packages/mcp-server/src/dataplane/features/operations/host.ts`
- `packages/mcp-server/src/dataplane/features/operations/index.ts`
- `packages/mcp-server/src/dataplane/features/operations/shared.ts`
- `packages/mcp-server/src/dataplane/features/operations/testkit.ts`
