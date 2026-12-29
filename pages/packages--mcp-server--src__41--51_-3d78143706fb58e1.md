<!-- openwiki:v1 {"module":"packages/mcp-server/src (41/51)","sourcesHash":"27f27a66ca3ce1a12f247d4b0398abc678ac65001a45d6b46555fc5692526883","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/rag-flow.ts","packages/mcp-server/src/rag-machine.ts","packages/mcp-server/src/rag-retry.ts","packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts","packages/mcp-server/src/reanchor-run.ts"]} -->
# packages/mcp-server/src (41/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides shared RAG breaker/replay logic, Railway LightRAG hosting and control-plane clients, and the read-only planning plus guarded execution flow for re-anchoring ledger hours after a devnet reset.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/rag-flow.ts`: `searchThroughRag`, `ingestThroughRag`, and `queryLightragThroughRag` wrap caller-supplied search, ingest, render, and `Substrate.lightragQuery` callbacks and report outcomes into `ragMachine`.
- `packages/mcp-server/src/rag-machine.ts`: `RagStateMachine`, singleton `ragMachine`, `resetRagMachine`, `ingestRefusalIsGate`, replay-cache `getCachedRagResult`/`setCachedRagResult`/`lightragReplayKey`, `withLightragNotice`, `augmentRagQuery`, `ragGraphCounts`, and `hindsightRagFallback`; consumed by `rag-flow.ts` and, via imports shown, by doors passing callbacks into `rag-flow.ts`.
- `packages/mcp-server/src/rag-retry.ts`: `ragRetryDelay`, called in the LightRAG retry loop in `rag-flow.ts`.
- `packages/mcp-server/src/railway.ts`: constants and types for LightRAG hosting, `planningNodeCount`, `resolveLightragHostingState`, `RailwayResourceOrchestrator` (`lightragInternalUrl`, `describeLightragService`, `createLightragService`, `getService`, `listResources`, `scaleService`, `getCost`, `monitor`, `lightragHosting`, `complianceSnapshot`, `health`), plus `railwayFromEnv`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`, `RailwayRequestError`, and `RailwayClient` (`listResources`, `monitor`, `suggestScale`, `costReport`, `setServiceLimits`, `redeployService`).
- `packages/mcp-server/src/reanchor-plan.ts`: `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, `ANCHOR_REANCHOR_ACTION`, `ReanchorEventError`, and plan/skip types.
- `packages/mcp-server/src/reanchor-plan-run.ts`: `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, `openRealContext`, `REANCHOR_USAGE`, limits, and `ReanchorUsageError`; its `import.meta.main` block wires `runReanchorPlan` to process argv/stdout/exit.
- `packages/mcp-server/src/reanchor-run.ts`: `runReanchorCli`, `reanchorLockPath`, `fileLock`, `openRealContext`, lock constants, and CLI result/deps types; its `import.meta.main` block wires file reading and execution deps. It imports `dryRunReanchor`, `executeReanchor`, `parseReanchorRunArgs`, and `parseSavedPlan` from `reanchor.ts`, whose source is not shown here.

## Contracts (invariants and failure behaviour the code enforces)

- `RagStateMachine.transition` returns the stored snapshot for a repeated `operationKey`, logs and ignores transitions rejected by `canTransitionRagState`, sets `openedAt` on `ERROR`, clears it on `IDLE`, and caps the `seen` map at 200 entries by evicting the oldest. `enterRefresh` does nothing in `ERROR`. `reportable` is false in `ERROR`, and while `probing` is true except for `report.probe === true`.
- `recordSuccess` increments successes, zeroes failures, and moves only `CONTEXT_REFRESH`/`DEGRADED` to `IDLE`. `recordFailure` zeroes successes, increments failures, moves `CONTEXT_REFRESH`/`STEERING` to `DEGRADED`, and moves `DEGRADED` to `ERROR` when failures reach `settings.breakerThreshold`. `admitQuery` returns `refuse` while cooling or probing, `probe` from cooled `ERROR` (setting `probing`), otherwise `serve`; `settleProbe` clears `probing`.
- In `searchThroughRag`, `live` bypasses admission as `serve`; a `refuse` search still runs but records neither success nor failure; `LiveSessionBoundaryError` is rethrown without `recordFailure`; `respond` runs inside the `try`, so its throw is recorded as failure; probes call `settleProbe` in `finally`. In `ingestThroughRag`, success records success, a non-gate failure records failure keyed by `outcome.reason`, and gate refusals listed in `INGEST_GATE_REFUSALS` (matched on the head before `:` for `secret-findings:[redacted] record nothing; a throw from `ingest` propagates uncaught.
- `queryLightragThroughRag` returns a cached replay before admission, falls back via `hindsightRagFallback` on `refuse`, unconfigured backend, or exhausted retries, retries up to `settings.maxRetries` with `ragRetryDelay`, stops retrying on `LIGHTRAG_CIRCUIT_OPEN` or `timedOut`, caches only non-partial LightRAG successes through `setCachedRagResult`, and settles probes in `finally`. The replay cache expires after `5 * 60_000` ms, caps at 200 entries, deep-clones on store and read via `cloneRagResult`, refuses entries with `degraded === true` or `fallback !== undefined` after `withInferredDegraded`, and `getCachedRagResult` evicts an entry reclassified as degraded/fallback. `lightragReplayKey` scopes by `callerSurface ?? "unattributed"` and uses either `key:<​caller>:<​idempotencyKey>` or a SHA-256 of the JSON-normalized request.
- `hindsightRagFallback` maps at most 10 recall hits to chunks capped at `LIGHTRAG_SNIPPET_CAP`, sets `backend` to `hindsight` or `none`, always sets `fallback: "hindsight"` and `degraded: true`, and transitions to `DEGRADED` only when there are no chunks or the current state is `CONTEXT_REFRESH`.
- `ragRetryDelay` waits `baseMs * 2 ** (attempt - 1)` and returns immediately when `baseMs <​= 0` or `attempt <​= 0`.
- In `railway.ts`, `resolveLightragHostingState` prioritizes `provisioning`, then unconfigured, then `healthy`. `railwayFromEnv` defaults invalid numbers, requires `SUBSTRATE_RAILWAY_WRITES === "on"` exactly for writes, and dedupes project IDs. `writeRefusal` checks unconfigured, writes-disabled, operator-required, then approval-ref-missing, in that order; `boundsRefusal` is inclusive and rejects non-finite values. `suggestScale` returns `insufficient-data` below `RAILWAY_SCALE_MIN_SAMPLES` or with a null current limit; `buildCostReport` returns `unpriced` with no projected total when a positive line lacks a price. `RailwayClient` throws `RailwayRequestError` for missing token, GraphQL, transport, configuration, and shape failures, redacts the token in GraphQL error text, bounds dispatch with `AbortSignal.timeout` plus `bounded`, caches non-`unavailable` cost reports for `RAILWAY_COST_CACHE_MS` while sharing one in-flight read, makes no request on a write refusal, and returns `{ applied: false, outcome: "unknown" }` for a failed dispatch or HTTP status `>= 500` in `sendWrite`.
- `RailwayResourceOrchestrator` returns `{ state: "unavailable", reason: "railway-not-configured" }` when config is null; `health` returns `success` with `ok: false` for non-OK or thrown fetches, with the API key sent in headers when configured.
- `planReanchor` throws `TypeError` only for non-finite `nowMs`; row problems become `skipped` entries with codes `invalid-row`, `duplicate-row`, `no-evidence`, `ok`, `chain-unreachable`, `signature-missing-without-reset`, or `present-on-observed-cluster`, and only `reset-suspected` evidence with `signatureStatus === "not-found"` and non-null `observedGenesis` produces a planned hour carrying the stored `row.memo` unchanged. `planAnchorGap` throws `TypeError` for a non-whole-hour input or non-finite `nowMs`. `parseReanchorPayload` throws `ReanchorEventError` for non-object input, unknown keys, missing keys, wrong `action`, malformed period/root/signatures/genesis, non-integer or `<​ 1` `event_count`, and equal previous/new signatures; `buildReanchorEvent` derives its summary and idempotency key from the validated payload.
- `parseReanchorArgs` rejects duplicate, unknown, positional, `=`-style, and value-less flags; `resolveWindow` rejects a future `--until`, `since >= until`, and windows over the cap (default 168, ceiling 744). `runReanchorPlan` returns exit 2 for usage/open refusal, exit 3 with empty stdout when the ledger, genesis, or any signature lookup is unreachable, when rows are not an array, or when rows exceed window hours, exit 1 when the plan has hours, else 0. It stops after `MAX_CONSECUTIVE_UNREACHABLE` consecutive unreachable lookups and looks up one row per hour.
- `runReanchorCli` returns exit 2 for usage, unreadable/invalid plan, or missing `--confirm-genesis` on `--execute`; without `--execute` it only dry-runs; an empty plan with `--execute` exits 0 before opening deps. `fileLock` creates the lock with `wx`, breaks it only for a dead recorded pid or an unreadable lock older than `LOCK_STALE_MS`, and releases only while the file still equals its own written text. Its `openRealContext` refuses a relative `SUBSTRATE_STATE_DIR` via `reanchorLockPath`, refuses missing Greptime/solana/keypair config before constructing clients, and passes an isolated config with null retain-outbox and event-buffer paths to `Substrate`.

