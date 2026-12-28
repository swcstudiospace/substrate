<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/48)","sourcesHash":"31a54ae565d5f1c36484c6dccd034fb4ec06979a8b92793b97aa5d27b1db91f6","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts","packages/mcp-server/src/jetstream-lag.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts"]} -->
# packages/mcp-server/src (24/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Postgres index retention, server boot orchestration, JetStream consumer-lag alerting, node-lease and fencing logic, and verified off-box ledger archiving.

## Interface

`packages/mcp-server/src/index.ts` exports nothing; as the executable entry point it loads configuration, constructs `Substrate` and the HTTP server, starts background jobs, and installs `SIGINT`/`SIGTERM` shutdown handlers. `packages/mcp-server/src/index-sweep.ts` exports `SWEEP_CLASSES`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `memoryLifecycleQuery`, `memoryLifecycleReport`, and `formatMemoryLifecycleReport`; `executeSweep` and the lifecycle query receive a caller-supplied `SweepRunner`. `packages/mcp-server/src/jetstream-lag.ts` exports `backlogOf`, `laggingConsumers`, `createConsumerLagMonitor`, `ConsumerLagSweep`, and `jetStreamConsumerReader`. `packages/mcp-server/src/lease.ts` exports `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, `holderLeaseView`, `leaseExpiry`, `leaseState`, `sameHolder`, and `holderOf`. `packages/mcp-server/src/lease-fence.ts` exports `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented`; `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings` and `LeaseExpirySweeper`. `packages/mcp-server/src/ledger-archive.ts` exports `archiveWindow`, `verifyArchive`, `archiveNote`, `recordArchiveNote`, `retryPendingNotes`, `parseLedgerArgs`, and formatting helpers.

## Contracts

In `packages/mcp-server/src/index-sweep.ts`, unrecognised sweep modes resolve to `dry-run`, `boundedInt` falls back instead of throwing on invalid policy values, and `resolveSweepMode` refuses `--apply` unless the environment also says `apply`. `planSweep` only substitutes `underEnforce.deleteBatch` for `ttl` classes when `expiry === "enforce"`. `executeSweep` counts all classes before deleting, bounds rounds by `ceil(candidates / batch) + 1`, and stops a class when a batch is short or deletes fewer than it picked. In `packages/mcp-server/src/lease.ts`, `decideClaim` bumps `epoch` and mints a new `lease_id` on a change of hold but keeps the id on renewal, `decideHeartbeat` refuses a lapsed lease, `decideRelease` returns `noop` for an unheld node, and `leaseView` always nulls `lease_id` while `holderLeaseView` does not. `decideFence` in `packages/mcp-server/src/lease-fence.ts` checks session, hold, surface, expiry, epoch, then session/`lease_id` in that order, and `fenceStamp` omits the lease id. `LeaseExpirySweeper.pass` shares an in-flight pass, returns `null` after `stop`, and `passOnce` catches errors instead of rejecting. In `packages/mcp-server/src/jetstream-lag.ts`, `jetStreamConsumerReader` skips a stream whose consumers fail to list but rejects when stream listing fails, and the monitor counts failed enqueues in `failed`. In `packages/mcp-server/src/ledger-archive.ts`, `archiveWindow` runs its day, path, mount, and free-space gates before `mkdirSync`, writes `.part` files, renames the manifest last, and discards `.part` files on error; `verifyArchive` records disagreements as `VerifyMismatch` entries rather than throwing.

## Connections

`packages/mcp-server/src/index-sweep.ts` imports from `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/memory-retain.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/lease-fence.ts` depends on `packages/mcp-server/src/lease.ts`; `packages/mcp-server/src/lease-sweeper.ts` depends on `packages/mcp-server/src/redact.ts` and an injected `reapExpiredLeases` service. `packages/mcp-server/src/jetstream-lag.ts` depends on `@​nats-io/transport-node`, `@​nats-io/jetstream`, and `packages/mcp-server/src/planes/nats.ts`. `packages/mcp-server/src/ledger-archive.ts` depends on `@​substrate/ledger`, `zod`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/event.ts`, and `packages/mcp-server/src/service.ts`. `packages/mcp-server/src/index.ts` imports configuration, server, observability, and job modules across the package.

## Review notes

Check that count and delete predicates in `packages/mcp-server/src/index-sweep.ts` stay identical per class, positional `$n` numbering stays correct when parameters are added, and the `graphs-terminal` pick/lock/decide sequence still deletes a graph whole or not at all. Check that `lease_id` never reaches `leaseView` or `fenceStamp` output, and that the check ordering in `decideFence` and `decideHeartbeat` is unchanged. Check that new boot work in `packages/mcp-server/src/index.ts` is stopped in the signal handler and awaited within a shutdown bound. Check that `archiveWindow` gates still run before any directory creation, and that `verifyArchive` recomputations use the same hash, ordering, and hour-grouping rules as the writer.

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
- `packages/mcp-server/src/jetstream-lag.ts`
- `packages/mcp-server/src/lease-fence.ts`
- `packages/mcp-server/src/lease-sweeper.ts`
- `packages/mcp-server/src/lease.ts`
- `packages/mcp-server/src/ledger-archive.ts`
