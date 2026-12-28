<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/49)","sourcesHash":"9f539b8fc22f64dc08d1544a19c827005b32aacf77b05ca35e42b686cf2a4ca2","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/index-store.ts","packages/mcp-server/src/index-sweep-run.ts"]} -->
# packages/mcp-server/src (23/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Postgres-backed storage for graph leases, memory entries, skills, bank topology and archive export, plus the one-shot sweep executable that invokes it.

## Interface

The visible part of `packages/mcp-server/src/index-store.ts` (part 2 of 2) exposes `IndexStore` methods grouped as: graph lease operations (`heartbeatNode`, `reviewNode`, `releaseNode`, `reapExpiredLeases`, `expireLease`, `getNode`, `findNodesByLinear`), repo/graph reads (`claimedNodesForRepo`, `nodesForRepo`, `edgesForRepo`, `appliedMigrationVersions`, `setGraphStatus`), correlation bindings (`bindCorrelation`, `graphForCorrelation`, `correlationsForGraph`, `correlationForGraph`), memory writes (`claimWrite`, `finishWrite`, `restoreWrite`, `releaseWrite`, `standingEntry`, `insertEntry`, `deleteEntry`, `readEntry`, `quarantineEntry`, `enqueueReview`, `attachSource`), memory reads and counts (`searchMemory`, `searchMemoryPage`, `memoryForBrief`, `memoryForGraphScope`, `memoryEntriesAfterCursor`, `memoryEntriesCreatedAfter`, `memoryEntriesInScopesSince`, `memoryEntriesForCapsule`, `markMemoryForgotten`, `forgetMarksBetween`, `memoryMarkers`, `forgottenEntryIds`, `memoryDocumentShared`, several `*Count` methods, `rollupFreshness`, `graphHistorySpan`, `governanceQueue`), bank topology (`readMemoryBanks`, `writeMemoryBankLink`, `listMemoryBanks`, `listMemoryBankEdges`, `memoryBankNeighbours`), context candidates (`insertContextCandidate`, `listAcceptedContext`, `acceptContextCandidate`), skills (`upsertProposedSkill`, `skillVersion`, `decideSkill`, `listSkills`, `proposedSkillCount`), lifecycle/reconcile/archive (`sweep`, `memoryLifecycleCandidates`, `ping`, `capacity`, `tuneGraphNodes`, `withExportSnapshot`, `withRestoreTransaction`, `close`), and exported helpers/types `MAX_ARCHIVE_PAGE_ROWS`, `IndexSnapshotReader`, `IndexRestoreTx`, `toLinearNodeMatch`, `toFileProvenance`, `toMemoryEntry`, `leaseSnapshot`, `skillDecisionLockKey`, `indexMigrateLockKey`. Public lease wrappers call private `*Unguarded` implementations through `this.plane(...)`; `searchMemory` delegates to `searchMemoryPage`. `packages/mcp-server/src/index-sweep-run.ts` exports nothing; it is run as `bun packages/mcp-server/src/index-sweep-run.ts [--apply | --dry-run] [--json]` and calls `IndexStore.sweep`, `IndexStore.memoryLifecycleCandidates`, `IndexStore.close` and `Substrate.emit`.

## Contracts

Lease mutations gate first on `decideClaim`/`decideHeartbeat`/`decideRelease` against a `leaseSnapshot`, then re-check ownership in SQL: heartbeat and review require matching `lease_id` and `coalesce(lease_expires_at, claimed_at + DEFAULT_LEASE_TTL_SECONDS) > now()`, release requires matching `lease_epoch` and the decision's `lease_id`, and reaping matches observed `lease_id`, `claimed_by`, `lease_expires_at` and `lease_heartbeat_at`. Release writes `alsoSetState` in the same statement that clears lease columns; `lease_epoch` is not reset. `bindCorrelation` uses `insert ... on conflict do nothing` with at most three bind/read attempts before throwing. `claimWrite` mints a new `hold_...` holder on each takeover, never hands over an unexpired explicit `accepted` key, and only takes over stale in-flight claims for the same request or a recoverable legacy reservation; `finishWrite`, `restoreWrite` and `releaseWrite` are conditional on `holder`, and `releaseWrite` only deletes `in-flight` rows. `insertEntry` locks the `memory_writes` row inside its transaction, retires `supersedes` and inserts in that transaction, and maps `StandingTaken` to `standing-exists`. `markMemoryForgotten`, cursor readers and several lookups throw on malformed markers, cursors, instants or out-of-range limits and return `truncated` flags rather than silent partial results. Search/brief serving filters by `superseded_by is null` by default, restricts `agent:` scopes to the caller's surface and repo, requires a `graph_index` row for `graph:` scopes on serving reads, and applies `servable` expiry tagging/filtering after paging. The sweep script exits 2 on mutual `--apply`/`--dry-run`, unknown flags, a refused `--apply` or missing `SUBSTRATE_PG_URL`; exits 0 when off or successful; emits one `note` on success or one `warning` on failure and exits 1 on failure.

## Connections

`packages/mcp-server/src/index-store.ts` depends on SQL tables `graph_nodes`, `graph_index`, `graph_edges`, `graph_bindings`, `memory_entries`, `memory_writes`, `memory_quarantine`, `memory_reviews`, `memory_banks`, `memory_bank_edges`, `skills_registry`, `context_matrix_entries`, `schema_migrations`, `graph_history`, `recall_issued` and `recall_feedback`, plus `this.sql`, `this.plane`, `this.leaseWrite`, `this.leaseOutbox`, `postgresFabricTx` and helpers including `decideClaim`, `decideHeartbeat`, `decideRelease`, `normalizeTtlSeconds`, `normalizeIdentifier`, `redact`, `memoryExpiry`, `planSweep`/`executeSweep`, `tableSpec`/`exportedColumns` and `randomUUID`. `packages/mcp-server/src/index-sweep-run.ts` depends on `loadConfig`, `GreptimeClient`, `IndexStore`, sweep helpers from `index-sweep.ts`, `hindsightFromEnv`, `redact` and `Substrate`.

## Review notes

Check that any changed lease write preserves both the decision check and the SQL fence, uses server `now()` for expiry, keeps lease-event enqueueing with the write, and keeps state changes inside the fenced release statement. Check that `claimWrite`/`insertEntry` holder, reservation and `request_hash` logic still serialise on the `memory_writes` row and that retries cannot inherit another request's entry. Check cursor changes keep `(created, id)` ordering and microsecond cursor rendering, `servable` keeps cursor advancement based on raw rows, and read filters do not leak `agent:` or orphaned `graph:` rows. Check bounds, deduped id lists, `truncated` results and advisory-lock ordering in `writeMemoryBankLink` and `decideSkill`.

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
