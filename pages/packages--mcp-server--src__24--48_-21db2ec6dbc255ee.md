<!-- openwiki:v1 {"module":"packages/mcp-server/src (24/48)","sourcesHash":"2c2d828df716bcaa771ed4bd540eaf5b0c6d1e87fa6a2a48b124aae1e6fed133","sourceSha":"e90eb437851a2ea3da486d3f3f1f1945342d4024","sources":["packages/mcp-server/src/index-sweep.ts","packages/mcp-server/src/index.ts","packages/mcp-server/src/lease-fence.ts","packages/mcp-server/src/lease-sweeper.ts","packages/mcp-server/src/lease.ts","packages/mcp-server/src/ledger-archive.ts","packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts"]} -->
# packages/mcp-server/src (24/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements node leasing and fencing, Postgres index retention sweeping, and verified ledger archiving, plus the process entry point that wires them into the HTTP service.

## Interface

- `packages/mcp-server/src/index.ts` is the executable entry: it loads config, constructs `Substrate`, `createObservability`, and `createHttpServer`, starts background jobs after `listen`, and registers `SIGINT`/`SIGTERM` shutdown handlers.
- `packages/mcp-server/src/lease.ts` exports `decideClaim`, `decideHeartbeat`, `decideRelease`, `leaseView`, `holderLeaseView`, `leaseState`, `leaseExpiry`, `normalizeTtlSeconds`, `newLeaseId`, and related types.
- `packages/mcp-server/src/lease-fence.ts` exports `parseFenceMode`, `decideFence`, `fenceStamp`, and `parsePresented`; `packages/mcp-server/src/lease-sweeper.ts` exports `loadLeaseReapSettings` and `LeaseExpirySweeper`, whose dependency is only `reapExpiredLeases()`.
- `packages/mcp-server/src/index-sweep.ts` exports `sweepPolicyFromEnv`, `sweepModeFromEnv`, `resolveSweepMode`, `SWEEP_CLASSES`, `planSweep`, `executeSweep`, `formatSweepReport`, `sweepCounts`, `memoryLifecycleQuery`, `memoryLifecycleReport`, and `formatMemoryLifecycleReport`; `executeSweep` receives SQL execution as a `SweepRunner`.
- `packages/mcp-server/src/ledger-archive.ts` exports day/archive helpers, `archiveWindow`, `verifyArchive`, `archiveNote`, pending-note retry helpers, `parseLedgerArgs`, and formatters; `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `greptimePeriodReader`, and `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`.

## Contracts

- In `packages/mcp-server/src/lease.ts`, `normalizeTtlSeconds` clamps to 30–86400 seconds; claim renewal keeps `lease_id`, a change of hold increments `epoch` and mints a new id, and `denied` returns `lease_id: null`; `leaseView` always nulls `lease_id`, while `holderLeaseView` returns it.
- `decideHeartbeat` refuses `unheld`, `not-holder`, `lost`, then `expired` in that order; `decideRelease` returns `noop` for an unheld node, requires a matching `lease_id` unless `force` is set, and refuses other surfaces unless forced.
- `decideFence` in `packages/mcp-server/src/lease-fence.ts` checks `session-required`, `unheld`, `not-holder`, `expired`, `epoch-stale`, then `lost`; `parsePresented` accepts only a non-negative safe-integer `epoch` and a non-empty optional `lease_id`.
- In `packages/mcp-server/src/index-sweep.ts`, invalid policy values fall back via `boundedInt` rather than throwing; `resolveSweepMode` gives `dryRun` precedence and refuses `apply` unless the environment mode is also `apply`; `executeSweep` counts all classes before deleting, bounds rounds by `ceil(candidates / batch) + 1`, and stops on a short pick or short delete.
- `SWEEP_CLASSES` uses the same predicate for count and delete in `simpleClass`; `graphs-terminal` excludes graphs with a live lease in count and pick, locks nodes, and deletes only graphs absent from the locked live set; the two `ttl` classes expose `deleteBatch` only via `planSweep` with `expiry: "enforce"`.
- `archiveWindow` in `packages/mcp-server/src/ledger-archive.ts` throws `ArchiveRefused` before writing for an unclosed day, refused output directory, refused mount, unreadable or insufficient free space, or an existing manifest; it writes `.part` files, renames data files before the manifest, and discards `.part` files on error. `verifyArchive` records disagreements in `mismatches` and returns `ok: false` rather than throwing for those findings.
- `greptimePeriodReader` in `packages/mcp-server/src/ledger-period-archive-greptime.ts` throws `PeriodReadError` for `invalid_period`, `truncated`, `timeout`, or `unavailable`, including a non-advancing cursor; `livePeriods` in `packages/mcp-server/src/ledger-period-archive-live.ts` similarly refuses over-cap or unreadable results.

## Connections

- `packages/mcp-server/src/index-sweep.ts` imports `DEFAULT_LEASE_TTL_SECONDS` from `packages/mcp-server/src/lease.ts`, `FORGET_MARKER_PREFIX` from `packages/mcp-server/src/memory-forget.ts`, `retainDocumentId` from `packages/mcp-server/src/memory-retain.ts`, and `bankForSurface` from `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/lease-fence.ts` depends on `holderOf`, `leaseExpiry`, and `leaseState` from `packages/mcp-server/src/lease.ts`; `packages/mcp-server/src/lease-sweeper.ts` depends on `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/ledger-archive.ts` imports `@​substrate/ledger`, `zod`, `hashRecord` from `packages/mcp-server/src/event.ts`, and `rowToEvent` from `packages/mcp-server/src/service.ts`; the period-archive files depend on `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, `packages/mcp-server/src/ledger-period-archive-s3.ts`, and `packages/mcp-server/src/r2.ts`.
- `packages/mcp-server/src/index.ts` imports config, service, server, observability, fabric, planning, and timer modules and calls their start/stop methods directly.

## Review notes

- Check that count and delete predicates in `packages/mcp-server/src/index-sweep.ts` remain identical, that `TERMINAL` remains `|`-joined without that character in statuses, and that JSON id parameters keep the `::text::jsonb` form in `IDS_IN`.
- Check epoch, holder, and surface ordering in `packages/mcp-server/src/lease.ts` and `packages/mcp-server/src/lease-fence.ts` together; any reordering changes which refusal is disclosed first, and any new view must preserve `lease_id: null` in `leaseView`.
- Check `LeaseExpirySweeper` timer injection, single-flight `running`, and stopped-state behaviour when changing intervals or reporting.
- Check that archive gates in `packages/mcp-server/src/ledger-archive.ts` still run before `mkdirSync`, that the manifest is still renamed last, and that cursor-advance and row-cap checks in the period readers are not weakened to partial results.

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
