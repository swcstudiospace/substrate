<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/48)","sourcesHash":"b956094c91b3943b25e2e2376e48a40f8fe3a38a20885b9ccde4b42f7f4e94b0","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (22/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the Postgres-backed coordination index store and the command-line runner that archives, verifies, and restores snapshots of that index.

## Interface

`packages/mcp-server/src/index-run.ts` exports nothing; it is an executable that parses `process.argv` via `parseIndexArgs`, dispatches on `archive`, `verify-archive`, or `restore`, writes results to stdout/stderr, and terminates with `process.exit`. Within the shown source it constructs `IndexStore` (pool `max: 2`, statement timeout 60s for archive, 120s for restore), calls `retryPendingIndexNotes`, `archiveIndex`, `recordIndexArchiveNote`, `verifyIndexArchive`, `restoreIndexArchive`, and passes `Substrate.emit` as the note callback.

`packages/mcp-server/src/index-store.ts` (part 1 of 2 only; the file ends mid-`heartbeatNode` in the given source) exports `IndexStore`, the constants `INDEX_APPLICATION_NAME`, `INDEX_MAX_LIFETIME_S`, `INDEX_PING_TIMEOUT_MS`, `INDEX_MIGRATE_LOCK_TIMEOUT_MS`, `INDEX_MIGRATE_STATEMENT_TIMEOUT_MS`, `INDEX_MIGRATE_DDL_LOCK_TIMEOUT_MS`, `DEFAULT_INDEX_POOL_SETTINGS`, `FIRST_REVERSIBLE_VERSION`, the functions `indexPoolSettingsFromEnv`, `indexSqlOptions`, `applicableMigrationSteps`, `migrationStatements`, the data `MIGRATION_STEPS` (versions 1–71) and `PLANNING_HASH_TABLE_REPAIR`, and types including `IndexPoolSettings`, `IndexSqlOptions`, `IndexStoreOptions`, `IndexCapacity`, `MigrationStep`, `MigrationOptIn(s)`, `GraphBindResult`, `LinearNodeMatch`, `ReconcileNodeHold`. Shown `IndexStore` methods cover `migrate`, graph reads/writes (`registerGraph`, `getGraph`, `getGraphForBrief`, `openGraphs`, `recentGraphs`, `readNode`, `claimNode`), recall/bandit/decay writes and reads, and factory methods returning adapters (`crossRepoStore`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, `steeringAudit`, `corpusStore`, `memoryReceiptStore`, `worktreeRegistry`, `sessionRegistry`, `planningHashStore`, `docIndexStore`, `reflectStore`, `liveSessions`).

## Contracts

In `packages/mcp-server/src/index-run.ts`, a `parseIndexArgs` failure prints the message plus usage and exits 2. `verify-archive` exits 0 or 2 from `report.ok` and runs before `loadConfig`. `restore` exits 2 when no scratch URL is available or `refusedScratchUrl` returns non-null, before any connection is created; `RestoreMismatch` exits 1, `RestoreRefused` exits 2, other errors exit 1. Archive exits 2 when `outDir` or `config.postgresUrl` is missing, 2 on `ArchiveRefused`, 1 on other failures. A note that is not stored, a marker error, and still-pending retried notes are reported on stderr but do not change the exit code. `reasonOf` redacts, strips any supplied URL, and truncates to 300 characters. Both store connections are closed with `close({ timeout: 1 })` with errors swallowed.

In `packages/mcp-server/src/index-store.ts`, `boundedInt` never throws: unparseable values fall back, parsed values clamp. `indexSqlOptions` forces `applicationName` to `INDEX_APPLICATION_NAME`, sets `maxLifetime: INDEX_MAX_LIFETIME_S`, and only emits `statement_timeout`/`idle_in_transaction_session_timeout` when the timeout is positive. `migrate` holds a session advisory lock on a reserved connection, skips versions already in `schema_migrations`, runs non-transactional steps statement-by-statement (via `migrationStatements`, which keeps `$tag$…$tag$` and quoted literals whole), drops a `recoverInvalidIndex` index only when `pg_index.indisvalid` is false, and on unlock failure closes the reserved connection instead of releasing it. `applicableMigrationSteps` excludes steps whose `optIn` is off, and they are not ledgered. `registerGraph` upserts with `coalesce`, replaces `graph_edges` only when `edges` is supplied (filtering to `EDGE_KINDS`, inside a transaction that locks the `graph_index` row), returns dropped edges as `removed`, and throws if the graph is absent after registering. `claimNode` retries the compare-and-swap up to `CLAIM_ATTEMPTS` (3), guarded on `lease_epoch` and server-clock expiry; `leaseWrite` enqueues outbox announcements in the same transaction as the lease update when an outbox is injected, and enqueues nothing for unmatched rows.

## Connections

`packages/mcp-server/src/index-run.ts` depends on `./config.ts`, `./greptime.ts`, `./index-archive.ts`, `./index-store.ts`, `./ledger-archive.ts`, `./redact.ts`, `./service.ts`, and `./types.ts`. `packages/mcp-server/src/index-store.ts` depends on Bun's `SQL`, `node:crypto`, `@​substrate/observability`, and many sibling modules including `./index-sweep.ts`, `./index-archive-spec.ts`, `./memory-banks.ts`, `./memory-policy.ts`, `./memory-write.ts`, `./lease.ts`, `./fabric-outbox.ts`, `./redact.ts`, and the loop/planning/corpus/docs store modules; migration steps 54–71 create the tables its factory methods read and write.

## Review notes

Check exit-code mapping and stderr/stdout routing for any new error type in `packages/mcp-server/src/index-run.ts`, and that pending-note paths still leave the exit code unchanged. When editing `MIGRATION_STEPS`, check version ordering, `optIn` filtering, `down`/`phase` fields from version 33 onward, and that ledgered versions are skipped, so edited SQL for an applied version has no effect on existing databases. Check `migrationStatements` against any new dollar-quoted or semicolon-bearing DDL. For lease changes, verify the epoch guard, server-clock expiry predicate, and retry bound move together across `claimNode` and the fenced paths. For factory methods, confirm the method only constructs the adapter and runs no statement, and that the backing table's migration step exists.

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
