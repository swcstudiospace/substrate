<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/50)","sourcesHash":"4c2e507201600574dc9fe565edd2d5269685ac2da47c95db94108c8f8a6471c1","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (23/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the Postgres coordination index store and the command-line runner for archiving, verifying, and restoring that index.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/index-run.ts` exports nothing; it is an executable entry point that parses `process.argv` with `parseIndexArgs` and dispatches `archive`, `verify-archive`, and `restore`, calling `IndexStore`, `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, `retryPendingIndexNotes`, and `recordIndexArchiveNote`.
- `packages/mcp-server/src/index-store.ts` (only part 1 of 2 was provided) exports `IndexStore` implementing `MemoryStore`, plus `indexPoolSettingsFromEnv`, `indexSqlOptions`, `DEFAULT_INDEX_POOL_SETTINGS`, `PLANNING_HASH_TABLE_REPAIR`, pool constants such as `INDEX_APPLICATION_NAME` and `INDEX_MAX_LIFETIME_S`, and types including `IndexPoolSettings`, `IndexSqlOptions`, `IndexStoreOptions`, `IndexCapacity`, `MemoryExpirySettings`, and `GraphBindResult`.
- `IndexStore` exposes factory methods for subsystem stores (`crossRepoStore`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, `steeringAudit`, `corpusStore`, `memoryReceiptStore`, `liveSessions`, `worktreeRegistry`, `sessionRegistry`, `planningHashStore`, `docIndexStore`, `reflectStore`), lifecycle and graph methods (`migrate`, `registerGraph`, `getGraph`, `getGraphForBrief`, `openGraphs`, `setGraphStatus`), lease methods (`claimNode`, `heartbeatNode`, `reviewNode`, `releaseNode`, `reapExpiredLeases`, `expireLease`), correlation methods (`bindCorrelation`, `graphForCorrelation`, `correlationsForGraph`, `correlationForGraph`), memory-write methods (`claimWrite`, `finishWrite`), and recall methods (`recordRecallIssued`, `recordRecallFeedback`, `feedbackForRecalls`, `readBanditArms`, `recordBanditArm`, `readRecallDecayRows`, `refreshRecallDecayState`).

## Contracts (invariants and failure behaviour the code enforces)

- `index-run.ts` exits `2` for usage errors and refusals (`ArchiveRefused`, `RestoreRefused`, invalid scratch target, missing archive directory, unverified archive), `1` for store/filesystem failures and `RestoreMismatch`, and `0` on success; pending archive notes are reported on stderr without changing the exit code. Error messages pass through `reasonOf`, which redacts via `redact`, strips caller-supplied URLs, and truncates to 300 characters.
- In `index-store.ts`, `boundedInt` clamps or falls back on unparseable pool settings instead of throwing. `UnknownNode` errors are excluded from plane-gate failure counting by `isStoreFailure`. `migrate` takes a session advisory lock, bounds DDL with `lock_timeout` and `statement_timeout`, skips versions already in `schema_migrations`, and discards the reserved connection if unlock fails.
- Lease operations fence on `lease_id` and `lease_epoch` and compare expiry against Postgres `now()`; claims retry up to `CLAIM_ATTEMPTS` (3) times. `registerGraph` treats a supplied `edges` array as the authoritative set, filters unknown kinds, and deletes-plus-reinserts edges in one transaction locked on the parent row. `bindCorrelation` retries up to 3 times and throws if the binding can be neither created nor read back. `claimWrite` mints a new `holder` per claim and `finishWrite` matches on it.

## Connections (what it depends on)

- `packages/mcp-server/src/index-run.ts` imports `loadConfig`, `envFlag`, `GreptimeClient`, `Substrate`, `IndexStore`, `releaseShaOf`, `redact`, and the archive functions from `./index-archive.ts`, and reads process environment variables including `SUBSTRATE_PG_URL`, `SUBSTRATE_INDEX_ARCHIVE_DIR`, and `SUBSTRATE_DEPLOY_MIN_FREE_GB`.
- `packages/mcp-server/src/index-store.ts` uses Bun's `SQL`, `randomUUID` from `node:crypto`, and `callPlane` from `@​substrate/observability`, plus local modules for migrations, row mappers, lease decisions, sweep policy, memory banks and writes, recall feedback and bandit state, loop subsystems, planning stores, and the corpus, docs-index, worktree, session, and cross-repo stores.

## Review notes (what to check when it changes)

- Check that any new exit path in `index-run.ts` preserves the 0/1/2 split and that pending-note retries still run before a new snapshot is exported.
- Check that scratch-URL refusal still happens before any connection is opened, and that archive path gates still run before any file or marker is written.
- Check that lease changes keep the epoch CAS, the server-clock expiry check, and the public-versus-holder lease view distinction.
- Check that migration changes respect the advisory lock, the per-step transactional flag, and opt-in gating, and that pool-setting changes keep the clamping behaviour.
- Check that new `IndexStore` methods route through `plane` where sibling methods do, and that factory methods only construct adapters without issuing statements.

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
