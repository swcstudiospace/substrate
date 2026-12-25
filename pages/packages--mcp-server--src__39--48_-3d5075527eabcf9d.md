<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/48)","sourcesHash":"a61ae5abe14b54132ed521dc3a6fca4c01869a78a043618470984e4b811249d1","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/r2.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts","packages/mcp-server/src/reanchor-run.ts"]} -->
# packages/mcp-server/src (39/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Cloudflare R2 storage support, LightRAG retry and Railway hosting/cost controls, and the read-only planning plus guarded execution flow for re-anchoring ledger hours after a devnet reset.

## Interface

- `packages/mcp-server/src/r2.ts` exports `loadR2Settings`, `createR2Client`, `countedR2Client`, `R2Counters`, `lockHolds`, and `r2RetentionProbe`, plus `R2Settings`, `R2Usage`, `R2_FREE_CLASS_A`, `R2_FREE_CLASS_B`, and `R2_BUDGET_WARN`. `createR2Client` constructs a `Bun.S3Client` and wraps it through `countedR2Client`; `r2RetentionProbe` returns an async predicate over an `ArchiveManifest`.
- `packages/mcp-server/src/rag-retry.ts` exports `ragRetryDelay(baseMs, attempt)`.
- `packages/mcp-server/src/railway.ts` re-exports types from `config.ts` and `types.ts`, and exports hosting constants, `planningNodeCount`, `resolveLightragHostingState`, `RailwayResourceOrchestrator`, `railwayFromEnv`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, `RailwayRequestError`, and `RailwayClient`.
- `packages/mcp-server/src/reanchor-plan.ts` exports `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ANCHOR_REANCHOR_ACTION`, and `ReanchorEventError`.
- `packages/mcp-server/src/reanchor-plan-run.ts` exports `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, and `openRealContext`; `packages/mcp-server/src/reanchor-run.ts` exports `runReanchorCli`, `reanchorLockPath`, `fileLock`, and `openRealContext`. Both have `import.meta.main` entry points; no other callers are shown in the given source.

## Contracts

- `loadR2Settings` returns `null` when `SUBSTRATE_R2_ENDPOINT` is blank; otherwise it parses the endpoint with `parsePlaneUrl` and throws `PlaneConfigError` naming only the missing access-key or secret variable.
- `countedR2Client` counts writes as class A, `exists`/`file().arrayBuffer()` as class B, and deletes as free, replacing any failure with `R2 refused or did not answer (<​code|unknown>)` where the code must match `^[A-Za-z][A-Za-z0-9_]{0,60}$`.
- `R2Counters` resets counts when the current UTC month start is after its stored `since`; `read()` returns class A/B totals and `since` as ISO.
- `lockHolds` returns `false` for disabled rules, prefix mismatches, and unknown condition types; `Indefinite` holds, `Date` holds until its parsed date, and `Age` holds only while `writtenMs <​= nowMs <​ writtenMs + maxAgeSeconds*1000`. `r2RetentionProbe` throws when the endpoint host does not match the R2 host pattern, the API token is `null`, the HTTP response is not ok, or the zod lock-answer parse fails; otherwise both manifest and blob keys must be held by some rule.
- `ragRetryDelay` returns immediately for `baseMs <​= 0` or `attempt <​= 0`, otherwise waits `baseMs * 2 ** (attempt - 1)`.
- In `railway.ts`, `resolveLightragHostingState` prioritises provisioning, then unconfigured, then healthy. `RailwayClient.setServiceLimits` checks `boundsRefusal` before `writeRefusal` before one mutation; refusals make no request, transport failure or HTTP >=500 after the gate settles as `unknown`, and other failures reject. `costReport` shares one in-flight read, caches non-`unavailable` reports for `RAILWAY_COST_CACHE_MS`, and converts read failures to `unavailable`.
- `planReanchor` throws `TypeError` for non-finite `nowMs`, skips invalid, duplicate, evidence-less, reachable, present, and missing-without-reset hours, and only plans hours whose verdict is `reset-suspected` with signature status `not-found` and a non-null observed genesis, copying `row.memo` unchanged. `parseReanchorPayload` rejects non-objects, unknown keys, missing keys, wrong action, malformed hour/root/signatures/genesis, non-positive counts, and equal previous/new signatures.
- `runReanchorPlan` returns codes 0, 1, 2, or 3 for no plan work, plan exists, usage/configuration refusal, and unreadable ledger/chain respectively; any unreachable signature lookup returns code 3 with no stdout plan. `runReanchorCli` defaults to a dry run, requires `--confirm-genesis` for `--execute`, and returns code 0 immediately for a plan with no hours.

## Connections

- `r2.ts` depends on `zod`, `S3Like` from `blob-store-s3.ts`, `manifestKey`/`ArchiveManifest` from `ledger-period-archive.ts`, and `parsePlaneUrl`/`PlaneConfigError` from `planes/plane-kit.ts`, plus the Cloudflare API via `fetch`.
- `railway.ts` depends on types from `config.ts` and `types.ts`, and on Railway's GraphQL endpoint via an injectable fetch.
- `reanchor-plan.ts` depends on `@​substrate/ledger` hour/memo helpers and `AnchorRow` from `greptime.ts`.
- `reanchor-plan-run.ts` depends on `@​substrate/ledger`, `anchor.ts` for `DEVNET_GENESIS_HASH`, `config.ts`, `greptime.ts`, `reanchor-plan.ts`, and `redact.ts`.
- `reanchor-run.ts` depends on `node:fs`/`node:path`, `@​substrate/ledger`, `config.ts`, `anchor-verify-deps.ts`, `greptime.ts`, `reanchor.ts`, and `service.ts`.

## Review notes

- Check that new error paths still avoid embedding bucket names, tokens, URLs, or upstream messages, especially in `countedR2Client`, `graphqlFailures`, `reasonOf`, and `RailwayClient.dispatch`.
- Preserve gate ordering in `RailwayClient.setServiceLimits`/`redeployService`, the `unknown` outcome for post-send transport/5xx failures, and the no-request behaviour on refusal.
- Verify month rollover, free-delete handling, prefix normalisation, and the both-keys-held requirement when changing `r2.ts`.
- When changing re-anchor code, verify strict flag parsing, whole-hour window rules, duplicate-hour handling, memo equality checks in `rowProblem`, `dry_run: true` outputs, and that `fileLock` only breaks locks with a dead pid or an unreadable lock older than `LOCK_STALE_MS`.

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
- `packages/mcp-server/src/rag-retry.ts`
- `packages/mcp-server/src/railway.ts`
- `packages/mcp-server/src/reanchor-plan-run.ts`
- `packages/mcp-server/src/reanchor-plan.ts`
- `packages/mcp-server/src/reanchor-run.ts`
