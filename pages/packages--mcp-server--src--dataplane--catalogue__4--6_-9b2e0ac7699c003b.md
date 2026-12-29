<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (4/6)","sourcesHash":"c1c2aea8c48c5af6badadde94b59e2cb5aa776298b854be19bcc5af7743926b0","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/dataplane/catalogue/operations.ts","packages/mcp-server/src/dataplane/catalogue/planes.ts","packages/mcp-server/src/dataplane/catalogue/planning.ts","packages/mcp-server/src/dataplane/catalogue/realm.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (4/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines catalogue data for the operations, planes, planning, and realm surfaces, as exported types and feature-specification constants with no executable logic in the supplied sources.

## Interface

No caller, function, or runtime entry point appears in the supplied sources; each file only exports types and one constant, type-checked with `satisfies readonly FeatureSpec<​...>[]`.

- `packages/mcp-server/src/dataplane/catalogue/operations.ts` exports `OPERATIONS_FEATURES` (16 entries, `CF-OPERATIONS-01`–`16`), `OperationsTypes`, and interfaces including `DeployAttempt`, `GateReceiptRecord`, `RollbackAssessment`, `BakeWatch`, `DeployFreeze`, `OperationalAlert`, `ScheduledJobContract`, `UnitReconciliation`, `BackupGeneration`, `RestoreProof`, `RecoveryObjective`, `DiskReclaimOrder`, and `HtilSweepRun`.
- `packages/mcp-server/src/dataplane/catalogue/planes.ts` exports `PLANES_FEATURES` (17 entries, `CF-PLANES-01`–`17`), `PlanesTypes`, and interfaces including `PlaneSuspension`, `ReconcileDiscrepancy`, `LeaseTransitionRepair`, `CoverageSweep`, `MemoryDriftRepair`, `TableRetentionDeclaration`, `LedgerRestoreRehearsal`, `ReadCopyFreshness`, `ChainVerification`, `BackendVersionObservation`, `EmbedPlaneWindow`, `CacheEvictionSample`, and `SignerFundingRunway`.
- `packages/mcp-server/src/dataplane/catalogue/planning.ts` exports `PLANNING_FEATURES` (17 entries, `CF-PLANNING-01`–`17`), `PlanningTypes`, and interfaces for checkpoints, write holds, remote checkouts, position entries, merges, change sets, seals, programme baselines, templates, blockers, verdicts, receipt policies, divergence cases, gate questions, and graph-document revisions.
- `packages/mcp-server/src/dataplane/catalogue/realm.ts` exports `REALM_FEATURES` (12 entries, `CF-REALM-01`–`12`), `RealmTypes`, branded types such as `SessionId`, `ActorId`, `IsoTime`, and `Sha256`, and state-union types and records for held writes, exec control, policy epochs, egress tickets, secret leases, services, path intents, audit repairs, effect undo, budget raises, fork races, and artefacts.

## Contracts

All record properties shown are `readonly`, including nested `readonly` arrays. Several fields are closed string unions in the types, for example `DeployAttempt.failedStage`, `GateCheckResult.status`, `SchemaStepRef.kind`, `AlertDelivery.target`, `BackupCoverageEntry.method`, and `ReclaimStep.category` in `packages/mcp-server/src/dataplane/catalogue/operations.ts`, and the discriminated `status` unions in `packages/mcp-server/src/dataplane/catalogue/realm.ts`.

Each feature entry contains `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`. In the supplied entries `idempotencyKey` is the string `"[redacted]"` and `status` is `"catalogued"`. These `states`, `transitions`, `authz`, `degradation`, and `acceptance` values are data strings; no code in these files executes transitions, writes stores, emits events, checks authorisation, or validates acceptance cases.

## Connections

All four files import only `FeatureSpec` as a type from `./spec.ts`; its definition was not supplied, so nothing is stated about it beyond that use. No database, event, network, or filesystem client is imported.

Declared `dependsOn` values are: in `packages/mcp-server/src/dataplane/catalogue/operations.ts`, `CF-OPERATIONS-03` lists `CF-SUBSTRATE-09` and `CF-OPERATIONS-01`, several entries list `CF-OPERATIONS-01`, and backup-related entries list `CF-OPERATIONS-12` and `CF-OPERATIONS-13`; in `packages/mcp-server/src/dataplane/catalogue/planes.ts`, `CF-PLANES-04`, `05`, `06`, and `08` list `CF-PLANES-03`; in `packages/mcp-server/src/dataplane/catalogue/planning.ts`, `CF-PLANNING-09` lists `CF-PLANNING-08` and `CF-PLANNING-11` lists `CF-PLANNING-10`; all supplied `packages/mcp-server/src/dataplane/catalogue/realm.ts` entries list an empty `dependsOn`. `store` and `derived` fields contain strings naming schemes such as `postgres:`, `timescale:`, `greptime:`, `dragonfly:`, `spacetimedb:`, and `databend:`.

## Review notes

Check that each `*Types` map stays in sync with the interfaces or type aliases defined and with each entry's `types` strings, that `states` cover every endpoint named in `transitions`, and that `id` and `surface` match the file's convention. Treat changes to `problem`, `authz`, `degradation`, `acceptance`, `store`, or `events` as changes to declared text only unless implementation elsewhere is also shown. In `packages/mcp-server/src/dataplane/catalogue/realm.ts`, `SecretLeaseId` and one `RealmTypes` entry appear as `[redacted]` in the supplied source, so their exact definitions cannot be verified from what was given.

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
