<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/50)","sourcesHash":"10ce1e72f704c195ac0836dffde05911993ac42fde9f6e74515eccb239244d6a","sourceSha":"44e29eb22ee1f430cb3ec93267b0cfa7efab4663","sources":["packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts"]} -->
# packages/mcp-server/src (50/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements verdict provenance, systemd watchdog liveness, worktree registry and claims, and a memory write guard.

## Interface

`packages/mcp-server/src/verdict-graph.ts` exports `VERDICT_RECORD_ACTION`, `VERDICT_SESSION`, `VERDICT_SUMMARY_MAX`, `TRACE_NODE_CAP`, `SEVERITIES`, `OUTCOMES`, types `Severity`, `Outcome`, `NodeKind`, `FindingStatus`, `RecordFields`, `VerdictRow`, `VerdictNode`, `VerdictEdge`, `VerdictGraph`, `Trace`, and functions `verdictsFromEnv`, `repoOfPr`, `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`.

`packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, `livezUrlFor`, `realScheduler`, lag/timeout constants, and types `NotifyMessage`, `Notifier`, `Probe`, `ProbeResult`, `Scheduler`, `LagSource`, `WatchdogSettings`, `TickOutcome`.

`packages/mcp-server/src/worktree-registry.ts` exports validation limits, `WORKTREE_REPORT_PROTOCOL`, patterns, types `WorktreeRecord`, `ReportedWorktree`, `StoredWorktree`, `WorktreeCandidate`, `WorktreeRegistryStore`, `Parsed`, `WorktreeRefusal`, functions `normalizeWorktreeFiles`, `isWorktreeLabel`, `checkWorktreeRow`, `validateWorktreeReport`, `parseWorktreeListQuery`, `staleCutoff`, and class `PgWorktreeRegistry`. `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry` with counters `reports` and `candidateReads`. `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery`, `liveClaims`, `WorktreeClaim`, `WorktreeClaimsOutcome`. `packages/mcp-server/src/worktree-registry.testkit.ts` exports `ContractHarness` and `worktreeStoreContract`. `packages/mcp-server/src/write-guard.ts` exports `GUARD_THRESHOLD`, `detectInjection`, `parseWriteGuardMode`, `GUARD_REFUSAL_REMEDY`, `GuardVerdict`, `WriteGuardDeps`.

## Contracts

`parseRecord` in `packages/mcp-server/src/verdict-graph.ts` rejects unknown `node_kind`, malformed `ref`/`graph_id`/`pr_url`, missing severity, summaries under 4 characters after trim, target lists outside 1–20 valid refs, and re-review outcomes outside `OUTCOMES`; summaries and fix `change` values pass through `redact`, summaries truncated to `VERDICT_SUMMARY_MAX`. `foldVerdicts` skips rows with wrong `action`, unparsable payloads, duplicate refs, or `integrityProblem` failures. A finding starts `open`; a fix sets `fixed`; a re-review sets `verified`, `reopened`, or `dismissed` from `resolved`, `unresolved`, `dismissed`. `integrityProblem` rejects kind-changing ref reuse and non-finding targets, and requires status `fixed` or `reopened` for non-dismissed re-reviews. `traceFrom` does undirected BFS capped at `TRACE_NODE_CAP` nodes, setting `truncated` when exceeded.

`packages/mcp-server/src/watchdog.ts` enables only when `SUBSTRATE_WATCHDOG` trimmed equals `1` and `NOTIFY_SOCKET` is non-empty; `pingIntervalMs` is `WATCHDOG_USEC/3000` floored at 1000 ms when PID matches or is unset, else null. `Watchdog.start` is no-op if disabled, started, or stopped, registers timer before first tick. `tick` is single-flight (`busy`), returns `stopped` after stop; `READY=1` precedes health gates, `WATCHDOG=1` requires local lag and probed `loop_lag_ms` each `<​= lagThresholdMs`, with NaN failing via `!(x <​= t)`. Notifier and probe never reject in their wrappers: timeout, abort, spawn failure, non-zero exit, non-200, or malformed body yield `false`/`{ok:false}`. Probe bodies are read to 1024 bytes then cancelled.

`packages/mcp-server/src/worktree-registry.ts` rejects non-object bodies, wrong `protocol`, malformed host/repo/head/timestamps, duplicate paths, over-cap collections; `files` entries are filtered by `normalizeWorktreeFiles`, deduplicated and code-unit sorted. `PgWorktreeRegistry.report` upserts then deletes only the reporting host's rows older than `seenAt - ttlS` inside one transaction; list/candidates order by `last_seen_at` descending, host, path with `"C"` collation, limited. `liveClaims` in `packages/mcp-server/src/worktree-claims.ts` includes only nodes where `leaseState` is `held` with non-null surface and expiry, omits lease id, sorts by `node_id`. `detectInjection` in `packages/mcp-server/src/write-guard.ts` sums weights of fired regex rules and flags at `>= GUARD_THRESHOLD`, returning rule ids only.

## Connections

`packages/mcp-server/src/verdict-graph.ts` depends on `./env-flag.ts` (`envFlag`) and `./redact.ts` (`redact`). `packages/mcp-server/src/watchdog.ts` uses `node:child_process` `spawn` for `systemd-notify`, global `fetch`, `performance.now`, `process.uptime`/`process.pid`. `packages/mcp-server/src/worktree-claims.ts` imports `leaseExpiry`, `leaseState` from `./lease.ts`, `GraphNode` from `./types.ts`, `Parsed`/`WorktreeRefusal` from `./worktree-registry.ts`. `packages/mcp-server/src/worktree-registry.ts` uses `SQL` type from `bun`; `PgWorktreeRegistry` delegates execution gating to injected `RunUnderGate`. `packages/mcp-server/src/worktree-registry-fake.ts` and `packages/mcp-server/src/worktree-registry.testkit.ts` implement/consume the `WorktreeRegistryStore` interface; the testkit uses `bun:test` and `./test-support.ts`. `packages/mcp-server/src/write-guard.ts` delegates mode parsing to `parsePlaneMode` in `./planes/plane-kit.ts`.

## Review notes

Check regex and cap changes in `packages/mcp-server/src/verdict-graph.ts` and `packages/mcp-server/src/worktree-registry.ts` against stored payload shapes, deduplication, and sort order; status transitions must remain derived in fold order, not persisted elsewhere in these files. For `packages/mcp-server/src/watchdog.ts`, verify timer unref/clear paths, abort handling, single-flight reset, and stop-during-probe recheck. For registry changes, preserve absent-vs-null-vs-empty `files`/`session_id`/`graph_id` distinctions, first-seen retention, and host-scoped TTL sweep in both `PgWorktreeRegistry` and `MemoryWorktreeRegistry`; run the shared cases in `packages/mcp-server/src/worktree-registry.testkit.ts`. For `packages/mcp-server/src/write-guard.ts`, test each rule alone and in combination around threshold 1, including padding before hostile text.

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

- `packages/mcp-server/src/verdict-graph.ts`
- `packages/mcp-server/src/watchdog.ts`
- `packages/mcp-server/src/worktree-claims.ts`
- `packages/mcp-server/src/worktree-registry-fake.ts`
- `packages/mcp-server/src/worktree-registry.testkit.ts`
- `packages/mcp-server/src/worktree-registry.ts`
- `packages/mcp-server/src/write-guard.ts`
