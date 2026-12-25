<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/47)","sourcesHash":"9fc84f31677b9856360544b76bf4d3d1453ce8f0690cdd04e91a68f8b244a1bf","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/config.ts` defines the MCP server's environment-derived configuration types, defaults, and per-subsystem loaders.

### Interface

- Backend reach loaders returning `null` when unconfigured: `lightragFromEnv` (`LightragConfig`), `teiFromEnv` (`TeiConfig`), `databendFromEnv` (`DatabendConfig`), `andaFromEnv` (`AndaConfig`), `railwayHostingFromEnv` (`RailwayHostingConfig`).
- Mode and selection helpers: `resolveLightragQueryMode`, `resolveDocsBackend`, `docIndexEnabled`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `embedCacheFromEnv`, `loadRagMachineSettings`.
- Identity and auth helpers: `tokenConfig`, `tokenEnvName`, `anonymousBridge`, `tokenedSurfaces`, `ConfigError`.
- Central entry point `loadConfig(env, probes)` returning `SubstrateConfig`; its body is truncated in the given source, so only its opening checks are visible. `assertGreptimeEnforceBoot` re-checks a hand-built config.
- Large exported types including `SubstrateConfig`, `DocsBackend`, `WarehouseFeatureMode`, `AndaMode`, `RagMachineSettings`, `SloNotifySettings`, `ConfigProbes`, plus constants such as `DOCS_BACKENDS`, `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_DATABEND_DATABASE`, `DEFAULT_SLO_CHECKPOINT_PATH`, `DEFAULT_SKILLS_REPO`, `DEFAULT_DESKTOP_DIR`, and `DEFAULT_RAG_MACHINE_SETTINGS`.
- Internal callers shown: `lightragFromEnv` calls `resolveLightragQueryMode`; `resolveDocsBackend` and `railwayHostingFromEnv` call `lightragFromEnv`; `loadConfig` calls `resolveDocsBackend`, `tokenConfig`, and other loaders. No external call sites are shown.

### Contracts

- URL loaders trim whitespace, strip trailing slashes, and return `null` on blank URL: `LIGHTRAG_URL`, `TEI_URL`, `DATABEND_URL`, `ANDA_NEXUS_URL`/`ANDA_BRAIN_URL` (Nexus wins), plus `SUBSTRATE_LIGHTRAG_URL` override in `railwayHostingFromEnv`.
- Numeric inputs go through `boundedInt` or local parsers with explicit ranges and defaults, e.g. TEI timeout 100–120000 ms, TEI dimension only matching `^\d+$` within 1–8192, Anda ledger threshold only finite values in 0–1, LightRAG query timeout 1000–240000 ms.
- Mode parsing is closed: `warehouseFeatureMode` and `AndaConfig.mode` accept only `shadow`/`enforce`, otherwise `off`; per-feature Anda modes fall back to the global mode when unset and to `off` on unrecognised values; `andaCognitionFromEnv` booleans are true only for exactly `on`.
- `resolveDocsBackend` defaults to `index` when no LightRAG URL is present, otherwise `lightrag`; an unrecognised `SUBSTRATE_DOCS_BACKEND` returns the default with `rejected` carrying the raw value. `docIndexEnabled` requires `docsBackend === "index"` and `!docsBackendDefaulted`.
- `tokenConfig` throws `ConfigError` for a `SUBSTRATE_TOKEN_*` key naming no surface in `SURFACES`, and for the same token value listed under two surfaces; duplicates within one variable are deduplicated via `Set`.
- Several `*OrRefuse` helpers throw `ConfigError` on malformed input: `repoScopeOrRefuse`, `memoryScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, `crewPhaseRequiresOrRefuse`, `guestTenantsOrRefuse`.
- Other parsers record problems instead of throwing in the visible code: `readSkills`, `readEvmAnchor`, `readSolana`, and `readAnchorSignerSet` set `problem`/`signerSetProblem` fields and return partial configs.
- `readHandoffKeys` inserts the previous key before the active key, so the active key wins on identical key id; `handoffKeyId` is `null` when no active key is set.
- `allowAnonymousFrom` returns true for `1|true|yes`, false for `0|false|no`, and otherwise `tokenCount =[redacted] 0`.
- Visible `loadConfig` behaviour: it runs the Greptime enforce check first, throws `ConfigError` when cache preload is requested while the cache is off under the stated condition, and throws `ConfigError` when the parsed `SUBSTRATE_PORT` exceeds 65535.

### Connections

- Node built-in: `node:crypto` (`createHash`, `timingSafeEqual` imported; use not shown in this part).
- Workspace packages: `@​substrate/ledger` (RPC URL guards, `EVM_NETWORKS`, signer-set parsing), `@​substrate/corpus` (`loadSloThresholds`), `@​substrate/observability` (breaker settings, admission classes).
- Many sibling modules under `packages/mcp-server/src`, including `analytics-settings.ts`, `cognition-settings.ts`, `memory-banks.ts`, `memory-quota.ts`, `write-guard.ts`, `recall-enhance.ts`, `r2.ts`, `brief-profile.ts`, `admission.ts`, `db-endpoints.ts`, `lease.ts`, `types.ts`, and subdirectories `planes/`, `anda/`, `gpc/`, `planning/`, and `insights/`.

### Review notes

- Check any new environment variable against both its type field on `SubstrateConfig` and its parsing path, including default, bounds, and whether failure is `off`, a recorded `rejected`/`problem`, or a thrown `ConfigError` — all three styles coexist here.
- Check mode parsers for typo behaviour: several silently map unknown values to `off`, while `resolveDocsBackend` surfaces `rejected`; keep that distinction intentional.
- Check token changes against `tokenConfig`'s cross-surface collision throw and `tokenEnvName`'s surface-to-suffix mapping.
- Check URL and secret-bearing fields (`apiKey`, `password`) only for presence/absence handling in the loaders; the given source shows construction, not downstream handling.
- Check changes to `loadConfig`'s early gates (Greptime enforce, cache-preload/cache-off, port range) for ordering, since they run before the returned object is built.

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
