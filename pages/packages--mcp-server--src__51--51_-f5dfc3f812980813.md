<!-- openwiki:v1 {"module":"packages/mcp-server/src (51/51)","sourcesHash":"34c0c93314e14e6d0fbbf6684f106326ac2cb9a6175d7c7f43a094d5ed17b833","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts","packages/mcp-server/src/zk-proof-run.ts","packages/mcp-server/src/zk-proof.ts"]} -->
# packages/mcp-server/src (51/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements verdict provenance, process liveness, worktree registration and claims, memory-write screening, and zero-knowledge proof submission.

## Interface

- `packages/mcp-server/src/verdict-graph.ts` exports `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`, `repoOfPr`, and `verdictsFromEnv`, plus constants `VERDICT_RECORD_ACTION`, `VERDICT_SESSION`, `VERDICT_SUMMARY_MAX`, `TRACE_NODE_CAP`, `SEVERITIES`, and `OUTCOMES`. `foldVerdicts` calls the internal `asFields`, which calls `parseRecord`; `traceFrom` and `refsFor` consume the resulting `VerdictGraph`.
- `packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, `livezUrlFor`, and `realScheduler`. `createWatchdog` constructs `Watchdog` with the notifier, probe, and a `LoopLagMonitor`; `Watchdog.start` schedules and invokes `tick`.
- `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery` and `liveClaims`.
- `packages/mcp-server/src/worktree-registry.ts` exports `validateWorktreeReport`, `checkWorktreeRow`, `parseWorktreeListQuery`, `normalizeWorktreeFiles`, `isWorktreeLabel`, `staleCutoff`, `PgWorktreeRegistry`, the `WorktreeRegistryStore` interface, and report/list limits and state constants. `checkWorktreeRow` calls the internal `validateWorktree`, also called by `validateWorktreeReport`.
- `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry`, implementing `WorktreeRegistryStore`, with public counters `reports` and `candidateReads`.
- `packages/mcp-server/src/worktree-registry.testkit.ts` exports `worktreeStoreContract` and `ContractHarness`; `worktreeStoreContract` registers `bun:test` cases against a supplied store.
- `packages/mcp-server/src/write-guard.ts` exports `detectInjection`, `parseWriteGuardMode`, `GUARD_THRESHOLD`, and `GUARD_REFUSAL_REMEDY`.
- `packages/mcp-server/src/zk-proof.ts` exports `decodeZkProof`, `zkPublicValues`, `verifyMessage`, `signingKey`, `verifyTransaction`, `createZkChain`, and `assertZkCluster`. `packages/mcp-server/src/zk-proof-run.ts` exports `runZkProofJob`; its internal `main` runs when `import.meta.main` is true and constructs the production dependencies.

## Contracts

- `parseRecord` in `packages/mcp-server/src/verdict-graph.ts` rejects unknown `node_kind`, malformed `ref`, `graph_id`, or `pr_url`, missing or invalid kind-specific fields, and target lists outside 1–20 valid refs; it deduplicates and sorts targets, redacts and truncates finding summaries to `VERDICT_SUMMARY_MAX`, and redacts `change`. `integrityProblem` rejects a ref already used for a different kind, targets that are not recorded findings, and non-`dismissed` re-reviews whose target status is not `fixed` or `reopened`. `foldVerdicts` skips rows with another action, unparseable payloads, duplicate refs, or integrity failures; finding status changes only through fix and re-review nodes in row order. `traceFrom` traverses edges undirected, stops at `TRACE_NODE_CAP` nodes, and sets `truncated`.
- `LoopLagMonitor` in `packages/mcp-server/src/watchdog.ts` uses a ring capped at 4096 samples; `lagMs` includes the interval since the last sample when running. `watchdogSettings` enables only for literal `SUBSTRATE_WATCHDOG=1` with a non-empty `NOTIFY_SOCKET`, derives the ping interval as `WATCHDOG_USEC/3000` floored at 1000 ms when `WATCHDOG_PID` is empty or matches, and falls back to defaults for timeouts outside 100–60000. `Watchdog.start` returns `false` without side effects when disabled, already started, or stopped; `tick` returns `busy` while another tick is in flight and `stopped` after `stop`. `WATCHDOG=1` is sent only after `READY=1`, lag at or under threshold, and a probe result with `ok` and lag at or under threshold; `NaN` lag fails the `<​=` check. Notifier, probe, lag, and log exceptions are converted to failure results or swallowed in the shown code.
- `parseClaimsQuery` in `packages/mcp-server/src/worktree-claims.ts` rejects missing or malformed graph ids. `liveClaims` includes only nodes whose constructed lease snapshot has a surface, an expiry, and `leaseState` equal to `held`, sorted by `node_id`, and outputs no lease id.
- `validateWorktreeReport` in `packages/mcp-server/src/worktree-registry.ts` rejects non-object bodies, protocol other than `1`, malformed host or timestamps, more than 500 worktrees, invalid per-worktree fields, and repeated paths; file paths failing `isReportableFilePath` are dropped by `normalizeWorktreeFiles` rather than rejecting the entry. `PgWorktreeRegistry.report` upserts then deletes the reporting host's rows with `last_seen_at` before `seenAt - ttlS` inside one transaction; `list` and the fake order by `last_seen_at` descending, then host, then path, and apply the limit.
- `detectInjection` in `packages/mcp-server/src/write-guard.ts` sums weights of matching rules and flags at `GUARD_THRESHOLD` of 1, returning rule ids only.
- `zkPublicValues` in `packages/mcp-server/src/zk-proof.ts` throws unless the root is 64 lowercase hex characters. `runZkProofJob` in `packages/mcp-server/src/zk-proof-run.ts` processes at most one anchor, reuses only a stored proof matching program, root, and count, re-proves when decoding fails, skips an hour whose leaves do not reproduce the anchored root and count, inserts the proof before sending, and returns 1 if any hour was skipped and none was sent.

## Connections

- `packages/mcp-server/src/verdict-graph.ts` imports `envFlag` from `packages/mcp-server/src/env-flag.ts` and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/watchdog.ts` imports `spawn` from `node:child_process` only.
- `packages/mcp-server/src/worktree-claims.ts` imports `leaseExpiry` and `leaseState` from `packages/mcp-server/src/lease.ts`, types from `packages/mcp-server/src/types.ts`, and types from `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/worktree-registry.ts` imports the `SQL` type from `bun`; `packages/mcp-server/src/worktree-registry-fake.ts` and `packages/mcp-server/src/worktree-registry.testkit.ts` depend on its types, and the testkit also imports `bun:test`, `defined` from `packages/mcp-server/src/test-support.ts`.
- `packages/mcp-server/src/write-guard.ts` imports `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`.
- `packages/mcp-server/src/zk-proof.ts` imports `node:crypto`, helpers from `@​substrate/ledger`, `zod`, and `DEVNET_GENESIS_HASH` from `packages/mcp-server/src/anchor.ts`. `packages/mcp-server/src/zk-proof-run.ts` imports `@​substrate/ledger`, `zod`, `node:fs/promises`, `node:os`, `node:path`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/zk-proof.ts`.

## Review notes

- Check regex and cap changes in `packages/mcp-server/src/verdict-graph.ts` and `packages/mcp-server/src/worktree-registry.ts` against both acceptance and the stored-row adapters, since validation, `packages/mcp-server/src/worktree-registry-fake.ts`, and `PgWorktreeRegistry` must agree; run `worktreeStoreContract` cases when store ordering, retention, or `files` handling changes.
- Check status transitions in `foldVerdicts` for fix-after-re-review and re-review ordering, and `TRACE_NODE_CAP` truncation reporting in `traceFrom`.
- Check `Watchdog` changes for single-flight ticks, stop-during-probe behaviour, timer cancellation on `ready-only`, and threshold comparisons.
- Check that `liveClaims` still derives liveness through `leaseState` and does not add lease identifiers to its output.
- Check rule weight changes in `packages/mcp-server/src/write-guard.ts` against `GUARD_THRESHOLD`, and proof byte counts, public-values layout, and the insert-before-send order in `packages/mcp-server/src/zk-proof.ts` and `packages/mcp-server/src/zk-proof-run.ts`.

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
- `packages/mcp-server/src/zk-proof-run.ts`
- `packages/mcp-server/src/zk-proof.ts`
