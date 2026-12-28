<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/49)","sourcesHash":"14ad905a8c8d6594ab0cce8cdc4221918bad05ff879eb153ec6c85fe475fae45","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a transactional outbox relay, fabric status types, a failure-pattern library, and an environment-variable scanner used to enforce the flag registry.

## Interface

- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricOutbox` (`enqueue`, `drainOnce`, `transaction`, `lag`, `pendingBySubject`, `existing`), `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, `DEFAULT_DRAIN_BATCH`, and types `FabricTx`, `FabricStore`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `PendingLag`, `StoredMessage`, `Publish`, `FabricOutboxOptions`, `DrainOptions`, `DrainReport`, `OutboxRecord`. Within the shown code, `drainOnce` calls the store's `claimPending`/`peekPending`/`claimPendingByIds`, `markPublished`, and `recordPublishFailure`/`recordShedDeferral`; `enqueue` calls `insertOutbox`.
- `packages/mcp-server/src/fabric.ts` exports interfaces `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, type `OptimizationPlane`, constant `REINDEX_COVERAGE_THRESHOLD`, and re-exports `DocsBackend`, `PlanningGraphHint`, `PlanningGraphRelation`. No function implementations appear in the given portion.
- `packages/mcp-server/src/failure-modes.ts` exports `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, `preflight`, constants `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, and related types.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `scanSource`, `scanFiles`, `envReadSources`, `stripComments`, `ENV_NAME_PREFIXES`, `EnvRead`, and `EnvReadForm`. `scanFiles` calls `scanSource`; `envReadSources` enumerates files for scanning.

## Contracts

- `FabricOutbox.enqueue` in `packages/mcp-server/src/fabric-outbox.ts` throws `TypeError` for empty `dedupeKey`/`subject` or non-JSON-serializable `payload`, and returns the store's insert result. `drainOnce` throws `RangeError` unless `batch` is a positive integer, defaults it to `100`, runs inside `store.transaction`, records publish failures with `redact` applied, counts `shed` separately from `failed`, leaves unattempted rows pending as `deferred`, and propagates `markPublished` errors out of the transaction. Stores reject mismatched transaction handles with `TypeError` via `memoryTx`/`pgSql`.
- `MemoryFabricStore.transaction` clones committed state, replaces it only when the callback resolves, and serializes transactions through a promise queue. `PostgresFabricStore` uses `insert ... on conflict do nothing` for outbox, consumed, and dead-letter writes.
- `parseFailure` in `packages/mcp-server/src/failure-modes.ts` returns `{ok:false, problem}` for an unknown class, a message under 4 characters, malformed optional fields, or a message with under 3 letters after normalisation stripping; otherwise it returns redacted, truncated fields and a `patternKeyOf` hash. `foldLibrary` skips rows whose payload lacks `FAILURE_ACTION`, a string `pattern`/`normalised`, or a known class, and dedupes repeats by pattern, graph, and node. `preflight` returns at most five hits and requires a tool match, a phase count of at least 2, or text overlap of at least `0.4` for relevance.
- `scanSource` in `packages/mcp-server/src/flag-registry-scan.ts` reports reads from dot/index access, `env(...)`-style calls, destructuring, prefixed literals, and template prefixes, after `stripComments` blanks comments line-by-line. `envReadSources` excludes `.test.ts`, `.d.ts`, `node_modules`, `dist`, and `packages/mcp-server/src/flag-registry.ts`.

## Connections

- `packages/mcp-server/src/fabric-outbox.ts` imports type `SQL` from `bun` and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/fabric.ts` imports and re-exports types from `packages/mcp-server/src/railway.ts`.
- `packages/mcp-server/src/failure-modes.ts` imports `createHash` from `node:crypto`, `contentWords` and `jaccard` from `packages/mcp-server/src/gate-precedent.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/flag-registry-scan.ts` imports `readFileSync` from `node:fs`, `join` from `node:path`, and uses the global `Bun.Glob` in `envReadSources`.

## Review notes

- In `packages/mcp-server/src/fabric-outbox.ts`, check changes to the shed-scan cursor (`shedScanAfterId`), deadline checks, `claimPendingByIds` re-claiming before shed recording, and the distinction between `recordPublishFailure` (increments attempts) and `recordShedDeferral` (does not). Verify `DrainReport.shed` remains always set.
- In `packages/mcp-server/src/failure-modes.ts`, check `normaliseMessage` placeholder ordering, the relevance gate in `preflight`, and `foldLibrary` remedy merging on deduped rows.
- In `packages/mcp-server/src/flag-registry-scan.ts`, check any new read form against `ENV_NAME_PREFIXES`, the destructuring pattern, and `stripComments` quote handling, since scanning is regex-based over comment-stripped text.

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
