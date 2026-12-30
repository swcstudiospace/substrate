<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/operations","sourcesHash":"a35b6fface8bb5ed62628b4a46cb18f556d0fcc2a0bbf8feb23873358175ced2","sourceSha":"c8e06b5326be623c8bc197ef17949b7925fb6271","sources":["packages/mcp-server/src/dataplane/features/operations/alerts.ts","packages/mcp-server/src/dataplane/features/operations/backup.ts","packages/mcp-server/src/dataplane/features/operations/bake.ts","packages/mcp-server/src/dataplane/features/operations/deploy.ts","packages/mcp-server/src/dataplane/features/operations/disk.ts","packages/mcp-server/src/dataplane/features/operations/host.ts","packages/mcp-server/src/dataplane/features/operations/index.ts","packages/mcp-server/src/dataplane/features/operations/shared.ts","packages/mcp-server/src/dataplane/features/operations/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/operations

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the substrate host's operations records — deploys, gates, rollback, bake, freezes, maintenance, alerts, incidents, jobs, units, HTIL sweeps, backup, restore, coverage, recovery and disk reclaim — as state-machine features for the dataplane.

## Interface

- `packages/mcp-server/src/dataplane/features/operations/index.ts` exports `OperationsPorts`, `operationsModules(ports?)` and `OPERATIONS_MODULES`; `operationsModules` assembles, in order, `deployModules`, `bakeModules`, `alertModules`, `hostModules`, `backupModules` and `diskModules`, defaulting `releaseCommit` to `runningRelease`, `hostRestarts` to `localRestarts`, `fetch` to global `fetch` and `sleep` to `Bun.sleep`. `packages/mcp-server/src/dataplane/features/operations/testkit.ts` `setup()` is the only in-source caller shown, passing stubbed ports into `operationsModules`.
- `packages/mcp-server/src/dataplane/features/operations/deploy.ts` exports `GATE_VALID_SECONDS`, `runningRelease`, `publishedAttempts`, `rollbackBlockers`, `GateData`, `RollbackData` and `deployModules`; `publishedAttempts` is called by `bake.ts` and internally, and `rollbackBlockers` by the rollback feature itself.
- `packages/mcp-server/src/dataplane/features/operations/bake.ts` exports `BAKE_SECONDS`, `BAKE_MIN_SAMPLES`, `HostRestarts`, `localRestarts`, `Sample`, `BakeData`, `BudgetReading`, `FreezeData` and `bakeModules`.
- `packages/mcp-server/src/dataplane/features/operations/alerts.ts` exports `MAX_WINDOW_SECONDS`, `ESCALATE_AFTER_SECONDS`, `DeliveryPorts`, `maintenanceHolds`, `maintenanceHold`, `AlertData`, `IncidentData` and `alertModules`; `maintenanceHold` is called by the alert creation guard, while no caller of `maintenanceHolds` appears in the given source.
- `packages/mcp-server/src/dataplane/features/operations/backup.ts` exports `GenerationData`, `ProofData`, `CoverageData` and `backupModules` (not `const`, unlike the other module arrays); `packages/mcp-server/src/dataplane/features/operations/disk.ts` exports `APPROVAL_SECONDS`, `ReclaimResult`, `OrderData` and `diskModules`; `packages/mcp-server/src/dataplane/features/operations/host.ts` exports `JobData`, `unitVerdict`, `HTIL_INTERVAL_SECONDS`, `HTIL_SWEEP_LOCK`, `HtilRunData` and `hostModules`.
- `packages/mcp-server/src/dataplane/features/operations/shared.ts` exports the `Name`, `Commit`, `Sha256`, `Iso`, `Reason` and `Empty` schemas, the `F` feature-id map (`CF-OPERATIONS-01`–`16`), `REPORT` ledger actions, `UnitRunReport`, `DigestReport`, `HostUnitsReport`, `ListingReport`, `DiskReport`, `hostJob`, `trusted`, `reports`, `latestReport`, `SloTransition`, `latestTransitions`, `iso`, `secondsSince` and `warn`, used across all sibling files.

## Contracts

- Record keys are pipe-joined composites (e.g. `` `${host}|${commit}|${attemptId}` ``); `Name` forbids `|` and restricts characters, `Commit` requires 40 or 64 hex chars, `Sha256` 64 hex chars, and inputs are `z.strictObject` throughout. Roles gate creation and actions (`operator`, `server`, `surface`, `owner`, `peer`), and transitions only fire from their listed `from` states when guards return `null`.
- Guards enforce the substantive invariants: deploy `publish`/`revert` require `releaseCommit()` to match the relevant commit; gate `verdict` counts only authoritative receipts and requires an unexpired pass with no authoritative failure; rollback `safe`/`unsafe` derive solely from `rollbackBlockers` (contract steps plus units missing from the target); bake `pass` requires the watch to have ended, a complete baseline, at least `BAKE_MIN_SAMPLES` complete samples and a non-worse last sample, while `regress` requires a restart increase or the same new condition in two consecutive samples; freeze creation and `reraise` require a sufficient budget reading with `remaining <​= 0`, and `lift` requires the budget positive continuously for `config.sloNotify.sustainS`.
- Maintenance windows are capped at `MAX_WINDOW_SECONDS` and must end in the future; alert creation requires the named event to be the objective's latest non-recovered transition and not held by a window; disk orders require the latest measurement for the host to match `reportEventId` and be below floor, with one open order per host enforced by a per-host lock and a list check.
- Failure behaviour: `reports` silently skips untrusted writers (`server`/`substrate` via `writerOf`) and unparseable payloads; `maintenanceHold` returns `null` on any store read error; webhook delivery returns `[]` when no URL is configured, otherwise records each attempt's `sent`/`failed` outcome and retries after `BACKOFF_MS` (1000, 4000 ms) with a 5 s abort timeout; several `data` functions throw (incident creation if the failure left the ledger, proof/unit/coverage-adjacent reads) rather than fabricating state; gate, coverage and bake sweeps proceed record-by-record, skipping moves whose guards reject.

## Connections

All features depend on `../../engine/types.ts` (`feature`, `creation`, `action`, `query`, `walkRecords`, `ServerContext`) and type-only catalogue types from `../../catalogue/operations.ts`; `shared.ts` reads the ledger via `walkLedger`. Runtime dependencies are `context.deps.now`, `config.sloNotify`/`config.htil`, `substrate.health`/`emit`/`index.htilBus`, optional `substrate.sloBudgets` and `sql` (coverage sweep), plus `ARCHIVE_TABLES` in `backup.ts`, `htilEventInput` in `host.ts`, and `Bun.spawn(["systemctl", ...])` in `localRestarts`.

## Review notes

Check any change to `F` ids, key formats, `REPORT` action strings or `trusted`/`hostJob`, since guards, sweeps, observers and cross-feature calls (deploy publishing creates bakes, executes rollbacks and reactivates freezes; bake and backup share `publishedAttempts`/`newestGeneration` logic) key off them. In-memory state — the maintenance `cached` map, bake `sampled`, freeze `healthy`, incident `historyCache` and HTIL `failures` — is process-local and rebuilt only by sweeps, so changes there alter behaviour across restarts. Verify sweep intervals and ordering in `index.ts`, time comparisons against `deps.now()`, and that new ledger-derived guards use `reports`/`latestTransitions` rather than raw ledger access, so untrusted or malformed events stay excluded.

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
