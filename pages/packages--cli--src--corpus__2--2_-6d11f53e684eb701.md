<!-- openwiki:v1 {"module":"packages/cli/src/corpus (2/2)","sourcesHash":"37e4be17db5b608af5921c69d1c9f5c8169d18aeb4e2e06bebed8d53b171b47e","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/cli/src/corpus/sync.ts","packages/cli/src/corpus/testkit.ts","packages/cli/src/corpus/watch-commands.ts","packages/cli/src/corpus/watch-loop.ts","packages/cli/src/corpus/watch-settings.ts"]} -->
# packages/cli/src/corpus (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase runs the CLI corpus synchronisation commands, including one-off sync and reconcile, the long-running watch loop, and their test fixtures.

## Interface

- `packages/cli/src/corpus/sync.ts` exports `SyncDeps`, `SyncRequest`, `SyncResult`, `MirrorReport`, `Partition`, `PLAN_REQUEST_BUDGET_BYTES` (5,000,000), `partitionInventory`, `withoutScanRefusals`, `scanRefusalSummary`, `runSync`, and `syncFailed`. `runSyncCommand` and `runReconcileCommand` in `packages/cli/src/corpus/watch-commands.ts` call `runSync`; `runWatchCommand` passes it as the `sync` callback to `runWatchLoop`.
- `packages/cli/src/corpus/watch-commands.ts` exports `WatchContext`, `LoopSeams`, `SyncCommand`/`runSyncCommand`, `ReconcileCommand`/`runReconcileCommand`, `WatchCommand`/`runWatchCommand`, `runHintCommand`, `HOOK_ACTIONS`, `HookAction`, and `runHookCommand`. No caller of these handlers is shown in the given sources.
- `packages/cli/src/corpus/watch-loop.ts` exports `POLL_MS` (1000), `LoopSyncRequest`, `WatchLoopDeps`, `Registry`, `discoverRegistry`, `watchTargets`, and `runWatchLoop`.
- `packages/cli/src/corpus/watch-settings.ts` exports `DEFAULT_DEBOUNCE_MS`, `DEFAULT_MAX_WAIT_MS`, `DEFAULT_WATCH_MAX`, `DEFAULT_SWEEP_S`, `MIN_SWEEP_S`, `MAX_SWEEP_S`, `WatchSettings`, and `readWatchSettings`.
- `packages/cli/src/corpus/testkit.ts` exports `Seen`, `Reply`, `CorpusStub` (`on`, `requests`, `stop`, `url`), response builders `planOf`, `ingestOf`, `statusOf`, `reconcileOf`, `reflectOf`, `gapsOf`, `neardupOf`, and `FakeOwnerRepo`/`fakeGhOwner`.

## Contracts

- In `packages/cli/src/corpus/sync.ts`, `partitionInventory` groups by repository and closes a group when adding a repository would exceed entry, coverage-pair, or encoded-byte limits; a repository exceeding any limit alone goes to `oversized` and is not planned. Byte size is `Buffer.byteLength(JSON.stringify(value)) + 1` per entry or pair.
- `runSync` catches failures from the locked sync body, sets `outcome: "failed"` and `error: "unexpected failure: …"`, and still computes `durationMs` and `lagS`. The `emit` call after that block is not inside the same `try`. With no repositories read, `outcome` is `"skipped"`; with any refused/failed ingest count or any oversized repository, it is `"partial"`. `syncFailed` is true only for `"failed"` or `"partial"`.
- Repository locks in `packages/cli/src/corpus/sync.ts` are files under `<​mirrorDir>/.locks` named by the first 24 hex characters of the repository's SHA-256, created `O_CREAT|O_EXCL|O_WRONLY` mode `0o600` containing the PID. A lock whose owner PID is unreadable, invalid, or not alive (where `EPERM` from `process.kill(pid, 0)` counts as alive) is unlinked and retried; otherwise acquisition polls every 20 ms and throws after 120,000 ms. Held locks are unlinked in reverse order in a `finally`.
- `runSync` sends `completeSkips` filtered to each group's covered repositories and capped at `MAX_PLAN_ENTRIES`; on execute it adds `bad-path` scan refusals back into the aggregated ingest counts and problems, after `withoutScanRefusals` removed them from each group's inventory. Aggregated `manifestVersion` comes from the last plan and last ingest.
- `runSyncCommand` returns 1 when `syncFailed(result)` or `notFound` is non-empty. `runReconcileCommand` returns 1 if the first dry sync fails or `client.reconcile` fails, and, only when executing, if the second sync failed. `runHintCommand` always returns 0. `runHookCommand` returns 1 if any report is `not-a-repo` or `unknown`, or `foreign` for a non-`status` action.
- In `packages/cli/src/corpus/watch-loop.ts`, `--once` runs a single `FULL_SWEEP` sweep and returns 1 on `syncFailed`. Otherwise the first sweep is due immediately, hints and watcher changes are signalled into one `Coalescer`, syncs run serially from `coalescer.due(now)`, the watcher is closed in a `finally`, and the loop returns 0. Sleep is at least 50 ms and at most until the next sweep, poll, or due item.
- `readWatchSettings` in `packages/cli/src/corpus/watch-settings.ts` accepts only unsigned decimal integers, otherwise the default, and clamps to range; `maxWaitMs` is raised to at least `debounceMs`. A relative `XDG_STATE_HOME` is ignored.

## Connections

- `packages/cli/src/corpus/sync.ts` depends on `@​substrate/corpus` for discovery, mirrors, views, planning types and limits, plus `./client.ts`, `./events.ts`, `./ingest.ts`, `./inventory.ts`, and `./render.ts`.
- `packages/cli/src/corpus/watch-commands.ts` depends on `@​substrate/corpus`, `../../../collectors/src/install-git-hook.ts`, `./client.ts`, `./events.ts`, `./render-sync.ts`, `./sync.ts`, `./watch-loop.ts`, and `./watch-settings.ts`. `packages/cli/src/corpus/watch-loop.ts` depends on `@​substrate/corpus`, `./inventory.ts`, `./sync.ts`, `./render-sync.ts`, and `./watch-settings.ts`.
- `packages/cli/src/corpus/testkit.ts` depends only on `node:crypto`, `@​substrate/corpus` types/constants, and `Bun.serve` on `127.0.0.1` port 0; an unregistered route answers 404 and a `"hang"` reply never resolves.

## Review notes

- Check changes to `PLAN_REQUEST_BUDGET_BYTES`, `jsonBytes`, or `partitionInventory` against all three limits together, and that oversized repositories still land in `incomplete` with no plan.
- Check lock changes for the stale-owner race, the reverse-order release, and label discovery when `repos` is null versus an explicit empty list in `SyncRequest`.
- Check that `repositoriesOf` parses incomplete entries by the first `": "` and that single-repository versus `ALL_REPOS` emission in `runSync` still matches `DocsSync`.
- In `packages/cli/src/corpus/watch-loop.ts`, check that registry and watch targets refresh only after a `FULL_SWEEP`, that watcher degradation is reported once, and that a stopped loop marks due items finished without syncing them.
- In `packages/cli/src/corpus/testkit.ts`, check builders' hard-coded manifest versions (7–11) and `fakeGhOwner`'s fixed commit and SHA-1 blob IDs when server shapes change.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/index.ts`

## Files

- `packages/cli/src/corpus/sync.ts`
- `packages/cli/src/corpus/testkit.ts`
- `packages/cli/src/corpus/watch-commands.ts`
- `packages/cli/src/corpus/watch-loop.ts`
- `packages/cli/src/corpus/watch-settings.ts`
