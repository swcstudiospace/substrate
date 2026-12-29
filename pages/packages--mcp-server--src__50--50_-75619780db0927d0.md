<!-- openwiki:v1 {"module":"packages/mcp-server/src (50/50)","sourcesHash":"cc312782d1079f240cb856e491383e0924ca41ad4dac869b60edabbd4c82485b","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts"]} -->
# packages/mcp-server/src (50/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements verdict provenance, process liveness, worktree registry and claims handling, and memory-write injection screening.

## Interface

- `packages/mcp-server/src/verdict-graph.ts` exports `VERDICT_RECORD_ACTION`, `VERDICT_SESSION`, `VERDICT_SUMMARY_MAX`, `TRACE_NODE_CAP`, `SEVERITIES`, `OUTCOMES`, `verdictsFromEnv`, `repoOfPr`, `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, and `refsFor`, plus `RecordFields`, `VerdictNode`, `VerdictEdge`, `VerdictGraph`, and `Trace` types.
- `packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, `livezUrlFor`, `realScheduler`, and lag, timeout, and threshold constants.
- `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery` and `liveClaims`.
- `packages/mcp-server/src/worktree-registry.ts` exports report, list, file, and pagination constants, `normalizeWorktreeFiles`, `isWorktreeLabel`, `checkWorktreeRow`, `validateWorktreeReport`, `parseWorktreeListQuery`, `staleCutoff`, `PgWorktreeRegistry`, and the `WorktreeRegistryStore` interface.
- `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry`, an in-memory `WorktreeRegistryStore` with `reports` and `candidateReads` counters.
- `packages/mcp-server/src/worktree-registry.testkit.ts` exports `worktreeStoreContract`, which registers shared store tests through `bun:test`.
- `packages/mcp-server/src/write-guard.ts` exports `GUARD_THRESHOLD`, `detectInjection`, `parseWriteGuardMode`, `GUARD_REFUSAL_REMEDY`, and guard types.

## Contracts

- `parseRecord` accepts only `finding`, `fix`, or `rereview` nodes; validates bounded `ref`, `graph_id`, and GitHub pull-request URL patterns; requires finding severity and a trimmed summary of at least four characters, truncated after redaction to 240 characters; requires one to 20 deduplicated, sorted targets for fixes and re-reviews; and validates fix `change` length and re-review `outcome`.
- `integrityProblem` permits re-recording the same reference only with the same node kind, requires fix and re-review targets to be recorded findings, and requires `resolved` or `unresolved` re-reviews to target findings with status `fixed` or `reopened`.
- `foldVerdicts` ignores rows whose action is not `verdict.record`, rows that fail parsing or integrity in arrival order, and duplicate references. Finding status is mutated through `open`, `fixed`, `verified`, `reopened`, and `dismissed` according to later fix and re-review nodes.
- `traceFrom` traverses edges undirected from existing start references, caps visited nodes at `TRACE_NODE_CAP`, sets `truncated` when the cap is reached, and reports finding counts, statuses, graph ids, PR URLs, and critical or high open or reopened blockers.
- `LoopLagMonitor` uses a bounded ring capped at 4096 samples, reports the worst sample in its window plus any stall in progress, and returns zero current stall when stopped. `livezBody` returns only floored uptime and rounded lag.
- `watchdogSettings` enables operation only when `SUBSTRATE_WATCHDOG` is exactly `1` after trimming and `NOTIFY_SOCKET` is non-empty. Ping interval is `WATCHDOG_USEC / 3000`, floored and at least 1000 ms, only when `WATCHDOG_PID` is absent or matches the process. Tunables outside 100 to 60000 fall back to defaults.
- `Watchdog.start` returns `false` without starting lag monitoring or a timer when disabled, already started, or stopped. `tick` is single-flight, returns `busy` for concurrent ticks, sends `READY=1` before health gating, and sends `WATCHDOG=1` only after lag and loopback `/livez` checks pass. `stop` cancels the timer, aborts in-flight work, stops lag monitoring if started, and awaits the current tick.
- `createSystemdNotifier` resolves `false` for pre-aborted signals, spawn failure, timeout, abort, or non-zero exit; it kills the child on timeout or abort. `createLoopbackProbe` never rejects in its shown implementation, returns `ok: false` for non-200, malformed, or missing-lag bodies, and reads at most 1024 body bytes.
- `parseClaimsQuery` rejects missing or malformed graph ids. `liveClaims` includes only nodes whose constructed lease snapshot has a surface, an expiry, and `leaseState` equal to `held`; it returns node id, holder surface and session id, and ISO expiry, sorted by node id, without a lease id.
- Registry validation requires protocol `1`, valid host and ISO `reported_at`, at most 500 worktrees, unique paths per report, absolute paths, `owner/name` repositories, 40- or 64-character hexadecimal heads, bounded labels and counts, valid PR states, normalized ISO commit times, and at most 200 files per worktree. Invalid file entries are dropped by `normalizeWorktreeFiles`; duplicates collapse and results sort by code unit.
- Both registry stores upsert by host and path, retain first-seen time, update last-seen time, and sweep only the reporting host’s rows older than the TTL cutoff. Empty reports still sweep. Listing and candidate reads order by last-seen descending, then host and path in code-unit order, and apply their limits.
- `detectInjection` sums weights from eight regular-expression rules and flags text at score `>= 1`; returned reasons contain rule ids only.

## Connections

- `packages/mcp-server/src/verdict-graph.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/watchdog.ts` depends only on `spawn` from `node:child_process` in the shown imports.
- `packages/mcp-server/src/worktree-claims.ts` depends on `leaseExpiry` and `leaseState` from `packages/mcp-server/src/lease.ts`, `GraphNode` from `packages/mcp-server/src/types.ts`, and registry outcome types.
- `packages/mcp-server/src/worktree-registry.ts` depends on the `SQL` type from `bun`; `PgWorktreeRegistry` runs operations through its injected `RunUnderGate`.
- `packages/mcp-server/src/worktree-registry-fake.ts` and `packages/mcp-server/src/worktree-registry.testkit.ts` depend on registry types; the testkit also uses `expect`, `test`, and `defined` from test support.
- `packages/mcp-server/src/write-guard.ts` depends on `parsePlaneMode` and `PlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes

- Check that changes to record patterns, target limits, status transitions, or fold skipping keep parsing, `integrityProblem`, and `foldVerdicts` consistent.
- Check that watchdog changes preserve disabled no-op behaviour, single-flight ticks, stop-during-probe handling, timeout cleanup, unref’d timers, and failure-as-`false` notifier and probe paths.
- Check that any registry field, ordering, filtering, file-normalization, or TTL change is updated in both `PgWorktreeRegistry` and `MemoryWorktreeRegistry` and remains covered by `worktreeStoreContract`.
- Check that claims changes do not expose lease identifiers and do not widen a missing or malformed `graph_id` into a broader read.
- Check that guard rule or weight changes preserve the threshold semantics and that verdicts still contain rule ids without input text.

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
