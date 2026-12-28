<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/48)","sourcesHash":"f8647f5be6e02bed01ddfe37acb6b90429dcf7b7de711d7687df17154f42cb50","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts"]} -->
# packages/mcp-server/src (23/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the Postgres-backed index store for graph leases, memory, memory banks, and skills, plus a one-shot runner for the index retention sweep.

## Interface

In the visible part of `packages/mcp-server/src/index-store.ts`, `IndexStore` exports lease methods `claimNode` (tail only), `heartbeatNode`, `reviewNode`, `releaseNode`, `reapExpiredLeases`, `expireLease`, `getNode`, and `findNodesByLinear`; repo reads `claimedNodesForRepo`, `nodesForRepo`, `edgesForRepo`, `appliedMigrationVersions`, and `setGraphStatus`; correlation methods `bindCorrelation`, `graphForCorrelation`, `correlationsForGraph`, and `correlationForGraph`; memory-write methods `claimWrite`, `finishWrite`, `restoreWrite`, `releaseWrite`, `standingEntry`, `insertEntry`, `deleteEntry`, `readEntry`, `attachSource`, `quarantineEntry`, and `enqueueReview`, with lookups `findWrite`, `findQuarantineByHash`, and `findPendingReviewByHash`; memory reads including `searchMemory`, `searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`, `memoryEntriesByIds`, `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryEntriesForCapsule`, `memoryEntriesRecent`, and `memoryCountForWriter`; forget/reconcile methods including `markMemoryForgotten`, `forgottenEntryIds`, `memoryMarkers`, `forgetMarksBetween`, and `reconcileHolds`; bank methods `readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, and `memoryBankNeighbours`; context-candidate methods `insertContextCandidate`, `listAcceptedContext`, and `acceptContextCandidate`; skills methods `upsertProposedSkill`, `skillVersion`, `decideSkill`, `listSkills`, and `proposedSkillCount`; and operational methods `ping`, `capacity`, `sweep`, `tuneGraphNodes`, `withExportSnapshot`, `withRestoreTransaction`, and `close`. Also exported are `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `toLinearNodeMatch`, `toFileProvenance`, `leaseSnapshot`, `skillDecisionLockKey`, `indexMigrateLockKey`, and `toMemoryEntry`.

`packages/mcp-server/src/index-sweep-run.ts` is an executable entry point with no exports. It calls `loadConfig`, `IndexStore`, `GreptimeClient`, `Substrate`, `sweepPolicyFromEnv`, `resolveSweepMode`, and formatting/count helpers from `index-sweep.ts`.

## Contracts

Lease heartbeat, review, and release updates are conditional in SQL: heartbeat and review require the supplied `lease_id` and a non-expired lease; release requires the observed `lease_epoch` and, when present, the decided `lease_id`. A zero-row update triggers a fresh read and a recomputed decision rather than returning success. `reviewNode` writes `state = 'started_review'` in the same update that extends the lease. `releaseNode` clears lease columns and optionally writes `alsoSetState` in that same update; `reapExpiredLeases` clears only rows whose lease id, holder, expiry, and heartbeat still match the observed `expiring` row.

`claimWrite` inserts an `in-flight` row or locks the existing `memory_writes` row. It refuses hand-over for an `accepted` explicit key, for a non-stale in-flight claim, and for cases gated by request-hash and reserved-entry checks in the code; hand-over mints a new `holder`. `finishWrite`, `restoreWrite`, and `releaseWrite` match on both key and `holder`. `insertEntry` re-checks holder and `in-flight` outcome under a row lock inside its transaction, returns `claim-lost` or `standing-moved` without inserting, and throws `StandingTaken` internally when its `on conflict ... do nothing` insert writes no row, which `insertEntry` converts to `standing-exists`.

Several methods throw on invalid input: `memoryEntriesAfterCursor`, `memoryEntriesRecent`, `memoryEntriesInScopesSince`, forget lookups, and `memoryForGraphScope` validate limits, cursors, instants, markers, or bounds; `bindCorrelation` throws after three attempts that neither insert nor read back a binding. `getNode` catches errors and returns `null`. `rollupFreshness` and `graphHistorySpan` return `null` when their table is absent. `insertContextCandidate` and `acceptContextCandidate` return `disabled`/`false` without querying when `contextMatrixWrite` is off.

In `packages/mcp-server/src/index-sweep-run.ts`, unknown flags, combined `--apply --dry-run`, a refused `--apply`, or a missing `SUBSTRATE_PG_URL` exit with code 2; mode `off` exits 0 without constructing the store; sweep failure exits 1; success exits 0.

## Connections

The visible code queries `graph_nodes`, `graph_index`, `graph_edges`, `schema_migrations`, `graph_bindings`, `memory_writes`, `memory_entries`, `memory_quarantine`, `memory_reviews`, `memory_banks`, `memory_bank_edges`, `context_matrix_entries`, `skills_registry`, `recall_issued`, and `recall_feedback` through `this.sql`, `this.plane`, and `this.leaseWrite`. It uses helpers whose definitions are not in the visible source, including `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseSnapshot`, `leaseView`, `toNode`, `redact`, `normalizeTtlSeconds`, `normalizeIdentifier`, `memoryExpiry`, `planSweep`, and `executeSweep`. `expireLease` optionally enqueues through `leaseOutbox` inside a transaction. The sweep runner obtains the memory-lifecycle report before calling `sweep` when lifecycle mode is `report`, then emits one `Substrate.emit` note on success or warning on failure.

## Review notes

Check that any new lease or state write keeps its SQL predicates on epoch, lease id, holder, and expiry, and that zero-row updates re-read instead of reporting success. Check that claim hand-over still requires the holder fence and does not reuse a finished record's `entry_id` except in the in-flight path shown. Check cursor, limit, and batch bounds, especially keyset ordering by `(created, id)`. Check that serving reads still pass rows through `servable` and preserve the `agent:` and `graph:` visibility predicates. In the sweep runner, check exit codes, the pre-sweep lifecycle read ordering, and that emitted payloads contain counts only as constructed there.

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
