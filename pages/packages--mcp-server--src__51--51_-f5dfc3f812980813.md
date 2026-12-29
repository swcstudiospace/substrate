<!-- openwiki:v1 {"module":"packages/mcp-server/src (51/51)","sourcesHash":"b383a834821c9941396cc956e903b1b42be5cc37fccfcd706e4636d48a0cf3f3","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/work-drift.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts","packages/mcp-server/src/zk-proof-run.ts","packages/mcp-server/src/zk-proof.ts"]} -->
# packages/mcp-server/src (51/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides auxiliary MCP-server subsystems for vector collections, verdict provenance, process liveness, work steering, worktree state, memory-write screening, and zero-knowledge proof submission.

## Interface

- `packages/mcp-server/src/vector-collections.ts` exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, `EnsureOptions`, `CollectionEnsureStatus`, `CollectionEnsureEntry`, `EnsureResult`, and `ensureBankCollections(plane, banks, options)`.
- `packages/mcp-server/src/verdict-graph.ts` exports `VERDICT_RECORD_ACTION`, `VERDICT_SESSION`, `VERDICT_SUMMARY_MAX`, `TRACE_NODE_CAP`, `verdictsFromEnv`, `SEVERITIES`, `OUTCOMES`, severity/outcome/node/status types, `repoOfPr`, `RecordFields`, `parseRecord`, `VerdictRow`, `VerdictNode`, `VerdictEdge`, `VerdictGraph`, `integrityProblem`, `foldVerdicts`, `Trace`, `traceFrom`, and `refsFor`.
- `packages/mcp-server/src/watchdog.ts` exports `Notifier`, `Probe`, `Scheduler`, `realScheduler`, lag and timeout constants, `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, and `livezUrlFor`.
- `packages/mcp-server/src/work-drift.ts` exports stall/redirect constants, `WorkDriftSettings`, `workDriftFromEnv`, `WorkItemMemory`, `WorkDriftMemory`, `WorkDriftFinding`, `restoreUnqueued`, and `evaluate`.
- `packages/mcp-server/src/worktree-claims.ts` exports `WorktreeClaim`, `WorktreeClaimsOutcome`, `parseClaimsQuery`, and `liveClaims`.
- `packages/mcp-server/src/worktree-registry.ts` exports protocol, size, TTL, idle, limit, and file constants; record/report/list/candidate/store types; `normalizeWorktreeFiles`, `isWorktreeLabel`, `checkWorktreeRow`, `validateWorktreeReport`, `parseWorktreeListQuery`, `staleCutoff`, `PgWorktreeRegistry`, `WorktreeRefusal`, `WorktreeReportOutcome`, and `WorktreeListOutcome`.
- `packages/mcp-server/src/worktree-registry-fake.ts` exports `MemoryWorktreeRegistry`, implementing `WorktreeRegistryStore` and exposing `reports` and `candidateReads` counters.
- `packages/mcp-server/src/worktree-registry.testkit.ts` exports `ContractHarness` and `worktreeStoreContract(harness)`, which registers shared store tests using `bun:test`.
- `packages/mcp-server/src/write-guard.ts` exports `GUARD_THRESHOLD`, `GuardVerdict`, `detectInjection`, `WriteGuardMode`, `parseWriteGuardMode`, `WriteGuardDeps`, and `GUARD_REFUSAL_REMEDY`.
- `packages/mcp-server/src/zk-proof.ts` exports proof/public-value/compute constants, `ZK_PROVER`, `decodeZkProof`, `zkPublicValues`, `VerifyTransactionInput`, `verifyMessage`, `signingKey`, `verifyTransaction`, `ZkChain`, `createZkChain`, and `assertZkCluster`.
- `packages/mcp-server/src/zk-proof-run.ts` exports `ZkProveInput`, `ZkProveOutput`, `ZkJobDeps`, and `runZkProofJob`; its `main` runs only under `import.meta.main`.

## Contracts

- `ensureBankCollections` in `packages/mcp-server/src/vector-collections.ts` deduplicates by generated collection name, returns `present` only when size, case-insensitive distance, and non-null schema version match, returns `mismatch` with differences otherwise, and maps non-`ok` plane results to `unavailable`.
- `parseRecord` in `packages/mcp-server/src/verdict-graph.ts` enforces node kind, bounded reference patterns, severity/outcome membership, target counts of 1–20, change length, and finding-summary minimum plus redaction/truncation. `foldVerdicts` skips non-`verdict.record` rows, unparseable rows, duplicate refs, and rows failing `integrityProblem` at arrival order. `traceFrom` stops traversal at `TRACE_NODE_CAP` and reports `truncated`.
- `LoopLagMonitor` in `packages/mcp-server/src/watchdog.ts` uses a ring capped at 4096 samples; `lagMs()` also includes the in-progress interval when running. ` Watchdog.tick()` is single-flight, returns `busy` or `stopped` without starting another run, sends `READY=1` before health gating, and sends `WATCHDOG=1` only after lag and loopback-probe checks. `createSystemdNotifier` and `createLoopbackProbe` convert failures shown in their code paths to `false` or `{ ok: false, loopLagMs: null }`.
- `evaluate` in `packages/mcp-server/src/work-drift.ts` advances items through `advanceWorkItem` `PUBLISH` then `TICK`, emits at most one finding per item when state becomes `drifting` and redirect is due, records steering time, and retains rate-limit memory for temporarily absent items. `restoreUnqueued` restores the previous entry or deletes the new entry for unqueued findings.
- `liveClaims` in `packages/mcp-server/src/worktree-claims.ts` includes only nodes whose constructed lease snapshot has a surface, an expiry, and `leaseState(...) === "held"`; output is sorted by `node_id` and omits lease IDs.
- `validateWorktreeReport` in `packages/mcp-server/src/worktree-registry.ts` rejects wrong protocol, malformed host/timestamps, more than `WORKTREE_REPORT_MAX_ITEMS`, invalid fields, and duplicate paths. `PgWorktreeRegistry.report` upserts then sweeps only the reporting host’s expired rows inside one transaction; `MemoryWorktreeRegistry.report` applies the same host-scoped sweep in memory.
- `detectInjection` in `packages/mcp-server/src/write-guard.ts` sums weights of all matching rules and flags when the score reaches `GUARD_THRESHOLD`; verdict reasons contain rule IDs only.
- `runZkProofJob` in `packages/mcp-server/src/zk-proof-run.ts` processes at most one selected hour, checks leaf count and `merkleRootHex(leaves)` against the anchor before proving, checks prover public values and `ZK_PROOF_BYTES`, inserts the proof before sending, and returns `1` when an hour was skipped for leaf mismatch.

## Connections

- `packages/mcp-server/src/vector-collections.ts` depends on `CollectionSpec` and `QdrantPlane` types from `packages/mcp-server/src/planes/qdrant.ts`.
- `packages/mcp-server/src/verdict-graph.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/watchdog.ts` depends only on `node:child_process` among shown imports.
- `packages/mcp-server/src/work-drift.ts` depends on `advanceWorkItem` and `WorkItemState` from `@​continuum/kernel` and `PresenceEntry` from `packages/mcp-server/src/presence.ts`.
- `packages/mcp-server/src/worktree-claims.ts` depends on `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/types.ts`, and refusal/parsed types from `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/worktree-registry.ts` depends on the `SQL` type from `bun`; `packages/mcp-server/src/worktree-registry.testkit.ts` depends on `bun:test`, `packages/mcp-server/src/test-support.ts`, and types from `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/write-guard.ts` depends on `PlaneMode` and `parsePlaneMode` from `packages/mcp-server/src/planes/plane-kit.ts`.
- `packages/mcp-server/src/zk-proof.ts` depends on `node:crypto`, `@​substrate/ledger`, `zod`, and `DEVNET_GENESIS_HASH` from `packages/mcp-server/src/anchor.ts`.
- `packages/mcp-server/src/zk-proof-run.ts` depends on Node filesystem/OS/path modules, `@​substrate/ledger`, `zod`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/zk-proof.ts`.

