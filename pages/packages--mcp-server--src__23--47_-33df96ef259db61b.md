<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/47)","sourcesHash":"84b1566fd036356856fa1990a4cef2721eed89081800b50b88e842c40a7fc2a1","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts"]} -->
# packages/mcp-server/src (23/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Postgres index retention, node-lease coordination and fencing, and verified off-box ledger archiving, plus the server entry point that boots those planes.

## Interface

- `packages/mcp-server/src/index.ts` exports nothing; it loads config, constructs `Substrate` and observability, starts background jobs, creates the HTTP server via `createHttpServer`, and installs `SIGINT`/`SIGTERM` shutdown handlers.
- `packages/mcp-server/src/index-sweep.ts` exports `TERMINAL_GRAPH_STATUSES`, `SWEEP_MODES`, `DEFAULT_SWEEP_POLICY`, `SWEEP_POLICY_ENV`, `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `SWEEP_CLASS_IDS`, `SWEEP_CLASSES`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, and `formatMemoryLifecycleReport`. `executeSweep` takes a caller-supplied `SweepRunner`; `planSweep` converts a `SweepPolicy` and `now` into per-class cutoffs.
- `packages/mcp-server/src/lease.ts` exports `normalizeTtlSeconds`, `newLeaseId`, `NO_LEASE`, `parseTime`, `leaseExpiry`, `leaseState`, `sameHolder`, `holderOf`, `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, and `holderLeaseView`, over `LeaseSnapshot`, `LeaseHolder`, and decision types.
- `packages/mcp-server/src/lease-fence.ts` exports `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented`. `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings` and `LeaseExpirySweeper`, whose dependency is a `LeaseReapService.reapExpiredLeases()`.
- `packages/mcp-server/src/ledger-archive.ts` exports day helpers (`isDay`, `dayWindow`, `isDayClosed`, `newestClosedDay`, `archivedDays`, `daysToArchive`), gates (`refusedOutDir`, `refusedMount`, `freeKbOf`, `releaseShaOf`), `archiveWindow`, `verifyArchive`, `archiveNote`, `recordArchiveNote`, `retryPendingNotes`, `parseLedgerArgs`, and formatters, plus `ArchiveRefused` and `LedgerUsageError`.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `greptimePeriodReader`; `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`; `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `ArchiveStoreError`, `S3ArchiveObjectStore`, and `createBunS3ArchiveStore`.

## Contracts

- Sweep defaults are conservative in code: unrecognised `SUBSTRATE_INDEX_SWEEP` values map to `dry-run`; `--apply` is refused unless the env also equals `apply`; `--dry-run` overrides both. Invalid policy integers fall back to defaults within `1..3650` days and `1..5000` batch.
- `executeSweep` counts every class before any delete. Report-only classes never delete. `ttl` classes delete only when `planSweep` receives `expiry: "enforce"` and swaps in `underEnforce`. The batch loop is bounded by `ceil(candidates/batch)+1` and stops on a short pick or short delete.
- `graphs-terminal` picks terminal graphs with no live lease, locks all their nodes, re-reads lease liveness, and deletes a graph whole or not at all; picked-but-live graphs are counted under `skippedAs`. Forgotten memory rows (`FORGET_MARKER_PREFIX`) are excluded from `entries-superseded`.
- Lease decisions check identity before lease-id comparison: `decideClaim` denies stranger-surface renewal, `decideHeartbeat` refuses `unheld`, `not-holder`, `lost`, then `expired`, and `decideRelease` requires force or a matching lease id. Holder-changing claims bump `epoch` and mint a new id; renewal keeps the id. `leaseView` always nulls `lease_id`; only `holderLeaseView` exposes it. `decideFence` orders refusals `session-required`, `unheld`, `not-holder`, `expired`, `epoch-stale`, `lost`, and its verdict/stamp never contain a lease id.
- `LeaseExpirySweeper` throws `RangeError` for a non-positive interval, runs at most one pass at a time, starts no pass after `stop()`, and `pass()`/`idle()` do not reject on service failure.
- `archiveWindow` refuses, before writing, an unclosed day, a gated output directory/mount, unreadable or insufficient free space, and an existing manifest. It writes `.part` files and renames data files before the manifest; on error it discards the `.part` files. `verifyArchive` returns mismatches rather than throwing on findings, and treats hours with fewer members than a receipt as `partial`, not mismatched. `recordArchiveNote` writes its pending marker before emitting and removes it only on `stored`.
- The period reader throws `PeriodReadError` on row-cap, deadline, page timeout, page failure, or non-advancing cursor. `S3ArchiveObjectStore` throws `bad_key` for keys outside its segment pattern and wraps client failures as `io`; a missing object returns `null` only after `exists` reports absence.

## Connections

- `packages/mcp-server/src/index-sweep.ts` depends on `DEFAULT_LEASE_TTL_SECONDS` from `packages/mcp-server/src/lease.ts`, `FORGET_MARKER_PREFIX` from `packages/mcp-server/src/memory-forget.ts`, `retainDocumentId` from `packages/mcp-server/src/memory-retain.ts`, and `bankForSurface` from `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/lease-fence.ts` depends on `holderOf`, `leaseExpiry`, and `leaseState` from `packages/mcp-server/src/lease.ts`.
- `packages/mcp-server/src/ledger-archive.ts` depends on `@​substrate/ledger`, `hashRecord`, `rowToEvent`, and Greptime export/anchor types. The period-archive files depend on `exportWindow`, `rowToEvent`, `PeriodReadError` ports, and the S3/R2 adapters.

## Review notes

- Check count and delete predicates stay identical per sweep class, parameter numbering after predicate params, and that JSON id parameters use the `::text::jsonb` form shown in `IDS_IN`.
- Check any new sweep class has an explicit `delete`/`report` mode, a policy or fixed `days`, and cannot reach `deleteBatch` under `report` expiry.
- Check lease changes preserve refusal ordering, epoch bumps only on holder change, and that no new view leaks `lease_id`.
- Check archive changes preserve refuse-before-write gates, manifest-last ordering, pending-note-before-emit, and cursor-advance guards.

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

- `packages/mcp-server/src/index-sweep.ts`
- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/lease-fence.ts`
- `packages/mcp-server/src/lease-sweeper.ts`
- `packages/mcp-server/src/lease.ts`
- `packages/mcp-server/src/ledger-archive.ts`
- `packages/mcp-server/src/ledger-period-archive-greptime.ts`
- `packages/mcp-server/src/ledger-period-archive-live.ts`
- `packages/mcp-server/src/ledger-period-archive-s3.ts`
