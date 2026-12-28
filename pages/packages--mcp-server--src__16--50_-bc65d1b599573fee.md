<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/50)","sourcesHash":"ff5cd80d056122c472e89dd345e3806e79234710d7d6bf3167d7b73dfb7716f8","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a transactional message outbox, shared fabric status types, a failure-pattern library, and a source scanner for environment-variable reads.

## Interface

- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricOutbox`, `FabricStore`, `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `StoredMessage`, `PendingLag`, `Publish`, `FabricOutboxOptions`, `DrainOptions`, `DrainReport`, `DEFAULT_DRAIN_BATCH`, `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, and `OutboxRecord`. `FabricOutbox.transaction`, `enqueue`, and `drainOnce` call the injected `FabricStore`; `lag`, `pendingBySubject`, and `existing` delegate to it.
- `packages/mcp-server/src/fabric.ts` exports only types and `REINDEX_COVERAGE_THRESHOLD` in the given source: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `OptimizationPlane`, `Optimization`, `ComplianceCheck`, and `ComplianceReport`, plus re-exported types from `railway.ts`.
- `packages/mcp-server/src/failure-modes.ts` exports `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, `FailureClass`, `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, `preflight`, and their related types.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `EnvRead`, `EnvReadForm`, `stripComments`, `scanSource`, `scanFiles`, and `envReadSources`.

## Contracts

- `FabricOutbox.enqueue` throws `TypeError` for an empty `dedupeKey` or `subject`, or when `JSON.stringify(payload)` returns `undefined`; it returns the store result from `insertOutbox`. Both stores return `false` for an already-present dedupe key: [redacted] checks `idByKey`, and `PostgresFabricStore` uses `on conflict (dedupe_key) do nothing`.
- `drainOnce` throws `RangeError` unless `batch` is a positive integer. It runs inside `store.transaction`; a throw from `markPublished` therefore propagates out of the transaction callback. Publish errors are caught per row, passed through `redact`, recorded, and counted as `failed`, or as `shed` when the error carries `code === "shed-derived"`. Rows not reached before the deadline are counted as `deferred` and not attempted.
- `withDeadline` rejects after the remaining milliseconds, but the underlying publish promise is not cancelled; its later settlement is ignored by the returned promise.
- Claim-time shedding uses `peekPending` plus `claimPendingByIds` when both exist, otherwise repeated `claimPending` paging. Shed rows are counted in `shed`; recording their errors is bounded by `batch` and the deadline, re-claims peeked rows before recording, and uses `recordShedDeferral` without incrementing `attempts` when that method exists, otherwise `recordPublishFailure`.
- `MemoryFabricStore.transaction` clones committed state, replaces it only after `work` resolves, and serialises transactions through a promise queue. Its `recordPublishFailure` and `recordShedDeferral` no-op on published rows; `claimConsumed` and `writeDeadLetter` return or store only the first entry per consumer and dedupe key.
- `parseFailure` returns `{ ok: false, problem }` rather than throwing for an unknown class, a message under four characters, malformed optional names, or a normalised message with fewer than three letters. `foldLibrary` skips rows without `failure.record`, a string pattern, a known class, or a string normalised message, and deduplicates repeats by pattern, graph, and node when the graph is non-null.
- `preflight` excludes a pattern unless it has a tool match, at least two hits in the phase, or word overlap of at least `0.4`; it returns at most five hits.
- `scanSource` reports reads matched by its access, destructuring, literal-prefix, and template-prefix regular expressions after `stripComments` processes the text. `envReadSources` excludes `.test.ts`, `.d.ts`, the registry declaration file, `node_modules`, and `dist`.

## Connections

- `packages/mcp-server/src/fabric-outbox.ts` imports `SQL` as a type from `bun` and `redact` from `packages/mcp-server/src/redact.ts`. `PostgresFabricStore` queries `fabric_outbox`, `fabric_consumed`, and `fabric_dlq`.
- `packages/mcp-server/src/fabric.ts` imports and re-exports types from `packages/mcp-server/src/railway.ts`.
- `packages/mcp-server/src/failure-modes.ts` depends on `node:crypto`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, `contentWords` and `jaccard` from `packages/mcp-server/src/gate-precedent.ts`, and `redact`.
- `packages/mcp-server/src/flag-registry-scan.ts` depends on `node:fs`, `node:path`, and the global `Bun.Glob`.

## Review notes

- Check parity between `MemoryFabricStore` and `PostgresFabricStore` for ordering, `afterId` handling, unpublished filtering, attempts, and idempotency, since `drainOnce` branches on optional store methods.
- Check any change to the shed-scan cursor, deadline checks, or held-shed logic against interrupted scans, mid-page batch fills, and stores that ignore `afterId`.
- Check changes to `normaliseMessage` or `patternKeyOf`, because they change pattern identity and therefore `foldLibrary` grouping; check scoring changes against the relevance gate and the top-five cut.
- Check additions to `ENV_NAME_PREFIXES` or the scan regexes against all read forms in `scanSource`, and check `stripComments` changes for line-number drift.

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
