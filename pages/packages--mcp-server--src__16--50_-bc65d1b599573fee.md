<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/50)","sourcesHash":"f98807d2fc43d98f4d13d8522d22663ca0a639cb0834437582ca77a90cac1efb","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the dataplane transactional outbox, fabric status types, failure-pattern library, and environment-read scanner for the MCP server.

## Interface

`packages/mcp-server/src/fabric-outbox.ts` exports `FabricOutbox` with `enqueue(tx, message)`, `drainOnce(options)`, `transaction(work)`, `lag()`, `pendingBySubject()`, `deadLetterCount()`, and `existing(keys)`; the `FabricStore` port with `transaction`, `insertOutbox`, `claimPending`, `markPublished`, `recordPublishFailure`, `claimConsumed`, `writeDeadLetter`, `listDeadLetters`, `deadLetter`, `existingKeys`, and `pendingLag`, plus optional `peekPending`, `claimPendingByIds`, `recordShedDeferral`, and `pendingSubjectCounts`; types `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `DeadLetterCursor`, `StoredMessage`, `Publish`, `FabricOutboxOptions`, `DrainOptions`, `DrainReport`, `PendingLag`, and `OutboxRecord`; constant `DEFAULT_DRAIN_BATCH` (100); adapters `MemoryFabricStore` (with test accessors `outboxRows()` and `deadLetters()`) and `PostgresFabricStore`; and `postgresFabricTx(tx)` to wrap a Bun SQL transaction as a `FabricTx`. No caller outside this file is shown.

`packages/mcp-server/src/fabric.ts` exports only types in the given portion: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `OptimizationPlane`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, re-exports `DocsBackend`, `PlanningGraphHint`, and `PlanningGraphRelation`, and the constant `REINDEX_COVERAGE_THRESHOLD` (0.8).

`packages/mcp-server/src/failure-modes.ts` exports constants `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW` (500), `FAILURE_MESSAGE_MAX` (240), and `FAILURE_CLASSES`; functions `failureModesFromEnv(raw)`, `normaliseMessage(text)`, `patternKeyOf(cls, normalised)`, `parseFailure(input)`, `foldLibrary(rows)`, and `preflight(descriptor, library)`; and types `FailureClass`, `FailureFields`, `FailureParse`, `FailureRow`, `Pattern`, `Descriptor`, `Hit`, and `Preflight`.

`packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `stripComments(source)`, `scanSource(file, source)`, `scanFiles(files, root?)`, and `envReadSources(root)`, with types `EnvReadForm` and `EnvRead`.

## Contracts

In `packages/mcp-server/src/fabric-outbox.ts`, `enqueue` throws `TypeError` for an empty `dedupeKey` or `subject` or a payload whose `JSON.stringify` result is `undefined`, and resolves `false` when the store reports the `dedupeKey` already present. `drainOnce` throws `RangeError` unless `batch` is a positive integer (defaulting to `DEFAULT_DRAIN_BATCH`); all its writes run inside one `store.transaction`, so a throw from `markPublished` propagates and rolls the batch back. A publish that throws or exceeds the remaining deadline budget is caught per row, its error passed through `redact` before `recordPublishFailure` or `recordShedDeferral`, and the drain continues; rows not reached before the deadline increment `deferred` and are not attempted. Shed rows counted via `admitSubject`/`onShed` are bounded to `batch` recordings per drain, stop recording at the deadline, and use `recordShedDeferral` without incrementing `failed` when available, falling back to `recordPublishFailure`. `withDeadline` rejects after the timeout but does not cancel the underlying publish promise. Both adapters reject a `FabricTx` of the wrong kind with `TypeError`. `MemoryFabricStore.transaction` clones committed state, replaces it only when `work` resolves, and serialises transactions through a queue. `PostgresFabricStore.claimPending` and `claimPendingByIds` select unpublished rows `FOR UPDATE SKIP LOCKED`, while `peekPending` omits the lock; `pendingLag` and `deadLetterCount` throw if the aggregate query returns no row.

In `packages/mcp-server/src/failure-modes.ts`, `parseFailure` returns `{ ok: false, problem }` when the class is not in `FAILURE_CLASSES`, the message trims to under 4 characters, an optional `graph_id`/`node_id`/`phase`/`tool` fails its name pattern, or the normalised message retains fewer than 3 letters after placeholders and non-letters are removed; on success it redacts and truncates `message` and `remedy` to `FAILURE_MESSAGE_MAX` and computes `pattern` as the first 16 hex characters of the SHA-256 of `class|normalised`. `foldLibrary` skips rows whose payload action is not `FAILURE_ACTION`, whose pattern/class/normalised fields are mistyped, and counts a repeated `(pattern, graph, node)` for a non-null graph only once while still merging its remedy; remedies are de-duplicated and capped at 3. `preflight` returns at most 5 hits, admitting a pattern only on a tool hit, a phase count of at least 2, or word overlap of at least 0.4.

In `packages/mcp-server/src/flag-registry-scan.ts`, `scanSource` reports reads from dot access, index access, helper calls, and destructuring on identifiers ending in `env`/`Env`, plus whole string literals and template prefixes under `ENV_NAME_PREFIXES`, each with a 1-based line computed after `stripComments` blanks comments. `envReadSources` collects `packages/**/*.ts` and `scripts/**/*.ts`, excluding `.test.ts`, `.d.ts`, `packages/mcp-server/src/flag-registry.ts`, and any `node_modules` or `dist` path segment, sorted.

## Connections

`packages/mcp-server/src/fabric-outbox.ts` depends on the `SQL` type from `bun` and on `redact` from `packages/mcp-server/src/redact.ts`; `PostgresFabricStore` reads and writes the `fabric_outbox`, `fabric_consumed`, and `fabric_dlq` tables, and `publish` is injected through `DrainOptions` rather than imported. `packages/mcp-server/src/fabric.ts` imports types from `packages/mcp-server/src/railway.ts`. `packages/mcp-server/src/failure-modes.ts` depends on `createHash` from `node:crypto`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, `contentWords` and `jaccard` from `packages/mcp-server/src/gate-precedent.ts`, and `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/flag-registry-scan.ts` depends on `readFileSync` from `node:fs`, `join` from `node:path`, and the global `Bun.Glob`.

## Review notes

When `packages/mcp-server/src/fabric-outbox.ts` changes, check that peer adapters keep parity (`MemoryFabricStore` versus `PostgresFabricStore` on dedupe, ordering, attempts, and cursor comparison), that shed-scan cursor persistence (`shedScanAfterId`) still resumes before the first admitted row on a deadline-interrupted scan, that errors are redacted before storage in every new path, and that `DrainReport.shed` stays required so missing counts fail type-checking. When `packages/mcp-server/src/failure-modes.ts` changes, check that any `normaliseMessage` or `patternKeyOf` change does not silently re-key existing patterns and that `preflight` relevance gating is not weakened to frequency alone. When `packages/mcp-server/src/flag-registry-scan.ts` changes, check new read forms against `stripComments` line preservation and confirm `ENV_NAME_PREFIXES` still matches the prefixes that access and helper-call reads actually use. For `packages/mcp-server/src/fabric.ts`, only the shown declarations were reviewed; nothing is stated here about code beyond them.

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
