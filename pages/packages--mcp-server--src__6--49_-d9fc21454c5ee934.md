<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/49)","sourcesHash":"94940fb74fabff63cb1b67083410a6d50ec656364366cc956cee438f31951696","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/config.ts` defines environment-derived configuration types and parsers for the MCP server, including the central `SubstrateConfig` shape.

## Interface

Exported parsers accepting an env map defaulting to `process.env` include `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, `andaCognitionFromEnv`, `embedCacheFromEnv`, `railwayHostingFromEnv`, `resolveLightragQueryMode`, `resolveDocsBackend`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `parseFabricConfig`, `tokenConfig`, `loadRagMachineSettings`, `assertGreptimeEnforceBoot`, and `loadConfig`. `loadConfig` also takes optional `ConfigProbes`; its body is truncated in this part after the `SUBSTRATE_PORT` range check, so its full returned construction is not described here.

Other exported helpers are `docIndexEnabled`, `anonymousBridge`, `tokenedSurfaces`, `tokenEnvName`, and `fabricModeEnvName`. Within the shown code, `lightragFromEnv` is called by `resolveDocsBackend` and `railwayHostingFromEnv`; `resolveDocsBackend`, `parseGreptimeRecallMode`-related greptime checking, `loadDbEndpointSettings`, `tokenConfig`, `cacheSettings`, `loadPlanningSettings`, and other loaders are called by the visible start of `loadConfig`. External callers are not shown.

Exported types and constants include `SubstrateConfig`, `LightragConfig`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `DocsBackend`/`DOCS_BACKENDS`, `WarehouseFeatureMode`, `AndaMode`, `RagMachineSettings`, `SloNotifySettings`, `ConfigProbes`, `ConfigError`, and defaults such as `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_DATABEND_TIMEOUT_MS`, `DEFAULT_ANDA_TIMEOUT_MS`, `DEFAULT_SLO_CHECKPOINT_PATH`, `DEFAULT_SKILLS_REPO`, and `DEFAULT_DESKTOP_DIR`. The shown `SubstrateConfig` declares fields for endpoints, tokens, docs planes, recall, planning, steering, event features, admission, SLOs, and many optional feature settings.

## Contracts

Missing primary URLs make `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, and `andaFromEnv` return `null`; `andaFromEnv` prefers `ANDA_NEXUS_URL` over `ANDA_BRAIN_URL`. Several numeric settings use `boundedInt`, whose definition is not in this part, with stated fallback values and ranges at call sites, for example TEI timeout `100..120_000`, TEI batch `1..512`, and Anda timeout `100..120_000`. TEI dimension is accepted only when it matches digits and is `1..8192`.

Warehouse and Anda mode parsing maps only recognised `shadow`/`enforce` spellings, case-insensitively after trimming, to those modes; other values become `off`. `andaLedgerThreshold` accepts only finite numbers in `0..1`, otherwise using `DEFAULT_ANDA_LEDGER_THRESHOLD`. `resolveDocsBackend` returns `rejected` for an unrecognised `SUBSTRATE_DOCS_BACKEND` and falls back to `index` when no LightRAG URL is configured, otherwise `lightrag`; `docIndexEnabled` is true only for `docsBackend === "index"` with `docsBackendDefaulted` false.

`railwayHostingFromEnv` returns `null` only when token, project, environment, service, private-domain, effective URL, and project override are all absent. Its `lightrag` field uses the `SUBSTRATE_LIGHTRAG_*` URL override before the base LightRAG URL.

`parseFabricConfig` throws `ConfigError` for an unknown fabric mode, a malformed root fingerprint, any engaged mode without a root fingerprint, a malformed `SUBSTRATE_FABRIC_URL`, a non-origin or credential-bearing URL, and `enforce` combined with non-loopback plain HTTP. `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` key names no surface in `SURFACES` or when one token value appears under two different token variables. Several internal wrappers — `repoScopeOrRefuse`, `memoryDigestOrRefuse`, `sessionShadowOrRefuse`, `capabilityRoutingOrRefuse`, `artefactsOrRefuse`, `skillLendingOrRefuse`, `fsmBindingsOrRefuse`, `crewPhaseRequiresOrRefuse`, `guestTenantsOrRefuse`, and `memoryScopeOrRefuse` — convert a failed parse result into `ConfigError`.

By contrast, internal `readSkills`, `readEvmAnchor`, and `readSolana` record problems in returned fields rather than throwing in the shown code. `readAnchorSignerSet` returns a null set plus a problem string for empty or invalid signer sets. `allowAnonymousFrom` treats `1|true|yes` as true, `0|false|no` as false, and otherwise returns whether the token count is zero. `assertGreptimeEnforceBoot` rethrows failures from `assertGreptimeEnforceAllowed` as `ConfigError`.

## Connections

This file imports loaders, parsers, types, and constants from many sibling modules under `packages/mcp-server/src`, including `analytics-settings.ts`, `fabric-auth.ts`, `cognition-settings.ts`, `memory-quota.ts`, `planes/plane-kit.ts`, `planes/cloud-settings.ts`, `write-guard.ts`, `recall-enhance.ts`, `planes/plane-settings.ts`, `planes/superset.ts`, `planes/spacetime.ts`, `gpc/settings.ts`, `r2.ts`, `db-endpoints.ts`, `anda/write-admission.ts`, `docs-ingest.ts`, `env-flag.ts`, `lease.ts`, `planes/nats.ts`, `memory-policy.ts`, `memory-recall.ts`, `greptime-mode.ts`, `planes/docs-wire.ts`, `planes/lightrag.ts`, `railway.ts`, `planes/hindsight.ts`, `recall-snapshot.ts`, `tandem-recall.ts`, `planning/config.ts`, `anda/ledger-submit.ts`, `planning/steering.ts`, and numerous phase-specific modules. It also imports from `@​substrate/ledger`, `@​substrate/corpus`, `@​substrate/observability`, and `node:crypto`. Some referenced helpers, including `boundedInt`, `loadDbEndpointSettings`, `cacheSettings`, and `loadCachePreloadSettings`, are used but not defined in the shown part.

## Review notes

Check that any new environment variable follows the surrounding pattern shown here: trim input, define the unset behaviour, and choose explicitly between returning `null`, falling back to a default, recording a `problem` or `rejected` field, or throwing `ConfigError`. Verify changed bounds in `boundedInt` and regex-based parsers, mode spellings that must remain fail-closed to `off`, and URL normalisation such as trailing-slash removal. For token or fabric changes, check duplicate-token detection, unknown-surface handling, fingerprint requirements, and URL restrictions in `parseFabricConfig`. For `SubstrateConfig` field additions, confirm the corresponding construction in the unseen remainder of `loadConfig` and any boot-warning handling, which are not visible in this part.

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
