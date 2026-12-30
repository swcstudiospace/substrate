<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (3/6)","sourcesHash":"4e62730a557b8c3c238488dfb760764ac977581f7c8c99b9fcd08561e3829af9","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/catalogue/ledger.ts","packages/mcp-server/src/dataplane/catalogue/loops.ts","packages/mcp-server/src/dataplane/catalogue/memory.ts","packages/mcp-server/src/dataplane/catalogue/observability.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (3/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines the declarative feature catalogue for the ledger, loops, memory, and observability surfaces of the data plane.

## Interface

`packages/mcp-server/src/dataplane/catalogue/ledger.ts` exports interfaces `ToolReceipt`, `SequenceGap`, `SignedReceipt`, `CallInclusionProof`, `SessionSubroot`, `ChainLegStatus`, `AuditHeadCommitment`, `SupplementRoot`, `CheckpointLink`, `AnchorBacklog`, `SnarkBatchCommitment`, `RootRegistryEntry`, `ProofBundle`, `BlindedLeaf`, `SpoolManifest`, and `ChunkSeal`, the aggregate `LedgerTypes`, and the constant `LEDGER_FEATURES`.

`packages/mcp-server/src/dataplane/catalogue/loops.ts` exports eighteen `Loop*` interfaces, the aggregate `LoopsTypes`, and `LOOPS_FEATURES`. `packages/mcp-server/src/dataplane/catalogue/memory.ts` exports `BankLevel`, `MemorySystem`, thirty `Bank*`/`Memory*`/`Promotion*`/`Recall*`/`Forget*`/`Trust*`/`Conflict*` and related interfaces, the aggregate `MemoryTypes`, and `MEMORY_FEATURES`. `packages/mcp-server/src/dataplane/catalogue/observability.ts` exports twenty-four `Obs*` interfaces, the aggregate `ObservabilityTypes`, and `OBSERVABILITY_FEATURES`.

No callers are shown in the given source. The only visible consumption is the type-level constraint `as const satisfies readonly FeatureSpec<​...>[]` applied to each feature array.

## Contracts

The given source contains no functions or runtime validation. Each feature array is declared with `as const` and checked against `FeatureSpec` parameterised by its file's aggregate type map, for example `FeatureSpec<​LedgerTypes>` in `packages/mcp-server/src/dataplane/catalogue/ledger.ts`.

Each feature entry carries the same fields in the data: `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey` (shown redacted), `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`. `packages/mcp-server/src/dataplane/catalogue/observability.ts` entry `CF-OBSERVABILITY-09` additionally carries `when`. All entries shown have `status: "built"` and a `surface` matching their file. States and transitions are declared as string literals in the data; no code in the given source executes them, enforces authorisation, or implements the declared degradation or acceptance behaviour.

Field mutability differs by file: interfaces in `packages/mcp-server/src/dataplane/catalogue/ledger.ts` use mutable fields, while interfaces in the other three files are predominantly `readonly`, with nested arrays often declared `readonly string[]` or `readonly { ... }[]`.

## Connections

All four files import `FeatureSpec` as a type from `./spec.ts`, whose contents are not shown. `packages/mcp-server/src/dataplane/catalogue/ledger.ts` also imports `Memo`, `MemoV2`, and `MerkleProofHex` types from `@​substrate/ledger`; `SupplementRoot` extends `Memo`, `CheckpointLink` extends `MemoV2`, and `CallInclusionProof` extends `MerkleProofHex`.

Feature-level dependencies are declared in `dependsOn` arrays. Most entries within a file reference earlier entries in the same file, for example `CF-LEDGER-08` depends on `CF-LEDGER-04`, and `CF-MEMORY-02` depends on `CF-MEMORY-01` and `CF-MEMORY-16`. `CF-LEDGER-16` also references `CF-STEERING-05`, which is not defined in the given source. Entries also name external stores and derived targets as strings, such as `timescale:`, `postgres:`, `greptime:`, `hindsight:`, `dragonfly:`, `databend:`, and `s3:` prefixes; no connection code for them is shown.

## Review notes

Check that every interface added or renamed is reflected in three places: its declaration, the file's aggregate type map (`LedgerTypes`, `LoopsTypes`, `MemoryTypes`, or `ObservabilityTypes`), and the `types` arrays of the features that reference it. Check that `id` values remain unique, sequential, and prefixed for their surface, and that every `dependsOn` entry resolves to a defined feature, including cross-file references such as `CF-STEERING-05`. Check that `states` and `transitions` stay consistent with each other, and that `types` names match the aggregate map exactly. When editing entries, preserve the `as const satisfies readonly FeatureSpec<​...>[]` form so the compile-time check still applies, and do not treat the `problem`, `authz`, `degradation`, or `acceptance` strings as evidence that the behaviour is implemented elsewhere.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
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

## Files

- `packages/mcp-server/src/dataplane/catalogue/ledger.ts`
- `packages/mcp-server/src/dataplane/catalogue/loops.ts`
- `packages/mcp-server/src/dataplane/catalogue/memory.ts`
- `packages/mcp-server/src/dataplane/catalogue/observability.ts`
