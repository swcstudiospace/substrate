<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/50)","sourcesHash":"b0cfba750becef778fd9d56b549e10581bf903035b7ad6737a79430f7e42fadf","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts","packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts"]} -->
# packages/mcp-server/src (24/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres-backed memory, graph, skills, and archive storage in `packages/mcp-server/src/index-store.ts`, the retention-sweep planning and one-shot runner in `packages/mcp-server/src/index-sweep.ts` and `packages/mcp-server/src/index-sweep-run.ts`, and the HTTP service bootstrap in `packages/mcp-server/src/index.ts`.

## Interface

- In the shown portion of `packages/mcp-server/src/index-store.ts`: `IndexStore` methods for write-claim recovery (`restoreWrite`, `releaseWrite`), standing-entry lookup and transactional insertion (`standingEntry`, `insertEntry`), compensating deletion (`deleteEntry`), successor and single-entry reads (`successorScopeOf`, `successorCreated`, `readEntry`, `readMemoryText`), forgetting and reconcile reads (`markMemoryForgotten`, `memoryDocumentShared`, `memoryMarkers`, `forgetMarksBetween`, `forgottenEntryIds`), paged and scoped memory reads (`memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryEntriesForCapsule`, `memoryEntriesRecent`, `memoryEntriesByIds`, `searchMemory`, `searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`), diagnostic counts (`expiredLeaseCount`, `staleHeartbeatCount`, `requiresIncompleteHeldCount`, `gateOpenHeldCount`, `reverifyBacklogCount`, `rollupFreshness`, `graphHistorySpan`, `bankCounts`, `memoryCountForWriter`, `proposedSkillCount`), memory-bank topology (`readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, `memoryBankNeighbours`), quarantine and review queues (`attachSource`, `quarantineEntry`, `findWrite`, `findQuarantineByHash`, `enqueueReview`, `findPendingReviewByHash`, `releaseReviews`, `governanceQueue`), context-matrix candidates (`insertContextCandidate`, `listAcceptedContext`, `acceptContextCandidate`), skills registry (`upsertProposedSkill`, `skillVersion`, `decideSkill`, `listSkills`), health and maintenance (`ping`, `capacity`, `sweep`, `memoryLifecycleCandidates`, `recordDrillFact`, `reconcileHolds`, `reconcileHeldNodes`, `reconcileMemoryIds`, `reconcileGraphIds`, `reconcileMemoryRowsBefore`, `withExportSnapshot`, `withRestoreTransaction`, `tuneGraphNodes`, `close`); plus exports `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `skillDecisionLockKey`, and `indexMigrateLockKey`.
- `packages/mcp-server/src/index-sweep.ts` exports sweep policy and mode resolution (`SweepPolicy`, `DEFAULT_SWEEP_POLICY`, `SWEEP_POLICY_ENV`, `sweepPolicyFromEnv`, `SWEEP_MODES`, `sweepModeFromEnv`, `resolveSweepMode`), class definitions (`SWEEP_CLASS_IDS`, `SWEEP_CLASSES`, `SweepClass`, `SweepBatch`), planning and execution (`planSweep`, `executeSweep`, `SweepReport`), and formatting and lifecycle reporting (`formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, `formatMemoryLifecycleReport`).
- `packages/mcp-server/src/index-sweep-run.ts` exports nothing; it parses `--apply`, `--dry-run`, and `--json`, calls `IndexStore.sweep` and optionally `IndexStore.memoryLifecycleCandidates`, prints the report, and emits one ledger event through `Substrate.emit`.
- `packages/mcp-server/src/index.ts` exports nothing; it loads configuration, constructs `Substrate` and observability, starts background subsystems, creates the HTTP server via `createHttpServer`, and registers `SIGINT`/`SIGTERM` shutdown handlers.

## Contracts

- In `packages/mcp-server/src/index-store.ts`, `restoreWrite` and `releaseWrite` only affect rows matching the given idempotency key, holder, and `outcome = 'in-flight'`; `restoreWrite` rewrites the reserved `entry_id`/`entry_hash`, clears `request_hash`, rotates the holder to a fresh `hold_` value, and backdates `claimed` past `IN_FLIGHT_TIMEOUT_MS`.
- `insertEntry` delegates to a transaction that locks the `memory_writes` row `for update` and returns `claim-lost` when the row is missing, held by another holder, or not `in-flight`; it returns `standing-moved` when the `supersedes` target is already superseded, throws an internal `StandingTaken` when the standing-index `on conflict … do nothing` insert produces no row (converted by `insertEntry` to `standing-exists`), and otherwise returns the inserted entry. `deleteEntry` returns `false` when the entry or its deletion is absent, restores the predecessor only when no successor exists, and rewrites matching `memory_writes` rows to `outcome = 'conflict'`.
- `markMemoryForgotten` rejects non-forget markers and more than `MAX_FORGET_ENTRIES` distinct ids, and only updates rows with `superseded_by is null`. Several read methods validate limits and cursor or instant formats and throw on invalid input (`memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryForGraphScope`, `forgetMarksBetween`, `memoryMarkers`, `forgottenEntryIds`). `insertContextCandidate` and `acceptContextCandidate` return `disabled`/`false` without querying when `contextMatrixWrite` is off. `writeMemoryBankLink` takes a per-bank advisory lock and returns `false` when a new edge would reach `MAX_EDGES_PER_BANK`. `decideSkill` serialises per `(repo, name)` with an advisory lock, applies the imported `transition` verdict, and throws after two unsuccessful insert attempts.
- In `packages/mcp-server/src/index-sweep.ts`, `sweepPolicyFromEnv` falls back to defaults for malformed or out-of-range values, `sweepModeFromEnv` falls back to `dry-run`, and `resolveSweepMode` refuses `--apply` unless the environment also resolves to `apply`, while `--dry-run` always wins. `planSweep` only substitutes the `underEnforce` delete shape for TTL classes when `expiry === "enforce"`. `executeSweep` counts every class before any deletion, bounds delete rounds from the counted candidates, and stops a class when a batch is short or deletes fewer than it picked. `memoryLifecycleQuery` returns per-class counts plus at most `policy.batch` rows per TTL class.
- In `packages/mcp-server/src/index-sweep-run.ts`, exit code is `2` for unknown or conflicting flags, a refused `--apply`, or a missing Postgres URL; `0` when the mode is `off` or the sweep ran; and `1` when the sweep failed. In `packages/mcp-server/src/index.ts`, a `ConfigError` at boot writes one names-only line and exits `78`; a counter-gate refusal sets exit code `78` or `75`, stops the fabric dataplane, and exits after flushing stderr.

## Connections

- `packages/mcp-server/src/index-store.ts` depends on its `this.sql` Postgres client and the tables `memory_entries`, `memory_writes`, `memory_quarantine`, `memory_reviews`, `memory_banks`, `memory_bank_edges`, `graph_nodes`, `graph_edges`, `graph_index`, `graph_history`, `skills_registry`, `context_matrix_entries`, and `rollup_freshness`, plus helpers including `redact`, `toMemoryEntry`, `normalizeIdentifier`, `memoryExpiry`, `memoryGraphId`, `isForgetMarker`, `timestamp`/`instantOf`, `withTimeout`, and the sweep builders from `packages/mcp-server/src/index-sweep.ts`.
- `packages/mcp-server/src/index-sweep.ts` imports `DEFAULT_LEASE_TTL_SECONDS`, `FORGET_MARKER_PREFIX`, `retainDocumentId`, and `bankForSurface`. `packages/mcp-server/src/index-sweep-run.ts` imports `loadConfig`, `GreptimeClient`, `IndexStore`, `Substrate`, `hindsightFromEnv`, and `redact`. `packages/mcp-server/src/index.ts` imports configuration and warning helpers, `Substrate`, `createHttpServer`, observability and audit wiring, fabric authentication, and assorted timers and samplers.

## Review notes

- Check that any change to claim handling keeps the holder-conditional predicates and keeps the ownership check inside the same transaction and row lock as the entry insert in `insertEntry`.
- Check changes to cursors in `searchMemoryPage` and `memoryEntriesAfterCursor` against the `(created, id)` ordering and microsecond timestamp rendering, and check that `servable` filtering does not advance cursors incorrectly.
- Check limit, distinct-id, and marker validations before queries in the forget, reconcile, and paged-read methods, and check advisory-lock acquisition order in `writeMemoryBankLink` and `decideSkill`.
- Check sweep changes so count and delete predicates stay shared per class, TTL deletion remains reachable only through `planSweep` with `enforce`, and `graphs-terminal` still re-reads locked node leases before deleting graph rows.
- Check `packages/mcp-server/src/index-sweep-run.ts` exit codes and the two-key `--apply` gate, and check `packages/mcp-server/src/index.ts` boot refusals and the bounded shutdown drains for retains, events, transitions, and the final flush.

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
