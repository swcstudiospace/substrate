<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/50)","sourcesHash":"58b6d403acb30f680cbb47947fc77eee6cabba23628df13502842ce6761488ab","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides in-process confidence monitoring for recall sources and the environment-derived configuration types and parsers used by `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`, which computes `alpha / (alpha + beta)`.

`packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass that sets `name` to `"ConfigError"`.

`packages/mcp-server/src/config.ts` is shown only as part 1 of 2. Its visible exports include constants and types for LightRAG, TEI, Databend, Anda, embedding cache, Railway hosting, SLO notification, skills defaults, and the large `SubstrateConfig` and `GreptimeConfig` interfaces. Visible functions include `resolveLightragQueryMode`, `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, and `tokenConfig`. It also re-exports `ConfigError`. Within the visible code, `resolveDocsBackend` and `railwayHostingFromEnv` call `lightragFromEnv`, and several internal `*OrRefuse` helpers call parsers and throw `ConfigError` on failure. No unseen part of `packages/mcp-server/src/config.ts` is described here.

## Contracts

`CalibrationTracker.observe` ignores a belief that is non-finite or outside `[0, 1]`; otherwise it increments the source count and accumulates squared error, belief, and outcome. `report()` returns entries sorted by source name and computes `brier` as mean squared error, plus mean belief and mean outcome. The verdict is `unknown` below 30 samples, `well-calibrated` when Brier is at most `0.15`, `poor` when above `0.25`, and otherwise `fair`.

In the visible part of `packages/mcp-server/src/config.ts`, several parsers return `null` when their primary URL variable is unset or blank, strip trailing slashes from URLs, omit absent optional keys, and use `boundedInt` with explicit ranges for numeric settings. `warehouseFeatureMode` and Anda mode parsing map only named `shadow`/`enforce` values to those modes, with other values becoming `off`. `parseFabricConfig` throws `ConfigError` for an unknown fabric mode, a malformed root fingerprint, an engaged mode without a fingerprint, a malformed or non-origin fabric URL, and non-loopback `http` when a mode is `enforce`. `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` variable names no known surface or when the same token value appears under two different variables. Helpers including `repoScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, and `crewPhaseRequiresOrRefuse` convert parser failures into `ConfigError`.

## Connections

`packages/mcp-server/src/confidence-calibration.ts` and `packages/mcp-server/src/config-error.ts` have no imports in the shown source.

The visible part of `packages/mcp-server/src/config.ts` imports from many sibling modules, including `./analytics-settings.ts`, `./fabric-auth.ts`, `./cognition-settings.ts`, `./ledger-settings.ts`, `./planes/cloud-settings.ts`, `./recall-enhance.ts`, `./planes/superset.ts`, `./planes/spacetime.ts`, `./gpc/settings.ts`, `./r2.ts`, `./brief-profile.ts`, `./admission.ts`, `./db-endpoints.ts`, `./memory-quota.ts`, `./planes/plane-kit.ts`, `./dataplane/catalogue/spec.ts`, and numerous phase-specific settings modules. It also imports `createHash` and `timingSafeEqual` from `node:crypto`, helpers and types from `@​substrate/ledger`, `loadSloThresholds` from `@​substrate/corpus`, and breaker-related values from `@​substrate/observability`.

## Review notes

Check calibration threshold or sorting changes against the 30-sample boundary and the `0.15`/`0.25` Brier boundaries, including exact-boundary inputs. Check that invalid beliefs remain ignored rather than clamped or counted.

For `packages/mcp-server/src/config.ts`, check whether each changed setting is intended to fall back, return `null`, set a problem field, or throw `ConfigError`, because the visible code uses all four patterns. Verify new environment variables follow existing naming and surface-to-variable conversions in `tokenEnvName` and `fabricModeEnvName`. Review any change to token handling for duplicate-value and unknown-surface cases, and any fabric URL or fingerprint change against the explicit validation in `parseFabricConfig`.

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
