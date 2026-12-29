<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/51)","sourcesHash":"1aa0d51724a065eb1c7e906f4bb233279616817902d5e39dc00c13f5a96c572a","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/index.ts","packages/mcp-server/src/jetstream-lag.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts"]} -->
# packages/mcp-server/src (26/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` boots the substrate MCP service and provides node leasing, JetStream lag alerting, and verified off-box ledger archiving.

## Interface

- `packages/mcp-server/src/index.ts` is a top-level executable with no exports shown; it loads configuration, constructs `Substrate` and observability, starts background planes and sweeps, creates the HTTP server via `createHttpServer`, and registers `SIGINT`/`SIGTERM` handlers.
- `packages/mcp-server/src/lease.ts` exports `normalizeTtlSeconds`, `newLeaseId`, `leaseExpiry`, `leaseState`, `sameHolder`, `holderOf`, `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, `holderLeaseView`, plus lease types and TTL constants.
- `packages/mcp-server/src/lease-fence.ts` exports `FENCE_MODES`, `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented`.
- `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings` and `LeaseExpirySweeper`, with interval constants and service/timer dependency types.
- `packages/mcp-server/src/jetstream-lag.ts` exports `backlogOf`, `laggingConsumers`, `createConsumerLagMonitor`, `ConsumerLagSweep`, `jetStreamConsumerReader`, lag thresholds, and snapshot/listing types.
- `packages/mcp-server/src/ledger-archive.ts` exports `archiveWindow`, `verifyArchive`, `archivedDays`, `daysToArchive`, `isDayClosed`, `newestClosedDay`, `refusedOutDir`, `refusedMount`, `archiveNote`, `recordArchiveNote`, `retryPendingNotes`, `parseLedgerArgs`, formatting helpers, `ArchiveManifest`, `VerifyReport`, and `ArchiveRefused`.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `greptimePeriodReader`.
- `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`.
- `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `S3ArchiveObjectStore`, `createBunS3ArchiveStore`, and `ArchiveStoreError`.

## Contracts

- `packages/mcp-server/src/index.ts` exits `78` for `ConfigError` and for a counter gate report of `evicts-counters`, and `75` for `did-not-prove`; other configuration errors are rethrown. Shutdown is guarded against re-entry and races bounded flush/drain work against fixed timeouts before exiting `0`.
- `decideClaim` in `packages/mcp-server/src/lease.ts` returns a proposal keyed by `observed_epoch`; renewal keeps the lease ID, a change of hold increments epoch and mints a new ID, and denial returns `lease_id: null`. `decideHeartbeat` refuses unheld, stranger-surface, mismatched-ID, and expired leases. `decideRelease` distinguishes `released`, `noop`, and `forced`, and refuses stranger, stale-ID, and missing-ID cases. `leaseView` nulls the lease ID; `holderLeaseView` includes it.
- `decideFence` in `packages/mcp-server/src/lease-fence.ts` checks session presence, held state, surface, expiry, epoch, then session/lease ID in that order; `fenceStamp` and successful verdicts contain no lease ID. `parsePresented` requires a non-negative safe-integer epoch and, if present, a non-empty string lease ID.
- `LeaseExpirySweeper` in `packages/mcp-server/src/lease-sweeper.ts` validates a positive safe-integer interval, shares an in-flight pass, starts no pass after `stop`, and converts pass failures to a reported line and `null` rather than rejecting.
- `createConsumerLagMonitor` in `packages/mcp-server/src/jetstream-lag.ts` returns `off` without reading when disabled; otherwise it computes backlog as `pending + ackPending`, filters at threshold, sorts descending, suppresses per-consumer alerts during cooldown, counts enqueue failures, and treats duplicate enqueue results as suppression until the dedupe window rolls over.
- `archiveWindow` in `packages/mcp-server/src/ledger-archive.ts` refuses unclosed days, rejected output directories, non-dedicated mounts, insufficient free space, and already-manifested days before writing data files; it writes `.part` files, renames data files before the manifest, and discards `.part` files on failure. `verifyArchive` reports disagreements as `VerifyMismatch` entries and sets `ok` only when none exist.
- `greptimePeriodReader` in `packages/mcp-server/src/ledger-period-archive-greptime.ts` throws `PeriodReadError` for invalid periods, page failure, timeout, cursor non-advance, or exceeding `maxRows`, rather than returning a partial period.
- `livePeriods` in `packages/mcp-server/src/ledger-period-archive-live.ts` throws on invalid ranges, listing failure, unreadable day values, or more than `maxDays`. `S3ArchiveObjectStore` in `packages/mcp-server/src/ledger-period-archive-s3.ts` rejects invalid keys with `bad_key` and wraps client failures as `io`; a missing object returns `null` only after an existence check.

## Connections

- `packages/mcp-server/src/index.ts` depends on `./config.ts`, `./config-error.ts`, `./service.ts`, `./server.ts`, `./observe.ts`, `./fabric-auth.ts`, `./watchdog.ts`, and multiple warning, plane, and timer modules not shown here.
- `packages/mcp-server/src/lease-fence.ts` and `packages/mcp-server/src/lease-sweeper.ts` build on `packages/mcp-server/src/lease.ts`; the sweeper also uses `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/jetstream-lag.ts` uses `@​nats-io/transport-node`, `@​nats-io/jetstream`, `packages/mcp-server/src/planes/nats.ts`, and the fabric outbox and timer types.
- `packages/mcp-server/src/ledger-archive.ts` uses `@​substrate/ledger`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/service/event-query.ts`, and Node filesystem/process APIs.
- `packages/mcp-server/src/ledger-period-archive-live.ts` composes `packages/mcp-server/src/ledger-period-archive-greptime.ts`, `packages/mcp-server/src/ledger-period-archive-s3.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, and `packages/mcp-server/src/r2.ts`.

## Review notes

- Check boot-order changes in `packages/mcp-server/src/index.ts` against refusal, degraded-warning, start, and shutdown sequences, especially exit codes and cleanup before exit.
- Check lease and fence changes for check ordering, epoch/ID handling, anonymous-caller handling, and whether any non-holder view can expose a lease ID.
- Check sweeper and lag-monitor changes for single-flight behaviour, timer clearing, cooldown/dedupe state, and failure counting.
- Check archive changes for refusal-before-write ordering, `.part` cleanup, manifest-last ordering, cursor advance, hash/chain/root recomputation, and refusal of partial period reads or truncated live listings.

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

- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/jetstream-lag.ts`
- `packages/mcp-server/src/lease-fence.ts`
- `packages/mcp-server/src/lease-sweeper.ts`
- `packages/mcp-server/src/lease.ts`
- `packages/mcp-server/src/ledger-archive.ts`
- `packages/mcp-server/src/ledger-period-archive-greptime.ts`
- `packages/mcp-server/src/ledger-period-archive-live.ts`
- `packages/mcp-server/src/ledger-period-archive-s3.ts`
