<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/50)","sourcesHash":"2f212c0395b7325afd9637b3e50f026682983354f66ab63f3a5fd4e0bfcb657c","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part defines in-process confidence calibration and environment-derived configuration types and parsers for the MCP server.

## Interface

`packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`.

`packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass that sets `name` to `ConfigError`.

`packages/mcp-server/src/config.ts` (part 1 of 2 only) re-exports `ConfigError` and exports constants and types including `DOCS_BACKENDS`/`DocsBackend`, `LightragConfig`, `TeiConfig`, `DatabendConfig`, `AndaConfig`/`AndaMode`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SubstrateConfig`, `SloNotifySettings`, `ConfigProbes`, and defaults such as `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_DATABEND_TIMEOUT_MS`, and `DEFAULT_SLO_CHECKPOINT_PATH`. Exported functions in the seen part are `resolveLightragQueryMode`, `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, and `tokenConfig`. Within the seen source, `resolveDocsBackend` and `railwayHostingFromEnv` call `lightragFromEnv`; no external callers are shown.

## Contracts

`CalibrationTracker.observe` returns without recording when `belief` is non-finite or outside `[0, 1]`; otherwise it increments per-source counts and accumulates squared error, belief, and outcome. `report()` sorts sources lexicographically and computes `brier` as mean squared error, `meanBelief`, and `meanOutcome` from accumulated sums, so entries in `report()` always have numeric values. Verdict is `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, otherwise `fair`. `armBelief` returns `alpha / (alpha + beta)`.

In `packages/mcp-server/src/config.ts`, several `*FromEnv` functions return `null` when their URL variable is blank after trimming, strip trailing slashes, omit blank optional keys, and use `boundedInt` for numeric fields. `resolveLightragQueryMode` and `resolveDocsBackend` return a `rejected` indicator for unrecognised non-blank values and fall back to no mode or to a backend derived from `lightragFromEnv`. `warehouseFeatureMode` and Anda mode parsing map only `shadow`/`enforce` (and per-feature `off`) to enabled modes, with other values becoming `off`. `parseFabricConfig` and `tokenConfig` throw `ConfigError` for invalid modes, a malformed root fingerprint, an engaged fabric mode without that fingerprint, invalid `SUBSTRATE_FABRIC_URL`, unknown `SUBSTRATE_TOKEN_*` surfaces, or the same token under two surfaces. Several internal `*OrRefuse` helpers wrap parsers and throw `ConfigError` on `!ok` results. Other internal readers such as `readSkills`, `readEvmAnchor`, and `readSolana` record a `problem` string instead of throwing in the seen code. The seen part of `allowAnonymousFrom` is incomplete, so its full behaviour is not described here.

## Connections

`packages/mcp-server/src/confidence-calibration.ts` and `packages/mcp-server/src/config-error.ts` have no imports in the given source. `packages/mcp-server/src/config.ts` imports many sibling modules under `packages/mcp-server/src`, including settings loaders, plane settings, `boundedInt` from `packages/mcp-server/src/ledger-settings.ts`, `envFlag`, parsers for modes and policies, and types, plus `node:crypto`, `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`.

## Review notes

Check changes to calibration thresholds against `CALIBRATION_MIN_SAMPLES`, the `0.15`/`0.25` boundaries, and the silent dropping of invalid `belief` values. In config changes, preserve the distinction between throw-on-invalid paths (`parseFabricConfig`, `tokenConfig`, `*OrRefuse`) and fallback-or-`problem` paths, verify blank versus unrecognised env values remain distinct where `rejected` flags are returned, and confirm numeric clamping still goes through `boundedInt` where it is used in the seen code.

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
- `packages/mcp-server/src/config-error.ts`
- `packages/mcp-server/src/config.ts`
