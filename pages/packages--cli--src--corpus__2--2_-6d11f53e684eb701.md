<!-- openwiki:v1 {"module":"packages/cli/src/corpus (2/2)","sourcesHash":"f0d431a806ebfcc64ff09d1bb085aeab1a6713da88de36f5582a8794d63a587e","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/cli/src/corpus/sync.ts","packages/cli/src/corpus/testkit.ts","packages/cli/src/corpus/watch-commands.ts","packages/cli/src/corpus/watch-loop.ts","packages/cli/src/corpus/watch-settings.ts"]} -->
# packages/cli/src/corpus (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the CLI runs corpus synchronisation, watching, reconciliation, hints and hooks, and provides settings parsing and test doubles for those commands.

## Interface

- `packages/cli/src/corpus/sync.ts` exports `SyncDeps`, `SyncRequest`, `MirrorReport`, `SyncResult`, `Partition`, `PLAN_REQUEST_BUDGET_BYTES`, `partitionInventory`, `withoutScanRefusals`, `scanRefusalSummary`, `runSync` and `syncFailed`. `runSync` is called by the command handlers in `packages/cli/src/corpus/watch-commands.ts` and, indirectly, by the callback wired into `runWatchLoop`.
- `packages/cli/src/corpus/watch-commands.ts` exports `LoopSeams`, `WatchContext`, `SyncCommand`, `runSyncCommand`, `ReconcileCommand`, `runReconcileCommand`, `WatchCommand`, `runWatchCommand`, `runHintCommand`, `HOOK_ACTIONS`, `HookAction` and `runHookCommand`. No caller for these handlers is shown in the given sources.
- `packages/cli/src/corpus/watch-loop.ts` exports `POLL_MS`, `LoopSyncRequest`, `WatchLoopDeps`, `Registry`, `discoverRegistry`, `watchTargets` and `runWatchLoop`; the last is called by `runWatchCommand`.
- `packages/cli/src/corpus/watch-settings.ts` exports the `DEFAULT_*`, `MIN_SWEEP_S` and `MAX_SWEEP_S` constants, `WatchSettings` and `readWatchSettings`.
- `packages/cli/src/corpus/testkit.ts` exports `Seen`, `Reply`, `CorpusStub` and the response builders `planOf`, `ingestOf`, `statusOf`, `reconcileOf`, `reflectOf`, `gapsOf`, `FakeOwnerRepo`, `fakeGhOwner` and `neardupOf`; no caller is shown in the given sources.

## Contracts

- In `packages/cli/src/corpus/sync.ts`, `partitionInventory` groups entries and coverage by repository under the entry count, coverage count and encoded-byte limits (default budget `5_000_000`). A single repository exceeding any limit is returned in `oversized` and gets no plan group.
- `runSync` catches failures from the locked sync body, sets `outcome: "failed"` and prefixes the message with `unexpected failure:`. A failed `client.plan` or a fatal ingest result stops later groups and also yields `failed`. No repositories read yields `skipped`; any refused or failed ingests, or any oversized repository, yields `partial`. `syncFailed` is true exactly for `failed` and `partial`.
- Per-repository lock files under `<​mirrorDir>/.locks` are named by the first 24 hex characters of the repository's SHA-256 hash, created exclusively with mode `0600`, and waited on for up to 120 seconds; a lock whose recorded PID is not a live process is unlinked and retried. Locks are released in reverse order, ignoring unlink errors.
- A `docs.sync` event is emitted only when `execute` is true and `emit` is defined; `repo` is the single requested label or `ALL_REPOS` otherwise.
- `runSyncCommand` returns 1 when `syncFailed` or any requested repository was not found. `runReconcileCommand` plans without executing, calls `client.reconcile`, and only with `execute` runs a second, executing sync without fetching mirrors. `runHintCommand` always returns 0; `runHookCommand` returns 1 for `not-a-repo` or `unknown` reports, and for `foreign` unless the action is `status`.
- `runWatchLoop` with `once` performs one full sweep and returns 1 if it failed. Otherwise it polls hints, signals sweeps on schedule, runs due coalesced syncs one at a time, refreshes the registry and watch targets after a sweep, reports watcher degradation once, and closes the watcher in a `finally` block.
- `readWatchSettings` accepts only digit-only integers, falls back on any other input, clamps to range, and forces `maxWaitMs` to at least the debounce value. A relative `XDG_STATE_HOME` is ignored.

## Connections

- `packages/cli/src/corpus/sync.ts` depends on `@​substrate/corpus` for discovery, mirrors, views and planning types, on `./client.ts`, `./events.ts`, `./ingest.ts`, `./inventory.ts` and `./render.ts`, and on Node `crypto`, `fs` and `path`.
- `packages/cli/src/corpus/watch-commands.ts` depends on `@​substrate/corpus`, `../../../collectors/src/install-git-hook.ts`, `./client.ts`, `./events.ts`, `./render-sync.ts`, `./sync.ts`, `./watch-loop.ts` and `./watch-settings.ts`.
- `packages/cli/src/corpus/watch-loop.ts` depends on `@​substrate/corpus` (`Coalescer`, `createWatcher`, `discoverRepos`, `FULL_SWEEP`), `./inventory.ts`, `./sync.ts`, `./render-sync.ts` and `./watch-settings.ts`.
- `packages/cli/src/corpus/testkit.ts` serves scripted routes via `Bun.serve` on `127.0.0.1` port 0, records each request in `seen`, answers 404 `{error: "no route"}` for unregistered routes, and never responds for a `"hang"` reply.

## Review notes

- Check `partitionInventory` byte accounting (`Buffer.byteLength(JSON.stringify(value)) + 1` per item) against the server's actual request limit, and that oversized repositories never reach `client.plan`.
- Check lock acquisition for PID reuse, races between the liveness check and unlink, and lock leakage when `body()` throws.
- Check aggregation in `runSync`: counts are summed across groups, `manifestVersion` comes from the last plan or ingest, and scan refusals (`bad-path`) are added to ingest refusals only when at least one ingest ran.
- Check exit codes at every command boundary, especially not-found repositories, partial outcomes and the second sync inside reconcile.
- Check `readWatchSettings` clamping and `maxWaitMs`/`debounceMs` interaction, and the watch loop's sleep calculation (`MIN_SLEEP_MS` floor, sweep and coalescer deadlines) for busy-waiting or oversleeping past a due sync.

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
