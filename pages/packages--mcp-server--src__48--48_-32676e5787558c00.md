<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/48)","sourcesHash":"2c1e7fd87a3d280174ab16006a83d81053c0415237b280b71389a56ff1545156","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts"]} -->
# packages/mcp-server/src (48/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides systemd liveness monitoring, worktree-registry validation and storage, live worktree-claim queries, and a rule-based memory write guard.

## Interface

- `packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, and `livezUrlFor`, plus lag, timing, and threshold constants and the `Notifier`, `Probe`, `Scheduler`, `LagSource`, `WatchdogSettings`, and `TickOutcome` types. `createWatchdog` internally composes the settings parser, notifier, probe, and lag monitor; no external caller is shown in the given sources.
- `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery`, `liveClaims`, `WorktreeClaim`, and `WorktreeClaimsOutcome`.
- `packages/mcp-server/src/worktree-registry.ts` exports report/list validation (`validateWorktreeReport`, `checkWorktreeRow`, `parseWorktreeListQuery`, `normalizeWorktreeFiles`, `isWorktreeLabel`, `staleCutoff`), the `WorktreeRegistryStore` port, `PgWorktreeRegistry`, related record/query/outcome types, and size, protocol, TTL, and limit constants.
- `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry`, an in-memory `WorktreeRegistryStore` with public `reports` and `candidateReads` counters.
- `packages/mcp-server/src/worktree-registry.testkit.ts` exports `worktreeStoreContract(harness)` and `ContractHarness`; calling it registers `bun:test` cases against the supplied store.
- `packages/mcp-server/src/write-guard.ts` exports `detectInjection`, `parseWriteGuardMode`, `GUARD_THRESHOLD`, `GUARD_REFUSAL_REMEDY`, and the `GuardVerdict`, `WriteGuardMode`, and `WriteGuardDeps` types.

## Contracts

- `LoopLagMonitor` clamps `intervalMs` to at least 1, makes `windowMs` at least the interval, caps its ring at 4096 samples, and returns the maximum recorded lag; while running, `lagMs()` also includes the in-progress stall computed from the last sample time. `livezBody` always returns `ok: true`, floors uptime, and rounds lag. `isLocalPeer` returns false for a missing/empty remote address, true for `::1`, `127.*`, and `::ffff:127.*`, otherwise only exact equality with the local address.
- `watchdogSettings` enables only for literal `SUBSTRATE_WATCHDOG=1` with non-empty `NOTIFY_SOCKET`; tunables outside integer 100–60000 fall back to defaults. `pingIntervalMs` is null unless `WATCHDOG_USEC > 0` and `WATCHDOG_PID` is empty or equals the current pid, and is otherwise `max(1000, floor(usec/3000))`.
- `Watchdog.start()` returns false and starts nothing when disabled, already started, or stopped. `tick()` is single-flight (`busy`), returns `stopped` after stop, sends `READY=1` before any `WATCHDOG=1`, and withholds the ping when local or probed lag is not `<​= lagThresholdMs` (so NaN withholds), when the probe fails, or when stopped during the probe. `stop()` cancels the timer, aborts in-flight work, stops the lag source if started, and awaits the pending tick.
- `createSystemdNotifier` resolves false on pre-aborted signal, spawn failure, non-zero exit, timeout, or abort, killing the child on timeout/abort. `createLoopbackProbe` reads at most 1024 body bytes, then cancels the stream; it returns `ok: false, loopLagMs: null` on non-200, non-object/invalid body, missing finite `loop_lag_ms`, or any thrown error.
- Worktree reports require protocol 1, a patterned host, ISO `reported_at`, at most 500 entries, and no repeated path. Each row requires an absolute path, `owner/name` repo, 40/64-hex head (lowercased on output), boolean flags, bounded non-negative integer counts, valid `pr_state`, and bounded labels. `files` is dropped-entry-tolerant via `normalizeWorktreeFiles`: invalid paths are removed, duplicates collapse, output is code-unit sorted, and `files_truncated` is kept only for an array with literal true. List queries default to `state: "all"` and limit 100, refusing invalid repo/host/state or limit outside 1–500.
- Store behaviour in both adapters: `report` upserts reported rows, then sweeps only the reporting host's rows with `last_seen_at` before `seenAt - ttlS`; `first_seen_at` is preserved on update and `last_seen_at` moves. `list` and `candidates` order by newest `last_seen_at`, then host, then path in code-unit order, and honour `limit`. `candidates` matches repo case-insensitively and returns `files`/`files_truncated`, while `list` omits them. Absent `files`, `files: null`, and `files: []` remain distinct in candidate results.
- `parseClaimsQuery` refuses a missing or non-`GRAPH_ID` graph id. `liveClaims` builds a lease snapshot with `lease_id: null`, keeps only nodes with a surface and a `leaseState(...) === "held"` expiry, emits `node_id`, holder surface/session (empty string when absent), and ISO `expires_at`, sorted by `node_id`; no lease id is emitted.
- `detectInjection` sums weights of all matching rules and flags at `score >= 1`; `reasons` contains rule ids in rule order, not input text.

## Connections

- `packages/mcp-server/src/watchdog.ts` depends only on `node:child_process` (`spawn`) plus platform `performance.now`, timers, `fetch`, and `AbortController`; notifier, probe, lag, scheduler, and logger are injected through `WatchdogDeps`.
- `packages/mcp-server/src/worktree-claims.ts` depends on `leaseExpiry`/`leaseState` from `packages/mcp-server/src/lease.ts`, `GraphNode` from `packages/mcp-server/src/types.ts`, and `Parsed`/`WorktreeRefusal` from `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/worktree-registry.ts` depends on Bun's `SQL` type for `PgWorktreeRegistry` and gates database work through the injected `RunUnderGate`. The fake and testkit depend on the same registry types; the testkit also uses `bun:test` and `defined` from `packages/mcp-server/src/test-support.ts`.
- `packages/mcp-server/src/write-guard.ts` depends on `parsePlaneMode`/`PlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes

- Check timer and abort cleanup in the watchdog: intervals and timeout timers are unref'd where coded, abort listeners are removed, and a stopped watchdog cannot ping after an awaited probe.
- Check that any new notify message stays within the closed `NotifyMessage` union and that probe/notifier failures still resolve to withholding or false rather than throwing into `Watchdog`.
- When changing registry validation or SQL, keep `MemoryWorktreeRegistry` and `PgWorktreeRegistry` aligned through `worktreeStoreContract`, especially ordering, TTL sweep scope per host, `first_seen_at` preservation, and absent/null/empty `files`.
- When changing claims, verify malformed graph ids are refused rather than widened, held-lease judgement still goes through `lease.ts`, and no lease identifier reaches `WorktreeClaim`.
- When changing guard rules, check weights against `GUARD_THRESHOLD`, rule-order stability of `reasons`, and that verdicts never include the judged text.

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

- `packages/mcp-server/src/watchdog.ts`
- `packages/mcp-server/src/worktree-claims.ts`
- `packages/mcp-server/src/worktree-registry-fake.ts`
- `packages/mcp-server/src/worktree-registry.testkit.ts`
- `packages/mcp-server/src/worktree-registry.ts`
- `packages/mcp-server/src/write-guard.ts`
