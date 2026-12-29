<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/51)","sourcesHash":"722225b3e404f190a7f2411db38c30c8e084e459e9f787d8331d6c57b7221301","sourceSha":"132f81c6b5033d0cbfadae5b6f767ea890d3d96a","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process confidence calibration for recall sources and the environment-derived configuration types and loaders for the MCP server.

## Interface

`packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`.

`packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass with `name` set to `"ConfigError"`; `packages/mcp-server/src/config.ts` re-exports it.

`packages/mcp-server/src/config.ts` (part 1 of 2 only) exports config interfaces and types including `LightragConfig`, `DocsGraphSettings`, `TeiConfig`, `DatabendConfig`, `WarehouseFeatureMode`, `AndaConfig`, `AndaBrainConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SubstrateConfig`, `ClaudeMemSettings`, `SloNotifySettings`, `ZkProofConfig`, `SoonAnchorConfig`, and `DataplaneSettings`. It also exports loader and parser functions such as `resolveLightragQueryMode`, `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `claudeMemSettingsFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`, plus default constants for timeouts, batches, TTLs, URLs, and paths.

No external callers are shown in the provided sources. Within `packages/mcp-server/src/config.ts`, `lightragFromEnv` is called by `resolveDocsBackend` and `railwayHostingFromEnv`, and several private `*OrRefuse` helpers wrap parsers imported from sibling modules.

## Contracts

`CalibrationTracker.observe` ignores a belief that is non-finite or outside `[0, 1]`; otherwise it increments the per-source count and accumulates squared error, belief, and outcome. `report()` sorts sources lexicographically, computes `brier` as mean squared error, and assigns `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, and `fair` otherwise. `armBelief` returns `alpha / (alpha + beta)` with no guard shown for a zero denominator.

Several `*FromEnv` loaders in `packages/mcp-server/src/config.ts` return `null` when their primary URL variable is unset or blank, trim trailing slashes from URLs, and use `boundedInt` for numeric settings. `warehouseFeatureMode` and the Anda mode parsers map unrecognised values to `off`. `resolveLightragQueryMode` returns `{ mode: null, rejected: true }` for an unrecognised non-blank value. `resolveDocsBackend` falls back to `lightrag` when a LightRAG URL is present and `index` otherwise, carrying an unrecognised backend value back as `rejected`. `docIndexEnabled` requires `docsBackend === "index"` and `docsBackendDefaulted === false`.

`parseFabricConfig` throws `ConfigError` for an unknown fabric mode, a malformed root fingerprint, an engaged mode without a root fingerprint, a malformed fabric URL, a non-origin URL, and non-loopback `http` while any surface is `enforce`. Private helpers such as `repoScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, and `crewPhaseRequiresOrRefuse` convert a failed parse result into a thrown `ConfigError`. `readEvmAnchor`, `readZkProof`, and `readSoonAnchor` instead collect validation failures into a `problem` field on the returned object.

## Connections

`packages/mcp-server/src/config.ts` imports from a large number of sibling modules under `packages/mcp-server/src`, including settings, planes, planning, admission, ledger, recall, and feature-flag modules, and from `node:crypto`, `node:path`, and `node:fs`. It also imports from `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`. `packages/mcp-server/src/confidence-calibration.ts` and `packages/mcp-server/src/config-error.ts` have no imports in the provided sources.

## Review notes

Check any change to the 30-sample threshold, the `0.15` and `0.25` Brier boundaries, or the source sorting in `packages/mcp-server/src/confidence-calibration.ts`, since these directly change reported verdicts. In `packages/mcp-server/src/config.ts`, check whether a new environment variable follows the surrounding pattern for its feature area — return `null`, fall back to a default, carry a `rejected` or `problem` field, or throw `ConfigError` — and whether `SubstrateConfig` and the corresponding loader stay in sync. Review changes to URL trimming, `boundedInt` ranges, mode parsing, and the fabric URL and fingerprint validation in `parseFabricConfig`, because small changes there alter boot behaviour. This page covers only part 1 of `packages/mcp-server/src/config.ts`; it makes no claim about the remainder of that file.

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
