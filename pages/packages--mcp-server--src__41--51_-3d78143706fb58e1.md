<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/51)","sourcesHash":"9df6b4400c455443940f3afdad7efd5465fbc2e5e4fa8ccca5b584c555581106","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-flow.ts","packages/mcp-server/src/rag-machine.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts","packages/mcp-server/src/reanchor-run.ts"]} -->
# packages/mcp-server/src (41/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides R2 storage support for the archive, shared RAG state and query flows for the two doors, Railway hosting and control-plane helpers for the LightRAG plane, and the dry-run planning plus guarded execution tooling for re-anchoring ledger hours after a devnet reset.

### Interface

- `packages/mcp-server/src/r2.ts` exports `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters` with `R2_FREE_CLASS_A`, `R2_FREE_CLASS_B` and `R2_BUDGET_WARN`, plus `lockHolds` and `r2RetentionProbe`; types `R2Keys`, `R2Plane`, `R2Settings`, `R2Usage` are also exported.
- `packages/mcp-server/src/rag-machine.ts` exports the singleton `ragMachine` (`RagStateMachine`), `resetRagMachine`, `ingestRefusalIsGate`, replay-cache accessors `getCachedRagResult`/`setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `augmentRagQuery`, `ragGraphCounts`, and `hindsightRagFallback`. `packages/mcp-server/src/rag-flow.ts` exports `searchThroughRag`, `ingestThroughRag`, and `queryLightragThroughRag`, which drive the machine via callbacks supplied by callers. `packages/mcp-server/src/rag-retry.ts` exports only `ragRetryDelay`.
- `packages/mcp-server/src/railway.ts` re-exports `DocsBackend`, `PlanningGraphHint`, and `PlanningGraphRelation`, defines hosting constants and `resolveLightragHostingState`, `planningNodeCount`, `RailwayResourceOrchestrator`, config parsing `railwayFromEnv`, pure helpers `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, and the GraphQL `RailwayClient` with `RailwayRequestError`.
- `packages/mcp-server/src/reanchor-plan.ts` exports `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ANCHOR_REANCHOR_ACTION`, `ReanchorEventError`, and related plan/payload types. `packages/mcp-server/src/reanchor-plan-run.ts` exports `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, `openRealContext`, `REANCHOR_USAGE`, and window constants. `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `openRealContext`, `fileLock`, `reanchorLockPath`, `LOCK_STALE_MS`, `DEFAULT_STATE_DIR`, and `REANCHOR_LOCK_NAME`.

### Contracts

