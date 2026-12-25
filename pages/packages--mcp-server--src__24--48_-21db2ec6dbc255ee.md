<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/48)","sourcesHash":"396bca9d4f26a82d93ff3624244adbf6348669b543e1f54b29e94e13b839d9ff","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts"]} -->
# packages/mcp-server/src (24/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the MCP server boot sequence, Postgres index retention, node-lease coordination, and verified off-box ledger archiving.

## Interface

- `packages/mcp-server/src/index.ts` has no exports; as the entry point it calls `loadConfig`, `createObservability`, `new Substrate`, `createHttpServer`, numerous `substrate.start*`/`stop*` methods, and registers `SIGINT`/`SIGTERM` handlers.
- `packages/mcp-server/src/index-sweep.ts` exports `SWEEP_CLASSES`, `planSweep`, `executeSweep`, `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, and `formatMemoryLifecycleReport`. `executeSweep` takes a `SweepRunner` callback; `memoryLifecycleReport` takes raw rows plus `HindsightConfig | null`.
- `packages/mcp-server/src/lease.ts` exports the pure decisions `decideClaim`, `decideHeartbeat`, `decideRelease`, plus `leaseState`, `leaseExpiry`, `leaseView`, `holderLeaseView`, `normalizeTtlSeconds`, and `newLeaseId`.
- `packages/mcp-server/src/lease-fence.ts` exports `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented`, operating on `LeaseSnapshot` values from `lease.ts`.
- `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings` and `LeaseExpirySweeper`; the sweeper calls `deps.service.reapExpiredLeases()` on injected or global timers.
- `packages/mcp-server/src/ledger-archive.ts` exports `archiveWindow`, `verifyArchive`, `recordArchiveNote`, `retryPendingNotes`, `parseLedgerArgs`, day/mount/free-space helpers, and formatters. `archiveWindow` calls `greptime.exportWindow`.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `greptimePeriodReader`, returning a `readPeriod` function. `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`.

## Contracts

- In `index-sweep.ts`, `boundedInt` returns the default for missing, non-numeric, unsafe, or out-of-range env values. `sweepModeFromEnv` defaults unknown values to `dry-run`; `resolveSweepMode` returns `refused` when `apply` is requested without `SUBSTRATE_INDEX_SWEEP=apply`, and `dryRun` overrides all modes. `planSweep` computes every cutoff from one supplied `now`; `ttl` classes in `SWEEP_CLASSES` have `mode: "report"` and only acquire `deleteBatch` when `planSweep` receives `expiry: "enforce"`. `executeSweep` counts all classes before any deletion, caps rounds at `ceil(candidates/batch)+1`, and stops a class when `picked <​ batch` or `deleted <​ picked`.
- In `lease.ts`, `normalizeTtlSeconds` clamps to 30–86400. `decideClaim` bumps `epoch` and mints a new `lease_id` on a change of hold, retains the id on renewal, and returns `lease_id: null` on denial. `decideHeartbeat` and `decideRelease` check stranger-surface before comparing `lease_id`; expired heartbeats return `expired`. `leaseView` always sets `lease_id: null`; `holderLeaseView` retains it.
- In `lease-fence.ts`, `decideFence` checks in order: missing session, unheld, different surface, non-held state, epoch mismatch, then session/`lease_id` mismatch. `parsePresented` returns `null` unless `epoch` is a non-negative safe integer and any `lease_id` is a non-empty string.
- In `lease-sweeper.ts`, the constructor throws `RangeError` for a non-positive or non-integer `intervalMs`. `pass()` shares an in-flight promise, returns `null` after `stop()`, and `passOnce` catches errors and returns `null`. Repeated identical report lines are suppressed.
- In `ledger-archive.ts`, `archiveWindow` throws `ArchiveRefused` for an invalid or unclosed day, a refused output directory or mount, unreadable/insufficient free space, or an existing manifest, before paging. Data files are written as `.part`, renamed before the manifest, and discarded on error. `verifyArchive` accumulates `VerifyMismatch` entries for missing files, digest/count mismatches, unparsable lines, hash recomputation via `hashRecord`, duplicate `prev` claims per session, chain-tip mismatch, and hourly-root/anchor mismatches. `recordArchiveNote` writes the pending-note marker before emitting and removes it only when `stored` is true.
- In `ledger-period-archive-greptime.ts`, exceeding `maxRows`, missing the deadline, a page timeout, a page failure, or a non-advancing cursor throws `PeriodReadError`. In `ledger-period-archive-live.ts`, `livePeriods` throws on an invalid range, failed listing, over-cap result, or non-timestamp day; `archiveGateWiring` returns `flag: "off"` when the gate is off and an `unavailable` wiring when it is on without a bucket.

## Connections

- `index.ts` depends on `config.ts`, `service.ts`, `server.ts`, `observe.ts`, and many sibling job/timer modules.
- `index-sweep.ts` imports from `lease.ts`, `memory-forget.ts`, `memory-retain.ts`, `planes/hindsight.ts`, and `types.ts`, and builds SQL strings executed through the supplied `SweepRunner`.
- `lease-fence.ts` depends only on `lease.ts` and `types.ts`; `lease-sweeper.ts` depends on `redact.ts`.
- `ledger-archive.ts` depends on `@​substrate/ledger`, `zod`, `event.ts`, `greptime.ts`, `service.ts` (`rowToEvent`), and `redact.ts`. The period-archive files depend on `greptime.ts`, `ledger-period-archive.ts`, `ledger-period-archive-s3.ts`, `r2.ts`, and `service.ts`.

## Review notes

- Check that count and delete predicates in `index-sweep.ts` stay identical per class, that `TERMINAL` remains `|`-joined with no `|` in statuses, and that the SQL live-lease expression matches `leaseExpiry` in `lease.ts`.
- Check that any new lease or fence refusal preserves the identity-before-epoch/`lease_id` ordering and that non-holder views never expose `lease_id`.
- Check that archive gates in `ledger-archive.ts` still run before `mkdirSync`, the manifest is still written last, and pending-note markers are written before emit and cleared only on `stored`.
- Check that period readers still refuse, rather than truncate, on row caps, deadlines, and non-advancing cursors, and that `archiveGateWiring` builds no stores when the gate is off.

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