## Review notes

- Check changes to `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, collection naming, or distance comparison against existing collection metadata handling.
- Check verdict regexes, severity/outcome lists, target limits, status transitions in `foldVerdicts`, and `integrityProblem` ordering, because skipped rows change derived finding status.
- Check watchdog threshold parsing, `WATCHDOG_USEC / 3000` interval derivation, single-flight state, stop/abort handling, and probe body limits.
- Check work-drift stall/redirect timing, `advanceWorkItem` event order, directive truncation, and `restoreUnqueued` behavior for failed delivery.
- Check worktree validation bounds, duplicate-path handling, host-scoped TTL sweep, ordering ties, and whether `MemoryWorktreeRegistry` still matches the cases in `packages/mcp-server/src/worktree-registry.testkit.ts`.
- Check write-guard rule weights or regex changes against `GUARD_THRESHOLD`, since single-rule weights of `1` flag alone.
- Check ZK proof byte sizes, public-value layout, transaction byte construction, keypair payer matching, devnet genesis assertion, and proof-storage-before-send ordering.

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

- `packages/mcp-server/src/vector-collections.ts`
- `packages/mcp-server/src/verdict-graph.ts`
- `packages/mcp-server/src/watchdog.ts`
- `packages/mcp-server/src/work-drift.ts`
- `packages/mcp-server/src/worktree-claims.ts`
- `packages/mcp-server/src/worktree-registry-fake.ts`
- `packages/mcp-server/src/worktree-registry.testkit.ts`
- `packages/mcp-server/src/worktree-registry.ts`
- `packages/mcp-server/src/write-guard.ts`
- `packages/mcp-server/src/zk-proof-run.ts`
- `packages/mcp-server/src/zk-proof.ts`
