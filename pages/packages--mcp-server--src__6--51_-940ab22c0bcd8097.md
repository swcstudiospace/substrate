<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/51)","sourcesHash":"ab2ebd586c3b5ee5922e927fa811294eb38550ff2ca6fbddd858a2344fdbff33","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process confidence scoring for recall sources and environment-derived configuration types and parsers for the MCP server.

## Interface

In `packages/mcp-server/src/confidence-calibration.ts`: `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)` returning `alpha / (alpha + beta)`. No external callers are shown in the given source.

In `packages/mcp-server/src/config-error.ts`: `ConfigError extends Error`, setting `name` to `"ConfigError"`.

In `packages/mcp-server/src/config.ts` (part 1 of 2 only): re-exported `ConfigError`; constants including `DEFAULT_HERMES_LINEAR_URL`, `DEFAULT_DOD_GATE_TIMEOUT_MS`, `DOCS_BACKENDS`, `DEFAULT_DOCS_GRAPH_FEED_PATHS`, `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_TEI_BATCH`, `DEFAULT_EMBED_CACHE_TTL_S`, `DEFAULT_DATABEND_TIMEOUT_MS`, `DEFAULT_DATABEND_FRESHNESS_S`, `DEFAULT_DATABEND_DATABASE`, `DEFAULT_ANDA_TIMEOUT_MS`, `DEFAULT_ANDA_LEDGER_THRESHOLD`, `DEFAULT_ANDA_BRAIN_TIMEOUT_MS`, `DEFAULT_LIGHTRAG_POLL_MS`, `DEFAULT_LIGHTRAG_PLANNING_ROOTS`, `DEFAULT_SLO_CHECKPOINT_PATH`, `DEFAULT_SKILLS_REPO`, `DEFAULT_SKILLS_REMOTE_URL`, `DEFAULT_SKILLS_STATE`, `DEFAULT_SKILLS_GH`, `DEFAULT_EVM_GENESIS_FILE`, and `DEFAULT_SOON_RPC_URL`; types including `DocsBackend`, `LightragConfig`, `DocsGraphSettings`, `TeiConfig`, `DatabendConfig`, `WarehouseFeatureMode`, `AndaMode`, `AndaConfig`, `AndaBrainConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SubstrateConfig`, `SloNotifySettings`, `ConfigProbes`, `ZkProofConfig`, `SoonAnchorConfig`, and `DataplaneSettings`; and functions `resolveLightragQueryMode`, `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`. Internal uses visible include `resolveDocsBackend` calling `lightragFromEnv`, `railwayHostingFromEnv` calling `lightragFromEnv`, and the non-exported `bootEvmAnchor` calling `readEvmAnchor`. The definition of `loadConfig` and the rest of `config.ts` were not in the given part.

## Contracts

`CalibrationTracker.observe` ignores a `belief` that is non-finite or outside `[0, 1]`; otherwise it increments per-source `n`, squared error `(belief - outcome) ** 2`, belief sum, and outcome sum in a private in-memory `Map`. `report()` sorts sources with `<​` comparison, computes `brier` as mean squared error, `meanBelief` and `meanOutcome` as means, and assigns `unknown` when `n <​ 30`, else `well-calibrated` at `brier <​= 0.15`, `poor` at `brier > 0.25`, else `fair`.

Several `config.ts` parsers return `null` when a primary URL variable is blank after trimming, including `lightragFromEnv` (`LIGHTRAG_URL`), `teiFromEnv` (`TEI_URL`), `databendFromEnv` (`DATABEND_URL`), and `andaFromEnv` (`ANDA_NEXUS_URL`); trailing slashes are stripped from LightRAG, TEI, Databend, and Anda URLs. Numeric fields commonly go through `boundedInt` from `packages/mcp-server/src/ledger-settings.ts`; TEI `dim` is accepted only as digits with value `1..8192`. Mode parsers map unrecognised values to `off` for warehouse features, Anda modes, and Anda feature modes, with an unset Anda feature mode following the global mode. `resolveLightragQueryMode` returns `{ mode: null, rejected: true }` for an unrecognised non-blank value; `resolveDocsBackend` returns the fallback backend with `rejected` set to the raw value for an unrecognised non-blank value, where the fallback is `index` when `lightragFromEnv` returns `null` and `lightrag` otherwise. `docIndexEnabled` requires `docsBackend === "index"` and `docsBackendDefaulted === false`.

`parseFabricConfig` throws `ConfigError` for an unknown per-surface mode, a non-64-hex root fingerprint, any engaged mode without a fingerprint, an unparsable fabric URL, a non-origin or credential/query/fragment-bearing URL, and non-loopback `http:` while any mode is `enforce`; non-loopback `http:` without `enforce` writes a warning to stderr. Non-exported helpers in the shown part (`repoScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, `crewPhaseRequiresOrRefuse`, `dataplaneSurfacesOrRefuse`) convert failed parses into thrown `ConfigError`. By contrast, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, and the non-exported `readSkills` and `readSolana` collect problems into a returned `problem` field rather than throwing for the refused values they handle; `readEvmAnchor` defaults quorum handling to `2` in its return expression when the value is not `"1"`. `andaFromEnv` writes a stderr warning when `ANDA_BRAIN_URL` is set, the mode is not `off`, and `ANDA_NEXUS_URL` is unset, and includes a brain config only when the brain URL is set, the global mode is not `off`, and the brain mode is `shadow` or `enforce`.

## Connections

`packages/mcp-server/src/confidence-calibration.ts` has no imports in the given source. `packages/mcp-server/src/config-error.ts` has no imports. `packages/mcp-server/src/config.ts` imports from many sibling modules in `packages/mcp-server/src` (settings loaders, parsers, mode types, and constants), from `node:crypto`, `node:path`, and `node:fs`, and from `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability` as listed in its import block.

## Review notes

Check any change to the `30`-sample gate or the `0.15`/`0.25` Brier thresholds in `packages/mcp-server/src/confidence-calibration.ts`, since both thresholds and the gate jointly determine every `verdict`. Check changes to `observe` validation, because out-of-range beliefs are silently dropped rather than reported. In `packages/mcp-server/src/config.ts`, distinguish parsers that throw `ConfigError` from parsers that return `null`, a fallback with a `rejected` marker, or a `problem` string, and verify a change preserves that per-parser behaviour; check URL trimming, `boundedInt` ranges, and mode fallbacks against the surrounding fields. Because only part 1 of `config.ts` was given, do not infer how `loadConfig` assembles `SubstrateConfig` or what the truncated remainder contains.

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
