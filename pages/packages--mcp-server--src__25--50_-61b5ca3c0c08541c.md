<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/50)","sourcesHash":"3d72fab3c1739f212b90cc65d22380efea5a22b08d79c3f2f097950aac007591","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/jetstream-lag.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts","packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts"]} -->
# packages/mcp-server/src (25/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This group implements node-lease fencing and expiry, JetStream consumer-lag alerting, and two verifiable ledger-archive systems in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/lease.ts`: exports `NO_LEASE`, TTL constants and `normalizeTtlSeconds`, `newLeaseId`, `parseTime`, `leaseExpiry`, `leaseState`, `sameHolder`, `holderOf`, `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, and `holderLeaseView`. Lease callers and `packages/mcp-server/src/lease-fence.ts` consume these pure decisions and snapshots.
- `packages/mcp-server/src/lease-fence.ts`: exports `FENCE_MODES`, `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented` for non-lease writes presenting an epoch and optional `lease_id`.
- `packages/mcp-server/src/lease-sweeper.ts`: exports `loadLeaseReapSettings` and `LeaseExpirySweeper`, whose `start`, `stop`, `idle`, and `pass` drive an injected `reapExpiredLeases` service.
- `packages/mcp-server/src/jetstream-lag.ts`: exports `backlogOf`, `laggingConsumers`, threshold/cooldown/interval/timeout constants, `createConsumerLagMonitor` returning `check()`, `ConsumerLagSweep` with `start`/`stop`/`tick`, and `jetStreamConsumerReader`.
- `packages/mcp-server/src/ledger-archive.ts`: exports day helpers, `archiveWindow`, `verifyArchive`, pending-note functions `recordArchiveNote`, `readPendingNote`, and `retryPendingNotes`, plus ledger CLI parsing and formatting used by `packages/mcp-server/src/ledger-run.ts`.
- `packages/mcp-server/src/ledger-period-archive.ts`: exports `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, `restorePeriod`, `chainHeadOf`, `dayStartMs`, `ttlWindowMs`, `manifestKey`, schemas, refusal codes, and `PeriodReadError`.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts`, `packages/mcp-server/src/ledger-period-archive-live.ts`, and `packages/mcp-server/src/ledger-period-archive-s3.ts`: export `greptimePeriodReader`; `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`; and `S3ArchiveObjectStore`, `createBunS3ArchiveStore`, and `ArchiveStoreError`, respectively.
- `packages/mcp-server/src/ledger-run.ts`: executable runner for `coverage`, `hour-leaves`, `archive`, `verify-archive`, `export-period`, and `verify-period`; it exports nothing shown.

## Contracts

- A lease holder is `(surface, session_id)`. Claims bump `epoch` and mint a new `lease_id` when the hold changes; renewal retains the ID. Denials return `lease_id: null`. Heartbeats refuse unheld, stranger-surface, mismatched-ID, and expired leases. Releases distinguish `released`, `noop`, and `forced`, and refuse stranger surfaces or stale IDs. TTLs clamp to 30–86,400 seconds, defaulting to 900.
- `decideFence` checks, in order, `session-required`, `unheld`, `not-holder`, `expired`, `epoch-stale`, then `lost`. Its verdict and `fenceStamp` contain no lease ID. `parsePresented` accepts only safe non-negative integer epochs and non-empty optional string IDs.
- The sweeper defaults to 30,000 ms, clamps enabled intervals to 1,000–3,600,000 ms, treats `0` as disabled, rejects non-positive constructor intervals, runs one pass at a time, never starts after `stop`, and makes passes non-rejecting.
- Lag backlog is `pending + ackPending`; consumers at or above the threshold sort descending. Disabled monitoring returns `{state:"off"}` without reading. Alerts use subject `fabric.alert.consumer.lag`, carry counts only, suppress repeats for six hours in memory, and encode a hashed consumer key plus fixed window in the dedupe key. Failed reads reject a pass; failed enqueues increment `failed`.
- `archiveWindow` refuses unclosed days, unsafe output paths, non-dedicated filesystems, insufficient free space, and already-manifested days before writing data. It writes `.part` files, commits data files before the manifest, and discards parts on failure. `verifyArchive` reports mismatches rather than throwing on findings, distinguishing partial hours from root mismatches.
- Period export refuses invalid or empty periods and failed full reads, writes the content-addressed blob before its manifest, and requires canonical NDJSON. Verification recomputes digests, event hashes, chain order, counts, sequence bounds, and chain head. `verifyTtlWindow` refuses the entire TTL step if any expiring period fails archive, live full-set, or retention-lock checks.

## Connections

`packages/mcp-server/src/lease-fence.ts` depends on lease algebra from `packages/mcp-server/src/lease.ts`. The lag monitor depends on NATS JetStream, `natsConnectOptions`, an injected fabric outbox, and timer/logging seams. The day archive depends on Greptime `exportWindow`, `@​substrate/ledger` hour and Merkle helpers, event hashing, and `Substrate.emit` in the runner. The period archive depends on injected `readPeriod`, blob, and object stores; its adapters connect Greptime, Bun S3 or R2, and retention probing.

## Review notes

Check epoch/ID handling and refusal ordering together in lease and fence changes; preserve ID secrecy in every new view. Check sweeper and lag timers for single-flight, `stop`, and unref behaviour. For archives, verify refusal occurs before writes, manifest ordering remains last, cursor non-advancement fails, and partial data is never treated as complete. For TTL changes, retain fail-closed behaviour when live, bucket, or retention ports are absent or reject.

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
