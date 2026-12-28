<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/50)","sourcesHash":"8fa7762d44a0fdd23285060ff15afcdbad13798f3e4330155ac280e89b35cffe","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/railway.ts","packages/mcp-server/src/reanchor-plan-run.ts","packages/mcp-server/src/reanchor-plan.ts","packages/mcp-server/src/reanchor-run.ts"]} -->
# packages/mcp-server/src (40/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements Railway hosting, cost and scaling controls for the LightRAG docs service, plus the dry-run planning and guarded execution of re-anchoring ledger hours to a new Solana devnet cluster.

## Interface

`packages/mcp-server/src/railway.ts` exports constants (`LIGHTRAG_DOCKER_IMAGE`, `LIGHTRAG_DEFAULT_PORT`, `LIGHTRAG_HEALTH_PATH`, `RAILWAY_API_URL`, `RAILWAY_DEFAULT_BUDGET_USD`, `RAILWAY_COST_CACHE_MS`, `RAILWAY_REQUEST_TIMEOUT_MS`, `RAILWAY_SCALE_MIN_SAMPLES`, `RAILWAY_SCALE_QUANTUM`, `COST_MEASUREMENTS`), pure helpers (`planningNodeCount`, `resolveLightragHostingState`, `railwayFromEnv`, `writeRefusal`, `boundsRefusal`, `scaleBoundsError`, `approvalRefValid`, `p95`, `roundUpToQuantum`, `suggestScale`, `buildCostReport`), `RailwayRequestError`, `RailwayResourceOrchestrator` (`lightragInternalUrl`, `describeLightragService`, `createLightragService`, `getService`, `listResources`, `scaleService`, `getCost`, `monitor`, `lightragHosting`, `complianceSnapshot`, `health`), and `RailwayClient` (`listResources`, `monitor`, `suggestScale`, `costReport`, `setServiceLimits`, `redeployService`). `RailwayClient` calls the pure helpers internally; `monitor`/`lightragHosting`/`complianceSnapshot` call `health` and `resolveLightragHostingState`.

`packages/mcp-server/src/reanchor-plan.ts` exports `ANCHOR_REANCHOR_ACTION`, `planReanchor`, `planAnchorGap`, `parseReanchorPayload`, `buildReanchorEvent`, and `ReanchorEventError`. `packages/mcp-server/src/reanchor-plan-run.ts` exports `REANCHOR_USAGE`, `DEFAULT_MAX_HOURS`, `MAX_HOURS_CEILING`, `MAX_CONSECUTIVE_UNREACHABLE`, `ReanchorUsageError`, `parseReanchorArgs`, `resolveWindow`, `runReanchorPlan`, and `openRealContext`; as a script it runs `runReanchorPlan` and exits with its code. `packages/mcp-server/src/reanchor-run.ts` exports `LOCK_STALE_MS`, `DEFAULT_STATE_DIR`, `REANCHOR_LOCK_NAME`, `runReanchorCli`, `reanchorLockPath`, `fileLock`, and `openRealContext`; as a script it runs `runReanchorCli` and exits with its code.

## Contracts

In `packages/mcp-server/src/railway.ts`, `resolveLightragHostingState` returns `PROVISIONING` first, then `UNAVAILABLE` when unconfigured, then `RUNNING` only for `healthy === true`, otherwise `DEGRADED`. `planningNodeCount` counts distinct entities across hints, returning 0 for `undefined` or empty input. `railwayFromEnv` maps an empty token to `null`, enables writes only for the exact string `"on"`, defaults budget to 50, dedupes trimmed project ids, keeps only positive finite prices, and defaults invalid scale values. `writeRefusal` checks in order: unconfigured, writes-disabled, operator-required, approval-ref-missing; `approvalRefValid` requires `^[A-Za-z0-9._:/#-]{1,128}$`. `boundsRefusal` treats bounds as inclusive and any non-finite limit as out of bounds. `suggestScale` returns `insufficient-data` with `suggested: null` when either series has fewer than 24 samples or a current limit is `null`; otherwise it rounds p95 × (1 + headroom) up to the 0.25 quantum and clamps to bounds. `buildCostReport` returns `unconfigured` with no lines, `unpriced` with `projectedMonthlyUsd: null` when any positive line lacks a price, and `over-budget` when the total exceeds budget. `RailwayClient.costReport` never rejects, caches non-`unavailable` reports for 900,000 ms, and shares one in-flight read; `setServiceLimits` checks bounds before the write gate and makes no request on refusal, returning `{applied: false, outcome: "unknown"}` for transport failure or HTTP ≥ 500 after the gate. `RailwayResourceOrchestrator` returns `unavailable`/`railway-not-configured` without config; its create/get/list/scale/cost methods return success shapes built from the local plan without calling the fetch implementation, while `health` does fetch `<​base>/health` and returns `success` with `ok: false` on non-2xx or thrown errors.

