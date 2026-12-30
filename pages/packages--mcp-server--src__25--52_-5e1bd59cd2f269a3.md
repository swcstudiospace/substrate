<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/52)","sourcesHash":"72c784f9a17dde14ef4215f312878950a94c25efb84354180851835d841c8e3b","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts","packages/mcp-server/src/index-sweep.ts"]} -->
# packages/mcp-server/src (25/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements Postgres-backed memory, graph-lease, bank, and skills storage in `packages/mcp-server/src/index-store.ts` (part 2 of 2 only), plus the retention-sweep definitions and one-shot runner that prune it.

## Interface

- `packages/mcp-server/src/index-store.ts`: methods on the store class covering write-claim recovery (`restoreWrite`, `releaseWrite`), standing-entry lookup and transactional insertion (`standingEntry`, `insertEntry`), compensation and successor reads (`deleteEntry`, `successorScopeOf`, `successorCreated`, `readEntry`), forget and reconcile reads (`markMemoryForgotten`, `memoryMarkers`, `forgetMarksBetween`, `forgottenEntryIds`, `memoryDocumentShared`), paged and scoped memory reads (`memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryDigestEntriesAfter`, `memoryEntriesForCapsule`, `memoryEntriesRecent`, `memoryEntriesByIds`, `searchMemory`, `searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`), health counters (`expiredLeaseCount`, `staleHeartbeatCount`, `requiresIncompleteHeldCount`, `gateOpenHeldCount`, `reverifyBacklogCount`, `rollupFreshness`, `graphHistorySpan`, `bankCounts`, `memoryCountForWriter`), governance (`quarantineEntry`, `findQuarantineByHash`, `enqueueReview`, `findPendingReviewByHash`, `releaseReviews`, `governanceQueue`, `attachSource`), memory banks (`readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, `memoryBankNeighbours`), context candidates (`insertContextCandidate`, `listAcceptedContext`, `acceptContextCandidate`), skills registry (`upsertProposedSkill`, `skillVersion`, `decideSkill`, `listSkills`, `proposedSkillCount`), and operations (`ping`, `capacity`, `sweep`, `recordDrillFact`, `reconcile*`, `memoryLifecycleCandidates`, `withExportSnapshot`, `withRestoreTransaction`, `tuneGraphNodes`, `close`). Exported names: `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `skillDecisionLockKey`, `indexMigrateLockKey`.
- `packages/mcp-server/src/index-sweep.ts`: exports `TERMINAL_GRAPH_STATUSES`, `SWEEP_MODES`, `SWEEP_MODE_ENV`, `SWEEP_POLICY_ENV`, `DEFAULT_SWEEP_POLICY`, `SWEEP_CLASSES`, `SWEEP_CLASS_IDS`, and functions `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, `formatMemoryLifecycleReport`, with types `SweepPolicy`, `SweepMode`, `SweepClass`, `SweepBatch`, `SweepStep`, `SweepReport`, `SweepRunner`.
- `packages/mcp-server/src/index-sweep-run.ts`: executable entry point with no exports; parses `--apply`/`--dry-run`/`--json`, resolves the sweep mode, optionally reads lifecycle candidates, calls the store's `sweep`, prints a report, and emits one ledger event via `Substrate.emit`.

## Contracts

- `insertEntry` runs inside `this.sql.begin`: it locks the `memory_writes` row `for update` and returns `claim-lost` if the row is absent, held by another holder, or not `in-flight`; returns `standing-moved` if the supersede target was already superseded; throws `StandingTaken` on an empty insert, which `insertEntry` converts to `standing-exists`. Body text passes through `redact` on insert in `insertEntryTx`, `quarantineEntry`, and `enqueueReview`.
- `restoreWrite` and `releaseWrite` act only where `holder` matches and `outcome = 'in-flight'`; `restoreWrite` also rotates `holder` to a fresh `hold_<​uuid>` and backdates `claimed`.
- `deleteEntry` locks the entry and any successor; it deletes nothing and returns `false` when the entry or the delete is missing, and restores the predecessor's `superseded_by = null` only when no successor exists.
- Validation throws before querying: `markMemoryForgotten` rejects a marker failing `isForgetMarker` and more than `MAX_FORGET_ENTRIES` distinct ids; cursor/limit checks in `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryDigestEntriesAfter`, `memoryEntriesRecent`, and `memoryLifecycleCandidates` throw on malformed instants, cursors, or out-of-range limits; `memoryMarkers`, `forgetMarksBetween`, and `forgottenEntryIds` throw past `MAX_FORGET_LOOKUP_IDS`.
- `searchMemoryPage` derives `next` from the raw page's last row (microsecond `cursor_created`) before `servable` filters expired entries, so a filtered page still advances the cursor. `servable` tags `expired`/`expires_at` and drops expired rows only when the store expiry mode is `enforce` and the read did not request them.
- Missing optional tables are guarded: `writeRollupFreshness` returns `false`, and `rollupFreshness` and `graphHistorySpan` return `null`, when `to_regclass(...)` reports the table absent.
- `writeMemoryBankLink` takes a per-bank advisory transaction lock, returns `false` when the bank already holds `MAX_EDGES_PER_BANK` edges and the edge is new, and processes bank creates/updates in name order. `decideSkill` takes `skillDecisionLockKey(repo, name)` as an advisory lock, retries the select-then-insert path at most twice, and throws if the row keeps changing.
- In `packages/mcp-server/src/index-sweep.ts`, `boundedInt` falls back to defaults on malformed env values instead of throwing; `resolveSweepMode` refuses `--apply` unless the env mode is also `apply`, and `--dry-run` overrides everything. `executeSweep` counts all classes before any delete, bounds the delete loop by `ceil(candidates / batch) + 1` rounds, and stops a round loop when a batch picks short or deletes fewer than it picked. `planSweep` swaps in a class's `underEnforce.deleteBatch` only when `expiry` is `"enforce"`.
- `packages/mcp-server/src/index-sweep-run.ts` exits `2` on usage errors (unknown flag, `--apply` + `--dry-run`, refused `--apply`, missing `SUBSTRATE_PG_URL`), `0` when off or when a report was produced, and `1` when the sweep failed; failure text is redacted and truncated to 200 characters before printing or emitting.

## Connections

- `packages/mcp-server/src/index-store.ts` (part 2) depends on `this.sql` (tagged-template queries, `this.sql.begin`, `this.sql.unsafe`, `this.sql.end`) and `this.plane(...)` wrappers, and reads/writes tables including `memory_entries`, `memory_writes`, `memory_quarantine`, `memory_reviews`, `memory_banks`, `memory_bank_edges`, `skills_registry`, `context_matrix_entries`, `graph_nodes`, `graph_edges`, `graph_index`, `graph_history`, and `rollup_freshness`. It calls helpers visible in this part: `redact`, `toMemoryEntry`, `normalizeIdentifier`, `isForgetMarker`, `memoryExpiry`, `memoryGraphId`, `grantedToCaller`, `transition`, `toSkillRow`, `toMemoryBank`, `parseReaders`, `sweepPolicyFromEnv`, `planSweep`, `executeSweep`, `memoryLifecycleQuery`, and `archiveAccess`/`tableSpec`/`exportedColumns` for the snapshot and restore interfaces.
- `packages/mcp-server/src/index-sweep.ts` imports `DEFAULT_LEASE_TTL_SECONDS` from `./lease.ts`, `FORGET_MARKER_PREFIX` from `./memory-forget.ts`, `retainDocumentId` from `./memory-retain.ts`, `bankForSurface` and `HindsightConfig` from `./planes/hindsight.ts`, and `MemoryExpiryMode` from `./types.ts`.
- `packages/mcp-server/src/index-sweep-run.ts` imports `loadConfig` from `./config.ts`, `GreptimeClient` from `./greptime.ts`, `IndexStore` from `./index-store.ts`, sweep helpers from `./index-sweep.ts`, `hindsightFromEnv` from `./planes/hindsight.ts`, `redact` from `./redact.ts`, and `Substrate` from `./service.ts`.

## Review notes

- Check any change to the `holder`/`outcome` conditions in `restoreWrite`, `releaseWrite`, and the `insertEntryTx` claim check, and to the row-lock ordering relative to the retire/insert statements, since the code's fencing depends on all three being inside one transaction.
- Check cursor changes against the microsecond rendering in `searchMemoryPage` and `memoryEntriesAfterCursor`; a millisecond-truncated cursor changes which rows the next page returns.
- Check `servable` and its callers (`searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`, `memoryEntriesByIds`) together: the `agent:` scope filter, the `graph_index` existence filter, and the expiry tagging are split between the SQL and this post-filter.
- Check limit and bound constants (`MAX_FORGET_ENTRIES`, `MAX_FORGET_LOOKUP_IDS`, `MAX_ROLLBACK_SELECT_LIMIT`, `MAX_EDGES_PER_BANK`, `MAX_ARCHIVE_PAGE_ROWS`, `RESTORE_BATCH_ROWS`) against callers that rely on `truncated` flags rather than errors.
- In the sweep, verify count and delete predicates stay identical per class, that `executeSweep` still counts before deleting, and that `graphs-terminal` still re-reads locked node leases before deleting any graph rows.
- Verify `decideSkill` and `upsertProposedSkill` still take the same `skillDecisionLockKey` advisory lock before counting or version assignment, and that `transition` outcomes (`exists`, `refuse`, `apply`) are all still handled.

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
