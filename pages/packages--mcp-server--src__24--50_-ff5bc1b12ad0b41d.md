<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/50)","sourcesHash":"eb7f7c664460b63096222e8b4e4453a80c7e746495af53810b5f842a9974b6c3","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts","packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts"]} -->
# packages/mcp-server/src (24/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the Postgres-backed memory and graph index store, its retention sweep planner and executors, and the MCP server boot entry point for `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/index-store.ts` (part 2 only) exposes `IndexStore` methods for idempotent memory writes (`restoreWrite`, `releaseWrite`, `insertEntry`, `standingEntry`, `deleteEntry`, `readEntry`), forget and reconcile reads (`markMemoryForgotten`, `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryEntriesForCapsule`, `memoryMarkers`, `forgetMarksBetween`, `forgottenEntryIds`, `memoryDocumentShared`), governance (`quarantineEntry`, `enqueueReview`, `releaseReviews`, `governanceQueue`, `attachSource`), memory-bank topology (`readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, `memoryBankNeighbours`), skills registry (`upsertProposedSkill`, `skillVersion`, `decideSkill`, `listSkills`, `proposedSkillCount`), search and brief reads (`searchMemory`, `searchMemoryPage`, `memoryEntriesByIds`, `memoryForBrief`, `memoryForGraphScope`, `bankCounts`, `memoryCountForWriter`, `memoryEntriesRecent`), health counts (`expiredLeaseCount`, `staleHeartbeatCount`, `requiresIncompleteHeldCount`, `gateOpenHeldCount`, `reverifyBacklogCount`, `rollupFreshness`, `graphHistorySpan`, `ping`, `capacity`), plus `sweep`, `memoryLifecycleCandidates`, `withExportSnapshot`, `withRestoreTransaction`, `tuneGraphNodes`, `recordDrillFact`, `reconcile*`, and `close`. It also exports `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `skillDecisionLockKey`, and `indexMigrateLockKey`. `searchMemory` delegates to `searchMemoryPage`; `recordDrillFact` calls `claimWrite`, `insertEntry`, and `finishWrite`; `insertEntry` delegates to the private `insertEntryTx`.

