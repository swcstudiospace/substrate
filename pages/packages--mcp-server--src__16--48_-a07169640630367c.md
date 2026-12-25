<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/48)","sourcesHash":"14ad905a8c8d6594ab0cce8cdc4221918bad05ff879eb153ec6c85fe475fae45","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a transactional outbox, unified fabric status types, a distilled failure-pattern library, and a scanner that inventories environment-variable reads.

## Interface

- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricStore`, `FabricOutbox`, `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, `DEFAULT_DRAIN_BATCH`, and the types `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `PendingLag`, `StoredMessage`, `Publish`, `FabricOutboxOptions`, `DrainOptions`, `DrainReport`, `OutboxRecord`. `FabricOutbox.transaction` delegates to the store, `enqueue` calls `FabricStore.insertOutbox`, `lag`/`pendingBySubject`/`existing` call `pendingLag`/`pendingSubjectCounts`/`existingKeys`, and `drainOnce` calls the claim, publish-failure, shed-deferral, and `markPublished` store methods. `MemoryFabricStore` also exposes `outboxRows()` and `deadLetters()` reading committed state.
- `packages/mcp-server/src/fabric.ts`, in the portion shown, exports only types and one constant: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `OptimizationPlane`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, re-exported `DocsBackend`, `PlanningGraphHint`, `PlanningGraphRelation`, and `REINDEX_COVERAGE_THRESHOLD = 0.8`. No function implementations are shown.
- `packages/mcp-server/src/failure-modes.ts` exports `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, `preflight`, and types `FailureClass`, `FailureFields`, `FailureParse`, `FailureRow`, `Pattern`, `Descriptor`, `Hit`, `Preflight`.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `stripComments`, `scanSource`, `scanFiles`, `envReadSources`, and types `EnvReadForm`, `EnvRead`. `scanFiles` reads each named file and applies `scanSource`; `envReadSources` enumerates files for scanning.

## Contracts

- `FabricOutbox.enqueue` throws `TypeError` for an empty `dedupeKey` or `subject`, or when `JSON.stringify(payload)` returns `undefined`; it returns the store result, which is `false` when the key already exists (`MemoryFabricStore.idByKey` check, Postgres `on conflict (dedupe_key) do nothing`).
- `drainOnce` throws `RangeError` unless `batch` is a positive integer. It computes a deadline from the injected clock, returns `claimed`/`published`/`failed`/`shed`/`deferred`, records publish errors via `recordPublishFailure` except shed-derived errors, which use `recordShedDeferral` when present and increment `shed` instead of `failed`, and calls `markPublished` only after a successful publish. `withDeadline` rejects after the remaining budget without cancelling the underlying promise.
- Both stores throw `TypeError` when given a transaction object of the wrong adapter class. `MemoryFabricStore.transaction` runs work against a `structuredClone` of committed state, replaces committed state only when work resolves, and serialises transactions through a queue. Rows are filtered to `publishedAt === null` for claims; `recordPublishFailure` increments `attempts`, `recordShedDeferral` does not, and both no-op on already-published rows in the memory adapter.
- `parseFailure` rejects an unknown class, a message under four characters, malformed `graph_id`/`node_id`/`phase`/`tool`, and a message with fewer than three letters after normalisation. `foldLibrary` skips rows whose payload lacks the expected action, pattern, class, or normalised text, and counts a repeated pattern per graph-and-node once while still merging new remedies. `preflight` returns at most five hits and excludes patterns without a tool match, a phase count of at least two, or text overlap of at least 0.4.
- `scanSource` reports reads from dot access, index access, helper calls, destructuring from an env-like object, whole-literal names under `ENV_NAME_PREFIXES`, and template or literal prefixes; `envReadSources` excludes `.test.ts`, `.d.ts`, `node_modules`, `dist`, and `packages/mcp-server/src/flag-registry.ts`.

## Connections

- `packages/mcp-server/src/fabric-outbox.ts` depends on the `SQL` type from `bun` and on `redact` from `packages/mcp-server/src/redact.ts`, applying it to stored publish and shed errors.
- `packages/mcp-server/src/fabric.ts` imports its plane types from `packages/mcp-server/src/railway.ts`.
- `packages/mcp-server/src/failure-modes.ts` depends on `createHash` from `node:crypto`, `redact` from `packages/mcp-server/src/redact.ts`, and `contentWords`/`jaccard` from `packages/mcp-server/src/gate-precedent.ts`.
- `packages/mcp-server/src/flag-registry-scan.ts` depends on `readFileSync` from `node:fs`, `join` from `node:path`, and `Bun.Glob` at runtime.

## Review notes

- In `packages/mcp-server/src/fabric-outbox.ts`, check both claim paths when changing shedding: the peek-plus-`claimPendingByIds` path and the claim-and-filter fallback, especially `shedScanAfterId` persistence, held shed rows after the first admitted row, and the guards against stores that ignore `afterId`.
- Check that `attempts` changes only through `recordPublishFailure`, that shed recording stays bounded by batch and deadline, and that errors passed to either recorder are redacted at the call site.
- In `packages/mcp-server/src/failure-modes.ts`, check `normaliseMessage` replacement order and truncation, since `patternKeyOf` hashes its output, and check `foldLibrary` deduplication against rows with a null `graph_id`, which are never deduplicated.
- In `packages/mcp-server/src/flag-registry-scan.ts`, check new detection patterns against `stripComments`, whose comment blanking is heuristic and line-based, and check additions to `ENV_NAME_PREFIXES`, since literal detection depends entirely on that list.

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

- `packages/mcp-server/src/fabric-outbox.ts`
- `packages/mcp-server/src/fabric.ts`
- `packages/mcp-server/src/failure-modes.ts`
- `packages/mcp-server/src/flag-registry-scan.ts`
