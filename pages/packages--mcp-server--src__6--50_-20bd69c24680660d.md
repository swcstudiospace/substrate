<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/50)","sourcesHash":"09266e2c554072c6924d6985481c20bbe327d86c8522ed01d7067e4cd87579e5","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides in-process confidence calibration for recall sources and the environment-derived configuration types and parsers used by the MCP server.

## Interface

- `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)` returning `alpha / (alpha + beta)`.
- `packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass whose constructor sets `name` to `"ConfigError"`.
- `packages/mcp-server/src/config.ts` (part 1 of 2 only) re-exports `ConfigError` and exports configuration interfaces including `LightragConfig`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SubstrateConfig`, `SloNotifySettings`, and `ConfigProbes`, plus default constants such as `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_DATABEND_TIMEOUT_MS`, `DEFAULT_ANDA_TIMEOUT_MS`, and `DOCS_BACKENDS`.
- Exported parsers in the seen part of `packages/mcp-server/src/config.ts` include `resolveLightragQueryMode`, `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, and `tokenConfig`. Within the supplied source, `resolveDocsBackend` and `railwayHostingFromEnv` call `lightragFromEnv`, and `docIndexEnabled` consumes a `Pick<​SubstrateConfig, "docsBackend" | "docsBackendDefaulted">`.

## Contracts

- `CalibrationTracker` accumulates per-source counts, squared belief/outcome error, belief sum, and outcome sum in a private `Map`. `observe` returns without recording when `belief` is non-finite or outside `[0, 1]`. `report()` sorts sources with the comparator `a <​ b ? -1 : 1`, computes `brier` as mean squared error, and assigns `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, otherwise `fair`. `armBelief` performs the division with no visible validation of `alpha` or `beta`.
- Several URL parsers in `packages/mcp-server/src/config.ts` return `null` when the primary URL variable is blank after trimming and stripping trailing slashes. Numeric fields use bounded or fallback parsing in the seen code: for example, TEI dimension accepts only an integer string in `1..8192`, the Anda ledger threshold accepts only finite values in `0..1` else `DEFAULT_ANDA_LEDGER_THRESHOLD`, and the DoD gate timeout accepts only positive finite values, floored, else `DEFAULT_DOD_GATE_TIMEOUT_MS`.
- Warehouse and Anda mode parsing maps unrecognised values to `off`; an unset Anda feature mode follows the global mode, while an unrecognised feature value maps to `off`. `resolveDocsBackend` returns the fallback backend derived from LightRAG presence together with the rejected raw value when `SUBSTRATE_DOCS_BACKEND` names neither backend.
- `parseFabricConfig`, `tokenConfig`, and the `*OrRefuse` helpers throw `ConfigError` on invalid input, whereas `readSkills`, `readEvmAnchor`, and `readSolana` collect problem strings into returned fields. `tokenConfig` deduplicates entries within one variable via a `Set`, throws for a variable naming no known surface, and throws when the same token value appears under two different variables.

## Connections

- `packages/mcp-server/src/confidence-calibration.ts` and `packages/mcp-server/src/config-error.ts` have no imports in the supplied source.
- `packages/mcp-server/src/config.ts` imports parsers and types from many sibling modules under `packages/mcp-server/src` (including `analytics-settings.ts`, `fabric-auth.ts`, `cognition-settings.ts`, `ledger-settings.ts`, `planes/`, `planning/`, `anda/`, and `gpc/`), from `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`, and defaults several parser arguments to `process.env`.

## Review notes

- Check boundary changes in `CalibrationTracker.report()`: the 30-sample cutoff, the `0.15` and `0.25` Brier thresholds, and the sort comparator.
- When adding an environment variable or a `SubstrateConfig` field, check whether invalid input should throw `ConfigError`, fall back to a default, return `null`, or be carried as a `problem`/`rejected` field, since all four patterns appear in the seen code.
- Review changes to `tokenEnvName` and `tokenConfig` together: the former builds `SUBSTRATE_TOKEN_<​SURFACE>` names by uppercasing and replacing `-` with `_`, while the latter derives the surface by reversing that transform and checking membership in `SURFACES`.
- Nothing is stated here about part 2 of `packages/mcp-server/src/config.ts`, which was not supplied.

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
