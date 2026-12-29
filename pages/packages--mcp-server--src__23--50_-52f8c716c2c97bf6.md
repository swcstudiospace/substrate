<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/50)","sourcesHash":"e594c48b25ff337fb2bb5debbd65c20e2c437000fd7b9c9a76d3f98aa34287c6","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (23/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres coordination index and durable live-session store for `packages/mcp-server/src`, plus a command-line runner for archiving, verifying, and restoring that index.

## Interface

- `packages/mcp-server/src/index-run.ts` exports nothing; it is run directly with `archive`, `verify-archive`, or `restore` arguments. It calls `parseIndexArgs`, `verifyIndexArchive`, `archiveIndex`, `restoreIndexArchive`, `retryPendingIndexNotes`, and `recordIndexArchiveNote` from `packages/mcp-server/src/index-archive.ts`, and constructs `IndexStore` for the `archive` and `restore` paths.
- `packages/mcp-server/src/index-store.ts` exports `IndexStore`, `INDEX_APPLICATION_NAME`, `INDEX_MAX_LIFETIME_S`, `INDEX_PING_TIMEOUT_MS`, migration timeout constants, `IndexPoolSettings`, `DEFAULT_INDEX_POOL_SETTINGS`, `indexPoolSettingsFromEnv`, `IndexSqlOptions`, `indexSqlOptions`, `MemoryExpiredSample`, `MemoryExpirySettings`, `IndexStoreOptions`, `IndexCapacity`, `GraphBindResult`, `PLANNING_HASH_TABLE_REPAIR`, and `ReconcileNodeHold`. Only the first part of this file was provided.
- `IndexStore` methods shown include `migrate`, `registerGraph`, `getGraph`, `getGraphForBrief`, `openGraphs`, `readNode`, `claimNode`, `heartbeatNode`, `reviewNode`, `releaseNode`, `revokeNode`, `reapExpiredLeases`, `expireLease`, `bindCorrelation`, `claimWrite`, and `finishWrite`, plus factory methods such as `crossRepoStore`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, `steeringAudit`, `corpusStore`, and `docIndexStore` that construct adapters over the same pool.

## Contracts

- `index-run.ts` maps usage and refusal errors to exit code 2, store/filesystem/restore-mismatch failures to 1, and success to 0; a pending archive note is reported on stderr without failing an otherwise completed `archive`.
- `verify-archive` runs before `loadConfig()` is called and exits 2 when `report.ok` is false. `restore` checks `refusedScratchUrl` against `config.postgresUrl` before constructing its target store, maps `RestoreMismatch` to 1 and `RestoreRefused` to 2, and always attempts `target.close({ timeout: 1 })`.
- Error output in `index-run.ts` passes through `redact`, strips any supplied URL strings, and truncates to 300 characters.
- `indexPoolSettingsFromEnv` accepts only digit strings, checks `Number.isSafeInteger`, clamps to documented ranges, and falls back to defaults without throwing. `indexSqlOptions` forces `application_name` to `INDEX_APPLICATION_NAME` and sets both `statement_timeout` and `idle_in_transaction_session_timeout` from `statementTimeoutMs` when positive.
- `migrate` reserves one connection, takes a session advisory lock keyed by `indexMigrateLockKey()`, runs transactional steps with rollback on error, runs non-transactional steps statement-by-statement after `dropInvalidIndex` when configured, and discards the reserved connection if unlocking fails. A failed `tuneGraphNodes` call writes to stderr and does not rethrow.
- Lease writes fence on `lease_id` and/or `lease_epoch` and re-check expiry with Postgres `now()` in the UPDATE predicate. `claimNode` retries up to `CLAIM_ATTEMPTS` (3) times. `claimWrite` runs in a transaction, inserts `on conflict do nothing`, re-reads with `for update`, and only finishes or releases rows matching the minted `holder`.

## Connections

- `packages/mcp-server/src/index-run.ts` depends on `./config.ts`, `./env-flag.ts`, `./greptime.ts`, `./index-archive.ts`, `./index-store.ts`, `./ledger-archive.ts`, `./redact.ts`, `./service.ts`, and `./types.ts`.
- `packages/mcp-server/src/index-store.ts` depends on Bun's `SQL`, `node:crypto`, `@​substrate/observability`, `./index-sweep.ts`, `./index-archive-spec.ts`, `./index-migrations.ts`, `./index-row-mappers.ts`, `./lease.ts`, `./memory-write.ts`, `./memory-banks.ts`, `./memory-policy.ts`, `./fabric-outbox.ts`, and multiple local store adapters for contracts, HTIL, actions, conformance, train, corpus, steering, docs, and receipts.

## Review notes

- Check that any new exit path in `index-run.ts` preserves the 0/1/2 split and that pending-note retries still do not fail a completed archive.
- Check pool changes against `boundedInt` clamping and the startup-parameter behaviour in `indexSqlOptions`; a post-connect `SET` would change when timeouts take effect.
- Check lease changes keep both the decision call (`decideClaim`/`decideHeartbeat`/`decideRelease`) and the matching SQL predicate on epoch, lease id, and server-side expiry; weakening only one side breaks the compare-and-swap.
- Check migration changes for advisory-lock release, the non-transactional statement split, and opt-in defaults (`MIGRATION_OPT_INS_OFF`), and check edge replacement in `registerGraph` keeps the `for update` lock on the parent `graph_index` row inside the same transaction as the delete/insert.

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
