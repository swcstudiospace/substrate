<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/49)","sourcesHash":"810c5f3848274f7a894c0ab599c46fc584203ad44375d69610edcd343699c9af","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (22/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres-backed coordination index store and the command-line runner that archives, verifies, and restores that index.

## Interface

`packages/mcp-server/src/index-run.ts` exports nothing in the source shown; it runs as a script, parses `process.argv.slice(2)` with `parseIndexArgs`, and dispatches `archive`, `verify-archive`, or `restore`. `verify-archive` writes a report or JSON and exits `0` or `2` from `report.ok`. `restore` constructs `IndexStore` for the scratch URL and calls `restoreIndexArchive`. `archive` constructs `IndexStore` for `config.postgresUrl`, calls `retryPendingIndexNotes`, `archiveIndex`, and `recordIndexArchiveNote`, emitting notes through `Substrate.emit`.

`packages/mcp-server/src/index-store.ts` exports `IndexStore`, `MIGRATION_STEPS`, `MigrationStep`, `FIRST_REVERSIBLE_VERSION` (`33`), `MigrationOptIn`, `MigrationOptIns`, `applicableMigrationSteps`, `migrationStatements`, `PLANNING_HASH_TABLE_REPAIR`, pool constants and helpers (`INDEX_APPLICATION_NAME`, `DEFAULT_INDEX_POOL_SETTINGS`, `indexPoolSettingsFromEnv`, `indexSqlOptions`), and option/result types including `IndexStoreOptions`, `IndexCapacity`, `MemoryExpirySettings`, `GraphBindResult`, and `ReconcileNodeHold`. In the shown portion, `IndexStore` provides `migrate`, graph reads/writes (`registerGraph`, `getGraph`, `getGraphForBrief`, `openGraphs`, `recentGraphs`, `readNode`, `claimNode`), recall/bandit/decay methods, and factory methods returning adapters such as `crossRepoStore`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, `steeringAudit`, `corpusStore`, `worktreeRegistry`, and `docIndexStore`.

## Contracts

`packages/mcp-server/src/index-run.ts` uses exit `2` for usage errors, `ArchiveRefused`, and `RestoreRefused`; exit `1` for other archive/restore failures and `RestoreMismatch`; pending archive notes are reported on stderr without changing a successful archive exit code. `restore` checks `refusedScratchUrl(scratch, config.postgresUrl)` before constructing the store. `archive` requires `--out` or configured directory plus `SUBSTRATE_PG_URL`, and calls `assertArchiveDir` before retrying notes or writing a snapshot. `reasonOf` redacts, removes supplied URLs, and truncates messages to 300 characters.

`packages/mcp-server/src/index-store.ts` clamps pool settings via `boundedInt` instead of throwing on invalid environment values. `migrate` holds a session advisory lock on a reserved connection, skips versions already in `schema_migrations`, filters out steps whose `optIn` is off, runs `transactional: false` steps statement-by-statement after optional invalid-index recovery, and rolls back transactional steps on error. `dropInvalidIndex` rejects non-identifier index names. `registerGraph` upserts graph/node/step rows with `coalesce`, replaces edges only when `edges` is supplied, filters to `EDGE_KINDS`, serialises edge replacement on the graph row lock, returns removed edges, and throws if the graph vanishes after registration. Unknown nodes raise `UnknownNode`; `isStoreFailure` excludes that type from plane-gate failures.

## Connections

`packages/mcp-server/src/index-run.ts` depends on `./config.ts`, `./env-flag.ts`, `./greptime.ts`, `./index-archive.ts`, `./index-store.ts`, `./ledger-archive.ts`, `./redact.ts`, `./service.ts`, and `./types.ts`.

`packages/mcp-server/src/index-store.ts` depends on Bun `SQL`, `node:crypto`, `@​substrate/observability`, and internal modules for events, fabric outbox, sweep policy, archive specs, memory banks/policy/write/forget/receipts, leases, steering, corpus, docs index, loop registries/queues, cross-repo, worktree, and session registries.

## Review notes

Check exit-code mapping and stderr/stdout routing in `packages/mcp-server/src/index-run.ts` for every command branch, especially pending-note and marker-error paths that must not fail a completed archive. Check scratch-URL refusal ordering so no connection is opened before refusal. In `packages/mcp-server/src/index-store.ts`, check migration version contiguity, `optIn` filtering, non-transactional statement splitting, advisory-lock unlock/release failure handling, pool-setting bounds, edge-replacement locking, and outbox writes staying in the same transaction as lease or recall-feedback writes.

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
