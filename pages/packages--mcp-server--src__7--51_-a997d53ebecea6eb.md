<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/51)","sourcesHash":"8e56997a09ce83930b1579f3ad8ccd2d57fc5876d96f9d4c542c0fe5c2fa6f67","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds the server's environment-derived configuration and authentication checks, and provides an operator-run script that seeds hosted conformance data.

## Interface

In `packages/mcp-server/src/config.ts` (part 2 of 2 only), the main exported entry point is `loadConfig(env = process.env, probes = {})`, which returns the assembled configuration object after calling many internal and imported parsers. Other exported loaders include `tokenConfig`, `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, and `loadMentalModelConfig`.

Exported authentication helpers are `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `anonymousBridge`, and `tokenedSurfaces`. Exported warning helpers are `configWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, `hindsightConfigWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, and `contextualRecallConfigWarnings`, plus warning constants `STRANDED_OPERATOR_TOKEN_WARNING`, `ANONYMOUS_OPERATOR_TOKEN_WARNING`, and `WHITESPACE_OPERATOR_ENTRY_WARNING`.

Exported types and constants include `RagMachineSettings`, `DEFAULT_RAG_MACHINE_SETTINGS`, `DEFAULT_DESKTOP_DIR`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, `CorpusSettings` bounds, `FabricDataplaneSettings`, `DocsReflectSettings`, `DOCS_RERANK_MODES`, `ReconcileSettings`, `CachePreloadSettings`, `EventBusSettings`, `DbEndpointSettings`, and `MentalModelSettings`.

`packages/mcp-server/src/conformance-seed-run.ts` exports nothing. Executed directly, it calls `loadConfig`, constructs `GreptimeClient` and `Substrate`, runs index migrations, registers the contract, corpus, and state mappings, submits and evaluates two conformance tables, and prints a JSON summary.

## Contracts

`loadConfig` throws `ConfigError` for several invalid settings, including an out-of-range `SUBSTRATE_PORT`, cache preload requested while the cache is off through explicit disablement, invalid reconcile numbers, invalid cache-preload values, invalid event-bus mode, and settings delegated to `*OrRefuse` helpers. `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` variable names no surface in `SURFACES`, or when the same token value appears under two different surface variables. `dataplaneRunnersOrRefuse` throws when runner names include an unknown, guest, or `substrate` surface.

Several parsers convert `PlaneConfigError` into `ConfigError` and rethrow other errors unchanged, including write-guard, cognition, recall-enhance, GPC, extra-plane, spacetime, superset, and R2 loading paths.

Other parsers fall back instead of throwing. `loadRagMachineSettings` uses default retry and breaker values for invalid numbers. `memoryExpiryFromEnv`, `hashVersionFromEnv`, `memoryLifecycleFromEnv`, `eventIdempotencyFromEnv`, and `skillsGovernanceFromEnv` retain a rejected value alongside a fallback mode so a later warning function can report it. `loadEventBusSettings` throws only for a mode other than `on` or `off`; when switched on without an available cache endpoint, it returns `enabled: false` with an `offReason`.

Token matching in `configuredMatch` digests each configured candidate and continues through the whole iterable before returning a match. `isOperator` returns true for the no-surface-token, anonymous, no-operator-token case; otherwise it requires an operator-token match and excludes swarm, guest, and `substrate` surfaces. `operatorSurfaces` excludes swarm and `substrate` surfaces from configured operator tokens. `isReviewToken` returns false for non-string, empty, or unmatched tokens.

In `packages/mcp-server/src/conformance-seed-run.ts`, any argument, missing `SUBSTRATE_PG_URL`, or missing Greptime configuration exits with code 2. Event-emission failures are collected while seeding continues, reported in `emit_failures`, and cause exit code 1 after the JSON output.

## Connections

`packages/mcp-server/src/config.ts` references `SURFACES`, `SWARM_SURFACES`, `ConfigError`, `PlaneConfigError`, surface-classification helpers, endpoint classification, guest-tenant parsing, memory-scope parsing, Greptime evidence checks, and numerous settings loaders whose definitions are outside the supplied part. It also uses Node's `createHash` and `timingSafeEqual`.

`packages/mcp-server/src/conformance-seed-run.ts` imports `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, seed data from `packages/mcp-server/src/loop-conformance-seed.ts`, fixtures from `packages/mcp-server/src/loop-conformance.fixtures.ts`, and record types from the loop contract and conformance modules.

## Review notes

Check that new environment variables are added both to parsing and to the object returned by `loadConfig`, and that invalid values follow the intended pattern: `ConfigError`, fallback with a retained rejected value, clamping, or disabled-with-reason. Review token changes for cross-surface duplicate handling, operator exclusion rules, scoped-operation behaviour, and warning messages that name variables or surfaces rather than token values.

When modifying `loadConfig`, check early boot gates, cache-preload interaction with refused or disabled cache endpoints, and the large returned object's field ordering only where spread fields can overwrite earlier values. When modifying `packages/mcp-server/src/conformance-seed-run.ts`, check argument handling, required configuration checks before service construction, migration order, registry and conformance calls, emitted record payloads, JSON fields, and the final exit-code behaviour.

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
