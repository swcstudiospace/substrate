<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/49)","sourcesHash":"6beee76d66d896489383e913af7030821834326c135cbe77ddeb445202022b76","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process confidence calibration for recall sources and environment-derived configuration for the MCP server.

## Interface

- `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`, which computes `alpha / (alpha + beta)`.
- `packages/mcp-server/src/config.ts` (only part 1 of 2 shown) exports config types and constants including `SubstrateConfig`, `LightragConfig`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `RailwayHostingConfig`, `GreptimeConfig`, `DocsBackend`/`DOCS_BACKENDS`, `WarehouseFeatureMode`, `AndaMode`, and `SloNotifySettings`.
- The same file exports parsers and helpers including `resolveLightragQueryMode`, `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, `ConfigError`, `tokenConfig`, `anonymousBridge`, `tokenedSurfaces`, `loadRagMachineSettings`, `assertGreptimeEnforceBoot`, and `loadConfig`.
- Within the shown code, `loadConfig` calls helpers including `parseGreptimeRecallMode`, `assertGreptimeEnforceBoot`, `loadDbEndpointSettings`, `tokenConfig`, `resolveDocsBackend`, `cacheSettings`, `loadCachePreloadSettings`, and `loadPlanningSettings`; `resolveDocsBackend` calls `lightragFromEnv`. Callers outside the shown source are not described here.

## Contracts

- `CalibrationTracker.observe` ignores a verdict when `belief` is non-finite or outside `[0, 1]`; otherwise it accumulates count, squared error `(belief - outcome) ** 2`, belief sum, and outcome sum per source in a private `Map`.
- `CalibrationTracker.report` sorts sources lexicographically and returns `brier` as mean squared error, plus mean belief and mean outcome. Its verdict is `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, and otherwise `fair`.
- In `packages/mcp-server/src/config.ts`, several URL parsers trim whitespace, strip trailing slashes, and return `null` when the primary URL is empty, including `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, and `andaFromEnv`; `andaFromEnv` prefers `ANDA_NEXUS_URL` over `ANDA_BRAIN_URL`.
- Mode parsers shown convert some invalid values to `off`, including `warehouseFeatureMode`, `andaFeatureMode`, the global Anda mode in `andaFromEnv`, and `bankTopologyMode`. `resolveLightragQueryMode` returns `mode: null` and `rejected: true` for a non-empty unrecognised value; `resolveDocsBackend` returns the `LIGHTRAG_URL`-derived fallback and carries the rejected raw value.
- Other parsers enforce by throwing `ConfigError`: `parseFabricConfig` throws for an unknown fabric mode, a malformed root fingerprint, an engaged mode without a root fingerprint, an invalid fabric URL, a non-origin URL, or non-loopback `http:` with an `enforce` surface. `tokenConfig` throws when a `SUBSTRATE_TOKEN_*` variable names no known surface or when the same token value appears under two different variables.
- `readSkills`, `readEvmAnchor`, `readSolana`, and `readAnchorSignerSet` (non-exported in the shown part) record problems in returned fields rather than throwing for the invalid combinations they check. The shown start of `loadConfig` throws `ConfigError` when cache preload is requested under the stated cache-off condition and when a parsed `SUBSTRATE_PORT` exceeds `65535`; the rest of `loadConfig` was not shown.

## Connections

- `packages/mcp-server/src/confidence-calibration.ts` has no imports in the shown source and keeps its state only in the tracker instance's private map.
- `packages/mcp-server/src/config.ts` imports many sibling modules under `packages/mcp-server/src`, including settings parsers for analytics, cognition, fabric auth, memory quota, planes, write guard, recall, steering, planning, admission, endpoints, and event features.
- The same file imports `createHash` and `timingSafeEqual` from `node:crypto`, ledger helpers and types from `@​substrate/ledger`, SLO threshold loading from `@​substrate/corpus`, and admission/breaker helpers from `@​substrate/observability`.

## Review notes

- Check changes to `CALIBRATION_MIN_SAMPLES` and the Brier thresholds together, since verdicts depend on both sample count and score boundaries.
- Check `armBelief` callers or inputs when changing it: the shown function has no guard for `alpha + beta` being zero or non-finite.
- When changing config parsing, preserve the distinction between values that fall back, values carried back as rejected/problem fields, and values that throw `ConfigError` at boot.
- Review any change to `tokenConfig` and `parseFabricConfig` for error-message content and for duplicate-token or unknown-surface handling.
- Because only part 1 of `packages/mcp-server/src/config.ts` is shown, do not infer the unseen remainder of `loadConfig` or other later definitions from this page.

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

- `packages/mcp-server/src/confidence-calibration.ts`
- `packages/mcp-server/src/config.ts`
