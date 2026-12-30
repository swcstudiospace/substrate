<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/52)","sourcesHash":"5fa47f246e1055b2d7436780c18b1fc1bf2c429b0c78c22524c3d0e890985f27","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice parses environment variables into the server's typed configuration and provides an operator-run script that seeds the hosted conformance runner.

## Interface

- In `packages/mcp-server/src/config.ts` (part 2 only), `loadConfig(env = process.env, probes = {})` assembles and returns a `SubstrateConfig`; within the shown code it calls `assertGreptimeEnforceBoot`, `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, and many other loaders whose definitions are not in this part.
- Other exports from the same part include `tokenConfig`, `anonymousBridge`, `tokenedSurfaces`, `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperator`, `isOperatorFor`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `bootFabricDataplane`, `parseRedisUrl`, `loadMentalModelConfig`, the warning functions `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`, plus constants and types such as `DEFAULT_DESKTOP_DIR`, `RagMachineSettings`, `DEFAULT_RAG_MACHINE_SETTINGS`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, `CorpusSettings`, `CORPUS_*_BOUNDS`, `FabricDataplaneSettings`, `DocsReflectSettings`, `DOCS_RERANK_MODES`, `ReconcileSettings`, `CachePreloadSettings`, `EventBusSettings`, `RequestPathSettings`, `DbEndpointSettings`, and `MentalModelSettings`. No caller for most of these is shown in this part.
- `packages/mcp-server/src/conformance-seed-run.ts` exports nothing; it is a top-level executable that calls `loadConfig()` with no arguments.

## Contracts

- `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` variable names no surface in `SURFACES`, when a value is set for the anonymous surface, or when the same value appears under two different variables; repeats under one variable are deduplicated via `Set`.
- Several loaders in `loadConfig` throw `ConfigError` on invalid input, including `steeringAnonymousOrRefuse`, `dataplaneSurfacesOrRefuse`, `dataplaneRunnersOrRefuse`, `guestTenantsOrRefuse`, `memoryScopeOrRefuse`, the cache-preload/cache-enabled check, and a `SUBSTRATE_PORT` result above 65535 from `legacyNumberOrRefuse`.
- Other parsers fall back instead of throwing and carry the rejected value for a warning function: `memoryExpiryFromEnv` falls back to `report`, `hashVersionFromEnv` to `v1`, `memoryLifecycleFromEnv` to `report`, `eventIdempotencyFromEnv` to `off`, and `skillsGovernanceFromEnv` to `off` (truncating the rejected value to 40 characters).
- `loadRagMachineSettings`, `loadDocsRetrievalWeight`, `positiveOr`, `nonNegativeOr`, `unitIntervalOr`, and `clampedIntOr` substitute defaults or clamp out-of-range numeric input rather than throwing; `wholeNumberOrRefuse`, `legacyNumberOrRefuse`, `natsStreamMaxBytesFrom`, `cacheWholeNumberOr`, and `breakerPolicyOf` throw `ConfigError` instead.
- `loadDbEndpointSettings` throws `ConfigError` for a plaintext cloud endpoint, for a cloud endpoint on an authoritative plane, and, under `enforce` policy, for any `direct` endpoint class; `parseRedisUrl` returns a `refused` result for a `direct` Redis endpoint rather than throwing, and `cacheSettings` then leaves the cache disabled.
- `configuredMatch` hashes every configured candidate with SHA-256 and compares with `timingSafeEqual` without returning on the first match; `surfaceForToken` returns `null` for a missing or unmatched bearer.
- `isOperator` returns `true` when there are no surface tokens, anonymous access is allowed, and no operator tokens exist; otherwise it requires a match in `operatorTokens` whose surface is not a swarm surface, not a guest surface, and not `substrate`. `operatorSurfaces` applies the swarm and `substrate` exclusions but not the guest exclusion.
- `packages/mcp-server/src/conformance-seed-run.ts` exits with code 2 on any argument or when `SUBSTRATE_PG_URL` or `GREPTIME_URL` is unset, and exits with code 1 if any `emitNote` call collected a failure after the registrations and evaluations completed.

## Connections

- `packages/mcp-server/src/config.ts` (part 2) references identifiers defined outside this part, including `ConfigError`, `SURFACES`, `FEATURE_SURFACES`, `ANONYMOUS_SURFACE`, `SWARM_SURFACES`, `isGuestSurface`, `isSwarmSurface`, `envFlag`, `boundedInt`, `parseGreptimeRecallMode`, `greptimeEvidenceRow`, `assertGreptimeEnforceAllowed`, `loadDbEndpointSettings` helpers such as `classifyEndpoint`, `cloudEndpoint`, and `parseCloudSuffixes`, numerous `load*Settings`/`parse*`/`*FromEnv` functions, and Node's `createHash` and `timingSafeEqual`.
- `packages/mcp-server/src/conformance-seed-run.ts` imports `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, seed constants from `packages/mcp-server/src/loop-conformance-seed.ts`, `UT_LOOP_CONTRACT` from `packages/mcp-server/src/loop-conformance.fixtures.ts`, and types from `packages/mcp-server/src/loop-contract-registry.ts` and `packages/mcp-server/src/loop-conformance.ts`; it uses `substrate.index` for migrations, the contract registry, and conformance submission/evaluation.

## Review notes

- Check any new env variable for which failure mode it follows — `ConfigError` at boot, silent default/clamp, or fallback plus a `*Rejected` field surfaced by a warning function — and keep that choice consistent across the change.
- Check changes to `tokenConfig`, `configuredMatch`, `isOperator`, and `operatorSurfaces` together, since surface attribution, operator authority, and the swarm/guest/`substrate` exclusions are enforced in different places.
- Check numeric parsers (`legacyNumberOrRefuse`, `wholeNumberOrRefuse`, `clampedIntOr`, `positiveOr`, `nonNegativeOr`, `unitIntervalOr`) for blank, fractional, negative, and over-range inputs, because they differ in whether they truncate, clamp, default, or throw.
- In `packages/mcp-server/src/conformance-seed-run.ts`, check that exit codes, the `substrate` surface and `conformance-seed` runtime payload on emitted notes, and the printed JSON verdict fields stay aligned with any change to registration or evaluation calls.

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
