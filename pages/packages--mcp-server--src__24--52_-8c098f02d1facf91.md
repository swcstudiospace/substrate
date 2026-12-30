<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/52)","sourcesHash":"e594c48b25ff337fb2bb5debbd65c20e2c437000fd7b9c9a76d3f98aa34287c6","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (24/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the Postgres-backed coordination index and a command-line runner for archiving, verifying, and restoring that index.

## Interface

`packages/mcp-server/src/index-run.ts` exports nothing; it parses `process.argv` through `parseIndexArgs` and dispatches `archive`, `verify-archive`, or `restore`. `verify-archive` writes a report or JSON and exits 0 or 2. `restore` constructs an `IndexStore` for the scratch URL, calls `restoreIndexArchive`, and maps `RestoreMismatch` to exit 1 and `RestoreRefused` to exit 2. `archive` calls `assertArchiveDir`, `retryPendingIndexNotes`, `archiveIndex`, and `recordIndexArchiveNote` in that order.

In the shown portion of `packages/mcp-server/src/index-store.ts`, exported names include `INDEX_APPLICATION_NAME`, `INDEX_MAX_LIFETIME_S`, `INDEX_PING_TIMEOUT_MS`, the three migrate timeout constants, `DEFAULT_INDEX_POOL_SETTINGS`, `indexPoolSettingsFromEnv`, `indexSqlOptions`, `PLANNING_HASH_TABLE_REPAIR`, and the `IndexStore` class implementing `MemoryStore`. `IndexStore` methods shown include `migrate`, `registerGraph`, `getGraph`, `getGraphForBrief`, `openGraphs`, `readNode`, `getNode`, `claimNode`, `heartbeatNode`, `reviewNode`, `releaseNode`, `revokeNode`, `reapExpiredLeases`, `expireLease`, `bindCorrelation`, `claimWrite`, and `finishWrite`, plus factory accessors such as `crossRepoStore`, `contractRegistry`, `htilBus`, `actionsQueue`, `conformance`, `train`, `corpus`, and `liveSessions` that build adapters over the same pool without running statements. No external callers of `IndexStore` are shown except `index-run.ts`.

## Contracts

`indexPoolSettingsFromEnv` clamps pool values with `boundedInt` and falls back to defaults on unparseable input instead of throwing. `indexSqlOptions` forces `application_name`, sets `statement_timeout` and `idle_in_transaction_session_timeout` as startup parameters when the timeout is positive, and fixes `maxLifetime` at `INDEX_MAX_LIFETIME_S`.

`claimNode` retries a lost compare-and-swap at most `CLAIM_ATTEMPTS` (3) times; changes of hold require matching `lease_epoch` and a free or server-expired lease, while renewals require the same `lease_id` and an unexpired lease by Postgres time. `heartbeatNode`, `reviewNode`, and `releaseNode` fence writes on `lease_id` or epoch and re-read the row after a zero-row update. `UnknownNode` is distinguished from other errors by `isStoreFailure`, which the plane gate uses. `registerGraph` replaces edges transactionally under a `FOR UPDATE` lock on the graph row and drops edge kinds outside `EDGE_KINDS`. `claimWrite` performs its takeover decision inside a transaction over a `FOR UPDATE` row and mints a fresh `holder` per claim; `finishWrite` updates only rows matching that holder.

In `index-run.ts`, an unstored archive note leaves the run at exit 0 with stderr reports, while `ArchiveRefused` maps to exit 2 and other archive failures to exit 1. `reasonOf` redacts messages, strips supplied URLs, and truncates to 300 characters.

## Connections

`index-run.ts` depends on `loadConfig`, `envFlag`, `GreptimeClient`, the `index-archive.ts` functions and error classes, `IndexStore`, `releaseShaOf`, `redact`, and `Substrate`. `index-store.ts` depends on Bun's `SQL`, `callPlane` from `@​substrate/observability`, migration steps from `index-migrations.ts`, lease decisions from `lease.ts`, sweep and archive-spec helpers, row mappers, and numerous subsystem stores for contracts, HTIL, actions, conformance, train, corpus, steering, receipts, and registries.

## Review notes

When changing pool or timeout code, check the bounds in `indexPoolSettingsFromEnv` and that `indexSqlOptions` still sends timeouts as connection startup parameters. When changing lease methods, check that every write keeps its `lease_id` or epoch fence, uses server time for expiry, and enqueues fabric announcements inside the same transaction when `leaseOutbox` is set. When changing `migrate`, check the advisory-lock acquisition, the switch from lock-wait to DDL timeouts, rollback behaviour per step, and that the tune step runs after the reserved connection is released. When changing `index-run.ts`, check exit-code mapping per error class, that `assertArchiveDir` still runs before any write, and that scratch-URL refusal still happens before a connection is opened.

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
