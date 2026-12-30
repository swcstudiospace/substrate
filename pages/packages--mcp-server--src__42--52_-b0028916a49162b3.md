<!-- openwiki:v1 {"module":"packages/mcp-server/src (42/52)","sourcesHash":"9df6b4400c455443940f3afdad7efd5465fbc2e5e4fa8ccca5b584c555581106","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-flow.ts","packages/mcp-server/src/rag-machine.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts","packages/mcp-server/src/reanchor-run.ts"]} -->
# packages/mcp-server/src (42/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides R2 blob storage, shared RAG flow and state, Railway LightRAG hosting and cost control, and dry-run plus operator-executed Solana re-anchoring after a devnet reset.

### Interface

- `packages/mcp-server/src/r2.ts` exports `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `R2_FREE_CLASS_A`, `R2_FREE_CLASS_B`, `R2_BUDGET_WARN`, `lockHolds`, and `r2RetentionProbe`, plus `R2Keys`, `R2Plane`, `R2Settings`, and `R2Usage` types.
- `packages/mcp-server/src/rag-flow.ts` exports `searchThroughRag`, `ingestThroughRag`, and `queryLightragThroughRag`; `packages/mcp-server/src/rag-machine.ts` exports `RagStateMachine`, `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, `getCachedRagResult`, `setCachedRagResult`, `lightragReplayKey`, `withLightragNotice`, `augmentRagQuery`, `ragGraphCounts`, and `hindsightRagFallback`; `packages/mcp-server/src/rag-retry.ts` exports `ragRetryDelay`.
- `packages/mcp-server/src/railway.ts` exports `RailwayResourceOrchestrator`, `RailwayClient`, `RailwayRequestError`, `railwayFromEnv`, `planningNodeCount`, `resolveLightragHostingState`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, and associated constants and types.
- `packages/mcp-server/src/reanchor-plan.ts` exports `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ReanchorEventError`, and plan types; `packages/mcp-server/src/reanchor-plan-run.ts` exports `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, and `openRealContext`; `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `openRealContext`, `fileLock`, `reanchorLockPath`, and lock constants.

### Contracts

- In `packages/mcp-server/src/r2.ts`, `loadR2Settings` returns `null` when `SUBSTRATE_R2_ENDPOINT` is blank, throws `PlaneConfigError` for missing primary or half-set per-plane keys, and never falls back from a half pair to the single pair. `countedR2Client` counts writes as class A, `exists` and reads as class B, deletes as free, adds byte counts only after success, and rethrows failures as `R2 refused or did not answer (<​code|unknown>)` where the code must match `^[A-Za-z][A-Za-z0-9_]{0,60}$`. `R2Counters` rolls counters at the UTC month boundary. `r2RetentionProbe` throws when the endpoint host does not match the R2 host pattern or `apiToken` is null, throws on non-OK or schema-invalid lock replies, and requires every checked key to be held by some rule; `lockHolds` returns `false` for disabled, non-matching, or unknown conditions.
- In `packages/mcp-server/src/rag-machine.ts`, illegal transitions are logged to stderr and ignored, `ERROR` is left only via `admitQuery` probe admission, only one probe is admitted at a time, and `recordSuccess`/`recordFailure` are suppressed while `ERROR` or while a non-probe report overlaps a probe. The replay cache holds at most 200 entries for 5 minutes, stores deep clones, and `setCachedRagResult` refuses degraded or fallback results; `getCachedRagResult` evicts expired or newly degraded entries and returns a clone. `queryLightragThroughRag` in `packages/mcp-server/src/rag-flow.ts` does not retry on `LIGHTRAG_CIRCUIT_OPEN` or timeout, does not cache partial answers, and `searchThroughRag` rethrows `LiveSessionBoundaryError` without recording failure and settles probes in `finally`.
- In `packages/mcp-server/src/railway.ts`, `railwayFromEnv` never throws and defaults invalid numbers; writes require the exact string `on`. `writeRefusal` checks unconfigured, writes-disabled, operator-required, then approval-ref-missing, in that order; `boundsRefusal` is inclusive and rejects non-finite values. `suggestScale` returns `insufficient-data` below 24 samples or with null limits. `buildCostReport` returns `unpriced` with null projection when any positive line lacks a price. `RailwayClient` write methods check bounds/refusal before any request and map transport failure or 5xx after sending to `{applied: false, outcome: "unknown"}`; `costReport` caches non-`unavailable` results for `RAILWAY_COST_CACHE_MS` and shares one in-flight read.
- In `packages/mcp-server/src/reanchor-plan.ts`, `planReanchor` plans only `reset-suspected` evidence with `not-found` signatures, skips invalid, duplicate, `no-evidence`, `chain-unreachable`, `present-on-observed-cluster`, and `signature-missing-without-reset` hours, and copies the stored memo unchanged. `parseReanchorPayload` rejects unknown keys, missing fields, non-whole-hour periods, equal previous/new signatures, and bad root, signature, or genesis formats. `packages/mcp-server/src/reanchor-plan-run.ts` rejects duplicate or `=`-style flags, non-whole hours, windows over the cap (default 168, ceiling 744), and returns exit 3 with no stdout plan when ledger or chain reads fail or any signature lookup is unreachable. `packages/mcp-server/src/reanchor-run.ts` runs dry by default, requires `--confirm-genesis` for `--execute`, exits 0 at once for an empty plan, and `fileLock` never breaks a lock whose recorded pid is alive.

### Connections

- `packages/mcp-server/src/r2.ts` depends on `zod`, `Bun.S3Client`, `S3Like` from `packages/mcp-server/src/blob-store-s3.ts`, `manifestKey` from `packages/mcp-server/src/ledger-period-archive.ts`, and `parsePlaneUrl`/`PlaneConfigError` from `packages/mcp-server/src/planes/plane-kit.ts`.
- The RAG files depend on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/types.ts`; `packages/mcp-server/src/rag-flow.ts` also uses `LiveSessionBoundaryError` from `packages/mcp-server/src/planning/steering-tools.ts`.
- `packages/mcp-server/src/railway.ts` depends only on types from `packages/mcp-server/src/config.ts` and `packages/mcp-server/src/types.ts` plus an injectable fetch. The reanchor files depend on `@​substrate/ledger`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/anchor.ts`, `packages/mcp-server/src/reanchor.ts`, `packages/mcp-server/src/anchor-verify-deps.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/redact.ts`.

### Review notes

- Check that no new error, log, or return value in `packages/mcp-server/src/r2.ts`, `packages/mcp-server/src/railway.ts`, or the reanchor runners exposes tokens, bucket names, URLs, or key material, and that GraphQL error redaction in `graphqlFailures` still strips the token before truncation.
- Check probe ownership: any new caller of `admitQuery` must call `settleProbe` on every exit path, and non-probe reports must stay suppressed during a probe.
- Check cache boundaries: new fields on `RagLightragResult` must survive `cloneRagResult` deep copying and must not let degraded or fallback replies enter `setCachedRagResult`.
- Check `packages/mcp-server/src/railway.ts` pagination: `RAILWAY_PAGE_SIZE` truncation flags must be set whenever a page is exactly full, and shape helpers must still throw `RailwayRequestError` with kind `shape` rather than leaking raw values.
- Check reanchor ordering: genesis comparison, duplicate-hour handling, and the live-pid lock rule are load-bearing; changes to `DEVNET_GENESIS_HASH` handling, `LOCK_STALE_MS`, or `fileLock` release comparison need tests for dead-pid, live-pid, and unreadable-lock cases.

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
