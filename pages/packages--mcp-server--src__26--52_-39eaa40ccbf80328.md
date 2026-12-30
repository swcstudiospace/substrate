<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/52)","sourcesHash":"1aa0d51724a065eb1c7e906f4bb233279616817902d5e39dc00c13f5a96c572a","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/index.ts","packages/mcp-server/src/jetstream-lag.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts"]} -->
# packages/mcp-server/src (26/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` boots the MCP HTTP server and provides node-lease fencing, JetStream consumer-lag alerting, and verified ledger archiving.

## Interface

- `packages/mcp-server/src/index.ts` exports nothing; it loads config, constructs `Substrate`, `createObservability` and `createHttpServer`, starts optional background jobs, listens on `config.host`/`config.port`, and handles `SIGINT`/`SIGTERM`.
- `packages/mcp-server/src/lease.ts` exports `normalizeTtlSeconds`, `newLeaseId`, `parseTime`, `leaseExpiry`, `leaseState`, `sameHolder`, `holderOf`, `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, `holderLeaseView`, `NO_LEASE`, TTL constants and lease types.
- `packages/mcp-server/src/lease-fence.ts` exports `FENCE_MODES`, `parseFenceMode`, `decideFence`, `fenceStamp` and `parsePresented`.
- `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings`, `LeaseExpirySweeper` and interval constants; each pass calls `deps.service.reapExpiredLeases()`.
- `packages/mcp-server/src/jetstream-lag.ts` exports `backlogOf`, `laggingConsumers`, `createConsumerLagMonitor`, `ConsumerLagSweep`, `jetStreamConsumerReader` and lag threshold, cooldown, sweep and timeout constants.
- `packages/mcp-server/src/ledger-archive.ts` exports `ArchiveRefused`, `LedgerUsageError`, day helpers (`dayOf`, `isDay`, `dayWindow`, `isDayClosed`, `newestClosedDay`, `archivedDays`, `daysToArchive`), `refusedOutDir`, `refusedMount`, `archiveWindow`, `verifyArchive`, pending-note helpers, `parseLedgerArgs` and formatting helpers.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `greptimePeriodReader`; `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring` and `periodPorts`; `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `ArchiveStoreError`, `S3ArchiveObjectStore` and `createBunS3ArchiveStore`.

## Contracts

- `packages/mcp-server/src/index.ts` catches `ConfigError` from `loadConfig`/`assertGreptimeEnforceBoot`, writes a names-only line to stderr and exits `78`; a `counterGateRefusal()` of `evicts-counters` sets exit `78`, otherwise `75`, after stopping the fabric dataplane. Other boot problems are written as `degraded`/`misconfigured` lines and boot continues. Shutdown is single-entry via `shuttingDown`, drains retains/events/transitions, and races final flushes against `SHUTDOWN_FLUSH_MS` (`2000`).
- `packages/mcp-server/src/lease.ts` clamps TTL to `30..86400` seconds (default `900`). `decideClaim` renews only the same `(surface, session_id)` holder and keeps its `lease_id`; free or expired claims mint a new id and increment `epoch`; denied claims return `lease_id: null`. `decideHeartbeat` and `decideRelease` check stranger-surface before lease-id comparison; expired heartbeats are refused. `leaseView` always nulls `lease_id`; `holderLeaseView` includes it.
- `packages/mcp-server/src/lease-fence.ts` checks in order: `session-required`, `unheld`, `not-holder`, `expired`, `epoch-stale`, `lost`. `fenceStamp` emits only `epoch` and verdict. `parsePresented` requires a non-negative safe-integer `epoch` and, if present, a non-empty string `lease_id`.
- `packages/mcp-server/src/lease-sweeper.ts` defaults the reap interval to `30000` ms, `0` disables, other values clamp to `1000..3600000`; the constructor throws `RangeError` for a non-positive-integer interval. Passes are single-flight, none start after `stop()`, and `passOnce` catches failures.
- `packages/mcp-server/src/jetstream-lag.ts` computes backlog as `pending + ackPending`, filters at `>= threshold` (default `500`) sorted descending, suppresses per-consumer alerts for `CONSUMER_LAG_COOLDOWN_MS`, counts enqueue failures in `failed`, and returns `{state:"off"}` when disabled. `ConsumerLagSweep.start` is idempotent and unrefs its timer; `tick` is single-flight and does not reject. `jetStreamConsumerReader` returns `[]` for null servers, skips a stream whose consumer list fails, and closes the listing in `finally`.
- `packages/mcp-server/src/ledger-archive.ts` refuses unclosed days, rejected output dirs/mounts, unreadable or insufficient free space, and already-manifested days before paging; it writes `.part` files, commits data files before the manifest, discards parts on error, and throws if the export cursor does not advance. `verifyArchive` returns mismatches rather than throwing on findings.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts` throws `PeriodReadError` for invalid period, page timeout/deadline, page failure, cursor non-advance, or exceeding `maxRows`. `packages/mcp-server/src/ledger-period-archive-s3.ts` validates keys before prefixing and throws `ArchiveStoreError` on I/O failures; `read` returns `null` only after `exists` reports absence.

## Connections

`packages/mcp-server/src/index.ts` depends on `./config.ts`, `./server.ts`, `./service.ts`, `./observe.ts`, `./fabric-auth.ts` and `@​substrate/observability`. Lease files depend on `./lease.ts` types and `./redact.ts`. JetStream lag depends on `@​nats-io/transport-node`, `@​nats-io/jetstream` and `./planes/nats.ts`. Ledger archive code depends on `@​substrate/ledger`, `zod`, `./greptime.ts`, `./event.ts`, `./service/event-query.ts`, `./ledger-period-archive.ts`, `./blob-store-s3.ts` and `./r2.ts`, plus Node `fs`, `path`, `crypto` and `child_process`.

## Review notes

- Check refusal-check ordering in `decideClaim`, `decideHeartbeat`, `decideRelease` and `decideFence`, and that no new view exposes `lease_id` except `holderLeaseView` and grant paths.
- Check epoch increments, cursor-advance guards, single-flight timers and `stop()`/`idle()` behaviour when changing sweeps.
- Check archive gates still run before `mkdirSync`/writes, the manifest is still written last, and partial-hour handling in `verifyArchive` is preserved.
- Check boot exit codes (`78`/`75`), stderr flushing before `process.exit`, and that shutdown bounds and drain order are unchanged.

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
