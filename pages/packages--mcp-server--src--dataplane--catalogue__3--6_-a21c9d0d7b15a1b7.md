<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (3/6)","sourcesHash":"49932b5a3e86b45b262aec6c7d9be5e6eb5fee304a1eabc2ebf0c2bfa92dc8bd","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/dataplane/catalogue/ledger.ts","packages/mcp-server/src/dataplane/catalogue/loops.ts","packages/mcp-server/src/dataplane/catalogue/memory.ts","packages/mcp-server/src/dataplane/catalogue/observability.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (3/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase declares the data-plane catalogue types and feature specifications for the ledger, loops, memory, and observability surfaces.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/ledger.ts` exports `ToolReceipt`, `SequenceGap`, `SignedReceipt`, `CallInclusionProof`, `SessionSubroot`, `ChainLegStatus`, `AuditHeadCommitment`, `SupplementRoot`, `CheckpointLink`, `AnchorBacklog`, `SnarkBatchCommitment`, `RootRegistryEntry`, `ProofBundle`, `BlindedLeaf`, `SpoolManifest`, `ChunkSeal`, the aggregate `LedgerTypes`, and the constant `LEDGER_FEATURES` with entries `CF-LEDGER-01` to `CF-LEDGER-16`.
- `packages/mcp-server/src/dataplane/catalogue/loops.ts` exports eighteen loop interfaces including `LoopPolicy`, `LoopHaltAdvice`, `LoopBudgetChange`, `LoopBudgetHold`, `LoopSpendCoverage`, `LoopObjective`, `LoopFoldAccumulator`, `LoopCheckpointManifest`, `LoopForeignTransition`, `LoopSeqAnomaly`, `LoopRetryBudget`, `LoopDependencyEdge`, `LoopCertification`, and `LoopWritebackObligation`, plus `LoopsTypes` and `LOOPS_FEATURES` (`CF-LOOPS-01` to `CF-LOOPS-17`).
- `packages/mcp-server/src/dataplane/catalogue/memory.ts` exports `BankLevel`, `MemorySystem`, thirty interfaces including `BankNode`, `BankGenerationManifest`, `PromotionCandidate`, `RecallWalkPlan`, `FusedHit`, `MemoryLineageRef`, `ForgetCoverage`, `ConsolidatedSummary`, `TrustEvidence`, `ConflictCase`, `BankCapacity`, `RecallOutcome`, and `PreActionWarning`, plus `MemoryTypes` and `MEMORY_FEATURES` (`CF-MEMORY-01` to `CF-MEMORY-28`).
- `packages/mcp-server/src/dataplane/catalogue/observability.ts` exports twenty-four `Obs*` interfaces including `ObsTraceCarrier`, `ObsSamplingRule`, `ObsToolRollup`, `ObsCaptureGap`, `ObsTurnTrace`, `ObsRecallOutcome`, `ObsCostLine`, and `ObsCardinalityBreach`, plus `ObservabilityTypes` and `OBSERVABILITY_FEATURES` (`CF-OBSERVABILITY-01` to `CF-OBSERVABILITY-12`).
- Within the shown source, nothing calls these exports; each `*_FEATURES` constant is only checked against `FeatureSpec` for its aggregate type map. No external caller is shown.

## Contracts

The shown code contains no functions, I/O, runtime validation, or state-transition enforcement. Each feature array is declared `as const satisfies readonly FeatureSpec<​...>[]`, so conformance to `FeatureSpec` is a compile-time shape check only. Fields such as `states`, `transitions`, `authz`, `degradation`, and `acceptance` are string data recorded in the entries; no code in these files executes or enforces them. Every entry shown carries `status: "catalogued"` and an `idempotencyKey` of `"[redacted]"`. Mutability differs by file: fields in `ledger.ts` are mutable, while most interfaces in `loops.ts`, `memory.ts`, and `observability.ts` use `readonly` fields and arrays.

## Connections

All four files import `FeatureSpec` from `./spec.ts`; `ledger.ts` additionally imports `Memo`, `MemoV2`, and `MerkleProofHex` from `@​substrate/ledger`, used by `ChainLegStatus`, `SupplementRoot`, `CheckpointLink`, and `CallInclusionProof`. Inter-feature links exist only as `dependsOn` ID strings, including cross-file references such as `CF-LEDGER-16` depending on `CF-STEERING-05`, which is not defined in the shown files. Named stores and derived targets such as `timescale:tool_call_receipts`, `postgres:loop_health_policies`, `hindsight:topic-ct2`, and `greptime:traces` appear only as strings; no store is accessed in the shown code.

## Review notes

Check that any new or renamed interface is added to the file's aggregate type map and to the `types` list of each feature entry that references it, since the `satisfies` check ties the two together. Verify `dependsOn` IDs resolve to real entries, especially cross-surface ones, and that `surface` values match the file's surface. Treat changes to `states` or `transitions` as data-only edits: confirm any actual enforcement is changed wherever it lives, outside these files. Review literal unions carefully, such as `ChainLegStatus.chain`, `BankLevel`, `MemorySystem`, and the `convergence`, `binding`, and `outcome` unions, because widening them affects every consumer of the catalogue.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/features/collectors/capture.ts`
- `packages/mcp-server/src/dataplane/features/collectors/hosts.ts`
- `packages/mcp-server/src/dataplane/features/collectors/memory.ts`
- `packages/mcp-server/src/dataplane/features/collectors/sessions.ts`
- `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts`
- `packages/mcp-server/src/dataplane/features/core/anchor.ts`
- `packages/mcp-server/src/dataplane/features/core/breaker.ts`
- `packages/mcp-server/src/dataplane/features/core/budget.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/delivery.ts`
- `packages/mcp-server/src/dataplane/features/core/hitl.ts`
- `packages/mcp-server/src/dataplane/features/core/lease.ts`
- `packages/mcp-server/src/dataplane/features/core/outbox.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/rollback.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`

## Files

- `packages/mcp-server/src/dataplane/catalogue/ledger.ts`
- `packages/mcp-server/src/dataplane/catalogue/loops.ts`
- `packages/mcp-server/src/dataplane/catalogue/memory.ts`
- `packages/mcp-server/src/dataplane/catalogue/observability.ts`