In `packages/mcp-server/src/reanchor-plan.ts`, `planReanchor` throws `TypeError` for non-finite `nowMs`, sorts hours ascending, emits `invalid-row` for a non-whole-hour `period_start`, a root that is not 64 lowercase hex, a non-positive-integer `event_count`, a memo failing `parseMemo` or mismatching period/root/count, or an empty `tx_sig`, and `duplicate-row` for a second row in an hour. Only `reset-suspected` evidence with signature status `not-found` produces a planned hour, carrying the stored `row.memo` unchanged; `signature-missing` maps to `signature-missing-without-reset`, missing evidence to `no-evidence`. `planAnchorGap` throws `TypeError` for a non-whole-hour uncovered or newest hour. `parseReanchorPayload` throws `ReanchorEventError` for non-plain objects, unknown or missing keys, wrong `action`, malformed `period_start`/root/signatures/genesis, `event_count <​ 1`, or identical previous and new signatures.

In `packages/mcp-server/src/reanchor-plan-run.ts`, `parseReanchorArgs` rejects unknown flags, duplicates, positional arguments, `--flag=value` form, and `--max-hours` outside 1..744; hour arguments must be whole UTC hours with a zone. `resolveWindow` rejects `--until` after the current hour start, `--since >= --until`, and windows wider than `--max-hours` (default 168). `runReanchorPlan` returns code 2 for usage/configuration failures, code 3 with empty stdout when the ledger or chain cannot be read, when rows exceed window hours, or when any signature lookup is unreachable, code 1 when the plan has hours, else 0; it reads genesis only when rows exist, looks up one signature per hour sorted by hour then signature, tries `finalized` then `confirmed`, and stops after 3 consecutive unreachable lookups. In `packages/mcp-server/src/reanchor-run.ts`, `runReanchorCli` runs the dry run without calling `open`, requires `--confirm-genesis` for `--execute`, and returns code 0 immediately for an empty plan; `reanchorLockPath` refuses a relative `SUBSTRATE_STATE_DIR`; `fileLock` creates the lock with `wx`, breaks it only for a dead recorded pid or an unreadable file older than `LOCK_STALE_MS`, and releases only while the file still holds its own text.

## Connections

`packages/mcp-server/src/railway.ts` depends on `RailwayHostingConfig`/`DocsBackend` from `packages/mcp-server/src/config.ts`, planning types from `packages/mcp-server/src/types.ts`, and `process.env`; `RailwayClient` posts GraphQL to `RAILWAY_API_URL` via an injectable fetch. `packages/mcp-server/src/reanchor-plan.ts` depends on `HOUR_MS`, `hourIso`, `hourStart`, `parseMemo` from `@​substrate/ledger` and `AnchorRow` from `packages/mcp-server/src/greptime.ts`. `packages/mcp-server/src/reanchor-plan-run.ts` depends on `classifyChainEvidence`, `createRpc`, hour helpers and `RpcError` from `@​substrate/ledger`, `DEVNET_GENESIS_HASH` from `packages/mcp-server/src/anchor.ts`, `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `planReanchor` from `packages/mcp-server/src/reanchor-plan.ts`, and `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/reanchor-run.ts` depends on `createRpc`/`execFileRunner` from `@​substrate/ledger`, config and greptime modules, `dryRunReanchor`/`executeReanchor`/argument and plan parsers from `packages/mcp-server/src/reanchor.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, and signer/note readers from `packages/mcp-server/src/anchor-verify-deps.ts`.

## Review notes

Check that token and API-key values never enter returned objects or error text in `packages/mcp-server/src/railway.ts` (GraphQL failure strings are token-stripped and truncated; transport errors carry no detail), that page-full truncation at 100 items still sets `truncated`, and that any change to gate ordering preserves refusal-before-request. Check that `RailwayResourceOrchestrator` stub methods are not mistaken for live Railway calls. In the re-anchor files, check genesis handling around a cluster reset, the one-lookup-per-hour and duplicate-row split between `packages/mcp-server/src/reanchor-plan-run.ts` and `packages/mcp-server/src/reanchor-plan.ts`, memo validation against the row's own period/root/count, exit-code mapping, and the lock stale/break/release comparison in `packages/mcp-server/src/reanchor-run.ts`.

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

- `packages/mcp-server/src/railway.ts`
- `packages/mcp-server/src/reanchor-plan-run.ts`
- `packages/mcp-server/src/reanchor-plan.ts`
- `packages/mcp-server/src/reanchor-run.ts`
