<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/51)","sourcesHash":"6af1913d25db12a5c3ca95976188fbcb853d51dc987cacd1443b0cb00150b0c1","sourceSha":"44567369514c06bfb4c9172b4cf0995e7397d2ad","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process confidence scoring for recall-source beliefs and the environment-derived configuration types and parsers used by the MCP server.

## Interface

`packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`, which computes `alpha / (alpha + beta)`. No callers of these exports are shown in the provided sources.

`packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass that sets `name` to `"ConfigError"`.

`packages/mcp-server/src/config.ts` is described here only from part 1 of 2. It re-exports `ConfigError` and exports constants and types including `DOCS_BACKENDS`, `DocsBackend`, `LightragConfig`, `DocsGraphSettings`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `AndaBrainConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SubstrateConfig`, `ClaudeMemSettings`, `SloNotifySettings`, `ConfigProbes`, `ZkProofConfig`, and `SoonAnchorConfig`. It also exports parsers and resolvers including `resolveLightragQueryMode`, `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `claudeMemSettingsFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`. Within this part, `resolveDocsBackend` and `railwayHostingFromEnv` call `lightragFromEnv`; other external call sites are not shown.

## Contracts

`CalibrationTracker.observe` in `packages/mcp-server/src/confidence-calibration.ts` returns without recording when `belief` is non-finite, below `0`, or above `1`. Recorded observations accumulate count, squared error `(belief - outcome) ** 2`, belief sum, and outcome sum in a private `Map`. `report()` sorts sources lexicographically, computes `brier` as mean squared error, and assigns `unknown` below `30` samples, `well-calibrated` at Brier `<​= 0.15`, `poor` at Brier `> 0.25`, and otherwise `fair`. No report entry is produced for a source with no recorded observations.

Several `packages/mcp-server/src/config.ts` parsers return `null` when their primary URL variable is unset or blank: `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, and `andaFromEnv`. `resolveDocsBackend` returns a rejected raw value when `SUBSTRATE_DOCS_BACKEND` does not match an entry in `DOCS_BACKENDS`, and selects `index` when `lightragFromEnv` returns `null`, otherwise `lightrag`. `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, and the Solana parsing code return objects with a `problem` string instead of throwing for the invalid values they check. In contrast, `parseFabricConfig` throws `ConfigError` for an unknown fabric mode, a malformed root fingerprint, an engaged mode without a root fingerprint, an invalid or non-origin fabric URL, and non-loopback `http` when a mode is `enforce`. Internal helpers such as `repoScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, and `crewPhaseRequiresOrRefuse` convert a failed parse result into a thrown `ConfigError`.

## Connections

`packages/mcp-server/src/config.ts` imports configuration parsers and types from many sibling modules under `packages/mcp-server/src`, including analytics, cognition, fabric, ledger, memory, planning, recall, and plane settings modules. It also imports `createHash` is not used in the shown portion; shown Node imports include `createHash` and `timingSafeEqual` from `node:crypto`, `isAbsolute` and `join` from `node:path`, and `readFileSync` from `node:fs`. External package imports in this part include `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`. `packages/mcp-server/src/confidence-calibration.ts` and `packages/mcp-server/src/config-error.ts` have no imports in the provided sources.

## Review notes

When changing `packages/mcp-server/src/confidence-calibration.ts`, check the boundary values around `CALIBRATION_MIN_SAMPLES`, Brier `0.15` and `0.25`, invalid `belief` inputs, and `armBelief` when `alpha + beta` is `0`, because the shown code has no denominator guard there.

When changing `packages/mcp-server/src/config.ts`, check whether each new or changed parser follows the shown fallback, `problem`-field, or thrown `ConfigError` behaviour, and whether mode-like values remain off for unrecognised input where the existing parsers do that. Also check any change to `SubstrateConfig` against the parsing code that populates it, which is not fully shown in part 1.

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
