<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/50)","sourcesHash":"9df6b4400c455443940f3afdad7efd5465fbc2e5e4fa8ccca5b584c555581106","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-flow.ts","packages/mcp-server/src/rag-machine.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts","packages/mcp-server/src/reanchor-run.ts"]} -->
# packages/mcp-server/src (40/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides R2 storage adapters, shared RAG flow and state, Railway hosting and cost controls, and dry-run and guarded re-anchor tooling for devnet resets.

## Interface

In `packages/mcp-server/src/r2.ts`: `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, `r2RetentionProbe`, `R2_FREE_CLASS_A`, `R2_FREE_CLASS_B`, and `R2_BUDGET_WARN` export settings, an `S3Like` client, usage counts, and a retention predicate. In `packages/mcp-server/src/rag-flow.ts`: `searchThroughRag`, `ingestThroughRag`, and `queryLightragThroughRag` wrap substrate calls. In `packages/mcp-server/src/rag-machine.ts`: `RagStateMachine`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `augmentRagQuery`, `ragGraphCounts`, and `hindsightRagFallback` own state, caching, and fallback. `packages/mcp-server/src/rag-retry.ts` exports `ragRetryDelay`. In `packages/mcp-server/src/railway.ts`: `RailwayResourceOrchestrator`, `RailwayClient`, `railwayFromEnv`, `resolveLightragHostingState`, `planningNodeCount`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, and `RailwayRequestError`. In `packages/mcp-server/src/reanchor-plan.ts`: `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ReanchorEventError`, and `ANCHOR_REANCHOR_ACTION`. `packages/mcp-server/src/reanchor-plan-run.ts` exports `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, and `openRealContext`; `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `openRealContext`, `reanchorLockPath`, and `fileLock`.

## Contracts

`loadR2Settings` returns `null` when `SUBSTRATE_R2_ENDPOINT` is unset or blank, otherwise throws `PlaneConfigError` for missing single keys or half-set per-plane pairs. `countedR2Client` counts writes as class A, reads as class B, ignores deletes in `R2Counters.count`, records bytes only after success, and rethrows failures as an error containing only a pattern-matched code or `unknown`. `R2Counters` resets counts at the UTC month boundary. `r2RetentionProbe` throws when the endpoint host does not match `R2_HOST`, the token is null, the response is not ok, or the payload fails `LockAnswerSchema`; it returns true only if both manifest and blob keys are held by some rule. `RagStateMachine.transition` logs and ignores illegal transitions; `admitQuery` yields `serve`, single-flight `probe`, or `refuse`, and `reportable` suppresses non-probe reports while `ERROR` or probing. `setCachedRagResult` drops results with `degraded === true` or a `fallback`, clones at store and read boundaries, and caps the cache at 200 entries with a 5-minute TTL. `queryLightragThroughRag` returns the cached reply when present, does not retry on `LIGHTRAG_CIRCUIT_OPEN` or `timedOut`, and does not cache partial answers. `writeRefusal` checks unconfigured, writes-disabled, operator-required, then approval-ref-missing, in that order; `boundsRefusal` is inclusive and rejects non-finite values. `RailwayClient.setServiceLimits` checks bounds before `writeRefusal`, makes one mutation after passing, maps transport failure or status >= 500 to `outcome: "unknown"`, and lets GraphQL or shape failures reject. `planReanchor` qualifies only `reset-suspected` verdicts with `signatureStatus === "not-found"`; other verdicts, invalid rows, duplicates, and missing evidence become `skipped` entries, and non-finite `nowMs` throws `TypeError`. `parseReanchorArgs` rejects unknown, duplicated, positional, and `=`-style flags. `runReanchorPlan` returns code 3 and no stdout plan when the ledger fails, returns more rows than window hours, the genesis read fails, or any signature lookup is unreachable.

## Connections

`packages/mcp-server/src/r2.ts` depends on `zod`, `Bun.S3Client`, `./blob-store-s3.ts`, `./ledger-period-archive.ts`, and `./planes/plane-kit.ts`. `packages/mcp-server/src/rag-flow.ts` depends on `./rag-machine.ts`, `./rag-retry.ts`, `./docs-search.ts`, `./planes/lightrag.ts`, `./planning/steering-tools.ts`, `./service.ts`, and `./types.ts`. `packages/mcp-server/src/railway.ts` depends only on `./config.ts` and `./types.ts` within the shown sources plus injected fetch functions. `packages/mcp-server/src/reanchor-plan.ts` depends on `@​substrate/ledger` and `./greptime.ts`; `packages/mcp-server/src/reanchor-plan-run.ts` adds `./anchor.ts`, `./config.ts`, `./reanchor-plan.ts`, and `./redact.ts`; `packages/mcp-server/src/reanchor-run.ts` adds `node:fs`, `node:path`, `./anchor-verify-deps.ts`, `./reanchor.ts`, `./service.ts`, and `./service/event-query.ts`.

## Review notes

Check that new R2 operations are classified as `a`, `b`, or `free` consistently with the counters and that error reduction still discards the original message. Check that any new `RagState` mutation goes through `transition`, `recordSuccess`, `recordFailure`, or `enterRefresh` so `openedAt`, `probing`, and hash updates stay consistent. Check that cache keys remain scoped by caller surface and that degraded or fallback replies still cannot be stored. Check that Railway GraphQL field changes are reflected in the `recordAt`, `stringAt`, `numberAt`, and connection parsing helpers and in the `truncated` page-size logic. Check that re-anchor changes preserve the strict argument grammar, the finalized-then-confirmed lookup order, the qualification predicate in `planReanchor`, and the lock stale and live-pid rules in `fileLock`.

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

- `packages/mcp-server/src/r2.ts`
- `packages/mcp-server/src/rag-flow.ts`
- `packages/mcp-server/src/rag-machine.ts`
- `packages/mcp-server/src/rag-retry.ts`
- `packages/mcp-server/src/railway.ts`
- `packages/mcp-server/src/reanchor-plan-run.ts`
- `packages/mcp-server/src/reanchor-plan.ts`
- `packages/mcp-server/src/reanchor-run.ts`
