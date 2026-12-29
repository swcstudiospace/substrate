<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/51)","sourcesHash":"7f2fb7c5a63ace9fc0b1b77c8e8925426af0989f02ee638b3a52d37a0038b6f3","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` loads environment-derived configuration, defines a configuration error type, and tracks in-process confidence calibration for recall sources.

## Interface

`packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`.

`packages/mcp-server/src/config-error.ts` exports `ConfigError extends Error`, which sets `name` to `"ConfigError"`.

`packages/mcp-server/src/config.ts` re-exports `ConfigError` and exports numerous types, constants, and environment parsers, including `LightragConfig`, `DocsGraphSettings`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `AndaBrainConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SubstrateConfig`, `ClaudeMemSettings`, `SloNotifySettings`, `ConfigProbes`, `DataplaneSettings`, `ZkProofConfig`, and `SoonAnchorConfig`. Its functions include `resolveLightragQueryMode`, `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `claudeMemSettingsFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`. No external callers are shown in the provided source except internal use within `packages/mcp-server/src/config.ts`.

## Contracts

`CalibrationTracker.observe` ignores a call when `belief` is non-finite or outside `[0, 1]`; otherwise it increments per-source counts and accumulates squared error, belief, and outcome. It does not validate `source` or, at runtime, `outcome` beyond the TypeScript `0 | 1` type. `report()` sorts sources lexicographically and returns `brier` as mean squared error, `meanBelief`, and `meanOutcome`; verdict is `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, otherwise `fair`. `armBelief` computes `alpha / (alpha + beta)` with no zero-denominator guard.

In `packages/mcp-server/src/config.ts`, several URL-based parsers return `null` when their primary URL is empty after trimming, strip trailing slashes, and use `boundedInt` for numeric bounds. Mode parsers such as `warehouseFeatureMode` and `andaFeatureMode` map unrecognised values to `off`, with per-feature Anda modes falling back to the global mode only when unset. `resolveDocsBackend` returns a rejected raw value while falling back to a backend derived from whether `lightragFromEnv` returns null. `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, and `readSkills` collect problems into a `problem` field rather than throwing for the cases shown. By contrast, `parseFabricConfig`, `repoScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionBlobDirOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, and `crewPhaseRequiresOrRefuse` throw `ConfigError` on invalid input shown. `parseFabricConfig` also rejects an engaged fabric mode without a 64-hex root fingerprint and rejects `enforce` with non-loopback plain `http`. `andaFromEnv` writes a warning to `process.stderr` when the Nexus URL is absent, the mode is not `off`, and a Brain URL is present.

## Connections

`packages/mcp-server/src/config.ts` imports from many sibling modules under `packages/mcp-server/src`, including settings, planes, recall, planning, admission, ledger, and type modules, plus `node:crypto`, `node:path`, `node:fs`, `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`. `packages/mcp-server/src/confidence-calibration.ts` and `packages/mcp-server/src/config-error.ts` have no imports in the provided source.

## Review notes

Check the inconsistent failure styles: throwing `ConfigError`, returning `null`, falling back to defaults, or returning an object with `problem`. Check any new environment variable for trimming, case handling, bounds, trailing-slash handling, and whether an unrecognised value falls back or refuses. For calibration changes, check the 30-sample threshold, Brier boundaries at `0.15` and `0.25`, alphabetical sorting, invalid-belief rejection, and `armBelief` when `alpha + beta` is zero.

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
