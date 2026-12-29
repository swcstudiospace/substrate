<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/50)","sourcesHash":"efd2bd4100fcba9032828686b1d9740648ba3092068fbccddffdaaa8917f865d","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts","packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts"]} -->
# packages/mcp-server/src (24/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres index for memory, graph, skills and bank data, its retention sweep, and the executables that run the sweep and boot the MCP server.

## Interface

- `packages/mcp-server/src/index-store.ts` (part 2 of 2 only): `IndexStore` methods for idempotent writes (`finishWrite`, `restoreWrite`, `releaseWrite`, `findWrite`), entry writes (`insertEntry`, `deleteEntry`, `standingEntry`, `readEntry`), forget/reconcile reads (`markMemoryForgotten`, `memoryMarkers`, `forgetMarksBetween`, `forgottenEntryIds`), searches (`searchMemory`, `searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`, `memoryEntriesByIds`), bank topology (`readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, `memoryBankNeighbours`), governance (`quarantineEntry`, `enqueueReview`, `releaseReviews`, `governanceQueue`), skills (`upsertProposedSkill`, `decideSkill`, `listSkills`, `skillVersion`), context candidates, health counts, `sweep`, `ping`, `capacity`, `withExportSnapshot`, `withRestoreTransaction` and `close`; plus exported `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `skillDecisionLockKey` and `indexMigrateLockKey`.
- `packages/mcp-server/src/index-sweep.ts`: `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, `formatMemoryLifecycleReport`, the policy/mode constants and the `Sweep*` types.
- `packages/mcp-server/src/index-sweep-run.ts`: executable CLI accepting `--apply`, `--dry-run` and `--json`; it calls `IndexStore.sweep`, `IndexStore.memoryLifecycleCandidates` and `Substrate.emit`.
- `packages/mcp-server/src/index.ts`: executable entry point with no exports; it loads config, constructs `Substrate` and `createHttpServer`, starts background services and registers shutdown handlers.

## Contracts

- `finishWrite`, `restoreWrite` and `releaseWrite` only affect rows matching both the idempotency key and the supplied holder; `releaseWrite` and `restoreWrite` also require `outcome = 'in-flight'`.
- `insertEntry` checks claim ownership inside the insert transaction, retires `row.supersedes` only while it is still unsurpassed, inserts with `on conflict (conflict_key) ... do nothing` on the standing predicate, and maps the internal `StandingTaken` throw to `standing-exists`; mismatched ownership returns `claim-lost` and a missing retire returns `standing-moved`.
- `deleteEntry` returns `false` when the entry is absent or already has a successor; otherwise it deletes the entry, restores `superseded_by = null` on its predecessor only when no successor exists, and marks writes for that entry as `conflict`.
- `markMemoryForgotten` rejects non-forget markers, deduplicates ids, rejects more than `MAX_FORGET_ENTRIES`, and updates only rows with `superseded_by is null`.
- Bounded reads throw on out-of-range limits or malformed cursors/instants: `memoryEntriesAfterCursor` (1–1000), `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `forgetMarksBetween`, `memoryMarkers` and `forgottenEntryIds`.
- `searchMemoryPage` orders by `created desc, id desc` and derives the next cursor from the raw page before `servable` filtering; `servable` hides expired entries only when expiry mode is `enforce` and the read did not request expired entries.
- `decideSkill` takes a per-`(repo, name)` advisory lock before counting approved rows, applies `transition` to the locked row, and retries once when a concurrent insert creates the row.
- Sweep deletion requires both environment and flag agreement: `resolveSweepMode` refuses `--apply` unless `SUBSTRATE_INDEX_SWEEP=apply`, while `--dry-run` always wins. `executeSweep` counts all classes before deleting, bounds delete rounds by the counted candidates, and `graphs-terminal` skips any graph with a live lease row locked in the same transaction.
- `rollupFreshness` and `graphHistorySpan` return `null` when `to_regclass` shows the table absent.

## Connections

- `packages/mcp-server/src/index-store.ts` depends on its SQL handle and `this.plane` gate, and on `redact`, `normalizeIdentifier`, `memoryExpiry`, `isForgetMarker`/`FORGET_MARKER_PREFIX`, `retainDocumentId`, sweep planning from `packages/mcp-server/src/index-sweep.ts`, and tables including `memory_entries`, `memory_writes`, `memory_banks`, `memory_bank_edges`, `graph_nodes`, `graph_index`, `skills_registry`, `memory_reviews` and `memory_quarantine`.
- `packages/mcp-server/src/index-sweep.ts` depends on `DEFAULT_LEASE_TTL_SECONDS`, `FORGET_MARKER_PREFIX`, `retainDocumentId` and `bankForSurface`.
- `packages/mcp-server/src/index-sweep-run.ts` depends on `loadConfig`, `IndexStore`, `GreptimeClient`, `hindsightFromEnv`, `redact` and `Substrate`.
- `packages/mcp-server/src/index.ts` depends on `loadConfig` and its warning helpers, `createObservability`, `createHttpServer`, `Substrate`, timers for SLO/docs/metrics/watchdog, and fabric, recall, planning and memory-maintenance starters.

## Review notes

- Check holder-conditional updates and the `insertEntry` transaction together: moving the claim check outside it, or splitting retire from insert, changes the returned `claim-lost`/`standing-moved`/`standing-exists` behaviour.
- Check any new bounded read for its limit, cursor parsing and `truncated`/`next` calculation against the raw page, not the filtered page.
- Check sweep changes against both modes: a class that deletes under `report`, or a `ttl` class reachable without `underEnforce`, changes retention; graph deletion must remain whole-graph when any node lease is live.
- Check boot changes in `packages/mcp-server/src/index.ts` for exit codes 78/75 on config and counter-gate refusal, and that background starters remain gated by their config flags.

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
