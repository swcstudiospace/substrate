<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/51)","sourcesHash":"72c784f9a17dde14ef4215f312878950a94c25efb84354180851835d841c8e3b","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts","packages/mcp-server/src/index-sweep.ts"]} -->
# packages/mcp-server/src (25/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the second half of the Postgres index store and the retention sweep that deletes or reports aged index rows.

## Interface

In `packages/mcp-server/src/index-store.ts` (part 2 of 2 only), `IndexStore` provides claim recovery and entry writes (`restoreWrite`, `releaseWrite`, `standingEntry`, `insertEntry`, `deleteEntry`, `recordDrillFact`), entry reads and forget/reconcile helpers (`readEntry`, `successorScopeOf`, `successorCreated`, `markMemoryForgotten`, `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryDigestEntriesAfter`, `memoryRowsBetween`, `memoryEntriesForCapsule`, `memoryDocumentShared`, `memoryMarkers`, `forgetMarksBetween`, `forgottenEntryIds`, `attachSource`), bounded health counts (`expiredLeaseCount`, `staleHeartbeatCount`, `requiresIncompleteHeldCount`, `gateOpenHeldCount`, `reverifyBacklogCount`, `rollupFreshness`, `graphHistorySpan`, `proposedSkillCount`, `bankCounts`, `memoryCountForWriter`), bank topology (`readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, `memoryBankNeighbours`), governance (`quarantineEntry`, `findWrite`, `findQuarantineByHash`, `enqueueReview`, `findPendingReviewByHash`, `releaseReviews`, `governanceQueue`, context-candidate methods), skills registry (`upsertProposedSkill`, `skillVersion`, `decideSkill`, `listSkills`), search and brief reads (`searchMemory`, `searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`, `memoryEntriesByIds`, `memoryEntriesRecent`, `graphLifetime`), and operations (`ping`, `capacity`, `sweep`, `readMemoryText`, `reconcile*`, `memoryLifecycleCandidates`, `withExportSnapshot`, `withRestoreTransaction`, `tuneGraphNodes`, `close`). The file also exports `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `skillDecisionLockKey`, and `indexMigrateLockKey`.

`packages/mcp-server/src/index-sweep.ts` exports `TERMINAL_GRAPH_STATUSES`, `SWEEP_MODES`, `SWEEP_MODE_ENV`, `SWEEP_POLICY_ENV`, `DEFAULT_SWEEP_POLICY`, `SWEEP_CLASS_IDS`, `SWEEP_CLASSES`, `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, and `formatMemoryLifecycleReport`, plus their types. `packages/mcp-server/src/index-sweep-run.ts` exports nothing; it is an executable that parses `--apply`, `--dry-run`, and `--json`.

## Contracts

`restoreWrite` and `releaseWrite` only affect `memory_writes` rows matching both `idempotency_key` and `holder` with `outcome = 'in-flight'`; `restoreWrite` also rotates `holder`, restores the reserved `entry_id`/`entry_hash`, clears `request_hash`, and backdates `claimed`. Inside `insertEntryTx`, the claim row is selected `for update` in the same transaction as the retire and insert: a missing row, different holder, or non-`in-flight` outcome returns `claim-lost`; a `supersedes` update affecting zero rows returns `standing-moved`; an insert returning no row under `on conflict (conflict_key) where conflict_key is not null and superseded_by is null do nothing` throws `StandingTaken`, which `insertEntry` converts to `standing-exists`. `deleteEntry` locks the entry, and only clears a predecessor's `superseded_by` when no successor exists.

`markMemoryForgotten` throws unless `isForgetMarker(marker)` passes, deduplicates ids, throws above `MAX_FORGET_ENTRIES`, and only updates rows with `superseded_by is null`. Several readers throw on non-integer or out-of-range limits, unparseable instants or cursors, empty normalised identifiers, or an upper bound before the lower bound. `writeMemoryBankLink` returns `false` without inserting when the source bank already has `MAX_EDGES_PER_BANK` edges and the edge is absent. `decideSkill` retries its select/insert sequence at most twice before throwing.

In the sweep, `sweepPolicyFromEnv` falls back to defaults for malformed values instead of throwing. `resolveSweepMode` lets `--dry-run` win, and refuses `--apply` unless the environment also resolves to `apply`. `planSweep` only gives the `ttl` classes a delete shape when `expiry` is `enforce`. `executeSweep` counts all classes before any deletion, then batches deletes, stopping when a batch picks fewer than `batch` rows or deletes fewer than it picked. The runner exits `2` on usage errors, `1` when the sweep fails, and `0` when it ran or mode is `off`.

## Connections

`packages/mcp-server/src/index-store.ts` uses `this.sql` and `this.plane`, plus `redact`, `normalizeIdentifier`, `toMemoryEntry`, `timestamp`, `instantOf`, `memoryExpiry`, `memoryGraphId`, `isForgetMarker`, `grantedToCaller`, sweep helpers from `packages/mcp-server/src/index-sweep.ts`, and archive helpers `tableSpec`, `exportedColumns`, and `exportSelectList`. `packages/mcp-server/src/index-sweep.ts` imports `DEFAULT_LEASE_TTL_SECONDS`, `FORGET_MARKER_PREFIX`, `retainDocumentId`, `bankForSurface`, and `MemoryExpiryMode`. `packages/mcp-server/src/index-sweep-run.ts` wires `loadConfig`, `IndexStore`, `GreptimeClient`, `Substrate`, `hindsightFromEnv`, and the sweep formatters together.

## Review notes

Check that every claim mutation stays conditional on `holder` and `in-flight`, that the claim check, retire, and insert remain in one transaction, and that `StandingTaken` still rolls back rather than returning. Check cursor code keeps microsecond rendering (`created_cursor`, `cursor_created`) instead of millisecond `Date` values, that any new paged read orders by a tiebreaker, and that limits are validated before queries. For banks and skills, verify advisory-lock acquisition order and sorted bank iteration are preserved. For sweep changes, verify count and delete predicates stay identical, terminal-graph deletion still re-checks live leases from locked node rows, `quarantine-unresolved` remains report-only, and forgotten rows stay excluded from `entries-superseded`.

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
