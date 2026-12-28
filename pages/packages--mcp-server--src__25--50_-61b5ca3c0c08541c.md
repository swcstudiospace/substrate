<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/50)","sourcesHash":"38fb23e667f085418e478ab6e234d5ecb3f1e80f51b78a91cf8dc016da66a90f","sourceSha":"4206ef7ea90d02477fd29721260b1253a624ee3f","sources":["packages/mcp-server/src/jetstream-lag.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts","packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts"]} -->
# packages/mcp-server/src (25/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements node-lease fencing and expiry, JetStream consumer-lag alerting, and two verified ledger-archive paths with their CLI runner.

## Interface

- `packages/mcp-server/src/lease.ts` exports the lease algebra: `normalizeTtlSeconds`, `newLeaseId`, `parseTime`, `leaseExpiry`, `leaseState`, `sameHolder`, `holderOf`, `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, `holderLeaseView`, `NO_LEASE`, TTL bounds, and snapshot/decision types. Callers supply `now` and snapshots; stores enforce decisions.
- `packages/mcp-server/src/lease-fence.ts` exports `FENCE_MODES`, `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented` for non-lease writes presenting an epoch and optional `lease_id`.
- `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings`, reap-interval constants, and `LeaseExpirySweeper` with `start`, `stop`, `idle`, and `pass`, calling `service.reapExpiredLeases()`.
- `packages/mcp-server/src/jetstream-lag.ts` exports `backlogOf`, `laggingConsumers`, lag thresholds/intervals, `createConsumerLagMonitor` returning `check()`, `ConsumerLagSweep` with `start`/`stop`/`tick`, and `jetStreamConsumerReader`.
- `packages/mcp-server/src/ledger-archive.ts` exports day helpers (`dayOf`, `isDay`, `dayWindow`, `isDayClosed`, `archivedDays`, `daysToArchive`), gates (`refusedOutDir`, `refusedMount`, `freeKbOf`), `archiveWindow`, `verifyArchive`, `archiveNote`, `recordArchiveNote`, `retryPendingNotes`, `parseLedgerArgs`, formatters, and `ArchiveRefused`/`LedgerUsageError`.
- `packages/mcp-server/src/ledger-period-archive.ts` exports `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, `restorePeriod`, `chainHeadOf`, `manifestKey`, `dayStartMs`, `ttlWindowMs`, `PeriodReadError`, refusal codes, and manifest/port types. `packages/mcp-server/src/ledger-period-archive-greptime.ts` provides `greptimePeriodReader`; `packages/mcp-server/src/ledger-period-archive-live.ts` provides `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`; `packages/mcp-server/src/ledger-period-archive-s3.ts` provides `S3ArchiveObjectStore`, `ArchiveStoreError`, and `createBunS3ArchiveStore`.
- `packages/mcp-server/src/ledger-run.ts` is a top-level executable dispatching `coverage`, `hour-leaves`, `archive`, `verify-archive`, `export-period`, and `verify-period`.

## Contracts

- Lease decisions are pure and epoch-based: grants on free/expired nodes mint a new `lease_id` and increment epoch; renewal keeps the id; `denied` returns `lease_id: null`. `leaseView` always nulls the id; `holderLeaseView` exposes it. Heartbeats reject unheld, stranger-surface, mismatched-id, and expired leases. Releases return `noop` for unheld nodes, require matching id without `force`, and allow forced release.
- `decideFence` checks in order: `session-required`, `unheld`, `not-holder`, `expired`, `epoch-stale`, then `lost`; successful verdicts compute non-negative `expires_in_seconds`. `parsePresented` accepts only safe non-negative integer epochs and non-empty string ids. `fenceStamp` emits epoch and verdict/reason, never an id.
- `LeaseExpirySweeper` throws `RangeError` for non-positive-integer intervals, is single-flight, starts no pass after `stop`, never rejects from `passOnce`, and suppresses repeated identical report lines.
- JetStream backlog is `pending + ackPending`; lagging means backlog at or above threshold, sorted descending. The monitor returns `off` without reading when disabled, propagates read failures, counts enqueue failures for retry, skips duplicate-window enqueues, and sends payloads containing counts, threshold, and timestamp but no stream/consumer names; names appear only in log lines and a SHA-256 dedupe key. `ConsumerLagSweep` is idempotent on start, single-flight, never rejects, and awaits an in-flight pass on `stop`. Listing bounds each async-iterator step; a failed stream is skipped whole, while a failed stream list rejects.
- `archiveWindow` refuses unclosed days, rejected output directories, non-dedicated mounts, insufficient free space, and existing manifests before writing data; it writes `.part` files, discards them on error, and renames the manifest last. `verifyArchive` returns mismatches rather than throwing on findings.
- Period archives refuse invalid or empty periods and hash mismatches, write the blob before the manifest, and require canonical NDJSON on decode. `verifyTtlWindow` refuses the whole TTL step if any expiring period fails verification, live-head/full-set comparison, or retention checks.

## Connections

Lease code depends on `Surface` in `packages/mcp-server/src/types.ts` and `node:crypto`; the fence imports lease helpers; the sweeper imports `redact.ts`. JetStream code depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, `planes/nats.ts`, `fabric-outbox.ts`, and `metrics-history.ts`. Ledger code depends on `greptime.ts`, `event.ts`, `service/event-query.ts`, `@​substrate/ledger`, `blob-store.ts`, `blob-store-s3.ts`, and `r2.ts`; the runner additionally uses `config.ts`, `env-flag.ts`, and `service.ts`.

## Review notes

Check epoch increments and observed-epoch handling, any path leaking `lease_id`, fence/refusal ordering, TTL clamping, sweeper stop/start and single-flight state, lag cooldown and fixed-window dedupe boundaries, iterator timeout cleanup, archive gates running before directory creation, manifest-last ordering, cursor-advance guards, canonical encoding and hash recomputation, S3 key validation, and that TTL gating still fails closed when live or retention ports are absent or reject.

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

- `packages/mcp-server/src/jetstream-lag.ts`
- `packages/mcp-server/src/lease-fence.ts`
- `packages/mcp-server/src/lease-sweeper.ts`
- `packages/mcp-server/src/lease.ts`
- `packages/mcp-server/src/ledger-archive.ts`
- `packages/mcp-server/src/ledger-period-archive-greptime.ts`
- `packages/mcp-server/src/ledger-period-archive-live.ts`
- `packages/mcp-server/src/ledger-period-archive-s3.ts`
- `packages/mcp-server/src/ledger-period-archive.ts`
- `packages/mcp-server/src/ledger-run.ts`
