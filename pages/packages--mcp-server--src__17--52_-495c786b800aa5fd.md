<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/52)","sourcesHash":"f98807d2fc43d98f4d13d8522d22663ca0a639cb0834437582ca77a90cac1efb","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (17/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the transactional message outbox and dead-letter store, cross-plane fabric status types, a failure-pattern library, and an environment-variable read scanner.

## Interface

In `packages/mcp-server/src/fabric-outbox.ts`: `FabricOutbox` wraps a `FabricStore` and exposes `transaction`, `enqueue(tx, message)`, `drainOnce(options)`, `lag`, `pendingBySubject`, `deadLetterCount`, and `existing`; `DEFAULT_DRAIN_BATCH` is `100`. `FabricStore` defines transactional operations for inserting, claiming, peeking, publishing, failing, and consuming outbox rows, plus dead-letter and backlog queries. `MemoryFabricStore` and `PostgresFabricStore` implement that interface; `postgresFabricTx(tx)` adapts a Bun SQL transaction to `FabricTx`. Exported types include `OutboxMessage`, `PendingRow`, `DeadLetter`, `DeadLetterCursor`, `PendingLag`, `StoredMessage`, `Publish`, `DrainOptions`, `DrainReport`, and `OutboxRecord`.

In `packages/mcp-server/src/fabric.ts`, the shown portion exports only types and `REINDEX_COVERAGE_THRESHOLD = 0.8`: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `OptimizationPlane`, `Optimization`, `ComplianceCheck`, and `ComplianceReport`, with `DocsBackend`, `PlanningGraphHint`, and `PlanningGraphRelation` re-exported.

In `packages/mcp-server/src/failure-modes.ts`: `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, and `preflight`, plus constants `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, and `FAILURE_CLASSES`; `foldLibrary` and `preflight` consume and produce `Pattern`, `Hit`, and `Preflight` values.

In `packages/mcp-server/src/flag-registry-scan.ts`: `scanSource(file, source)` and `scanFiles(files, root)` return `EnvRead[]`; `envReadSources(root)` lists candidate files; `stripComments` and `ENV_NAME_PREFIXES` are also exported.

## Contracts

`FabricOutbox.enqueue` throws `TypeError` for empty `dedupeKey` or `subject` and for a payload where `JSON.stringify` returns `undefined`; it returns the store's insert result. `drainOnce` throws `RangeError` unless `batch` is a positive integer. A publish is raced against the remaining deadline; timeout or a thrown error is recorded with `redact` applied, normal failures increment `attempts` through `recordPublishFailure`, and errors carrying `code === "shed-derived"` or claim-time sheds use `recordShedDeferral` when present and increment `shed` rather than `failed`. Rows not reached before the deadline increment `deferred`. `markPublished` is awaited inside the same store transaction, so its throw propagates out of `drainOnce`. `shedScanAfterId` persists across drains only when a shed scan ends by deadline rather than by reaching the backlog end or filling the batch in time.

Both stores reject a foreign transaction object with `TypeError`. `MemoryFabricStore.transaction` runs calls serially on a queue, stages a `structuredClone` of committed state, and replaces committed state only if the work resolves; its `recordPublishFailure` and `recordShedDeferral` no-op on already-published rows. `PostgresFabricStore` uses `insert ... on conflict do nothing` for outbox and consumed rows, `for update skip locked` for claims, and an upsert on `(consumer, dedupe_key)` for dead letters. `writeDeadLetter` in the memory store preserves the original letter's other fields while replacing `attempts`, `error`, and `failedAt`.

`parseFailure` returns `{ ok: false, problem }` rather than throwing for an unknown class, a message under 4 characters, malformed optional identifiers, or a normalised message with fewer than 3 remaining letters; on success `message` and `remedy` are redacted and truncated to `240`. `foldLibrary` skips rows whose payload lacks `failure.record`, a string `pattern`, a valid class, or a string `normalised`, and counts a repeated `(pattern, graph, node)` once when `graph_id` is present. `preflight` returns at most 5 hits and considers a pattern only on a tool hit, a phase count of at least 2, or word overlap of at least `0.4`.

`scanSource` reports reads from dot/index access on identifiers ending in `env`/`Env`, `env(...)`-style calls, destructuring, known-prefix literals, and runtime-completed prefixes. `envReadSources` excludes `*.test.ts`, `*.d.ts`, the flag-registry declaration file, `node_modules`, and `dist`, and returns sorted paths.

## Connections

`packages/mcp-server/src/fabric-outbox.ts` depends on Bun's `SQL` type and on `redact` from `packages/mcp-server/src/redact.ts`; it takes `publish` as an injected `Publish` callback and all timestamps from an injectable `clock` defaulting to `Date.now`. `packages/mcp-server/src/fabric.ts` imports types only from `packages/mcp-server/src/railway.ts` in the shown portion. `packages/mcp-server/src/failure-modes.ts` depends on `node:crypto`, `envFlag`, `contentWords`/`jaccard`, and `redact`. `packages/mcp-server/src/flag-registry-scan.ts` depends on `node:fs`, `node:path`, and `Bun.Glob`.

## Review notes

Check parity between `MemoryFabricStore` and `PostgresFabricStore` for every `FabricStore` method, especially optional `peekPending`, `claimPendingByIds`, `recordShedDeferral`, and `pendingSubjectCounts`. In `drainOnce`, check cursor advancement, held shed rows, the `batch` recording bound, deadline checks, and that `DrainReport.shed` counts count-only sheds. Check that new failure classes or identifier shapes update `FAILURE_CLASSES`, the regexes, and `patternKeyOf` inputs together. In the scanner, check any new env-access form against `stripComments`, the access/call/destructure patterns, and `ENV_NAME_PREFIXES`, and confirm `envReadSources` exclusions still match the intended file set.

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
