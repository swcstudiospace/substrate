<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/48)","sourcesHash":"342e33746ac1ceee681df745c2c5bb9b954fd57a6ad341e0fe8aa14513263b39","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (22/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the Postgres coordination index store and the standalone runner for archiving, verifying, and restoring that index.

## Interface

- `packages/mcp-server/src/index-run.ts` exports nothing; it executes on load. It parses `process.argv` via `parseIndexArgs` into `archive`, `verify-archive`, or `restore`, then branches: `verify-archive` writes a text or JSON report and exits without constructing a store; `restore` constructs an `IndexStore` over the scratch URL; `archive` constructs an `IndexStore` over `config.postgresUrl`, builds a `Substrate` with that store and an optional `GreptimeClient`, and passes `substrate.emit` as the note emitter.
- `packages/mcp-server/src/index-store.ts` (part 1 of 2 only) exports pool constants and helpers (`INDEX_APPLICATION_NAME`, `INDEX_MAX_LIFETIME_S`, `INDEX_PING_TIMEOUT_MS`, `INDEX_MIGRATE_LOCK_TIMEOUT_MS`, `INDEX_MIGRATE_STATEMENT_TIMEOUT_MS`, `INDEX_MIGRATE_DDL_LOCK_TIMEOUT_MS`, `DEFAULT_INDEX_POOL_SETTINGS`, `indexPoolSettingsFromEnv`, `indexSqlOptions`), configuration and result types (`IndexPoolSettings`, `IndexSqlOptions`, `IndexStoreOptions`, `IndexCapacity`, `MemoryExpiredSample`, `MemoryExpirySettings`, `GraphBindResult`, `LinearNodeMatch`, `ReconcileNodeHold`), and migration data and helpers (`MigrationStep`, `MigrationOptIn`, `MigrationOptIns`, `FIRST_REVERSIBLE_VERSION`, `MIGRATION_STEPS`, `PLANNING_HASH_TABLE_REPAIR`, `applicableMigrationSteps`, `migrationStatements`).
- `IndexStore` methods visible here include `migrate`, graph reads and writes (`registerGraph`, `recentGraphs`, `getGraph`, `getGraphForBrief`, `openGraphs`, `readNode`, `claimNode`), recall writes and reads (`recordRecallIssued`, `recordRecallFeedback`, `readBanditArms`, `recordBanditArm`, `readRecallDecayRows`, `refreshRecallDecayState`), receipt and operation lookups (`memoryReceiptsTablePresent`, `recentMemoryReceipts`, `recentCrossRepoKeys`), and factory methods returning sub-stores: `crossRepoStore`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, `steeringAudit`, `corpusStore`, `memoryReceiptStore`, `liveSessions`, `worktreeRegistry`, `sessionRegistry`, `planningHashStore`, `docIndexStore`, `reflectStore`.

## Contracts

- `packages/mcp-server/src/index-run.ts` exit codes from the branches shown: `verify-archive` exits 0 when `report.ok`, else 2; `restore` exits 2 on a scratch refusal or `RestoreRefused`, 1 on `RestoreMismatch` or other errors; `archive` exits 2 on `ArchiveRefused`, 1 on other errors. Argument-parse failures call `exitUsage`, which writes usage to stderr and exits 2. Missing `--out`/`SUBSTRATE_INDEX_ARCHIVE_DIR`, missing scratch URL, and unset `config.postgresUrl` also exit 2. Pending archive notes are collected into `unrecorded`, reported on stderr, and do not change the exit code. `reasonOf` applies `redact`, strips any URL passed in, and truncates to 300 characters.
- In `restore`, `refusedScratchUrl(scratch, config.postgresUrl)` is checked before `IndexStore` is constructed. In `archive`, `assertArchiveDir` runs before `retryPendingIndexNotes` and `archiveIndex`.
- `indexPoolSettingsFromEnv` clamps or falls back via `boundedInt`: unparseable or unsafe values return the fallback rather than throwing. `indexSqlOptions` always forces `application_name` to `INDEX_APPLICATION_NAME` and sets `maxLifetime` to `INDEX_MAX_LIFETIME_S`.
- `migrate` reserves one connection, takes a session advisory lock, skips versions already in `schema_migrations`, and inserts the ledger row inside the same transaction as a transactional step; non-transactional steps run statement-by-statement via `migrationStatements` and ledger afterward. Opt-in steps whose opt-in is off are filtered out by `applicableMigrationSteps` and not ledgered. `dropInvalidIndex` rejects names not matching `/^[a-z_][a-z0-9_]*$/`.
- `plane` wraps operations through `callPlane` when a gate is present; `isStoreFailure` treats `UnknownNode` as a non-failure. `leaseWrite` runs the lease statement alone without an outbox, or inside one transaction with one enqueue per changed row when an outbox is injected. `claimNode` bounds retries by `CLAIM_ATTEMPTS` (3) and re-reads before reporting a refusal.
- `registerGraph` upserts graph, node, and step rows field-by-field with `coalesce`; when `plan.edges` is present it filters to `EDGE_KINDS`, replaces the graph's edge set inside a transaction that locks the parent `graph_index` row first, and returns the dropped edges as `removed`.

## Connections

- `packages/mcp-server/src/index-run.ts` depends on `./config.ts`, `./greptime.ts`, `./index-archive.ts`, `./index-store.ts`, `./ledger-archive.ts`, `./redact.ts`, `./service.ts`, and `./types.ts`.
- `packages/mcp-server/src/index-store.ts` depends on Bun's `SQL`, `node:crypto`, `@​substrate/observability` (`callPlane`), and many sibling modules including `./index-sweep.ts`, `./index-archive-spec.ts`, `./fabric-outbox.ts`, `./lease.ts`, `./memory-write.ts`, `./memory-banks.ts`, `./memory-policy.ts`, `./memory-forget.ts`, `./redact.ts`, `./types.ts`, plus sub-store modules under `./planning/`, `./corpus/`, `./docs-index/`, `./skills/`, and the `loop-*` modules.

## Review notes

- Check exit-code mapping and stderr/stdout routing for every new failure branch in `packages/mcp-server/src/index-run.ts`, especially that pending-note paths still exit 0 and that new error messages pass through `reasonOf` with their URLs stripped.
- Check that any new `MIGRATION_STEPS` entry keeps versions contiguous and unrenumbered, declares `down` and `phase` from version 33 onward, sets `optIn` correctly, and uses `transactional: false` plus `recoverInvalidIndex` only where concurrent index DDL requires it.
- Check pool-setting changes against the `boundedInt` ranges and `indexSqlOptions` startup parameters, and confirm `UnknownNode` remains the only non-failure classification in `isStoreFailure`.
- Check that new factory methods only construct adapters without issuing statements, and that new lease or recall writes enqueue through `leaseOutbox` in the same transaction when one is injected.
- Only part 1 of `packages/mcp-server/src/index-store.ts` was given; methods and contracts beyond the shown `claimNodeUnguarded` opening are not described here.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/index-run.ts`
- `packages/mcp-server/src/index-store.ts`
