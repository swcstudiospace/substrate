<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/48)","sourcesHash":"dcf38adfed72109690f2092302e1bbc017c6a69be1ff5fd2a922daa14ae6bf21","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts"]} -->
# packages/mcp-server/src (23/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides PostgreSQL-backed storage for leased graph nodes, memory entries, correlation bindings, memory banks, and skill registrations in `packages/mcp-server/src/index-store.ts`, together with a one-shot index-sweep executable in `packages/mcp-server/src/index-sweep-run.ts`.

## Interface

The visible portion of `packages/mcp-server/src/index-store.ts` contains an `IndexStore` class with public lease methods including `reviewNode`, `releaseNode`, `reapExpiredLeases`, and `expireLease`; read methods including `getNode`, `findNodesByLinear`, `claimedNodesForRepo`, `nodesForRepo`, `edgesForRepo`, and `appliedMigrationVersions`; correlation methods `bindCorrelation`, `graphForCorrelation`, `correlationsForGraph`, and `correlationForGraph`; memory-write methods `claimWrite`, `finishWrite`, `restoreWrite`, `releaseWrite`, `standingEntry`, `insertEntry`, and `deleteEntry`; and many memory, bank, skills, search, reconciliation, health, archive, and lifecycle reads. Exported helpers in the visible portion include `toLinearNodeMatch`, `toFileProvenance`, `leaseSnapshot`, `skillDecisionLockKey`, `indexMigrateLockKey`, `toMemoryEntry`, `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, and `IndexRestoreTx`. No callers outside these files are shown, except that `packages/mcp-server/src/index-sweep-run.ts` constructs `IndexStore` and calls `memoryLifecycleCandidates`, `sweep`, and `close`. That script exports nothing; it parses `--apply`, `--dry-run`, and `--json` process arguments.

## Contracts

Lease extension and review first call `decideHeartbeat`; a negative decision returns `ok: false` without writing. Their updates require the matching `lease_id` and an unexpired effective expiry, update heartbeat and expiry fields, and re-read and recompute the decision when no row is updated. `releaseNode` applies `decideRelease`, treats its `noop` action as `released: true`, otherwise clears lease fields in an update fenced by observed epoch and lease id, optionally writing `alsoSetState` in that same update; a missed update returns a `stale-lease` decision from a fresh read. `reapExpiredLeasesUnguarded` selects expired claimed rows and clears them only when lease id, claimant, expiry, and heartbeat still match the selected values. `bindCorrelation` retries at most three times before throwing. `claimWrite`, `finishWrite`, `restoreWrite`, and `releaseWrite` condition claim transitions on the current `holder`; `insertEntry` checks holder and `in-flight` outcome under a row lock inside its transaction and returns `claim-lost`, `standing-moved`, or `standing-exists` for those failures. Several bounded reads throw on non-integer or out-of-range limits, malformed cursors, invalid instants, reversed time bounds, oversized id lists, or invalid forget markers. `searchMemoryPage` orders by `created desc, id desc` and derives its next cursor from the raw page before expiry filtering in `servable`.

## Connections

The store uses `this.sql` for PostgreSQL statements and transactions, `this.plane` to wrap many operations, `this.leaseWrite` and `this.leaseOutbox` for lease-related writes, and helpers including `decideHeartbeat`, `decideRelease`, `leaseSnapshot`, `toNode`, `normalizeTtlSeconds`, `normalizeIdentifier`, `redact`, `memoryExpiry`, `tableSpec`, and `exportedColumns`. It reads or writes tables including `graph_nodes`, `graph_index`, `graph_edges`, `graph_bindings`, `memory_writes`, `memory_entries`, `memory_banks`, `memory_bank_edges`, `skills_registry`, and `schema_migrations`. `packages/mcp-server/src/index-sweep-run.ts` imports from `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/index-sweep.ts`, `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/service.ts`.

## Review notes

Check that lease updates retain lease-id, expiry, epoch, or holder fencing appropriate to the operation, and that missed updates re-read current state rather than returning the earlier decision. Check that `claimWrite` hand-over preserves same-request and reservation checks, that `insertEntry` keeps its claim check and retire/insert sequence in one transaction, and that supersession, forget, and delete operations do not restore a predecessor when a successor exists. Check cursor code for timestamp-plus-id ordering and use of database-rendered timestamps. Check advisory-lock ordering in bank and skill writes, validation bounds on new reads, and `redact` use when entry text is inserted. For the sweep executable, check mode resolution, exit codes `0`, `1`, and `2`, missing-`SUBSTRATE_PG_URL` handling, optional lifecycle reporting before `sweep`, and emission through `Substrate.emit`.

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

- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/index-sweep-run.ts`