- In `packages/mcp-server/src/r2.ts`, `loadR2Settings` returns `null` when `SUBSTRATE_R2_ENDPOINT` is blank, throws `PlaneConfigError` when the primary key pair is incomplete and when a per-plane pair is half-set, and never completes a half pair from the single pair. `countedR2Client` counts before delegating, adds transferred bytes only after success, and rethrows failures as `R2 refused or did not answer (<​code>)` where the code must match a strict pattern or becomes `unknown`. `R2Counters.roll` resets counts at the UTC month boundary; `free` operations increment neither class counter. `r2RetentionProbe` throws when the endpoint host does not match the R2 host pattern or `apiToken` is null, on non-OK HTTP, and on schema mismatch; it returns true only when every checked key is held by some rule under `lockHolds`, where a disabled rule, prefix mismatch, unknown condition type, or expired `Date`/`Age` condition holds nothing.
- In `packages/mcp-server/src/rag-machine.ts`, illegal transitions are logged to stderr and ignored rather than thrown, and transitions with a repeated `operationKey` return the stored snapshot (map capped at 200, oldest evicted). `recordSuccess`/`recordFailure` are no-ops while `ERROR` or while a non-probe report overlaps an in-flight probe; the breaker opens only from `DEGRADED` after `breakerThreshold` consecutive failures. `admitQuery` returns `refuse` while cooling or probing, `probe` for the single admitted half-open query, otherwise `serve`; the caller must call `settleProbe`. The replay cache expires entries after 5 minutes, caps at 200, clones deeply on store and read, and refuses or evicts entries that are `degraded` or carry `fallback`; `lightragReplayKey` scopes keys by caller surface.
- In `packages/mcp-server/src/rag-flow.ts`, `searchThroughRag` reports failure unless the cause is `LiveSessionBoundaryError` or admission was `refuse`, and a refused search records neither success nor failure. `queryLightragThroughRag` returns a cached replay before admission, falls back via `hindsightRagFallback` on `refuse`, unconfigured backend, or exhausted retries, stops retrying on `LIGHTRAG_CIRCUIT_OPEN` or timeout, and does not cache partial answers.
- In `packages/mcp-server/src/railway.ts`, `railwayFromEnv` never throws and substitutes defaults for invalid numbers; `writeRefusal` checks in order unconfigured, writes-disabled, operator-required, approval-ref-missing, and `RailwayClient.setServiceLimits` checks bounds before the write gate and makes no request on refusal. `sendWrite` maps transport failure or HTTP ≥500 after sending to `{applied: false, outcome: "unknown"}` while other failures reject. `costReport` never rejects, caches non-`unavailable` reports for `RAILWAY_COST_CACHE_MS`, and shares one in-flight read.
- In `packages/mcp-server/src/reanchor-plan.ts`, `planReanchor` throws `TypeError` only for non-finite `nowMs`; row problems, duplicates, missing evidence, and non-qualifying verdicts become `skipped` entries, and only `reset-suspected` evidence with signature `not-found` and a non-null observed genesis produces a planned hour carrying the stored memo unchanged. `parseReanchorPayload` rejects unknown keys, missing keys, wrong types, malformed signatures/genesis/root, non-whole-hour `period_start`, `event_count <​ 1`, and equal previous/new signatures. In `packages/mcp-server/src/reanchor-plan-run.ts`, argument parsing rejects duplicate, unknown, positional, and `--flag=value` forms; any unreachable ledger/chain read or any unreachable signature lookup yields exit code 3 with empty stdout, and lookups stop after 3 consecutive unreachable results. In `packages/mcp-server/src/reanchor-run.ts`, the default mode never calls `open`, `--execute` without `--confirm-genesis` is a usage failure (exit 2), and `fileLock` breaks an existing lock only for a dead recorded pid or an unparsable lock older than `LOCK_STALE_MS`, releasing only while the file still holds the holder's own text.

### Connections

- `packages/mcp-server/src/r2.ts` depends on `zod`, `Bun.S3Client`, `S3Like` from `packages/mcp-server/src/blob-store-s3.ts`, `manifestKey` from `packages/mcp-server/src/ledger-period-archive.ts`, and `parsePlaneUrl`/`PlaneConfigError` from `packages/mcp-server/src/planes/plane-kit.ts`.
- The RAG files depend on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/rag-machine.ts` also uses `node:crypto` and receives its fallback reads through `Substrate.recallMemories`.
- `packages/mcp-server/src/railway.ts` depends only on types from `packages/mcp-server/src/config.ts` and `packages/mcp-server/src/types.ts`, plus injectable fetch implementations.
- The reanchor files depend on `@​substrate/ledger` (`classifyChainEvidence`, `createRpc`, hour helpers, `parseMemo`), `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/anchor.ts` (`DEVNET_GENESIS_HASH`), `packages/mcp-server/src/reanchor.ts`, and, in the runner only, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/anchor-verify-deps.ts`, and filesystem primitives from `node:fs`/`node:path`.

### Review notes

- Check that new R2 error paths still pass through `countedR2Client`'s code-only rethrow and that per-plane key selection in `createR2Client` still prefers the plane pair over the single pair.
- Check any change to `RagStateMachine.reportable`, `admitQuery`, or `settleProbe` against overlapping probe/non-probe reports, and any cache change against the deep-clone and degraded-eviction behaviour in `getCachedRagResult`/`setCachedRagResult`.
- Check Railway changes for refusal-before-request ordering, the `unknown` write outcome on transport/5xx, and token handling in `graphqlFailures` and `dispatch` headers.
- Check reanchor changes for the strict `reset-suspected` plus `not-found` qualification, whole-hour and memo validation, exit-code mapping in both runners, and the lock staleness and compare-before-unlink logic in `fileLock`.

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