## Connections (what it depends on)

- RAG files depend on `config.ts` types, `docs-search.ts` (`primaryDidNotServe`, `UNTRUSTED_DOCS_NOTICE`, `withInferredDegraded`), `planes/lightrag.ts` (`LIGHTRAG_CIRCUIT_OPEN`, `LIGHTRAG_SNIPPET_CAP`, `LightragQueryMode`), `planning/steering-tools.ts` (`LiveSessionBoundaryError`), `service.ts` (`Substrate`), and `types.ts`; `rag-machine.ts` also uses `node:crypto`.
- `railway.ts` depends only on `config.ts` types plus the global fetch/`AbortSignal`; `RailwayClient` sends GraphQL to `RAILWAY_API_URL`.
- Re-anchor files depend on `@​substrate/ledger` (`classifyChainEvidence`, `createRpc`, `execFileRunner`, hour helpers, `parseMemo`, `RpcError`), `anchor.ts` (`DEVNET_GENESIS_HASH`), `config.ts` (`loadConfig`, `operatorSurfaces`), `greptime.ts` (`GreptimeClient`, `AnchorRow`), `redact.ts`, `reanchor.ts`, `reanchor-plan.ts`, `anchor-verify-deps.ts`, `service.ts`, `service/event-query.ts`, and `node:fs`/`node:path` in `reanchor-run.ts`.

