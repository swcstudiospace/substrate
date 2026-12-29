<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/51)","sourcesHash":"6f742fe228c3788c9f6097f5beec0a34f4feefc600632eef73c84c328982ab1f","sourceSha":"2e168771ed03f36187a080ff64730a5858cc56e0","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides in-process confidence-calibration monitoring and the environment-derived configuration types and parsers used at server boot.

## Interface

`packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`, which returns `alpha / (alpha + beta)` for a Beta arm. `report()` returns one report per observed source, sorted by source name.

`packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass whose `name` is set to `"ConfigError"`. `packages/mcp-server/src/config.ts` (part 1 of 2 only) re-exports it, and also exports numerous configuration interfaces, defaults, and `*FromEnv` / resolver functions, including `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, `andaCognitionFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `resolveLightragQueryMode`, `railwayHostingFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `parseFabricConfig`, `tokenEnvName`, and `fabricModeEnvName`. It also defines the large `SubstrateConfig` interface, `LightragConfig`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `AndaBrainConfig`, `RailwayHostingConfig`, `GreptimeConfig`, `SloNotifySettings`, `ConfigProbes`, and `DataplaneSettings`, plus constants such as `DOCS_BACKENDS`, `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_DATABEND_TIMEOUT_MS`, `DEFAULT_ANDA_TIMEOUT_MS`, and `DEFAULT_SLO_CHECKPOINT_PATH`. The given source names `scripts/deploy-preflight.ts` as a reader of the re-exported `ConfigError` from `config.ts`; no other callers are shown.

## Contracts

`CalibrationTracker.observe` silently ignores a belief that is non-finite or outside `[0, 1]`; otherwise it accumulates count, squared error `(belief - outcome)^2`, belief sum, and outcome sum per source. `report()` computes Brier score as mean squared error and mean belief/outcome as arithmetic means. Verdicts follow the code thresholds: fewer than `CALIBRATION_MIN_SAMPLES` samples is `unknown`, Brier `<​= 0.15` is `well-calibrated`, Brier `> 0.25` is `poor`, and anything else is `fair`. A source with no observations does not appear in `report()`. `armBelief` performs no validation visible in the given code.

In `packages/mcp-server/src/config.ts`, several parsers return `null` when their primary URL variable is unset or blank: `lightragFromEnv` (`LIGHTRAG_URL`), `teiFromEnv` (`TEI_URL`), `databendFromEnv` (`DATABEND_URL`), and `andaFromEnv` (`ANDA_NEXUS_URL`). Numeric settings shown use `boundedInt` or explicit range checks with defaults, rather than propagating parse failures. Warehouse and Anda feature modes map only `shadow`/`enforce` (case-insensitive) to enabled modes; other values become `off`, and `andaFeatureMode` likewise maps an unrecognised per-feature value to `off` while an empty value follows the global mode. `resolveDocsBackend` returns the chosen backend plus a `rejected` string for an unrecognised `SUBSTRATE_DOCS_BACKEND`; `docIndexEnabled` is true only when `docsBackend === "index"` and `docsBackendDefaulted` is false. `railwayHostingFromEnv` returns `null` only when no Railway, hosting-override, URL, or project value is present.

Other parsers refuse by throwing `ConfigError` in the shown code: `parseFabricConfig` throws for an unknown fabric mode, a malformed root fingerprint, an engaged mode without a fingerprint, a malformed or non-origin `SUBSTRATE_FABRIC_URL`, and `enforce` mode with non-loopback plain HTTP. The `*OrRefuse` helpers shown (`repoScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, `crewPhaseRequiresOrRefuse`) convert a failed parse result into a thrown `ConfigError`. By contrast, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, and `readSolana` accumulate problems into a `problem`/`signerSetProblem` field on the returned object instead of throwing in the code shown. `sessionBlobDirOrRefuse` throws `ConfigError` for a non-absolute `SUBSTRATE_SESSION_BLOB_DIR`.

## Connections

`packages/mcp-server/src/confidence-calibration.ts` depends only on language built-ins in the given source. `packages/mcp-server/src/config-error.ts` has no imports. `packages/mcp-server/src/config.ts` imports a large set of sibling modules under `packages/mcp-server/src` (including `analytics-settings.ts`, `fabric-auth.ts`, `cognition-settings.ts`, `memory-quota.ts`, `ledger-settings.ts`, `write-guard.ts`, `recall-enhance.ts`, `r2.ts`, `brief-profile.ts`, `admission.ts`, `db-endpoints.ts`, `env-flag.ts`, `lease.ts`, and many phase-specific settings modules), plane modules under `planes/` and `gpc/`, `anda/`, and `planning/` subdirectories, the workspace packages `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`, and Node built-ins `node:crypto`, `node:path`, and `node:fs`.

## Review notes

Check any change to the calibration verdict thresholds or `CALIBRATION_MIN_SAMPLES` against the boundary cases at 29/30 samples and Brier values of exactly 0.15 and 0.25, and confirm invalid beliefs remain dropped rather than recorded. For configuration changes, verify the failure style matches the neighbouring parser: silent fallback to `off`/default, a carried `rejected`/`problem` field, or a thrown `ConfigError` at boot — the shown code uses all three. Where a `problem` or warning string is built, check that it interpolates only variable names, rules, or field paths and not raw environment values, since several parsers deliberately construct messages from guard errors and parse metadata. Confirm new `SubstrateConfig` fields are actually populated by the loading code (not shown in this part) and that any new mode parser defaults to the least-enabled value for unrecognised input, matching `warehouseFeatureMode` and `andaFeatureMode`.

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
