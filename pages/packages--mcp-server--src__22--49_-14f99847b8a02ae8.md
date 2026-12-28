<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/49)","sourcesHash":"f1a0a7ef2012e1bc1a1533414b30e327ac5171910533567cceb1a7287c3d8b52","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/index-run.ts","packages/mcp-server/src/index-store.ts"]} -->
# packages/mcp-server/src (22/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the Postgres-backed coordination index and the command-line runner for archiving, verifying, and restoring that index.

## Interface

`packages/mcp-server/src/index-run.ts` is an executable script with no exports. It parses `archive`, `verify-archive`, and `restore` commands, dispatching `verify-archive` without constructing a database client, `restore` through a scratch `IndexStore`, and `archive` through an `IndexStore` passed to `Substrate` and `archiveIndex`.

`packages/mcp-server/src/index-store.ts` exports pool constants and helpers (`INDEX_APPLICATION_NAME`, `DEFAULT_INDEX_POOL_SETTINGS`, `indexPoolSettingsFromEnv`, `indexSqlOptions`), configuration types (`IndexPoolSettings`, `IndexStoreOptions`, `IndexCapacity`, `MemoryExpirySettings`), migration data and helpers (`MIGRATION_STEPS`, `FIRST_REVERSIBLE_VERSION`, `applicableMigrationSteps`, `migrationStatements`, `PLANNING_HASH_TABLE_REPAIR`), and the `IndexStore` class. In the provided portion, `IndexStore` exposes `migrate`, graph registration and reads, lease claiming entry points, recall-feedback and bandit methods, decay-state methods, and factory methods returning cross-repo, contract, HTIL, actions, conformance, train, corpus, steering, receipt, session, worktree, planning-hash, document-index, and reflect adapters.

## Contracts

`index-run.ts` exits `2` for argument errors, `ArchiveRefused`, `RestoreRefused`, failed archive verification, and a refused scratch URL; it exits `1` for `RestoreMismatch` and other archive or restore failures, and `0` otherwise. Error messages pass through `redact`, have supplied URLs replaced, and are truncated to 300 characters. Pending archive notes are reported and left for retry without changing a successful archive exit code.

In `index-store.ts`, pool environment values are parsed by `boundedInt`, which falls back or clamps instead of throwing. `indexSqlOptions` forces the application name, sets a maximum lifetime, and only sends statement and idle-in-transaction timeouts when positive.

`migrate` skips versions already present in `schema_migrations`, filters steps through `applicableMigrationSteps`, and ledgers each step only after its statements complete. Non-transactional steps run statements separately; transactional steps roll back on error. Unknown graph nodes raise the internal `UnknownNode`, which `isStoreFailure` treats as a non-failure for the plane gate.

## Connections

`index-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, `IndexStore`, and archive, restore, formatting, redaction, and release helpers from sibling modules.

`index-store.ts` depends on Bun's `SQL`, `@​substrate/observability` plane gating, and sibling modules for events, leases, memory policy and writes, sweeps, archive specifications, memory banks, receipts, steering, corpus, contracts, queues, conformance, training, planning hashes, document indexing, cross-repo operations, worktrees, and sessions.

## Review notes

Check that new migration steps keep versions ordered, declare `down` and `phase` from version 33 onward, and set `optIn`, `transactional: false`, or `recoverInvalidIndex` only where the execution path handles them. Review changes to `migrationStatements` against dollar-quoted and single-quoted SQL. Check pool-setting bounds and timeout propagation. For lease changes, verify the seen claim path still retries through `decideClaim`, distinguishes `UnknownNode` from store failures, and enqueues announcements only for rows changed when a lease outbox is present.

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
