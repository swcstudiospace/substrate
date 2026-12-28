<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/50)","sourcesHash":"f00115bcf09795fc4a3993c84cb3e36a99df3a08b2466961e077dd06c7fb1a57","sourceSha":"c6a8aae11067da5ee4ccfb04cf86a2db4a95c303","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a transactional outbox with Postgres and in-memory stores, shared fabric status types, a failure-pattern library, and a scanner that inventories environment-variable reads.

## Interface

- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricOutbox`, `FabricStore`, `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `StoredMessage`, `PendingLag`, `Publish`, `FabricOutboxOptions`, `DrainOptions`, `DrainReport`, `DEFAULT_DRAIN_BATCH`, `MemoryFabricStore`, `PostgresFabricStore`, `OutboxRecord`, and `postgresFabricTx`. `FabricOutbox.enqueue(tx, message)` delegates to `store.insertOutbox`; `drainOnce(options)` claims, publishes, and marks rows inside `store.transaction`; `lag`, `pendingBySubject`, `deadLetterCount`, `existing`, and `transaction` delegate to the store. `MemoryFabricStore` also exposes `outboxRows()` and `deadLetters()`; both stores implement the consumer-side `claimConsumed` and `writeDeadLetter` port methods.
- `packages/mcp-server/src/fabric.ts`, in the portion shown, exports only types and one constant: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `OptimizationPlane`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, `REINDEX_COVERAGE_THRESHOLD` (`0.8`), and re-exports `DocsBackend`, `PlanningGraphHint`, `PlanningGraphRelation` from `railway.ts`. No function implementations are shown.
- `packages/mcp-server/src/failure-modes.ts` exports `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, and `preflight`, plus their types.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `EnvReadForm`, `EnvRead`, `stripComments`, `scanSource`, `scanFiles`, and `envReadSources`.

## Contracts

- `enqueue` throws `TypeError` for empty `dedupeKey`/`subject` or a payload for which `JSON.stringify` returns `undefined`; duplicate keys resolve `false` via `insertOutbox` (`ON CONFLICT DO NOTHING` in Postgres, `idByKey` check in memory). `drainOnce` throws `RangeError` unless `batch` is a positive integer, defaults it to `100`, and runs publishes under a per-row remaining-deadline race in `withDeadline`; unattempted rows increment `deferred`, publish errors increment `failed` (or `shed` for errors coded `shed-derived`), and `markPublished` errors propagate out of the transaction callback. Shed rows counted in `report.shed` are recorded at most `batch` times per drain, and via `recordShedDeferral` when available so `attempts` is not incremented; otherwise `recordPublishFailure` increments it. A persistent `shedScanAfterId` cursor is kept only when a deadline interrupts a shed scan, and is reset to before the scan's first admitted row.
- Adapters reject foreign transactions: `memoryTx` and `pgSql` throw `TypeError` when the `FabricTx` is not their own class. `MemoryFabricStore.transaction` serialises work on a queue, stages a `structuredClone` of committed state, and replaces it only when the work resolves. `PostgresFabricStore` uses `sql.begin`, `FOR UPDATE SKIP LOCKED` in `claimPending`/`claimPendingByIds`, and no locking clause in `peekPending`.
- `parseFailure` returns `{ ok: false, problem }` for an unknown class, a message under 4 characters, malformed `graph_id`/`node_id`/`phase`/`tool`, or a normalised message with under 3 letters; otherwise it redacts and truncates message and remedy to `240` chars and derives `pattern` from `patternKeyOf` (SHA-256 of `class|normalised`, 16 hex chars). `foldLibrary` skips rows without `FAILURE_ACTION`, a string pattern, a known class, or a string `normalised`, and counts a repeated `(pattern, graph, node)` once. `preflight` returns at most 5 hits and excludes patterns lacking a tool hit, a phase count of at least 2, or text overlap of at least `0.4`.
- `scanSource` reports reads in three forms (`access`, `literal`, `template`) with 1-based line numbers after `stripComments` blanks comments; literal and template detection is limited to the `ENV_NAME_PREFIXES` list.

## Connections

- `packages/mcp-server/src/fabric-outbox.ts` depends on `redact` from `redact.ts` (applied to recorded publish and shed errors) and on the `SQL` type from `bun`; timestamps come from the injected `clock`, defaulting to `Date.now`.
- `packages/mcp-server/src/fabric.ts` depends on types from `railway.ts`.
- `packages/mcp-server/src/failure-modes.ts` depends on `node:crypto`, `envFlag` from `env-flag.ts`, `contentWords`/`jaccard` from `gate-precedent.ts`, and `redact`.
- `packages/mcp-server/src/flag-registry-scan.ts` depends on `node:fs`, `node:path`, and `Bun.Glob`; `envReadSources` enumerates `packages/**/*.ts` and `scripts/**/*.ts`, excluding tests, declaration files, `node_modules`, `dist`, and `flag-registry.ts` itself.

## Review notes

- Outbox changes: check dedupe-key idempotence on retried `enqueue`, that `attempts` is bumped only on real publish attempts, deadline and cursor behaviour when a shed backlog exceeds one batch, and that a `publish` opening its own transaction does not reuse the drain's `FabricTx`.
- Store changes: keep Postgres SQL and `MemoryFabricStore` semantics aligned (oldest-first ordering, `afterId` handling, published rows excluded), and verify non-positive or non-integer batches and unserialisable payloads still throw.
- Failure-mode changes: confirm normalisation still collapses URL/id/path/number variation, that `foldLibrary` dedupe uses graph and node, and that `preflight` relevance gating is not weakened to frequency alone.
- Scanner changes: test each read form (dot, index, helper call, destructuring, literal, template) plus a planted unregistered read; new literal prefixes require an `ENV_NAME_PREFIXES` entry, and `stripComments` line numbers must stay aligned.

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
