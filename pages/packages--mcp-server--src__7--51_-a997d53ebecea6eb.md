<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/51)","sourcesHash":"3e01328a0b7947b67e4a43168ca52d60615f48eda5c559c8954feefdff89cf50","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase parses environment configuration into a typed boot config and provides an operator-run script for seeding the hosted conformance runner.

## Interface

In the supplied portion of `packages/mcp-server/src/config.ts` (part 2 of 2):

- `loadConfig(env, probes)` assembles a `SubstrateConfig` from environment variables; `loadFabricDataplaneSettings`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadRagMachineSettings`, `loadCachePreloadSettings`, `loadAdmissionSettings`, `loadReconcileSettings`, `loadMentalModelConfig`, and `loadEventBusSettings` parse individual setting groups.
- `tokenConfig(env)` returns a `Map<​string, Surface>` from `SUBSTRATE_TOKEN_*` variables.
- `surfaceForToken`, `isOperator`, `isOperatorFor`, `operatorScopeFor`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `anonymousBridge`, and `tokenedSurfaces` answer authentication and authorisation questions from a loaded config.
- `assertGreptimeEnforceBoot` re-checks a Greptime enforce configuration and wraps failures as `ConfigError`.
- `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings` return boot-warning strings; `STRANDED_OPERATOR_TOKEN_WARNING`, `ANONYMOUS_OPERATOR_TOKEN_WARNING`, and `WHITESPACE_OPERATOR_ENTRY_WARNING` are exported warning constants.
- Exported constants and types include `DEFAULT_DESKTOP_DIR`, `RagMachineSettings`, `DEFAULT_RAG_MACHINE_SETTINGS`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, `CorpusSettings` with its `CORPUS_*_BOUNDS`, `FabricDataplaneSettings`, `DocsReflectSettings`, `DOCS_RERANK_MODES`, `ReconcileSettings`, `CachePreloadSettings`, `EventBusSettings`, `RequestPathSettings`, `ContextualRecallSettings`, `DbEndpointSettings`, `DbEndpointPolicy`, `DEFAULT_BUDGETS`, `MAX_MENTAL_MODELS`, `MentalModelRef`, `MentalModelSettings`, and `parseRedisUrl`.
- `bootFabricDataplane(settings, start)` invokes `start` only when NATS mode is not `off`.
- `packages/mcp-server/src/conformance-seed-run.ts` exports nothing; it is a top-level executable script.

## Contracts

- `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` variable names no surface in `SURFACES`, when a variable targets the anonymous surface with a value, or when the same token value appears under two different variables. Repeated values within one variable are deduplicated; empty values are skipped.
- `loadConfig` throws `ConfigError` for, among the cases visible here, cache preload requested while the cache is off for the stated reason, a parsed port above 65535, and delegates that throw, including the Greptime enforce check, guest-tenant and memory-scope parsing, and various `*OrRefuse` helpers.
- Several parsers fall back instead of throwing: `loadRagMachineSettings` substitutes defaults for invalid numbers, `bankTopologyMode` maps anything other than `shadow`/`enforce` to `off`, and the memory-expiry, hash-version, memory-lifecycle, event-idempotency, and skills-governance parsers return a default mode plus a `*Rejected` value for their corresponding warning functions.
- `allowAnonymousFrom` returns `true` for `1`/`true`/`yes`, `false` for `0`/`false`/`no`, and otherwise `tokenCount > 0`.
- `configuredMatch` digests the presented value and every candidate with SHA-256 and compares with `timingSafeEqual` without returning early on a match; `surfaceForToken` returns `null` for a missing or unmatched bearer.
- `isOperator` returns `true` on a tokenless, anonymous, operator-tokenless config; otherwise it requires a matched operator token whose surface is not a swarm surface, not a guest surface, and not `substrate`. `operatorSurfaces` applies the swarm and `substrate` exclusions but not the guest exclusion.
- `parseRedisUrl` returns `unset`, `ok`, or `refused`; a `redis:`/`rediss:` URL classified as `direct` is refused, while an unparseable URL returns `ok` with the raw value.
- `packages/mcp-server/src/conformance-seed-run.ts` exits with code 2 on arguments or missing `SUBSTRATE_PG_URL`/`GREPTIME_URL`, records event-emit failures while continuing, prints a JSON summary, and exits 1 if any emit failed.

## Connections

- `packages/mcp-server/src/config.ts` calls many helpers not defined in this portion, including `envFlag`, `boundedInt`, `parseGuestTenants`, `memoryScopeFromEnv`, `assertGreptimeEnforceAllowed`, `loadDbEndpointSettings`, `cacheSettings`, and numerous `*FromEnv` loaders, plus `createHash` and `timingSafeEqual` for token comparison.
- `packages/mcp-server/src/conformance-seed-run.ts` imports `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, seed data from `packages/mcp-server/src/loop-conformance-seed.ts` and `packages/mcp-server/src/loop-conformance.fixtures.ts`, and types from `packages/mcp-server/src/loop-contract-registry.ts` and `packages/mcp-server/src/loop-conformance.ts`. It calls `index.migrate()`, `contractRegistry`, `conformance`, `registerContractVersion`, `registerCorpus`, `putMapping`, `submitTable`, and `evaluate`.

## Review notes

- Check whether a changed variable should refuse boot, fall back with a warning, or fall back silently; all three patterns coexist here, and moving a variable between them changes boot behaviour.
- Check token changes against duplicate detection across variables, the anonymous-surface prohibition, and the operator exclusions for swarm, guest, and `substrate` surfaces, including the divergence between `isOperator` and `operatorSurfaces` on guests.
- Check `configWarnings` ordering: several warnings are emitted before the early return when `operatorTokens` is empty, while sibling warning functions are separate precisely because they are not subject to that return.
- Check changes to `loadConfig` field assembly for the preload/cache interaction, the rejected-value fields paired with each warning function, and port parsing via `legacyNumberOrRefuse`.
- Check `packages/mcp-server/src/conformance-seed-run.ts` for exit-code changes, emit-failure handling, and the fixed `substrate` surface and `conformance-seed` runtime used in emitted notes.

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
