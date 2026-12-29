<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/51)","sourcesHash":"f98807d2fc43d98f4d13d8522d22663ca0a639cb0834437582ca77a90cac1efb","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (17/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the MCP server's dataplane outbox relay, fabric status types, failure-mode library, and environment-variable read scanner.

## Interface

- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricOutbox`, `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, `DEFAULT_DRAIN_BATCH`, and the types `FabricTx`, `FabricStore`, `OutboxMessage`, `StoredMessage`, `PendingRow`, `DeadLetter`, `DeadLetterCursor`, `PendingLag`, `Publish`, `FabricOutboxOptions`, `DrainOptions`, `DrainReport`, and `OutboxRecord`. `FabricOutbox.enqueue(tx, message)` and `FabricOutbox.drainOnce(options)` are called by producers and the relay respectively; `drainOnce` invokes the injected `Publish` function and the `FabricStore` methods. `MemoryFabricStore.outboxRows()` and `deadLetters()` expose committed state.
- `packages/mcp-server/src/fabric.ts`, in the portion shown, exports only types and one constant: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `OptimizationPlane`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, `REINDEX_COVERAGE_THRESHOLD`, plus re-exported `DocsBackend`, `PlanningGraphHint`, and `PlanningGraphRelation`. No functions appear in the portion shown.
- `packages/mcp-server/src/failure-modes.ts` exports `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, `preflight`, and the types `FailureClass`, `FailureFields`, `FailureParse`, `FailureRow`, `Pattern`, `Descriptor`, `Hit`, and `Preflight`.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `stripComments`, `scanSource`, `scanFiles`, `envReadSources`, and the types `EnvReadForm` and `EnvRead`. `scanFiles` calls `scanSource` per file; `envReadSources` enumerates files for scanning.

## Contracts

- `enqueue` in `packages/mcp-server/src/fabric-outbox.ts` throws `TypeError` when `dedupeKey` or `subject` is empty or when `JSON.stringify(payload)` returns `undefined`; it returns the boolean from `insertOutbox`. Both store adapters return `false` from `insertOutbox` when the `dedupeKey` already exists.
- `drainOnce` throws `RangeError` when `batch` is not a positive integer. A publish that throws or exceeds the remaining deadline is passed through `redact` and recorded via `recordPublishFailure` (incrementing `attempts`), or via `recordShedDeferral` when the error carries code `"shed-derived"` and the store implements that method; the row stays unpublished. Rows unattempted at the deadline increment `DrainReport.deferred`. A `markPublished` throw propagates out of the enclosing `store.transaction` call.
- Claim-time shedding: when `admitSubject` rejects a row, the row is not published in that drain; it counts in `DrainReport.shed`, and its error (if `onShed` returns one) is recorded for at most `batch` rows and only before the deadline. Shed recording via `recordShedDeferral` does not increment `attempts` in either adapter.
- Adapter transaction handles are checked: `memoryTx` and `pgSql` throw `TypeError` when given a `FabricTx` not created by their own adapter. `MemoryFabricStore.transaction` clones committed state, replaces it only when the work resolves, and serialises transactions through a promise queue. `pendingLag`, `existingKeys`, and `deadLetterCount` propagate store rejections; `PostgresFabricStore.deadLetterCount` and `pendingLag` throw when the query returns no row.
- `parseFailure` in `packages/mcp-server/src/failure-modes.ts` returns `{ ok: false, problem }` for an unknown `class`, a `message` under 4 characters, a malformed identifier field, or a message with fewer than 3 letters after normalisation strips placeholders and non-letters. On success it truncates the redacted message and remedy to `FAILURE_MESSAGE_MAX` and computes `pattern` as the first 16 hex characters of the SHA-256 of `class|normalised`.
- `foldLibrary` skips rows whose payload lacks `action === FAILURE_ACTION`, a string `pattern`, a valid `class`, or a string `normalised`; a repeat of the same pattern, graph, and node does not increment `count` but can prepend a new remedy. `preflight` returns at most five hits and excludes any pattern with no tool match, fewer than two hits in the descriptor phase, and text overlap below 0.4.
- `scanSource` in `packages/mcp-server/src/flag-registry-scan.ts` reports reads matching its access, helper-call, destructuring, literal, and template patterns against comment-stripped text; string literals count only under the prefixes in `ENV_NAME_PREFIXES`. `envReadSources` excludes `.test.ts`, `.d.ts`, `node_modules`, `dist`, and `packages/mcp-server/src/flag-registry.ts`.

## Connections

- `packages/mcp-server/src/fabric-outbox.ts` imports the `SQL` type from `bun` and `redact` from `packages/mcp-server/src/redact.ts`. `PostgresFabricStore` issues SQL against the tables `fabric_outbox`, `fabric_consumed`, and `fabric_dlq` through the injected `SQL` handle.
- `packages/mcp-server/src/fabric.ts` imports types from `packages/mcp-server/src/railway.ts`.
- `packages/mcp-server/src/failure-modes.ts` imports `createHash` from `node:crypto`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, `contentWords` and `jaccard` from `packages/mcp-server/src/gate-precedent.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/flag-registry-scan.ts` imports `readFileSync` from `node:fs` and `join` from `node:path`, and uses the global `Bun.Glob` in `envReadSources`.

## Review notes

- In `packages/mcp-server/src/fabric-outbox.ts`, check any change to the shed-scan cursor (`shedScanAfterId`), the peek/claim paging loops, and the deadline checks, since these jointly determine which rows are claimed, shed, deferred, or rescanned; verify the stuck-page guard still terminates when a store ignores `afterId`.
- Check that errors written to a row still pass through `redact` and that shed paths use `recordShedDeferral` rather than `recordPublishFailure` where the distinction matters.
- In `packages/mcp-server/src/failure-modes.ts`, check `normaliseMessage` replacement order and `patternKeyOf` input, since changes alter pattern grouping across the whole library; check `preflight` relevance thresholds against popularity-only matches.
- In `packages/mcp-server/src/flag-registry-scan.ts`, check new read forms against the regex set and `ENV_NAME_PREFIXES`, and check `stripComments` changes against line-number preservation, since `EnvRead.line` is derived from the stripped text.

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