## Review notes (what to check when it changes)

- Check probe accounting: any new admission, success, failure, ingest, or live-search path must preserve `reportable`, `probe: true` ownership, and `settleProbe` in `finally`, or concurrent non-probe reports can move the breaker during a probe.
- Check replay-cache changes against surface scoping, TTL/cap eviction, `structuredClone` fallback cloning of non-plain values, and the invariant that degraded/fallback results never enter or survive in the cache.
- Check retry changes against the non-retryable `LIGHTRAG_CIRCUIT_OPEN`/`timedOut` break, partial-answer non-caching, and that `respond`/render throws still count as failures in `searchThroughRag`.
- Check Railway write changes for refusal-before-request ordering, the single mutation call, `unknown` versus rejected outcomes, and that no token, header, or body enters errors or logs; check cost/scale changes for page-truncation flags, concurrent cost reads, and unpriced handling.
- Check re-anchor changes for whole-hour validation, stored-memo equality via `parseMemo`, the sole `reset-suspected` plus `not-found` qualification, exit-code and empty-stdout behaviour in `runReanchorPlan`, and lock staleness/release semantics in `fileLock`.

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

- `packages/mcp-server/src/rag-flow.ts`
- `packages/mcp-server/src/rag-machine.ts`
- `packages/mcp-server/src/rag-retry.ts`
- `packages/mcp-server/src/railway.ts`
- `packages/mcp-server/src/reanchor-plan-run.ts`
- `packages/mcp-server/src/reanchor-plan.ts`
- `packages/mcp-server/src/reanchor-run.ts`
