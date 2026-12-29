<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/51)","sourcesHash":"e594c48b25ff337fb2bb5debbd65c20e2c437000fd7b9c9a76d3f98aa34287c6","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (24/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres coordination index store and the standalone runner that archives, verifies, and restores that index.

## Interface

- `packages/mcp-server/src/index-run.ts` is a top-level executable with no exports. It parses `process.argv` via `parseIndexArgs` into `archive`, `verify-archive`, or `restore` commands, writes results to stdout/stderr, and terminates with `process.exit`.
- `packages/mcp-server/src/index-store.ts` exports `IndexStore`, which implements `MemoryStore`. Its constructor takes a connection string and `IndexStoreOptions` (pool overrides, `PlaneGate`, `MemoryExpirySettings`, `tune`, `sql` test seam, `migrationOptIns`, `contextMatrixWrite`, `leaseOutbox`).
- Pool exports in `packages/mcp-server/src/index-store.ts`: `INDEX_APPLICATION_NAME`, `INDEX_MAX_LIFETIME_S`, `INDEX_PING_TIMEOUT_MS`, `INDEX_MIGRATE_LOCK_TIMEOUT_MS`, `INDEX_MIGRATE_STATEMENT_TIMEOUT_MS`, `INDEX_MIGRATE_DDL_LOCK_TIMEOUT_MS`, `IndexPoolSettings`, `DEFAULT_INDEX_POOL_SETTINGS`, `indexPoolSettingsFromEnv`, `IndexSqlOptions`, and `indexSqlOptions`.
- Other exports shown: `MemoryExpiredSample`, `MemoryExpirySettings`, `IndexCapacity`, `GraphBindResult`, `PLANNING_HASH_TABLE_REPAIR`, and `ReconcileNodeHold`.
- `IndexStore` methods shown include `migrate`, graph access (`registerGraph`, `getGraph`, `getGraphForBrief`, `openGraphs`, `recentGraphs`), lease operations (`claimNode`, `heartbeatNode`, `reviewNode`, `releaseNode`, `revokeNode`, `reapExpiredLeases`, `expireLease`), correlation binding (`bindCorrelation`, `graphForCorrelation`, `correlationsForGraph`, `correlationForGraph`), recall/bandit/decay access, memory-write claiming (`claimWrite`, `finishWrite`), and factories returning sub-stores over the same pool (for example `crossRepoStore`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, `steeringAudit`, `docIndexStore`, `reflectStore`).

## Contracts

- `packages/mcp-server/src/index-run.ts` exit codes: usage errors and refusals exit 2, store/filesystem failures and restore mismatches exit 1, success exits 0. A pending or refused archive note is reported on stderr, leaves a retry marker, and does not change the archive exit code.
- `verify-archive` runs before `loadConfig` and any store construction, exiting 0 or 2 from the verify report alone. `restore` checks `refusedScratchUrl` before connecting, exits 2 on refusal, 1 on `RestoreMismatch` or generic failure, and always closes its scratch pool. `archive` requires an output directory and `postgresUrl`, runs `assertArchiveDir` before writing, retries pending notes first, then archives and records one note.
- Error text in the runner passes through `reasonOf`, which applies `redact`, strips any supplied URL strings, and truncates to 300 characters.
- `indexPoolSettingsFromEnv` clamps or falls back without throwing: pool max 1–50, connect timeout 200–60000 ms, statement timeout 0–600000 ms, idle timeout 0–86400 s. `indexSqlOptions` sends `application_name`, `statement_timeout`, and `idle_in_transaction_session_timeout` as connection startup parameters when the statement timeout is positive.
- `IndexStore.migrate` reserves one connection, takes a session advisory lock, skips versions already in `schema_migrations`, runs transactional steps in a transaction and non-transactional steps statement-by-statement (dropping invalid indexes first where specified), and discards the reserved connection if unlocking fails. A `tune: "apply"` failure after migration is written to stderr and does not abort migration.
- Lease writes are compare-and-swap operations: claims fence on `lease_epoch`, renewals/heartbeats/reviews fence on `lease_id` plus server-clock expiry (`now()` in SQL), and `claimNode` retries up to `CLAIM_ATTEMPTS` (3) times. `UnknownNode` errors are excluded from store-failure classification for the plane gate; database failures propagate.
- `registerGraph` upserts graph/node/step fields with `coalesce`, but a supplied `edges` array replaces the stored set inside one transaction after locking the graph row, filters out kinds not in `EDGE_KINDS`, and returns dropped edges as `removed`.
- `claimWrite` runs in one transaction, mints a fresh `holder` per claim, and only hands over an existing key for refused, stale in-flight (same-request or recoverable legacy), or aged derived cases; `finishWrite` only updates rows matching both key and holder. `recordRecallFeedback` returns `unknown-recall` for unissued ids, `stored` for new rows, and `repeated` for existing pairs.

## Connections

- `packages/mcp-server/src/index-run.ts` depends on `loadConfig`, `envFlag`, `GreptimeClient`, the `index-archive.ts` functions and error classes, `IndexStore`, `releaseShaOf`, `redact`, `Substrate`, and `EventInput`.
- `packages/mcp-server/src/index-store.ts` depends on Bun's `SQL`, `randomUUID` from `node:crypto`, `callPlane`/`PlaneGate` from `@​substrate/observability`, lease decisions from `lease.ts`, sweep and archive-spec helpers, migration steps from `index-migrations.ts`, row mappers from `index-row-mappers.ts`, memory-write types and constants, the fabric outbox, and numerous Postgres sub-store drivers it constructs.

## Review notes

- Check that any new runner branch preserves the exit-code split (2 for usage/refusal, 1 for operational failure) and that error output still passes through `reasonOf` with every URL the run received.
- Check that archive-path gates still run before any file or marker is written, and that note-recording failures still leave the run successful with the marker retained.
- Check lease changes keep both fences: the `lease_epoch`/`lease_id` predicate and the SQL `now()` expiry predicate, plus the re-read on a lost race. A state write added beside `releaseNode` would bypass the guarded update.
- Check pool-setting changes against `boundedInt` ranges and the startup-parameter composition in `indexSqlOptions`; a post-connect `SET` would not bound the first statement.
- Check migration changes for opt-in defaults (all off in `MIGRATION_OPT_INS_OFF`), ledgering in `schema_migrations`, and the non-transactional path for concurrent index operations.
- Check `claimWrite` hand-over conditions together: `sameAsk`, `reservationIsOurs`, and staleness are jointly load-bearing for the inherited `entry_id`.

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
