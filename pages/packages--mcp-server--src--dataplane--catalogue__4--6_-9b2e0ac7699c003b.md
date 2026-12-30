<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (4/6)","sourcesHash":"29a4cf474f797376ca53efe90d121de331ff0cd60983e9d0e8659c94beae77c3","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/catalogue/operations.ts","packages/mcp-server/src/dataplane/catalogue/planes.ts","packages/mcp-server/src/dataplane/catalogue/planning.ts","packages/mcp-server/src/dataplane/catalogue/realm.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (4/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase declares the operations, planes, planning, and realm feature specifications and associated record types for the Continuum data plane catalogue.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/operations.ts` exports 23 record interfaces, including `DeployAttempt`, `GateReceiptRecord`, `RollbackAssessment`, `BakeWatch`, `OperationalAlert`, `BackupGeneration`, `RestoreProof`, and `DiskReclaimOrder`; the aggregate `OperationsTypes`; and `OPERATIONS_FEATURES`, containing 16 entries from `CF-OPERATIONS-01` to `CF-OPERATIONS-16`.
- `packages/mcp-server/src/dataplane/catalogue/planes.ts` exports 26 record interfaces, including `PlaneSuspension`, `ReconcileDiscrepancy`, `CoverageSweep`, `ChainVerification`, `ReadCopyFreshness`, and `SignerFundingRunway`; `PlanesTypes`; and `PLANES_FEATURES`, containing 17 entries from `CF-PLANES-01` to `CF-PLANES-17`.
- `packages/mcp-server/src/dataplane/catalogue/planning.ts` exports 34 record interfaces covering checkpoints, write holds, remote checkouts, merges, programmes, templates, blockers, verdicts, divergence cases, gate questions, and graph-document revisions; `PlanningTypes`; and `PLANNING_FEATURES`, containing 17 entries from `CF-PLANNING-01` to `CF-PLANNING-17`.
- `packages/mcp-server/src/dataplane/catalogue/realm.ts` exports branded primitives `SessionId`, `ActorId`, `IsoTime`, and `Sha256`; entity, identifier, directive, and discriminated-state types for held writes, exec control, policy epochs, egress tickets, secret leases, services, path intents, audit repairs, effect undo, budget raises, fork races, and artefacts; `RealmTypes`; and `REALM_FEATURES`, containing 12 entries from `CF-REALM-01` to `CF-REALM-12`.
- None of the shown sources contains functions, classes, or call sites. Their only shown import is `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, whose contents were not provided.

## Contracts

- Every feature array is declared `as const satisfies readonly FeatureSpec<​...Types>[]`, type-checking each entry against the imported specification shape and exposing the supplied literal values as readonly data.
- Entity fields are `readonly`. Several fields use literal unions, including deploy `failedStage`, gate-check `status`, schema-step `kind`, alert delivery fields, reclaim categories, reconcile comparisons, planning seal decisions, and realm state discriminants.
- Each feature record declares `id`, `surface`, `name`, `types`, `states`, `transitions`, `store`, `derived`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`; some also declare `when`. Within the shown code, states, transitions, authorisation, degradation, and acceptance criteria are data strings, not executable checks or runtime enforcement.
- In `packages/mcp-server/src/dataplane/catalogue/realm.ts`, states are discriminated unions carrying status-specific payloads, such as reviewer, approver, expiry, digest, signal, or failure data. This differs from the string-state lists used alongside the record interfaces in the other three files.

## Connections

- `packages/mcp-server/src/dataplane/catalogue/operations.ts` declares dependencies from `CF-OPERATIONS-03` to `CF-SUBSTRATE-09` and `CF-OPERATIONS-01`; from `CF-OPERATIONS-04` and `CF-OPERATIONS-05` to `CF-OPERATIONS-01`; and backup-related dependencies on `CF-OPERATIONS-12` and `CF-OPERATIONS-13`.
- `packages/mcp-server/src/dataplane/catalogue/planes.ts` declares that `CF-PLANES-04`, `CF-PLANES-05`, `CF-PLANES-06`, and `CF-PLANES-08` depend on `CF-PLANES-03`.
- `packages/mcp-server/src/dataplane/catalogue/planning.ts` declares dependencies from `CF-PLANNING-09` to `CF-PLANNING-08` and from `CF-PLANNING-11` to `CF-PLANNING-10`.
- All entries in `packages/mcp-server/src/dataplane/catalogue/realm.ts` have empty `dependsOn` arrays in the shown source.
- Feature records name stores and derived stores as strings, including PostgreSQL, Timescale, Greptime, Dragonfly, Databend, and SpacetimeDB identifiers. No database or service client code is shown in these four files.

## Review notes

- Check that every string in a feature’s `types` array exactly matches an exported key in the corresponding aggregate types object, and that state lists match every endpoint named by its transition strings.
- Check feature IDs, surface values, phase, priority, and `dependsOn` references for duplication and unresolved identifiers. The `idempotencyKey` values are shown only as `[redacted]`, so their actual uniqueness cannot be verified from the provided source.
- Do not treat `status`, `authz`, `degradation`, or `acceptance` strings as proof of behaviour elsewhere; reviewers need implementation and test evidence outside these catalogue declarations.
- When changing realm types, verify that discriminated-state variants, aggregate `RealmTypes` entries, and the corresponding `states` arrays remain aligned, because consumers may switch on `status` and rely on variant-specific fields.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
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

## Files

- `packages/mcp-server/src/dataplane/catalogue/operations.ts`
- `packages/mcp-server/src/dataplane/catalogue/planes.ts`
- `packages/mcp-server/src/dataplane/catalogue/planning.ts`
- `packages/mcp-server/src/dataplane/catalogue/realm.ts`
