<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/49)","sourcesHash":"93dc9fb0c24c773cac27f48f49c765bb8c79ec50e2817a4b39377e29c9398eb6","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module loads the MCP server's runtime configuration from environment variables into typed settings objects in `packages/mcp-server/src/config.ts`.

## Interface

The main entry point shown is `loadConfig(env, probes)`, which returns a `SubstrateConfig`; its full construction is not visible in the portion provided. Supporting exported parsers include `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, `andaCognitionFromEnv`, `embedCacheFromEnv`, `resolveLightragQueryMode`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `parseFabricConfig`, `tokenConfig`, `tokenEnvName`, `fabricModeEnvName`, `anonymousBridge`, `tokenedSurfaces`, `loadRagMachineSettings`, and `assertGreptimeEnforceBoot`. Exported types include `SubstrateConfig`, `LightragConfig`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `DocsBackend`, `WarehouseFeatureMode`, `AndaMode`, `RailwayHostingConfig`, `GreptimeConfig`, `SloNotifySettings`, `ConfigProbes`, and `RagMachineSettings`. Exported constants include `DOCS_BACKENDS`, defaults for timeouts, batches, TTLs, database names, desktop and SLO paths, skills repositories, and `DEFAULT_RAG_MACHINE_SETTINGS`. `ConfigError` is the exported error type thrown by strict parsers. Internally, `resolveDocsBackend` calls `lightragFromEnv`, `railwayHostingFromEnv` also calls `lightragFromEnv`, and the visible start of `loadConfig` calls helpers including `resolveDocsBackend`, `tokenConfig`, `loadDbEndpointSettings`, `cacheSettings`, `loadCachePreloadSettings`, and `loadPlanningSettings`.

## Contracts

Most service parsers return `null` when their URL variable is unset or blank after trimming, and strip trailing slashes from URLs. Unrecognised feature-mode values generally fall back to `off`: `warehouseFeatureMode` accepts only `shadow` or `enforce`, and `AndaConfig.mode` does the same. Per-feature Anda modes follow the global mode when unset, accept `off`, `shadow`, or `enforce`, and otherwise become `off`. `andaLedgerThreshold` accepts a finite number in `0..1`, otherwise `DEFAULT_ANDA_LEDGER_THRESHOLD`. `resolveLightragQueryMode` returns `mode: null` for unset, blank, or unrecognised values, setting `rejected: true` only for an unrecognised non-blank value. `resolveDocsBackend` defaults to `lightrag` when `lightragFromEnv` is non-null and `index` otherwise; an unrecognised `SUBSTRATE_DOCS_BACKEND` returns that default plus the raw rejected value. `docIndexEnabled` requires both `docsBackend === "index"` and `docsBackendDefaulted === false`. `railwayHostingFromEnv` returns `null` only when no Railway identifiers, LightRAG URL, or project value are present. `parseFabricConfig` throws `ConfigError` for an unknown fabric mode, a non-64-hex root fingerprint, any engaged mode without a fingerprint, an invalid `SUBSTRATE_FABRIC_URL`, a non-origin URL, or `enforce` combined with non-loopback HTTP. `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` suffix is not in `SURFACES` or when one token value appears under two different variables; within one variable it de-duplicates values split on whitespace or commas. `readSkills`, `readSolana`, `readEvmAnchor`, and `readAnchorSignerSet` do not throw for invalid values; they record a `problem` or `signerSetProblem` string instead. The visible portion of `loadConfig` throws `ConfigError` when `SUBSTRATE_PORT` exceeds 65535 and when cache preload is requested while the cache is off in the non-refused case.

## Connections

`packages/mcp-server/src/config.ts` imports loaders, parsers, constants, and types from many sibling modules, including `analytics-settings.ts`, `fabric-auth.ts`, `cognition-settings.ts`, `memory-quota.ts`, `planes/plane-kit.ts`, `planes/cloud-settings.ts`, `write-guard.ts`, `recall-enhance.ts`, `planes/plane-settings.ts`, `planes/superset.ts`, `planes/spacetime.ts`, `gpc/settings.ts`, `r2.ts`, `evm-anchor.ts`, `brief-profile.ts`, `admission.ts`, `db-endpoints.ts`, `anda/write-admission.ts`, `docs-ingest.ts`, `hindsight-inventory.ts`, `lease.ts`, `planes/nats.ts`, `jetstream-lag.ts`, `legacy-env.ts`, `linear.ts`, `memory-contradiction.ts`, `memory-policy.ts`, `memory-recall.ts`, `greptime-mode.ts`, `notion.ts`, `planes/docs-wire.ts`, `planes/lightrag.ts`, `railway.ts`, `planes/hindsight.ts`, `recall-snapshot.ts`, `tandem-recall.ts`, `planning/config.ts`, `anda/ledger-submit.ts`, `planning/steering.ts`, `planning/steering-store.ts`, `planning/baseline-store.ts`, `planning/observer.ts`, `retain-outbox.ts`, `event-buffer.ts`, `types.ts`, `worktree-registry.ts`, `repo-scope.ts`, and `memory-scope.ts`, plus numerous phase-specific modules. External package imports shown are `@​substrate/ledger`, `@​substrate/corpus`, `@​substrate/observability`, and `node:crypto`.

## Review notes

Check any new environment variable for its unset, blank, malformed, and out-of-range behaviour, since this file mixes throw-on-error parsers (`parseFabricConfig`, `tokenConfig`, several `*OrRefuse` helpers) with fallback parsers (the `*FromEnv` service loaders). Verify precedence rules when touching URL selection: `ANDA_NEXUS_URL` wins over `ANDA_BRAIN_URL` in `andaUrlFrom`, and `SUBSTRATE_LIGHTRAG_URL` overrides the base LightRAG URL in `railwayHostingFromEnv`. Review changes to `SURFACES`-derived names carefully because `tokenEnvName`, `fabricModeEnvName`, and `tokenConfig` all derive variable names from surface names. When adding a `SubstrateConfig` field, confirm the corresponding loader is wired in the unseen remainder of `loadConfig` and that defaults match the field's documented variable. Check that error messages and problem strings continue to name variables and rules rather than raw values, as the visible strict parsers do.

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

- `packages/mcp-server/src/config.ts`
