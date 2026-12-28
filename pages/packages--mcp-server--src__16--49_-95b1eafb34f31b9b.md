<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/49)","sourcesHash":"ff5cd80d056122c472e89dd345e3806e79234710d7d6bf3167d7b73dfb7716f8","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a transactional outbox relay, fabric status types, a failure-pattern library, and a scanner that finds environment-variable reads.

## Interface

- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricOutbox` (`transaction`, `enqueue`, `drainOnce`, `lag`, `pendingBySubject`, `existing`), `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, `DEFAULT_DRAIN_BATCH`, and the types `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `FabricStore`, `PendingLag`, `StoredMessage`, `Publish`, `OutboxRecord`, `FabricOutboxOptions`, `DrainOptions`, and `DrainReport`. Producers call `enqueue` inside `transaction`; relays call `drainOnce` with an injected `publish`.
- `packages/mcp-server/src/fabric.ts`, in the portion shown, exports only types and `REINDEX_COVERAGE_THRESHOLD = 0.8`: `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricResourceSummary`, `FabricStatus`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, and re-exported railway types. No function bodies are shown.
- `packages/mcp-server/src/failure-modes.ts` exports `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, and `preflight`, plus their types.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `stripComments`, `scanSource`, `scanFiles`, and `envReadSources`, plus `EnvRead` and `EnvReadForm`.

## Contracts

- `enqueue` throws `TypeError` for an empty `dedupeKey` or `subject`, or when `JSON.stringify(payload)` returns `undefined`; it returns the store's boolean from `insertOutbox`, which inserts only when the dedupe key is absent in both adapters. `drainOnce` throws `RangeError` unless `batch` is a positive integer, defaulting to `DEFAULT_DRAIN_BATCH`.
- `drainOnce` runs inside `store.transaction`. Each claimed row is published with the remaining deadline via the internal `withDeadline`; a throw or timeout is caught, redacted, recorded via `recordPublishFailure` (or `recordShedDeferral` for errors carrying `code === "shed-derived"`), and counted in `failed` or `shed`. Rows past the deadline are counted `deferred` and left unpublished. `markPublished` is awaited uncaught, so its throw propagates out of `drainOnce`.
- Claim-time shedding (`admitSubject`) never calls `publish` for rejected rows. With `peekPending` and `claimPendingByIds` present it pages without locking rejected rows and claims only admitted ids; otherwise it pages via `claimPending`. `DrainReport.shed` counts rejected rows whether or not `onShed` recording wrote to them; recording stops at `batch` entries or the deadline. `FabricOutbox` keeps a persistent `shedScanAfterId` cursor across drains, cleared when a scan reaches the end or finishes in time, and reset to `firstAdmittedId - 1` when a deadline interrupts after admissions.
- Both stores' transaction handles are adapter-specific: `memoryTx` and `pgSql` throw `TypeError` on a foreign `FabricTx`. `MemoryFabricStore.transaction` stages a `structuredClone` of committed state and commits only if `work` resolves, serialising transactions through a promise queue. `PostgresFabricStore` uses `FOR UPDATE SKIP LOCKED` for claims, `ON CONFLICT DO NOTHING` for inserts, consumption claims, and dead letters, and `published_at is null` guards on failure recording.
- `parseFailure` returns `{ ok: false, problem }` for an unknown class, a message under 4 characters, malformed `graph_id`/`node_id`/`phase`/`tool`, or a message with fewer than 3 letters after normalisation strips placeholders and non-letters. It redacts and truncates `message` and `remedy` to `FAILURE_MESSAGE_MAX`. `foldLibrary` skips rows whose payload lacks `FAILURE_ACTION`, a string `pattern`/`normalised`, or a valid class, and counts a repeated `(pattern, graph_id, node_id)` once while still merging its remedy. `preflight` returns at most 5 hits and excludes any pattern without a tool match, a phase count of at least 2, or text overlap of at least 0.4.
- `scanSource` operates on text after `stripComments` blanks comments; it reports accesses, helper calls, destructuring, known-prefix literals, and runtime-completed prefixes. `scanFiles` reads each listed file with `readFileSync`. `envReadSources` enumerates `packages/**/*.ts` and `scripts/**/*.ts`, excluding `.test.ts`, `.d.ts`, `node_modules`, `dist`, and `packages/mcp-server/src/flag-registry.ts`.

## Connections

- `packages/mcp-server/src/fabric-outbox.ts` imports `redact` from `packages/mcp-server/src/redact.ts` and the `SQL` type from `bun`; `publish` and the `FabricStore` are injected, and the clock defaults to `Date.now`.
- `packages/mcp-server/src/fabric.ts` imports types only from `packages/mcp-server/src/railway.ts`.
- `packages/mcp-server/src/failure-modes.ts` imports `createHash` from `node:crypto`, `envFlag`, `contentWords`/`jaccard` from `packages/mcp-server/src/gate-precedent.ts`, and `redact`.
- `packages/mcp-server/src/flag-registry-scan.ts` imports `readFileSync` from `node:fs`, `join` from `node:path`, and uses the global `Bun.Glob` in `envReadSources`.

## Review notes

- Outbox changes: verify dedupe idempotence, that `recordShedDeferral` never increments `attempts` while `recordPublishFailure` does, that shed rows are never published, and that the `shedScanAfterId` reset and `firstAdmittedId - 1` paths preserve oldest-first ordering after a deadline interruption.
- Check that errors passed to the store are redacted before recording, and that a `markPublished` failure still aborts the whole drain transaction in both adapters.
- Failure-mode changes: check `normaliseMessage` placeholder ordering (URLs, UUIDs, hex ids, paths, then numbers) against `patternKeyOf` stability, and the `preflight` relevance gate so frequency alone cannot surface a pattern.
- Scanner changes: check new read forms against the regex set and `ENV_NAME_PREFIXES`, and confirm `stripComments` still preserves 1-based line numbers; note its quote-balance check is heuristic from the code, so string-embedded comment markers are a live edge case.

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
