<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/50)","sourcesHash":"1049c88d98f4026da853e996b50dbe5c751cf6dae7d8c7b14b58a84823359a7b","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process calibration monitoring for recall-source beliefs and the environment-derived configuration types and parsers used at server boot.

## Interface

- `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`, which returns `alpha / (alpha + beta)` for a `{alpha, beta}` arm.
- `packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass whose constructor sets `name` to `"ConfigError"`.
- `packages/mcp-server/src/config.ts` (part 1 of 2 only; the rest was not shown) re-exports `ConfigError` and exports many config shapes and standalone env readers, including `SubstrateConfig`, `LightragConfig`/`lightragFromEnv`/`resolveLightragQueryMode`, `TeiConfig`/`teiFromEnv`, `DatabendConfig`/`databendFromEnv`, `AndaConfig`/`andaFromEnv`/`andaCognitionFromEnv`, `EmbedCacheSettings`/`embedCacheFromEnv`, `resolveDocsBackend`/`docIndexEnabled`, `RailwayHostingConfig`/`railwayHostingFromEnv`, `readEvmAnchor`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, `tokenConfig`, `DataplaneSettings`, `SloNotifySettings`, `ConfigProbes`, and defaults such as `DOCS_BACKENDS`, `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_DATABEND_TIMEOUT_MS`, `DEFAULT_ANDA_TIMEOUT_MS`, and `DEFAULT_SLO_CHECKPOINT_PATH`. No external callers are shown in the given source; within the file, `resolveDocsBackend` and `railwayHostingFromEnv` call `lightragFromEnv`.

## Contracts

- `CalibrationTracker.observe` silently ignores a `belief` that is non-finite or outside `[0, 1]`; otherwise it accumulates count, squared error `(belief - outcome) ** 2`, belief sum, and outcome sum per source string in an in-memory `Map`. `report()` sorts sources lexicographically and computes `brier` as mean squared error, plus mean belief and mean outcome; the verdict is `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, and `fair` otherwise.
- In `packages/mcp-server/src/config.ts`, several readers return `null` when their URL variable is absent or blank: `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, and `railwayHostingFromEnv` (the last also requiring at least one hosting-related value). Numeric fields are delegated to imported `boundedInt` with a default and min/max arguments.
- Failure behaviour is mixed by design in the shown code: `resolveLightragQueryMode` and `resolveDocsBackend` return a `rejected` marker instead of throwing; `readEvmAnchor` and the Solana/signer-set readers collect a `problem` string; `parseFabricConfig` and internal `*OrRefuse` helpers throw `ConfigError` for invalid fabric modes, a malformed or missing root fingerprint when a mode is engaged, a non-origin or credential-bearing fabric URL, enforce mode over non-loopback HTTP, and malformed scoped registries. `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` variable names no known surface; its duplicate-token handling is cut off in the shown part.

## Connections

- `packages/mcp-server/src/confidence-calibration.ts` has no imports in the shown source.
- `packages/mcp-server/src/config.ts` imports from many sibling modules — settings loaders (`analytics-settings.ts`, `cognition-settings.ts`, `ledger-settings.ts`, `recall-enhance.ts`, `brief-profile.ts`, `admission.ts`), plane settings under `planes/`, feature parsers (for example `fabric-auth.ts`, `memory-quota.ts`, `write-guard.ts`, `gpc/settings.ts`, `r2.ts`, `lessons.ts`, `court.ts`, `event-gate.ts`, `fsm-contract-gate.ts`, `crew-loops.ts`), `dataplane/catalogue/spec.ts`, and `types.ts` — plus `node:crypto`, `node:fs` (`readFileSync`, used by the EVM genesis-pin reader), `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`.

## Review notes

- Check any change to `CALIBRATION_MIN_SAMPLES` or the `0.15`/`0.25` Brier thresholds, since they directly change published verdicts; check the silent-drop path in `observe` and the unguarded division in `armBelief` when `alpha + beta` is `0`.
- When touching env parsing, preserve each variable's existing failure style — `null`, default via `boundedInt`, a `rejected`/`problem` field, or a thrown `ConfigError` — rather than swapping one for another.
- Verify env-name mappings in `tokenEnvName` and `fabricModeEnvName` (upper-casing, `-` to `_`) stay inverse to how `tokenConfig` and `parseFabricConfig` derive surface names.
- Do not judge `loadConfig` assembly, boot warnings, or defaults that depend on part 2 of `packages/mcp-server/src/config.ts`, which was not shown.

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
