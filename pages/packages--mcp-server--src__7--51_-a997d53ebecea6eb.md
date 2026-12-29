<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/51)","sourcesHash":"5fa47f246e1055b2d7436780c18b1fc1bf2c429b0c78c22524c3d0e890985f27","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase parses environment-derived configuration for the MCP server and provides an operator-run script that seeds the hosted conformance runner.

## Interface

- `packages/mcp-server/src/config.ts` exports `loadConfig(env, probes)`, which assembles a `SubstrateConfig` from environment variables, plus specialised loaders: `tokenConfig`, `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, and `loadMentalModelConfig`.
- It also exports token and authorisation helpers `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, and `isReviewToken`; predicates `anonymousBridge` and `tokenedSurfaces`; `assertGreptimeEnforceBoot`; `bootFabricDataplane(settings, start)`; `parseRedisUrl`; and warning builders `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`.
- Exported constants and types include `DEFAULT_DESKTOP_DIR`, `RagMachineSettings`, `DEFAULT_RAG_MACHINE_SETTINGS`, `HASH_VERSIONS`/`HashVersion`, `MEMORY_LIFECYCLE_MODES`/`MemoryLifecycleMode`, `SKILLS_GOVERNANCE_MODES`/`SkillsGovernanceMode`, `CorpusSettings` and its `CORPUS_*_BOUNDS`, `FabricDataplaneSettings`, `DocsReflectSettings`, `DOCS_RERANK_MODES`/`DocsRerankMode`, `ReconcileSettings`, `CachePreloadSettings`, `EventBusSettings`, `RequestPathSettings`, `ContextualRecallSettings`, `DbEndpointPolicy`, `DbEndpointSettings`, `DEFAULT_BUDGETS`, `MAX_MENTAL_MODELS`, `MentalModelRef`, and `MentalModelSettings`.
- `packages/mcp-server/src/conformance-seed-run.ts` exports nothing; within the given source, `loadConfig` is called by that script, and no caller is shown for the other exports.

## Contracts

- Several loaders throw `ConfigError` on invalid input: `tokenConfig` throws for an unknown `SUBSTRATE_TOKEN_*` surface, a token for the anonymous surface, or the same token value under two surfaces; `dataplaneSurfacesOrRefuse`, `dataplaneRunnersOrRefuse`, `guestTenantsOrRefuse`, `memoryScopeOrRefuse`, and `steeringAnonymousOrRefuse` similarly throw; `loadConfig` throws for an out-of-range `SUBSTRATE_PORT`, for cache preload requested while the cache is off in specified states, and via `assertGreptimeEnforceBoot` when Greptime enforce mode lacks evidence.
- Other parsers fall back instead of throwing and record the rejected value for a boot warning: `memoryExpiryFromEnv`, `hashVersionFromEnv`, `memoryLifecycleFromEnv`, `eventIdempotencyFromEnv`, and `skillsGovernanceFromEnv` return a default mode with a `*Rejected` field, consumed by the corresponding `*ConfigWarnings` functions.
- Numeric helpers enforce their own failure behaviour: `nonNegativeOr`, `positiveOr`, `positiveNumberOr`, and `unitIntervalOr` return fallbacks for invalid values; `clampedIntOr` requires a whole-number string before clamping; `wholeNumberOrRefuse` and `legacyNumberOrRefuse` throw `ConfigError` for non-numeric or negative input; `loadReconcileSettings` clamps interval and window after that check.
- `loadFabricDataplaneSettings` throws `ConfigError` when NATS mode is not `off` and `natsUrlFrom` returns null, and `natsUrlFrom` returns null for blank, unparsable, wrong-protocol, hostless, or plaintext non-loopback URLs.
- `loadEventBusSettings` throws for a mode other than `on`/`off`, and returns `enabled: false` with an `offReason` when the cache endpoint is refused, unset, or cache is disabled.
- `configuredMatch` digests the presented value and every candidate with SHA-256 and uses `timingSafeEqual` without early exit on a match; `isOperator` returns false for swarm, guest, and `substrate` surfaces even when listed, and `unmappedBearer` distinguishes a missing token from an unconfigured one.

## Connections

- `packages/mcp-server/src/config.ts` in this excerpt calls helpers and constants not defined in the shown text, including `ConfigError`, `SURFACES`, `FEATURE_SURFACES`, `ANONYMOUS_SURFACE`, `isGuestSurface`, `isSwarmSurface`, `steeringAnonymousMode`, `parseGuestTenants`, `memoryScopeFromEnv`, `greptimeEvidenceRow`, `parseGreptimeRecallMode`, `assertGreptimeEnforceAllowed`, `loadDbEndpointSettings` internals such as `classifyEndpoint` and `cloudEndpoint`, and numerous `*FromEnv`/`load*Settings` functions invoked inside `loadConfig`.
- `packages/mcp-server/src/conformance-seed-run.ts` imports `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, seed data from `packages/mcp-server/src/loop-conformance-seed.ts` and `packages/mcp-server/src/loop-conformance.fixtures.ts`, and types from `packages/mcp-server/src/loop-contract-registry.ts` and `packages/mcp-server/src/loop-conformance.ts`.

## Review notes

- Check that any new environment variable follows the existing pattern in `loadConfig`: parse, apply the throw-or-fallback decision, and add a warning builder if it records a rejected value.
- When touching token or operator logic, verify the cross-checks between `tokenConfig`, `isOperator`, `operatorSurfaces`, and `configWarnings`, including swarm, guest, and `substrate` exclusions and stranded operator tokens.
- Verify warning strings name variables, surfaces, or bounded mode values rather than token values, and that `skillsGovernanceFromEnv` still truncates the rejected value to 40 characters.
- For `packages/mcp-server/src/conformance-seed-run.ts`, check exit behaviour: usage errors and missing `SUBSTRATE_PG_URL`/`GREPTIME_URL` exit 2, emit failures are collected and cause exit 1 after the JSON verdict is printed, and migrations run before registry and conformance writes.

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
- `packages/mcp-server/src/conformance-seed-run.ts`
