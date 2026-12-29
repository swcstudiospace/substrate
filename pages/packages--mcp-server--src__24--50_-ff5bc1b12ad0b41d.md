<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/50)","sourcesHash":"72c784f9a17dde14ef4215f312878950a94c25efb84354180851835d841c8e3b","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts","packages/mcp-server/src/index-sweep.ts"]} -->
# packages/mcp-server/src (24/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the Postgres index store for memory, graph, bank, and skills data, together with the retention sweep that prunes it and the one-shot job that runs that sweep.

## Interface

- `packages/mcp-server/src/index-store.ts` (part 2 of 2 only): `IndexStore` methods for idempotent writes (`restoreWrite`, `releaseWrite`, `insertEntry`, `deleteEntry`, `findWrite`), entry reads and search (`standingEntry`, `readEntry`, `searchMemory`, `searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`, `memoryEntriesByIds`, `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryDigestEntriesAfter`, `memoryEntriesRecent`, `memoryEntriesForCapsule`, `readMemoryText`), forgetting and reconciliation (`markMemoryForgotten`, `memoryMarkers`, `forgetMarksBetween`, `forgottenEntryIds`, `memoryDocumentShared`, `successorScopeOf`, `successorCreated`), governance (`quarantineEntry`, `enqueueReview`, `releaseReviews`, `governanceQueue`, `attachSource`), banks (`readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, `memoryBankNeighbours`), context candidates (`insertContextCandidate`, `listAcceptedContext`, `acceptContextCandidate`), skills (`upsertProposedSkill`, `skillVersion`, `decideSkill`, `listSkills`, `proposedSkillCount`), health and counts (`ping`, `capacity`, `bankCounts`, `expiredLeaseCount`, `staleHeartbeatCount`, `requiresIncompleteHeldCount`, `gateOpenHeldCount`, `reverifyBacklogCount`, `rollupFreshness`, `graphHistorySpan`), reconcile reads, `sweep`, `memoryLifecycleCandidates`, `recordDrillFact`, export/restore transactions (`withExportSnapshot`, `withRestoreTransaction`), `tuneGraphNodes`, and `close`. File-level exports are `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `skillDecisionLockKey`, and `indexMigrateLockKey`.
- `packages/mcp-server/src/index-sweep.ts`: `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, `formatMemoryLifecycleReport`, plus `SWEEP_CLASSES`, `SWEEP_CLASS_IDS`, `DEFAULT_SWEEP_POLICY`, `SWEEP_POLICY_ENV`, `TERMINAL_GRAPH_STATUSES`, and policy/report types.
- `packages/mcp-server/src/index-sweep-run.ts`: an executable script with no exports. Within the given source, it is the caller of `IndexStore.sweep`, `memoryLifecycleCandidates`, and `close`; `IndexStore.sweep` calls `planSweep` and `executeSweep`, and `searchMemory` delegates to `searchMemoryPage`. Other external callers are not shown.

## Contracts

- Write ownership is enforced in SQL: `restoreWrite`, `releaseWrite`, and the claim check inside `insertEntryTx` all match on `idempotency_key`, `holder`, and `outcome = 'in-flight'`; `insertEntryTx` re-checks the claim under `for update` inside its transaction and returns `claim-lost` on mismatch.
- `insertEntryTx` retires `row.supersedes` only when that row is still un-superseded (`standing-moved` otherwise), inserts with `on conflict (conflict_key) where conflict_key is not null and superseded_by is null do nothing`, and throws `StandingTaken` on an empty insert, which `insertEntry` converts to `standing-exists`; the throw rolls back the retire in the same transaction.
- `deleteEntry` locks the entry and any successor, deletes, restores the predecessor only when no successor exists, and resets matching `memory_writes` rows to `conflict`.
- Validation throws before querying: `markMemoryForgotten` rejects non-markers and more than `MAX_FORGET_ENTRIES` distinct ids; cursor/limit checks in `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryDigestEntriesAfter`, `memoryEntriesRecent`, `memoryMarkers`, `forgetMarksBetween`, and `forgottenEntryIds` reject out-of-range input; `memoryEntriesCreatedAfter` also rejects an upper bound before the lower bound.
- Serving reads filter in SQL (`agent:` scope by normalized surface and repo, `graph:` scope by `graph_index` existence, superseded rows only when requested) and then in `servable`, which tags `expired`/`expires_at` and drops expired rows only when the store mode is `enforce` and the read did not ask to include them. The search cursor is taken from the raw page before that filtering.
- `writeMemoryBankLink` takes a per-bank advisory transaction lock, refuses a new edge at `MAX_EDGES_PER_BANK`, and upserts the edge; `decideSkill` takes a per-`(repo, name)` advisory lock, applies only an `apply` verdict from `transition`, retries once on a concurrent insert, then throws.
- Version counters in `upsertProposedSkill` and the create path of `decideSkill` are computed as `max(version) + 1` inside the same lock.
- In `packages/mcp-server/src/index-sweep.ts`, `resolveSweepMode` refuses `--apply` unless the env mode is also `apply`, and `--dry-run` overrides everything; `boundedInt` falls back to defaults on malformed policy values instead of throwing. `planSweep` gives the two `ttl` classes a delete batch only when `expiry` is `enforce`. `executeSweep` counts every class before deleting, bounds the batch loop by `ceil(candidates / batch) + 1`, and stops a class when a batch is short or deletes fewer than it picked. `graphs-terminal` re-locks node rows and skips any graph with a live lease.
- `packages/mcp-server/src/index-sweep-run.ts` exits 2 on usage errors (unknown flag, both mode flags, refused `--apply`, missing `SUBSTRATE_PG_URL`), 0 when off or when a report is produced, and 1 when the sweep throws; it emits one ledger event per run through `Substrate.emit`.

## Connections

- `packages/mcp-server/src/index-store.ts` depends on a SQL handle (`this.sql`, `this.sql.begin`, `sql.unsafe`) over tables including `memory_entries`, `memory_writes`, `memory_quarantine`, `memory_reviews`, `memory_banks`, `memory_bank_edges`, `context_matrix_entries`, `skills_registry`, `graph_nodes`, `graph_edges`, `graph_index`, `graph_history`, and `rollup_freshness`, plus helpers referenced in this part: `toMemoryEntry`, `toMemoryBank`, `toSkillRow`, `toQueueRow`, `toContextCandidate`, `redact`, `normalizeIdentifier`, `isForgetMarker`, `memoryExpiry`, `memoryGraphId`, `grantedToCaller`, `timestamp`, `instantOf`, `withTimeout`, `transition`, `parseReaders`, `sweepPolicyFromEnv`, `planSweep`, `executeSweep`, `tableSpec`, `exportedColumns`, and `archiveAccess` over whitelisted archive table specs.
- `packages/mcp-server/src/index-sweep.ts` imports `DEFAULT_LEASE_TTL_SECONDS`, `FORGET_MARKER_PREFIX`, `retainDocumentId`, `bankForSurface`, and `MemoryExpiryMode`; its SQL strings are executed by `IndexStore.sweep` through `sql.unsafe`.
- `packages/mcp-server/src/index-sweep-run.ts` imports `loadConfig`, `GreptimeClient`, `IndexStore`, the sweep module, `hindsightFromEnv`, `redact`, and `Substrate`, and reads `SUBSTRATE_PG_URL` indirectly through config plus `SUBSTRATE_INDEX_SWEEP` through `resolveSweepMode`.

## Review notes

- Check every new write path keeps the `holder`/`outcome` conditions and the in-transaction claim re-check; moving a check outside the transaction changes the fencing behaviour.
- Check count and delete predicates in a sweep class stay identical, that report-only classes never gain a `deleteBatch` outside `underEnforce`, and that `graphs-terminal` still re-reads leases after locking.
- Check cursor code keeps microsecond rendering (`cursor_created`, `created_cursor`) and the `(created, id)` ordering; millisecond truncation changes paging.
- Check `servable` callers: `readEntry` deliberately bypasses it in this part, so adding filtering there changes read-back semantics.
- Check new entry points validate limits and markers before querying, apply `redact` to stored bodies as the insert paths do, and route reads through `this.plane` where neighbouring methods do.
- Check exit codes and the single ledger emit in `packages/mcp-server/src/index-sweep-run.ts`, including that the lifecycle report is read before any apply delete.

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
- `packages/mcp-server/src/index-sweep.ts`
