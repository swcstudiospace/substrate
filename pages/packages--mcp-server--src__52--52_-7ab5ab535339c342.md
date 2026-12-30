<!-- openwiki:v1 {"module":"packages/mcp-server/src (52/52)","sourcesHash":"b383a834821c9941396cc956e903b1b42be5cc37fccfcd706e4636d48a0cf3f3","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/vector-collections.ts","packages/mcp-server/src/verdict-graph.ts","packages/mcp-server/src/watchdog.ts","packages/mcp-server/src/work-drift.ts","packages/mcp-server/src/worktree-claims.ts","packages/mcp-server/src/worktree-registry-fake.ts","packages/mcp-server/src/worktree-registry.testkit.ts","packages/mcp-server/src/worktree-registry.ts","packages/mcp-server/src/write-guard.ts","packages/mcp-server/src/zk-proof-run.ts","packages/mcp-server/src/zk-proof.ts"]} -->
# packages/mcp-server/src (52/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase covers auxiliary MCP-server subsystems for vector collections, verdict provenance, liveness, stalled-work steering, worktree state, memory-write filtering, and zero-knowledge proof submission.

## Interface

- `packages/mcp-server/src/vector-collections.ts` exports `VECTOR_SCHEMA_VERSION`, `BANK_PAYLOAD_INDEXES`, `sanitizeBank`, `collectionNameForBank`, `ensureBankCollections`, and related option/result types.
- `packages/mcp-server/src/verdict-graph.ts` exports `parseRecord`, `integrityProblem`, `foldVerdicts`, `traceFrom`, `refsFor`, `repoOfPr`, `verdictsFromEnv`, severity/outcome constants, and graph types.
- `packages/mcp-server/src/watchdog.ts` exports `LoopLagMonitor`, `livezBody`, `isLocalPeer`, `watchdogSettings`, `createSystemdNotifier`, `createLoopbackProbe`, `Watchdog`, `createWatchdog`, and `livezUrlFor`.
- `packages/mcp-server/src/work-drift.ts` exports `workDriftFromEnv`, `evaluate`, and `restoreUnqueued`.
- `packages/mcp-server/src/worktree-claims.ts` exports `parseClaimsQuery` and `liveClaims`.
- `packages/mcp-server/src/worktree-registry.ts` exports validation and query parsing, registry constants, `PgWorktreeRegistry`, and the `WorktreeRegistryStore` port; `packages/mcp-server/src/worktree-registry-fake.ts` provides `MemoryWorktreeRegistry`, and `packages/mcp-server/src/worktree-registry.testkit.ts` provides `worktreeStoreContract`.
- `packages/mcp-server/src/write-guard.ts` exports `detectInjection`, `parseWriteGuardMode`, `GUARD_THRESHOLD`, and `GUARD_REFUSAL_REMEDY`.
- `packages/mcp-server/src/zk-proof.ts` exports proof encoding, transaction construction, `createZkChain`, and `assertZkCluster`; `packages/mcp-server/src/zk-proof-run.ts` exports `runZkProofJob` and runs as an executable when it is the main module.

## Contracts

- `ensureBankCollections` deduplicates banks by sanitized collection name, reports size, distance, or schema differences as `mismatch`, and converts plane failures into `unavailable` entries rather than rejecting.
- Verdict records require valid node kind, bounded references, and kind-specific fields. Invalid or integrity-breaking rows are skipped during folding; duplicate references do not replace existing nodes. Finding status is updated from later fix and re-review nodes.
- `LoopLagMonitor` uses a bounded ring and reports the maximum sampled lag plus any in-progress stall. `Watchdog.start` does nothing when disabled, already started, or stopped; ticks are single-flight, and `WATCHDOG=1` requires acceptable lag and a successful local probe.
- Work-drift evaluation uses caller-supplied time and memory, emits at most one finding for a drifting item when redirection is due, and retains rate-limit state for temporarily absent items.
- Worktree claims require a valid `graph_id` and include only leases judged `held`. Registry validation bounds collections, strings, counts, paths, timestamps, and file lists; duplicate report paths are rejected. Reports upsert the current host's rows and sweep only that host's expired rows.
- The write guard sums rule weights and flags text at a total of at least `1`; its verdict exposes rule IDs, not source text.
- ZK public values require a 64-character lowercase hexadecimal root. A stored proof is reused only for the same program, root, and count; new proofs must reproduce the anchored root and count and have exactly `ZK_PROOF_BYTES` bytes.

## Connections

- Vector collections depend on `QdrantPlane` types from `packages/mcp-server/src/planes/qdrant.ts`.
- Verdict handling depends on `envFlag` and `redact`; work drift depends on `advanceWorkItem` from `@​continuum/kernel` and presence types.
- Worktree code depends on lease helpers, graph types, Bun SQL, and Bun test APIs in the shared contract tests.
- The watchdog uses Node child processes, timers, `fetch`, and `systemd-notify`.
- ZK code depends on `@​substrate/ledger`, Greptime client types, Solana RPC calls, Node cryptography, `zod`, and an external prover binary.

## Review notes

- Check collection naming, schema-version handling, payload indexes, and mismatch comparisons together; a change can silently reclassify existing collections.
- Check verdict reference patterns, target limits, status transitions, trace caps, and sorting/deduplication when changing parsing or folding.
- Check watchdog timeout, abort, timer cancellation, child-kill, and lag-threshold paths, including disabled and ready-only configurations.
- Preserve the distinction between absent, `null`, and empty worktree `files`, and verify registry changes against both store implementations through the shared contract.
- Check guard rule weights as a set, since individually weak rules can combine to reach the threshold.
- Check ZK byte lengths, blockhash handling, keypair-to-payer matching, devnet assertion, confirmation polling, and cleanup of prover temporary files.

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
