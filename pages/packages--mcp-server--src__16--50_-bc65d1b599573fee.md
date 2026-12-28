<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/50)","sourcesHash":"f00115bcf09795fc4a3993c84cb3e36a99df3a08b2466961e077dd06c7fb1a57","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a transactional outbox with Postgres and in-memory stores, shared unified-fabric status types, a failure-pattern library with pre-flight scoring, and a scanner that finds environment-variable reads in TypeScript source.

## Interface

- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricOutbox`, `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, `DEFAULT_DRAIN_BATCH`, and types `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `FabricStore`, `PendingLag`, `StoredMessage`, `Publish`, `FabricOutboxOptions`, `DrainOptions`, `DrainReport`, `OutboxRecord`. `FabricOutbox.transaction` and `enqueue(tx, …)` are for producers; `drainOnce(options)` is the relay entry point, taking an injected `publish`. `lag`, `pendingBySubject`, `deadLetterCount`, and `existing` delegate to the store. `postgresFabricTx` wraps a Bun SQL transaction as a `FabricTx`.
- `packages/mcp-server/src/fabric.ts` exports only types plus `REINDEX_COVERAGE_THRESHOLD`: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `OptimizationPlane`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, and re-exports `DocsBackend`, `PlanningGraphHint`, `PlanningGraphRelation` from `railway.ts`. No functions are defined in the portion shown.
- `packages/mcp-server/src/failure-modes.ts` exports `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, `preflight`, constants `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, and types `FailureClass`, `FailureFields`, `FailureParse`, `FailureRow`, `Pattern`, `Descriptor`, `Hit`, `Preflight`.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `stripComments`, `scanSource`, `scanFiles`, `envReadSources`, and types `EnvReadForm`, `EnvRead`.

## Contracts

- In `packages/mcp-server/src/fabric-outbox.ts`, `enqueue` throws `TypeError` on empty `dedupeKey`/`subject` or a payload for which `JSON.stringify` returns `undefined`; it returns the store's boolean from `insertOutbox`, which is `false` when the dedupe key already exists (Postgres uses `on conflict (dedupe_key) do nothing`; memory checks `idByKey`). `drainOnce` throws `RangeError` unless `batch` is a positive integer. A throwing or deadline-exceeding `publish` is recorded per row and the loop continues; a throwing `markPublished` propagates out of `store.transaction`. `withDeadline` rejects after `ms` but does not cancel the underlying promise. `recordShedDeferral` writes `last_error` without incrementing `attempts`; `recordPublishFailure` increments it and is a no-op on already-published rows in `MemoryFabricStore` (Postgres guards with `published_at is null`). Both stores throw `TypeError` for a `FabricTx` from the other adapter. `MemoryFabricStore.transaction` clones committed state, serialises transactions via a promise queue, and replaces committed state only when the work resolves.
- `DrainReport.shed` is a required field; claim-time shed rows are counted in `shed`, not `failed`, and shed recording is capped at `batch` rows and stops at the deadline.
- In `packages/mcp-server/src/failure-modes.ts`, `parseFailure` returns `{ ok: false, problem }` for an unknown class, a message under 4 characters after trim, malformed `graph_id`/`node_id`/`phase`/`tool`, or a normalised message with under 3 letters; messages and remedies are redacted and truncated to `FAILURE_MESSAGE_MAX`. `foldLibrary` skips rows whose `action`, `pattern`, `class`, or `normalised` do not match, deduplicates repeats per `pattern|graph|node` when `graph_id` is present, caps `remedies` at three distinct entries, and sorts by count descending. `preflight` returns at most five hits and excludes any pattern unless it has a tool hit, a phase count of at least two, or word overlap of at least 0.4.
- In `packages/mcp-server/src/flag-registry-scan.ts`, `scanSource` reports reads with 1-based line numbers and skips matches missing their capture group. `envReadSources` excludes `*.test.ts`, `*.d.ts`, `packages/mcp-server/src/flag-registry.ts`, and any path under `node_modules` or `dist`, and sorts results.

## Connections

- `packages/mcp-server/src/fabric-outbox.ts` imports `SQL` type from `bun` and `redact` from `packages/mcp-server/src/redact.ts`; neither store imports a transport — publishing is entirely the injected `Publish`. `PostgresFabricStore` runs SQL against `fabric_outbox`, `fabric_consumed`, and `fabric_dlq`.
- `packages/mcp-server/src/fabric.ts` imports and re-exports types from `packages/mcp-server/src/railway.ts` only.
- `packages/mcp-server/src/failure-modes.ts` imports `createHash` from `node:crypto`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, `contentWords` and `jaccard` from `packages/mcp-server/src/gate-precedent.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/flag-registry-scan.ts` imports `readFileSync` from `node:fs` and `join` from `node:path`, and uses the global `Bun.Glob` in `envReadSources`.

## Review notes

- In `packages/mcp-server/src/fabric-outbox.ts`, check both stores together: `MemoryFabricStore.claimPending`, `peekPending`, and `claimPendingByIds` return identical pages with no locking distinction, while `PostgresFabricStore` differs by `for update skip locked`. Any change to the shed-scan cursor (`shedScanAfterId`), the held-shed logic, or deadline handling must be verified in both the peek path and the claim-and-filter fallback.
- Verify that error text passed to `recordPublishFailure` and `recordShedDeferral` is redacted at every new call site, and that new failure paths increment the correct counter (`failed` versus `shed`).
- In `packages/mcp-server/src/failure-modes.ts`, check that changes to `normaliseMessage` replacement order or `patternKeyOf` do not split existing patterns, and that `preflight` threshold or weighting changes preserve the exclusion of merely frequent patterns.
- In `packages/mcp-server/src/flag-registry-scan.ts`, `stripComments` is heuristic — it treats `//` and `/*` inside strings as comments under stated conditions — so regex or comment-handling changes need fixture cases covering strings containing comment markers, plus each read form: dot access, index access, helper calls, destructuring, literals, and template prefixes.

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
