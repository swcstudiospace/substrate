<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (3/6)","sourcesHash":"c9f504da8721b7fdd5668bc24fd7945897521f5bdbca7cf981bbdb6c8a29b0f8","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/catalogue/ledger.ts","packages/mcp-server/src/dataplane/catalogue/loops.ts","packages/mcp-server/src/dataplane/catalogue/memory.ts","packages/mcp-server/src/dataplane/catalogue/observability.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (3/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines data-plane catalogue types and feature specifications for the ledger, loops, memory, and observability surfaces.

## Interface

`packages/mcp-server/src/dataplane/catalogue/ledger.ts` exports interfaces `ToolReceipt`, `SequenceGap`, `SignedReceipt`, `CallInclusionProof`, `SessionSubroot`, `ChainLegStatus`, `AuditHeadCommitment`, `SupplementRoot`, `CheckpointLink`, `AnchorBacklog`, `SnarkBatchCommitment`, `RootRegistryEntry`, `ProofBundle`, `BlindedLeaf`, `SpoolManifest`, and `ChunkSeal`, the aggregate `LedgerTypes`, and `LEDGER_FEATURES` with entries `CF-LEDGER-01` to `CF-LEDGER-16`. `packages/mcp-server/src/dataplane/catalogue/loops.ts` exports 18 loop interfaces, `LoopsTypes`, and `LOOPS_FEATURES` (`CF-LOOPS-01` to `CF-LOOPS-17`). `packages/mcp-server/src/dataplane/catalogue/memory.ts` exports `BankLevel`, `MemorySystem`, 29 memory interfaces, `MemoryTypes`, and `MEMORY_FEATURES` (`CF-MEMORY-01` to `CF-MEMORY-28`). `packages/mcp-server/src/dataplane/catalogue/observability.ts` exports 24 `Obs*` interfaces, `ObservabilityTypes`, and `OBSERVABILITY_FEATURES` (`CF-OBSERVABILITY-01` to `CF-OBSERVABILITY-12`). No call sites for these exports are shown in the given source.

## Contracts

Each feature array is declared `as const satisfies readonly FeatureSpec<​...Types>[]`, so the shown enforcement is compile-time conformance to the imported `FeatureSpec` type and to the local aggregate type map. Every feature entry carries `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`; every shown entry has `status: "built"` and `idempotencyKey: "[redacted]"`. The `states`, `transitions`, `authz`, `degradation`, and `acceptance` values are string data in these files; no functions, branches, throws, or runtime checks appear in the given source. Type-level distinctions are explicit: `CallInclusionProof extends MerkleProofHex`, `SupplementRoot extends Memo`, and `CheckpointLink extends MemoV2` in `packages/mcp-server/src/dataplane/catalogue/ledger.ts`; interfaces in `packages/mcp-server/src/dataplane/catalogue/loops.ts`, `packages/mcp-server/src/dataplane/catalogue/memory.ts`, and `packages/mcp-server/src/dataplane/catalogue/observability.ts` use `readonly` fields, while the ledger interfaces do not. Several fields use closed unions, for example `ChainLegStatus["chain"]`, `LoopHaltAdvice["convergence"]`, `BankLevel`, and `MemorySystem`.

## Connections

All four files import `FeatureSpec` from `./spec.ts`, whose contents are not shown. `packages/mcp-server/src/dataplane/catalogue/ledger.ts` also imports `Memo`, `MemoV2`, and `MerkleProofHex` from `@​substrate/ledger`. Feature entries declare cross-references only through `dependsOn` string arrays, including intra-file chains such as `CF-LEDGER-02` on `CF-LEDGER-01`, `CF-LOOPS-04` on `CF-LOOPS-03`, `CF-MEMORY-03` on `CF-MEMORY-02`, and `CF-OBSERVABILITY-02` and `CF-OBSERVABILITY-03` on `CF-OBSERVABILITY-01`. Entries also name external stores and derived locations as strings in `store` and `derived`, for example `timescale:`, `postgres:`, `greptime:`, `hindsight:`, `dragonfly:`, `s3:`, and `databend:` values; no store access code is shown.

## Review notes

Check that each feature's `types` strings match keys in its file's aggregate type map and that renamed interfaces are updated in both places. Check `dependsOn` values against defined feature ids: `CF-MEMORY-17` references the later `CF-MEMORY-19`, and `CF-LEDGER-16` references `CF-STEERING-05`, which is not defined in the given files. Check for duplicate `id` values, consistent `surface` values within each array, and `transitions` strings that name only states listed in the same entry's `states`. When changing field shapes, check the `satisfies` clause still passes and preserve the `as const` literal typing. Treat any change to `store`, `derived`, `events`, `authz`, or `degradation` as a data change only unless implementation files outside the given source are also changed.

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
