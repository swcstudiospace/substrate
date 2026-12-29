<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/51)","sourcesHash":"9df6b4400c455443940f3afdad7efd5465fbc2e5e4fa8ccca5b584c555581106","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-flow.ts","packages/mcp-server/src/rag-machine.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts","packages/mcp-server/src/reanchor-run.ts"]} -->
# packages/mcp-server/src (41/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides R2 object storage, shared RAG state and query flow, Railway hosting and cost reporting, and devnet re-anchor planning and execution for the MCP server.

## Interface

- `packages/mcp-server/src/r2.ts` exports `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `R2_FREE_CLASS_A`, `R2_FREE_CLASS_B`, `R2_BUDGET_WARN`, `lockHolds`, and `r2RetentionProbe`, plus `R2Keys`, `R2Plane`, `R2Settings`, and `R2Usage` types. No caller is shown in the provided sources.
- `packages/mcp-server/src/rag-flow.ts` exports `searchThroughRag`, `ingestThroughRag`, and `queryLightragThroughRag`. `packages/mcp-server/src/rag-machine.ts` exports `RagStateMachine`, the `ragMachine` singleton, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `augmentRagQuery`, `ragGraphCounts`, and `hindsightRagFallback`; `rag-flow.ts` calls these and `ragRetryDelay` from `packages/mcp-server/src/rag-retry.ts`.
- `packages/mcp-server/src/railway.ts` exports `RailwayResourceOrchestrator`, `RailwayClient`, `RailwayRequestError`, `railwayFromEnv`, `resolveLightragHostingState`, `planningNodeCount`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, and `buildCostReport`, plus hosting, scale, cost, and configuration constants and types. It re-exports `DocsBackend` and planning-graph types.
- `packages/mcp-server/src/reanchor-plan.ts` exports `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ReanchorEventError`, and `ANCHOR_REANCHOR_ACTION`. `packages/mcp-server/src/reanchor-plan-run.ts` exports `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, `openRealContext`, and `ReanchorUsageError`, and calls `planReanchor`. `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `openRealContext`, `fileLock`, `reanchorLockPath`, `DEFAULT_STATE_DIR`, `REANCHOR_LOCK_NAME`, and `LOCK_STALE_MS`, and calls parsing, dry-run, and execution functions imported from `reanchor.ts`, whose source is not shown.

## Contracts

- In `packages/mcp-server/src/r2.ts`, `loadR2Settings` returns `null` when `SUBSTRATE_R2_ENDPOINT` is unset or blank, and throws `PlaneConfigError` when the endpoint is set but a required key is empty. Per-plane keys are used only when both halves are present; a half pair throws and is not completed from the single pair. `createR2Client` selects archive or iceberg keys and wraps the client in `countedR2Client`, which counts writes as class A, reads and existence checks as class B, deletes as free, counts bytes only after successful writes and reads, and replaces failures with `R2 refused or did not answer (<​code>)` where `<​code>` is kept only if it matches the shown pattern. `R2Counters` resets counts at the UTC month boundary. `lockHolds` returns false for disabled rules, non-matching prefixes, and unknown conditions. `r2RetentionProbe` throws when the endpoint host does not match the R2 host pattern, the API token is null, the HTTP response is not ok, or the parsed answer fails its schema, and returns true only when every checked manifest and blob key is held by some rule.
- In `packages/mcp-server/src/rag-machine.ts`, illegal state transitions are logged to stderr and ignored. `recordSuccess` and `recordFailure` are suppressed while the state is `ERROR` and, while a probe is in flight, for non-probe reports. `admitQuery` returns `refuse` while cooling or probing, `probe` for the first caller after cooldown in `ERROR`, and otherwise `serve`; callers in `rag-flow.ts` call `settleProbe` in `finally` for probes. The replay cache holds at most 200 entries for five minutes, clones results on store and read, and `setCachedRagResult` refuses entries that are degraded or carry a fallback after `withInferredDegraded`. In `packages/mcp-server/src/rag-flow.ts`, a cached replay returns without a plane call; partial LightRAG answers are not cached; circuit-open and timed-out answers are not retried; fallback results are cached by the fallback helper path shown.
- In `packages/mcp-server/src/railway.ts`, `railwayFromEnv` defaults invalid numeric values, requires `SUBSTRATE_RAILWAY_WRITES === "on"` exactly for writes, and deduplicates project IDs. `writeRefusal` checks unconfigured, writes-disabled, operator-required, then approval-ref-missing in that order. `boundsRefusal` treats non-finite or out-of-range limits as out of bounds. `suggestScale` returns `insufficient-data` when either series has fewer than `RAILWAY_SCALE_MIN_SAMPLES` samples or a current limit is null. `buildCostReport` returns `unpriced` when a measured line lacks a price. `RailwayClient.costReport` caches successful reads and shares one in-flight read; `setServiceLimits` checks bounds before the write gate and makes no request on refusal, and transport failure or HTTP 5xx after the gate yields `{ applied: false, outcome: "unknown" }`. `RailwayResourceOrchestrator.createLightragService`, `getService`, `listResources`, `scaleService`, and `getCost` return success or unavailable shapes without calling `fetchImpl`; only `health`, `monitor` with `probe: true`, and `lightragHosting` through `monitor` perform the health fetch.
- In `packages/mcp-server/src/reanchor-plan.ts`, `planReanchor` throws `TypeError` for non-finite `nowMs`, skips invalid, duplicate, and evidence-missing hours, and plans a hour only for `reset-suspected` evidence with signature status `not-found` and a non-null observed genesis, copying the stored memo unchanged. `parseReanchorPayload` rejects non-plain objects, unknown keys, missing keys, a wrong action, malformed hour, root, signature, or genesis values, and identical previous and new signatures. In `packages/mcp-server/src/reanchor-plan-run.ts`, argument parsing rejects duplicate flags, `--flag=value` forms, positional arguments, and unknown flags; `resolveWindow` rejects windows ending after the current hour, empty windows, and windows wider than `--max-hours`. `runReanchorPlan` returns code 2 for usage or refused opening, code 3 with empty stdout when the ledger or chain cannot be read or any signature lookup is unreachable, code 1 when the plan has hours, and otherwise code 0. In `packages/mcp-server/src/reanchor-run.ts`, `runReanchorCli` runs the dry run without calling `open`, requires `--confirm-genesis` for `--execute`, and returns code 0 immediately for an empty plan. `fileLock` creates the lock exclusively, breaks it only for a dead recorded pid or an unreadable lock older than `LOCK_STALE_MS`, and releases only when the file still contains the holder's own JSON.

## Connections

- `packages/mcp-server/src/r2.ts` depends on `zod`, `Bun.S3Client`, the `S3Like` type from `blob-store-s3.ts`, `manifestKey` from `ledger-period-archive.ts`, and `parsePlaneUrl` and `PlaneConfigError` from `planes/plane-kit.ts`.
- `packages/mcp-server/src/rag-flow.ts` depends on `rag-machine.ts`, `rag-retry.ts`, `docs-search.ts`, `planes/lightrag.ts`, `planning/steering-tools.ts`, `config.ts`, `service.ts`, and `types.ts`. `packages/mcp-server/src/rag-machine.ts` depends on Node's `createHash`, `docs-search.ts`, `planes/lightrag.ts`, `config.ts`, `service.ts`, and `types.ts`.
- `packages/mcp-server/src/railway.ts` depends only on types from `config.ts` and `types.ts` within the provided sources; `RailwayClient` performs GraphQL POSTs through an injectable fetch function.
- `packages/mcp-server/src/reanchor-plan-run.ts` depends on `@​substrate/ledger`, `anchor.ts`, `config.ts`, `greptime.ts`, `reanchor-plan.ts`, and `redact.ts`. `packages/mcp-server/src/reanchor-plan.ts` depends on `@​substrate/ledger` and the `AnchorRow` type from `greptime.ts`. `packages/mcp-server/src/reanchor-run.ts` depends on Node filesystem and path modules, `@​substrate/ledger`, `config.ts`, `anchor-verify-deps.ts`, `greptime.ts`, `reanchor.ts`, `service.ts`, `service/event-query.ts`, and `types.ts`.

## Review notes

- Check that changes to `packages/mcp-server/src/r2.ts` keep error text free of bucket, endpoint, and credential values from the underlying client, keep per-plane key selection aligned with the `plane` argument, and keep the manifest and blob keys checked by `r2RetentionProbe` consistent with the prefix normalization.
- Check that changes to the RAG files preserve single-probe admission, `settleProbe` on every probe exit path, suppression of non-probe reports during a probe, replay-key scoping by caller surface, and refusal to cache degraded or fallback results.
- Check that changes to `packages/mcp-server/src/railway.ts` preserve the refusal ordering in `writeRefusal` and `setServiceLimits`, the no-request behaviour on refusal, the unknown-outcome handling for writes, truncation flags on full pages, and the distinction between orchestrator methods that fetch and those that return shapes without fetching.
- Check that changes to the re-anchor files preserve strict flag parsing, whole-hour validation, the rule that only `reset-suspected` plus `not-found` hours are planned, byte-identical memo reuse, exit-code mapping, and lock breaking and release conditions in `fileLock`.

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
