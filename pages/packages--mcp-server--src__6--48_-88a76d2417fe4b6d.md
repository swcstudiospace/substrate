<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/48)","sourcesHash":"93dc9fb0c24c773cac27f48f49c765bb8c79ec50e2817a4b39377e29c9398eb6","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/config.ts` defines environment-derived configuration types, defaults, and parsers that populate the central `SubstrateConfig`.

## Interface

- Exported constants and defaults include `DEFAULT_HERMES_LINEAR_URL`, `DEFAULT_DOD_GATE_TIMEOUT_MS`, `DOCS_BACKENDS`, `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_TEI_BATCH`, `DEFAULT_EMBED_CACHE_TTL_S`, `DEFAULT_DATABEND_TIMEOUT_MS`, `DEFAULT_DATABEND_FRESHNESS_S`, `DEFAULT_DATABEND_DATABASE`, `DEFAULT_ANDA_TIMEOUT_MS`, `DEFAULT_ANDA_LEDGER_THRESHOLD`, `DEFAULT_LIGHTRAG_POLL_MS`, `DEFAULT_LIGHTRAG_PLANNING_ROOTS`, `DEFAULT_SLO_CHECKPOINT_PATH`, `DEFAULT_SKILLS_REPO`, `DEFAULT_SKILLS_REMOTE_URL`, `DEFAULT_SKILLS_STATE`, `DEFAULT_SKILLS_GH`, `DEFAULT_DESKTOP_DIR`, and `DEFAULT_RAG_MACHINE_SETTINGS`.
- Exported types include `DocsBackend`, `LightragConfig`, `TeiConfig`, `DatabendConfig`, `WarehouseFeatureMode`, `AndaMode`, `AndaConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SubstrateConfig`, `SloNotifySettings`, `ConfigProbes`, and `RagMachineSettings`.
- Exported parsers include `resolveLightragQueryMode`, `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, `tokenConfig`, `anonymousBridge`, `tokenedSurfaces`, `loadRagMachineSettings`, `assertGreptimeEnforceBoot`, and `loadConfig`.
- `ConfigError` is the exported error type thrown by strict parsers. Within this source, `resolveLightragQueryMode` is called by `lightragFromEnv`; `lightragFromEnv` is called by `resolveDocsBackend` and `railwayHostingFromEnv`; `parseFabricConfig`, `tokenConfig`, and the `*OrRefuse` helpers feed `loadConfig`. External callers are not shown.

## Contracts

- Several service parsers return `null` when their primary URL is absent after trimming and stripping trailing slashes: `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, and `railwayHostingFromEnv`.
- Many invalid numeric or mode values fall back to defaults or `off` rather than throwing, including TEI, Databend, Anda, warehouse-feature, embed-cache, and RAG-machine settings.
- Rejected values are preserved for reporting where the interface provides for it: `resolveLightragQueryMode` returns `rejected`, `resolveDocsBackend` returns `rejected`, and `SubstrateConfig` carries fields such as `docsBackendRejected`, `lightragQueryModeRejected`, `agentSkillsRootRejected`, `desktopDirRejected`, and similar `*Rejected` or `problem` fields.
- `docIndexEnabled` requires both `docsBackend === "index"` and `docsBackendDefaulted === false`.
- `parseFabricConfig` throws `ConfigError` for an unknown fabric mode, a malformed root fingerprint, an engaged mode without a fingerprint, an invalid `SUBSTRATE_FABRIC_URL`, a non-origin URL, or `enforce` combined with non-loopback HTTP. It writes a warning to stderr for non-loopback HTTP when no surface is `enforce`.
- `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` variable names no known surface or when the same token value appears under two different surfaces. Duplicate values under one variable are de-duplicated by `Set`.
- Internal helpers `readSkills`, `readEvmAnchor`, `readSolana`, and `readAnchorSignerSet` return `problem` or `signerSetProblem` strings instead of throwing. Malformed EVM anchor input sets `problem` and uses quorum `2` unless the value is exactly `"1"`.
- The visible start of `loadConfig` calls `assertGreptimeEnforceBoot`, throws `ConfigError` when cache preload is enabled while the cache is disabled, and throws `ConfigError` when the parsed port exceeds `65535`.

## Connections

- This source imports parsers and types from many sibling modules, including `analytics-settings.ts`, `fabric-auth.ts`, `cognition-settings.ts`, `memory-quota.ts`, `planes/plane-kit.ts`, `planes/cloud-settings.ts`, `write-guard.ts`, `recall-enhance.ts`, `planes/plane-settings.ts`, `planes/superset.ts`, `planes/spacetime.ts`, `gpc/settings.ts`, `r2.ts`, `db-endpoints.ts`, `admission.ts`, `planning/config.ts`, `planning/steering.ts`, `types.ts`, and numerous feature-gated modules.
- It also imports from `node:crypto`, `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`.

## Review notes

- Check that new environment variables follow the established split: lenient parsers fall back to a default or `off`, while security- or scope-related parsers throw `ConfigError` or surface a `problem` field.
- Check that URL parsers still trim whitespace, strip trailing slashes, and return `null` when unconfigured.
- Check that rejected values are carried in the designated `*Rejected`, `*Problem`, or `problem` fields rather than silently replaced.
- Check that changes to `tokenConfig` preserve the duplicate-token refusal and that messages name variables rather than values.
- Check that changes to `parseFabricConfig` preserve the fingerprint requirement and the loopback/HTTPS restrictions for `enforce`.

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
