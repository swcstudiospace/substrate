<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/50)","sourcesHash":"5f7f60709d01d56a96caa89ae8bb941130e98509ace069607584468220903124","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/index.ts","packages/mcp-server/src/jetstream-lag.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts"]} -->
# packages/mcp-server/src (25/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` boots the HTTP server and provides node-lease coordination, lease fencing and expiry, JetStream lag alerting, and verified ledger archiving.

## Interface

- `packages/mcp-server/src/index.ts` exports nothing shown; as the executable entry it loads config, constructs `Substrate`, `createObservability`, and `createHttpServer`, starts optional planes, timers, notifiers and sweeps via `substrate.*` methods, and registers `SIGINT`/`SIGTERM` handlers.
- `packages/mcp-server/src/lease.ts` exports `normalizeTtlSeconds`, `newLeaseId`, `NO_LEASE`, `parseTime`, `leaseExpiry`, `leaseState`, `sameHolder`, `holderOf`, `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, `holderLeaseView`, and lease types/constants.
- `packages/mcp-server/src/lease-fence.ts` exports `FENCE_MODES`, `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented`; it calls `holderOf`, `leaseExpiry`, and `leaseState` from `lease.ts`.
- `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings`, `LeaseExpirySweeper`, and interval constants; each pass calls the injected `service.reapExpiredLeases()`.
- `packages/mcp-server/src/jetstream-lag.ts` exports `backlogOf`, `laggingConsumers`, `createConsumerLagMonitor`, `ConsumerLagSweep`, `jetStreamConsumerReader`, and lag constants. The monitor calls injected `readConsumers` and `enqueue`.
- `packages/mcp-server/src/ledger-archive.ts` exports `ArchiveRefused`, `archiveWindow`, `verifyArchive`, `archiveNote`, `recordArchiveNote`, `retryPendingNotes`, `parseLedgerArgs`, day/path/mount/free-space helpers, formatters, and archive types. `archiveWindow` calls the injected `greptime.exportWindow`.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `greptimePeriodReader`, returning a `readPeriod` port over an injected `exportWindow` source.
- `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`; it calls `greptimePeriodReader`, `exportPeriod`, and `verifyPeriod`.
- `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `ArchiveStoreError`, `S3ArchiveObjectStore`, and `createBunS3ArchiveStore`.

## Contracts

- In `index.ts`, a `ConfigError` from `loadConfig` or `assertGreptimeEnforceBoot` writes one stderr line and exits `78`; other errors are rethrown. A `counterGateRefusal` stops the fabric dataplane, then exits `78` for `evicts-counters` or `75` otherwise.
- `decideClaim` renews a live own hold with the same `lease_id`, mints a new id and increments `epoch` on a change of hold, and returns `lease_id: null` on denial. `decideHeartbeat` refuses `unheld`, `not-holder`, `lost`, and `expired` in that check sequence. `decideRelease` refuses `not-holder`, `stale-lease`, and `lease-id-required` unless `force` is set; releasing a free node succeeds as `noop`.
- `leaseView` always sets `lease_id: null`; `holderLeaseView` returns the stored id. `leaseExpiry` falls back to `claimed_at` plus the fallback TTL, and returns `null` when neither timestamp parses.
- `decideFence` checks `session-required`, `unheld`, `not-holder`, `expired`, `epoch-stale`, then `lost`, in that order. `parsePresented` accepts only a non-negative safe-integer `epoch` and an optional non-empty string `lease_id`. `fenceStamp` contains no lease id.
- `LeaseExpirySweeper` throws `RangeError` for a non-positive or non-integer interval, shares one in-flight pass, starts no pass after `stop()`, and its pass catches errors and returns `null`. `loadLeaseReapSettings` defaults, disables on `0`, and clamps to 1,000–3,600,000 ms.
- The lag monitor returns `{state: "off"}` when disabled, filters by `pending + ackPending >= threshold`, sorts descending, suppresses repeats within the cooldown map, counts failed enqueues, and treats a `false` enqueue as an existing dedupe entry. Its alert payload contains counts, threshold and time, not stream or consumer names. `jetStreamConsumerReader` returns `[]` for null servers, skips a stream whose consumer list fails, and rejects when listing streams fails.
- `archiveWindow` refuses an unclosed day, a refused output directory or mount, unreadable or insufficient free space, and an existing manifest before writing data files; it writes `.part` files, renames data files, then renames the manifest last, discards `.part` files on error, and throws if the export cursor does not advance. `verifyArchive` reports disagreements as `VerifyMismatch` entries rather than throwing on findings.
- `greptimePeriodReader` throws `PeriodReadError` with `truncated`, `timeout`, `unavailable`, or `invalid_period` rather than returning a partial period. `livePeriods` likewise refuses over-cap, failed, or non-timestamp results.
- `S3ArchiveObjectStore` validates keys before prefixing and wraps client failures as `ArchiveStoreError` with rule `io`; `read` returns `null` only after `exists` reports absence.

## Connections

- `index.ts` depends on `./config.ts`, `./server.ts`, `./service.ts`, `./observe.ts`, `./fabric-auth.ts`, `@​substrate/observability`, and many sibling timers, planes, and warning functions.
- Lease modules depend on `./lease.ts`, `./types.ts`, `./redact.ts`, and `node:crypto`.
- `jetstream-lag.ts` depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, `./planes/nats.ts`, and `./fabric-outbox.ts` types.
- Ledger modules depend on `@​substrate/ledger`, `zod`, `./greptime.ts`, `./service/event-query.ts`, `./event.ts`, `./redact.ts`, `./blob-store-s3.ts`, and `./r2.ts`; `ledger-archive.ts` also uses `node:fs`, `node:path`, and `node:child_process` for `df`.

## Review notes

- Check any change to claim, heartbeat, release, or fence ordering against epoch increments, `observed_epoch`, and which replies may carry `lease_id`.
- Check sweeper and lag-sweep changes for single-flight behaviour, timer clearing, `unref`, and shutdown awaiting in-flight passes.
- Check archive changes for gates running before directory creation, manifest-last renaming, cursor-advance checks, and that partial or unverified periods still refuse.
- Check boot changes for exit codes `78` versus `75`, stderr flushing before `process.exit`, and bounded shutdown drains and flushes in `index.ts`.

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
