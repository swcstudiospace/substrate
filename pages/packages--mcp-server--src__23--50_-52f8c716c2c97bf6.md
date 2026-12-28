<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/50)","sourcesHash":"2e12b2534ba2f9aaf039e24aed7b04410ffbfa616d2089b351e1978039c8da4a","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (23/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres coordination index for graphs, leases, and memory, plus a command-line runner that archives, verifies, and restores that index.

## Interface

- `packages/mcp-server/src/index-run.ts` exports nothing; it is a top-level Bun script that parses `process.argv` into `archive`, `verify-archive`, or `restore` via `parseIndexArgs` and terminates with `process.exit`.
- `packages/mcp-server/src/index-store.ts` (part 1 of 2 only) exports `IndexStore` implementing `MemoryStore`, pool constants and helpers `indexPoolSettingsFromEnv`, `indexSqlOptions`, `DEFAULT_INDEX_POOL_SETTINGS`, types `IndexPoolSettings`, `IndexSqlOptions`, `IndexStoreOptions`, `IndexCapacity`, `MemoryExpirySettings`, `GraphBindResult`, `ReconcileNodeHold`, and `PLANNING_HASH_TABLE_REPAIR`.
- Within the shown code, `index-run.ts` constructs `IndexStore`, `GreptimeClient`, and `Substrate`, and calls `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, `retryPendingIndexNotes`, and `recordIndexArchiveNote`.
- Shown `IndexStore` methods cover migrations (`migrate`), graph reads and registration, lease claim/heartbeat/review/release/reap/expire, correlation bindings, recall feedback and bandit/decay state, memory-write claiming, and factory methods returning sub-stores such as `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, and `crossRepoStore`.

## Contracts

- `index-run.ts` exits `2` for usage errors, `ArchiveRefused`, `RestoreRefused`, a failing `verify-archive` report, and a pre-connection scratch-URL refusal; `1` for other archive/restore failures and `RestoreMismatch`; otherwise `0`. Pending archive notes are written to stderr and collected in `unrecorded` without changing the exit code.
- `verify-archive` runs before `loadConfig` and any store construction. `restore` checks `refusedScratchUrl` before constructing its `IndexStore`. `reasonOf` redacts errors, removes supplied URL strings, and truncates to 300 characters.
- `indexPoolSettingsFromEnv` clamps integers to stated ranges and falls back to defaults on unparseable input. `indexSqlOptions` always sets `application_name` and, when positive, sends `statement_timeout` and `idle_in_transaction_session_timeout` as startup parameters.
- `migrate` holds a session advisory lock on a reserved connection, skips versions already in `schema_migrations`, runs transactional steps in a transaction and non-transactional steps statement by statement, and discards the reserved connection if unlocking fails.
- Lease changes guard updates on `lease_id` or `lease_epoch` plus server-side `now()` expiry checks; a matched-nothing update re-reads and re-decides. `registerGraph` replaces edges only when `edges` is supplied, inside a transaction that locks the parent graph row, and drops edge kinds not in `EDGE_KINDS`. `claimWrite` performs its hand-over decision inside a transaction under a row lock and mints a new `holder` per claim.

## Connections

- `index-run.ts` depends on `config.ts`, `env-flag.ts`, `greptime.ts`, `index-archive.ts`, `index-store.ts`, `ledger-archive.ts`, `redact.ts`, `service.ts`, and `types.ts`.
- `index-store.ts` depends on Bun `SQL`, `node:crypto`, `@​substrate/observability`, migration/lease/sweep/row-mapper modules, archive-spec and memory modules, the fabric outbox, and numerous Postgres-backed sub-store drivers.

## Review notes

- Check that any new exit path keeps the `0`/`1`/`2` mapping and that note-retry failures still do not fail a completed archive.
- Check that error output still passes through `reasonOf` with every caller-supplied URL, including the scratch URL.
- Check pool, timeout, and migration-lock constants together; a change to statement or lock timeouts affects `migrate`, boot, and long-running archive work differently.
- Check that lease and memory-write changes preserve epoch, lease-id, and holder fencing, the server-clock expiry predicates, and same-transaction outbox enqueueing when a `leaseOutbox` is present.
- Only part 1 of `index-store.ts` was shown; verify later methods and the end of `finishWrite` against the full file before judging them.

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
