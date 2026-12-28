<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/49)","sourcesHash":"2c1e7fd87a3d280174ab16006a83d81053c0415237b280b71389a56ff1545156","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts"]} -->
# packages/mcp-server/src (49/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` covers liveness reporting, the fleet worktree registry and its claims view, and the memory write guard.

## Interface

`packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor` (`start`/`stop`/`sample`/`lagMs`), `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog` (`start`/`tick`/`stop`), `createWatchdog`, `livezUrlFor`, `realScheduler`, and constants for lag sampling, retry, thresholds, and timeouts. `createWatchdog` wires `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, and `LoopLagMonitor` into `Watchdog`. No external caller is shown.

`packages/mcp-server/src/worktree-registry.ts` exports report/list validation (`validateWorktreeReport`, `checkWorktreeRow`, `parseWorktreeListQuery`, `normalizeWorktreeFiles`, `isWorktreeLabel`, `staleCutoff`), protocol and bound constants, result/record types, the `WorktreeRegistryStore` port (`report`/`list`/`candidates`), and `PgWorktreeRegistry`. `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry`, implementing the same port with public `reports` and `candidateReads` counters. `packages/mcp-server/src/worktree-registry.testkit.ts` exports `worktreeStoreContract(harness)`, which registers the shared store cases via `bun:test`. `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery`, `liveClaims`, `WorktreeClaim`, and `WorktreeClaimsOutcome`. `packages/mcp-server/src/write-guard.ts` exports `detectInjection`, `parseWriteGuardMode`, `GUARD_THRESHOLD`, `GUARD_REFUSAL_REMEDY`, `GuardVerdict`, and `WriteGuardDeps`.

## Contracts

`LoopLagMonitor` clamps `intervalMs` to at least 1, sizes its ring to `ceil(windowMs/intervalMs)` capped at 4096, and `lagMs()` also includes the in-progress stall `now - last - intervalMs` when running. `Watchdog.start()` returns `false` and creates no timer when disabled, already started, or stopped. `tick()` is single-flight: concurrent ticks return `busy`, stopped ticks return `stopped`. `READY=1` is sent before any health gate; `WATCHDOG=1` requires local lag and probed `loop_lag_ms` each `<​= lagThresholdMs`, probe `ok`, and not stopped after the probe await. `!(x <​= t)` comparisons make `NaN` lag fail the gate, a throwing `lagMs()` is read as `Infinity`, and throwing notify/probe calls become failures. The notifier resolves `false` on pre-aborted signal, spawn failure, non-zero exit, timeout, or abort, killing the child on timeout/abort; its timer is unref'd and cleared. The probe aborts after `timeoutMs`, reads at most 1024 body bytes, and returns `ok:false, loopLagMs:null` unless status is 200 with `ok:true` and a finite numeric `loop_lag_ms`; it never rejects. `watchdogSettings` enables only for literal `SUBSTRATE_WATCHDOG=1` with non-empty `NOTIFY_SOCKET`; bounded tunables fall back unless an integer string in [100, 60000]; `pingIntervalMs` is `null` without positive `WATCHDOG_USEC` or when `WATCHDOG_PID` names another pid, else `max(1000, floor(usec/3000))`.

`validateWorktreeReport` refuses non-objects, wrong `protocol`, malformed `host`/`reported_at`, non-array or >500 `worktrees`, and duplicate paths, returning the first problem. `validateWorktree` bounds path/repo/head/text/count fields, normalises `head` to lowercase and timestamps to ISO, drops non-reportable `files` entries, dedupes and code-unit-sorts them, and keeps absent, `null`, and `[]` file states distinct. `parseWorktreeListQuery` defaults `limit` to 100 and refuses invalid present values instead of ignoring them. Both store adapters upsert reported rows, preserve `firstSeenAt`/`first_seen_at`, update `lastSeenAt`/`last_seen_at`, and sweep only the reporting host's rows older than `seenAt - ttlS`; the sweep runs inside the report, including empty reports. Ordering is newest first, then host, then path by code-unit/`"C"` collation. `list` excludes `files`; `candidates` returns them, matching repo case-insensitively. In `worktree-registry-fake.ts` the row key expression is redacted in the source given. `liveClaims` includes only nodes whose snapshot has a surface, an expiry, and `leaseState(...) === "held"`, sorted by `node_id`, exposing holder surface/session and ISO expiry but no `lease_id`. `detectInjection` sums weights of all matching rules over the full text and flags at score >= 1, returning rule ids in rule order.

## Connections

`watchdog.ts` depends only on `node:child_process` (`spawn`) plus runtime `performance`, `process`, `fetch`, and timers. `worktree-claims.ts` imports `leaseExpiry`/`leaseState` from `packages/mcp-server/src/lease.ts`, `GraphNode` from `packages/mcp-server/src/types.ts`, and types from `packages/mcp-server/src/worktree-registry.ts`. `worktree-registry.ts` requires a `bun` `SQL` handle and a `RunUnderGate` callback for `PgWorktreeRegistry`. The fake depends only on registry types; the testkit depends on `bun:test` and `defined` from `packages/mcp-server/src/test-support.ts`. `write-guard.ts` delegates mode parsing to `parsePlaneMode` in `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes

Check any `Watchdog` change preserves READY-before-gating, the post-probe stopped re-check, single-flight behaviour, and fail-closed lag handling. Check notifier/probe changes for timer cleanup, abort handling, and the body bound. When registry validation, ordering, TTL sweep, or `files` semantics change, update both `PgWorktreeRegistry` and `MemoryWorktreeRegistry` and keep `worktreeStoreContract` covering the change; check host isolation and the absent/`null`/`[]` distinction explicitly. For `write-guard.ts`, review weight/threshold changes against each rule firing alone versus in combination.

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
