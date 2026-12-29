<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/51)","sourcesHash":"294ecc6a2725be74ee8cd8a065f4d57709260dacfbdfcae6086841a6f64c63c2","sourceSha":"ced5ee01e5ac29110fb32c89ba7cb2315867fc1e","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part parses environment configuration into the server's boot config and provides an operator-run script that seeds the hosted conformance runner.

## Interface

In `packages/mcp-server/src/config.ts`, the main entry is `loadConfig(env = process.env, probes = {})`, which returns a `SubstrateConfig` assembled from dozens of `SUBSTRATE_*`, `GREPTIME_*`, `HINDSIGHT_*` and related variables. Other exported parsers include `tokenConfig`, `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadMentalModelConfig` and `assertGreptimeEnforceBoot`. Exported auth helpers are `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperator`, `isOperatorFor`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `anonymousBridge` and `tokenedSurfaces`. Boot-warning exports include `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings` and `hindsightConfigWarnings`, plus mode constants such as `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, `DOCS_RERANK_MODES` and defaults such as `DEFAULT_DESKTOP_DIR`, `DEFAULT_RAG_MACHINE_SETTINGS`, `DEFAULT_BUDGETS` and corpus bounds. `packages/mcp-server/src/conformance-seed-run.ts` exports nothing; run directly, it calls `loadConfig()` from `packages/mcp-server/src/config.ts`.

## Contracts

`loadConfig` throws `ConfigError` for values that must refuse boot, including an out-of-range or non-numeric `SUBSTRATE_PORT`, unknown `SUBSTRATE_DATAPLANE_SURFACES` names, non-runner `SUBSTRATE_DATAPLANE_RUNNERS` names, invalid guest tenants, invalid memory scope and cache preload enabled while the cache is off. `tokenConfig` throws when a `SUBSTRATE_TOKEN_*` variable names no known surface, when the anonymous surface has a token, or when one token value appears under two surfaces; repeats within one variable are de-duplicated. Many other parsers never throw: `loadRagMachineSettings`, `nonNegativeOr`, `positiveOr`, `unitIntervalOr`, `loadDocsReflectSettings`, `loadCorpusSettings` and `loadDocsRetrievalWeight` fall back to defaults or clamp, while `memoryExpiryFromEnv`, `hashVersionFromEnv`, `memoryLifecycleFromEnv`, `eventIdempotencyFromEnv` and `skillsGovernanceFromEnv` keep a safe default and store the rejected value for a warning. `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings` and breaker policy parsing throw on malformed whole numbers or modes. `allowAnonymousFrom` returns true only for `1|true|yes`, false for `0|false|no`, and otherwise `tokenCount > 0`. `isOperator` returns true on a bare local run with no tokens, allows anonymous and no operator tokens, but excludes swarm, guest and `substrate` surfaces once named; `configuredMatch` digests every candidate with SHA-256 and `timingSafeEqual` without early exit. In `packages/mcp-server/src/conformance-seed-run.ts`, any argument exits 2, missing `SUBSTRATE_PG_URL` or `GREPTIME_URL` exits 2, and any emit failure after writes exits 1.

## Connections

`packages/mcp-server/src/config.ts` (part 2 of 2 only) references identifiers defined elsewhere or in the unseen part, including `SURFACES`, `FEATURE_SURFACES`, `ConfigError`, `SubstrateConfig`, `parseGuestTenants`, `memoryScopeFromEnv`, `parseGreptimeRecallMode`, `loadDbEndpointSettings`, `cacheSettings` and many `*FromEnv` loaders, so their behaviour is not described here. `packages/mcp-server/src/conformance-seed-run.ts` depends on `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, seed data from `packages/mcp-server/src/loop-conformance-seed.ts` and `packages/mcp-server/src/loop-conformance.fixtures.ts`, and types from `packages/mcp-server/src/loop-contract-registry.ts` and `packages/mcp-server/src/loop-conformance.ts`.

## Review notes

Check that new env vars follow the existing split between refuse-boot `ConfigError` cases and fallback-plus-warning cases, and that warnings name variables, surfaces or rejected mode values rather than token values. Verify token changes preserve duplicate-across-surfaces refusal, anonymous-surface refusal, and the swarm, guest and `substrate` operator exclusions in `isOperator` and `operatorSurfaces`. Confirm numeric helpers keep their distinct semantics: clamped, floored, positive, non-negative and legacy `Number()` parsing are not interchangeable. For `packages/mcp-server/src/conformance-seed-run.ts`, check that registration order, mapping registration, both table submissions and evaluations, JSON output fields and the exit-1-on-emit-failure path remain intact.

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