`packages/mcp-server/src/index-sweep.ts` exports sweep policy and planning: `TERMINAL_GRAPH_STATUSES`, `SWEEP_MODES`, `SWEEP_MODE_ENV`, `SWEEP_POLICY_ENV`, `DEFAULT_SWEEP_POLICY`, `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `SWEEP_CLASS_IDS`, `SWEEP_CLASSES`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, and `formatMemoryLifecycleReport`, with types including `SweepPolicy`, `SweepClass`, `SweepBatch`, `SweepReport`, and `SweepRunner`.

`packages/mcp-server/src/index-sweep-run.ts` exports nothing; it parses `--apply|--dry-run|--json`, constructs `IndexStore` and `Substrate`, and calls `memoryLifecycleCandidates`, `sweep`, and `Substrate.emit`. `packages/mcp-server/src/index.ts` exports nothing; it builds config, observability, `Substrate`, and `createHttpServer`, then calls `Substrate` lifecycle methods and registers signal handlers.

## Contracts

`insertEntryTx` runs in `this.sql.begin`, locks the `memory_writes` row `for update`, and returns `claim-lost` when the row is missing, the holder differs, or `outcome` is not `in-flight`; it returns `standing-moved` when retiring `row.supersedes` updates zero rows, and throws `StandingTaken` when the insert returns no row, which `insertEntry` maps to `standing-exists`. `restoreWrite` and `releaseWrite` match on `idempotency_key`, `holder`, and `outcome='in-flight'`. `deleteEntry` returns `false` when the entry or a successor check blocks removal, otherwise deletes the entry, clears `superseded_by` only when no successor exists, and sets matching `memory_writes` to `outcome='conflict', entry_id=null`.

`markMemoryForgotten` throws unless `isForgetMarker(marker)` holds and unless distinct ids are at most `MAX_FORGET_ENTRIES`; it updates only rows with `superseded_by is null`. Cursor, limit, and instant parameters in `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryEntriesForCapsule`, `memoryMarkers`, `forgetMarksBetween`, `forgottenEntryIds`, and `memoryEntriesRecent` throw on non-integer, out-of-range, or unparseable inputs. `insertContextCandidate` returns `disabled` and `acceptContextCandidate` returns `false` without querying when `contextMatrixWrite` is off. `decideSkill` takes `pg_advisory_xact_lock` on `skillDecisionLockKey(repo,name)` before counting approved rows, retries creation once on an empty insert, and throws after two attempts.

In `packages/mcp-server/src/index-sweep.ts`, `boundedInt` falls back to defaults on malformed or out-of-range env values, `resolveSweepMode` returns `dry-run` for `--dry-run` and refuses `--apply` unless the env mode is `apply`, and `planSweep` substitutes `underEnforce.deleteBatch` only when `expiry === "enforce"`. `executeSweep` counts all classes before any deletes, stops a class when a batch is short or deletes fewer than it picked, and bounds rounds by `ceil(candidates/batch)+1`.

`packages/mcp-server/src/index-sweep-run.ts` exits `2` on unknown flags, conflicting flags, refused `--apply`, or missing `SUBSTRATE_PG_URL`; `0` when `off` or when a report is produced; `1` when `sweep` throws. `packages/mcp-server/src/index.ts` exits `78` on `ConfigError` and on a counter-gate `evicts-counters` refusal, and `75` when the cache does not prove its policy.

## Connections

`packages/mcp-server/src/index-store.ts` depends on `this.sql` over tables `memory_entries`, `memory_writes`, `memory_quarantine`, `memory_reviews`, `memory_banks`, `memory_bank_edges`, `skills_registry`, `context_matrix_entries`, `graph_nodes`, `graph_edges`, `graph_index`, and `rollup_freshness`, plus helpers `toMemoryEntry`, `toMemoryBank`, `toSkillRow`, `toContextCandidate`, `redact`, `normalizeIdentifier`, `timestamp`, `instantOf`, `memoryExpiry`, `memoryGraphId`, `isForgetMarker`, `transition`, `tableSpec`, `exportedColumns`, and its `plane` gate. `sweep` depends on `planSweep`, `executeSweep`, `sweepPolicyFromEnv`, and `memoryLifecycleQuery` from `packages/mcp-server/src/index-sweep.ts`, which in turn uses `DEFAULT_LEASE_TTL_SECONDS`, `FORGET_MARKER_PREFIX`, `retainDocumentId`, and `bankForSurface`.

`packages/mcp-server/src/index-sweep-run.ts` depends on `loadConfig`, `GreptimeClient`, `IndexStore`, `Substrate`, `hindsightFromEnv`, `redact`, and sweep formatters. `packages/mcp-server/src/index.ts` depends on `loadConfig` and its warning collectors, `createObservability`, `createHttpServer`, `Substrate`, fabric-auth helpers, timers (`SloNotifier`, `MetricsHistorySampler`, `DocsLagTimer`, `MentalModelRefresh`, watchdog), and signal handling.

## Review notes

Check any change to `insertEntryTx`, `deleteEntry`, `restoreWrite`, or `releaseWrite` against the holder, outcome, and `for update` predicates shown, and confirm `StandingTaken` still rolls back the retire. Check sweep changes that count and delete share the same predicate text per class in `SWEEP_CLASSES`, that `graphs-terminal` still re-reads locked node leases through `lock`/`decide`, and that `entries-ttl-*` deletes remain reachable only via `planSweep` with `enforce`. Check new reads for limit, cursor, and identifier validation matching neighbouring methods, for `servable` being applied where the shown serving reads apply it, and for `plane` labels matching existing operations. Check `packages/mcp-server/src/index.ts` changes for exit codes `78`/`75`, boot ordering around `counterGateRefusal`, `migrate`, and `server.listen`, and that shutdown still drains retains, events, and transitions before exit.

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
- `packages/mcp-server/src/index.ts`
