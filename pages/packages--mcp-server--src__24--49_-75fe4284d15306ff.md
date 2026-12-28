<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/49)","sourcesHash":"31a54ae565d5f1c36484c6dccd034fb4ec06979a8b92793b97aa5d27b1db91f6","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts","packages/mcp-server/src/jetstream-lag.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts"]} -->
# packages/mcp-server/src (24/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements Postgres index retention, node-lease coordination and fencing, JetStream consumer-lag alerting, verified ledger archiving, and the executable server boot sequence.

## Interface

- `packages/mcp-server/src/index-sweep.ts` exports `SWEEP_CLASSES`, `SWEEP_CLASS_IDS`, `DEFAULT_SWEEP_POLICY`, `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, and `formatMemoryLifecycleReport`. `executeSweep` takes a caller-supplied `SweepRunner`; `planSweep` transforms classes from `SWEEP_CLASSES`.
- `packages/mcp-server/src/lease.ts` exports `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseState`, `leaseExpiry`, `leaseView`, `holderLeaseView`, `normalizeTtlSeconds`, `newLeaseId`, `parseTime`, `sameHolder`, `holderOf`, `NO_LEASE`, and TTL bounds. `packages/mcp-server/src/lease-fence.ts` exports `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented`, importing the lease snapshot helpers.
- `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings` and `LeaseExpirySweeper`, whose dependency interface requires `reapExpiredLeases()`.
- `packages/mcp-server/src/jetstream-lag.ts` exports `backlogOf`, `laggingConsumers`, `createConsumerLagMonitor`, `ConsumerLagSweep`, and `jetStreamConsumerReader`.
- `packages/mcp-server/src/ledger-archive.ts` exports date and gate helpers (`isDay`, `dayWindow`, `isDayClosed`, `refusedOutDir`, `refusedMount`, `freeKbOf`), `archiveWindow`, `verifyArchive`, `archiveNote`, `recordArchiveNote`, `retryPendingNotes`, `parseLedgerArgs`, and report formatters.
- `packages/mcp-server/src/index.ts` exports nothing; it loads configuration, constructs `Substrate`, starts background jobs, creates the HTTP server, installs signal handlers, and calls `server.listen`.

## Contracts

- Sweep environment parsing never throws for invalid policy values: `boundedInt` falls back to defaults outside bounds. Unrecognised sweep modes become `dry-run`; `resolveSweepMode` lets `dryRun` override all modes and returns `refused` for `apply` unless the environment mode is also `apply`.
- `planSweep` computes every cutoff from one supplied `now`. `SWEEP_CLASSES` keeps `entries-ttl-30d` and `entries-ttl-graph` report-only; only `planSweep(..., {expiry:"enforce"})` substitutes their `underEnforce.deleteBatch`. `quarantine-unresolved` has no delete batch.
- `executeSweep` counts all classes before deleting any. Its loop is bounded by `ceil(candidates/batch)+1` rounds and stops when `picked <​ batch` or `deleted <​ picked`.
- Simple sweep deletes use `limit $2 for update skip locked`. `graphs-terminal` picks graphs, locks all their nodes, computes live graphs in TypeScript, and generates node/index/edge/step/binding deletes only for graphs with no live locked node; picked-but-not-deleted count is reported as `skipped_live_lease`.
- `leaseExpiry` uses `expires_at`, otherwise `claimed_at + fallback TTL`, otherwise `null`. `leaseState` returns `free` without a surface. `decideClaim` bumps epoch and mints an ID only when hold changes; renewal retains the ID. `decideHeartbeat` checks stranger, then lease ID, then expiry. `decideRelease` returns `noop` for an unheld node and requires lease ID or `force` otherwise. `leaseView` forces `lease_id: null`; `holderLeaseView` does not.
- `decideFence` checks in order: `session-required`, `unheld`, `not-holder`, `expired`, `epoch-stale`, then `lost`. `parsePresented` accepts only safe non-negative integer epochs and non-empty optional lease IDs.
- `LeaseExpirySweeper` constructor throws `RangeError` for non-positive or non-integer intervals. `start` is idempotent and permanently disabled after `stop`; `pass` is single-flight, returns `null` after stop, and catches service errors.
- `laggingConsumers` includes backlog `>= threshold`, sorted descending. The monitor suppresses repeats within cooldown, counts enqueue exceptions as `failed`, and treats a false enqueue as an existing dedupe entry.
- `archiveWindow` throws `ArchiveRefused` before writing for unclosed days, refused directories or mounts, unreadable/insufficient free space, or an existing manifest. It writes `.part` files, renames data files before the manifest, deletes parts on failure, and throws if the export cursor does not advance. `verifyArchive` records findings in `mismatches` and sets `ok` only when empty.

## Connections

- `packages/mcp-server/src/index-sweep.ts` depends on `DEFAULT_LEASE_TTL_SECONDS` from `packages/mcp-server/src/lease.ts`, `FORGET_MARKER_PREFIX`, `retainDocumentId`, `bankForSurface`, and `MemoryExpiryMode`.
- `packages/mcp-server/src/lease-sweeper.ts` depends on `redact`; `packages/mcp-server/src/jetstream-lag.ts` depends on NATS transport/JetStream, `OutboxMessage`, `TimerApi`, and `natsConnectOptions`.
- `packages/mcp-server/src/ledger-archive.ts` depends on `@​substrate/ledger`, `zod`, `hashRecord`, `redact`, Greptime export and anchor types, `rowToEvent`, and filesystem/process APIs.
- `packages/mcp-server/src/index.ts` depends on configuration, observability, `Substrate`, HTTP server creation, fabric authentication, desktop, metrics, planning, watchdog, and Hindsight modules.

## Review notes

- Check count and delete predicates remain textually shared per sweep class, parameter positions match `$n` placeholders, and `TERMINAL` remains safely `|`-joined.
- Check graph sweeping still excludes live leases in count, pick, and locked re-read, and deletes children only after the index row is deleted.
- Check lease and fence refusal ordering, epoch changes, TTL clamping, and that non-holder views never expose `lease_id`.
- Check archive gates run before `mkdirSync`, manifest renaming remains last, pending-note markers are written before emit and removed only on `stored`, and verify recomputes hashes, chain claims, and hourly roots from files alone.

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
