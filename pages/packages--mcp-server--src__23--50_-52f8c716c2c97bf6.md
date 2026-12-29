<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/50)","sourcesHash":"c564e1c8c0e9a06aa3f1c0b358ece7fe25f1e53940c5249d7f7b70e435e450f4","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (23/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres-backed coordination index for `packages/mcp-server/src` and a standalone runner that archives, verifies, and restores that index.

## Interface

`packages/mcp-server/src/index-run.ts` exports nothing; it is executed as `bun packages/mcp-server/src/index-run.ts archive|verify-archive|restore`. It parses argv with `parseIndexArgs`, for `verify-archive` writes a report and exits 0 or 2, for `restore` constructs an `IndexStore` over the scratch URL and calls `restoreIndexArchive`, and for `archive` constructs `IndexStore` and `Substrate`, retries pending notes via `retryPendingIndexNotes`, calls `archiveIndex`, then `recordIndexArchiveNote`.

`packages/mcp-server/src/index-store.ts` (part 1 only) exports constants `INDEX_APPLICATION_NAME`, `INDEX_MAX_LIFETIME_S`, `INDEX_PING_TIMEOUT_MS`, `INDEX_MIGRATE_LOCK_TIMEOUT_MS`, `INDEX_MIGRATE_STATEMENT_TIMEOUT_MS`, `INDEX_MIGRATE_DDL_LOCK_TIMEOUT_MS`, pool helpers `DEFAULT_INDEX_POOL_SETTINGS`, `indexPoolSettingsFromEnv`, `indexSqlOptions`, types including `IndexPoolSettings`, `IndexSqlOptions`, `IndexStoreOptions`, `IndexCapacity`, `GraphBindResult`, `MemoryExpirySettings`, and `PLANNING_HASH_TABLE_REPAIR`. Its main export `IndexStore` implements `MemoryStore`; in this portion it exposes `migrate`, graph reads/writes (`registerGraph`, `getGraph`, `getGraphForBrief`, `openGraphs`, `recentGraphs`), lease operations (`claimNode`, `heartbeatNode`, `reviewNode`, `releaseNode`, `revokeNode`, `reapExpiredLeases`, `expireLease`), correlation binding, recall/bandit/decay methods, `claimWrite`, and factory accessors such as `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, `crossRepoStore`, `worktreeRegistry`, and `sessionRegistry` that build adapters over the same pool without running statements on construction.

## Contracts

`indexPoolSettingsFromEnv` clamps or falls back on unparsable values via `boundedInt` rather than throwing. `indexSqlOptions` forces `application_name` and, when `statementTimeoutMs > 0`, sends `statement_timeout` and `idle_in_transaction_session_timeout` as startup parameters. `migrate` reserves one connection, takes `pg_advisory_lock` on a hashed key, skips versions already in `schema_migrations`, runs transactional steps in `begin`/`commit` with rollback on error, runs non-transactional steps statement-by-statement after optional `dropInvalidIndex`, and on unlock failure closes the reserved connection instead of releasing it. `dropInvalidIndex` rejects names not matching `^[a-z_][a-z0-9_]*$` and only drops indexes shown invalid in `pg_index`.

`registerGraph` upserts graph, node, and step rows with `coalesce` merges; when `edges` is supplied it filters to `EDGE_KINDS`, then in one transaction locks the `graph_index` row `for update`, deletes existing edges, inserts the new set, and returns dropped edges as `removed`. Lease writes are single guarded updates: claim and release compare `lease_epoch`, heartbeat/review/release compare `lease_id`, and expiry predicates use Postgres `now()`; claim retries up to `CLAIM_ATTEMPTS` (3) then returns the current holder view. The private `node` helper throws `UnknownNode`, and `isStoreFailure` excludes it from plane-gate failures. `recordRecallFeedback` returns `unknown-recall` when no matching `recall_issued` row exists, `repeated` for an existing pair, and only enqueues an announcement for a newly inserted row. `recordBanditArm` upserts only when the new alpha+beta total is at least the stored total.

In `packages/mcp-server/src/index-run.ts`, exit code 2 is used for usage errors, `ArchiveRefused`, `RestoreRefused`, and scratch-URL refusal; 1 for `RestoreMismatch` and other failures; 0 otherwise, including when archive notes remain pending. Error text passes through `reasonOf`, which redacts and truncates to 300 characters and strips supplied URLs.

## Connections

`packages/mcp-server/src/index-store.ts` depends on Bun `SQL`, `node:crypto`, `@​substrate/observability` (`callPlane`), and internal modules for migrations, sweep, archive spec, lease decisions, row mappers, memory banks/policy/write, fabric outbox, and the loop, corpus, docs, planning, and registry adapters it constructs. `packages/mcp-server/src/index-run.ts` depends on `loadConfig`, `envFlag`, `GreptimeClient`, `IndexStore`, `Substrate`, `releaseShaOf`, `redact`, and the archive/restore functions and error types from `index-archive.ts`.

## Review notes

Check that any new lease-changing statement keeps an epoch or lease-id fence and a server-clock expiry predicate, and goes through `leaseWrite` so outbox announcements commit in the same transaction. Check that `registerGraph` edge changes preserve the transactional replace and parent-row lock. Check migration changes for opt-in gating, transactional versus non-transactional handling, and ledger insertion. In `packages/mcp-server/src/index-run.ts`, check that pending-note paths still leave the exit code unchanged while store/filesystem failures map to 1 and refusals to 2, and that new error output still passes through `reasonOf`.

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
