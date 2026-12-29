<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/51)","sourcesHash":"1e408c1bcf75435c96b0166280b0ddc5c1d64b47f71f80e8bf8801498cb6db3c","sourceSha":"132f81c6b5033d0cbfadae5b6f767ea890d3d96a","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase parses environment-derived server configuration and provides an operator-run script for seeding hosted conformance data.

## Interface

In the visible part of `packages/mcp-server/src/config.ts` (part 2 of 2), `loadConfig(env = process.env, probes = {})` assembles a `SubstrateConfig`, calling numerous internal parsers for endpoints, cache, dataplane surfaces, tokens, recall, events, planning, steering, and other settings. `packages/mcp-server/src/conformance-seed-run.ts` calls `loadConfig()` with no arguments.

Other exported configuration entry points include `tokenConfig(env)`, `loadRagMachineSettings(env)`, `loadFabricDataplaneSettings(env)`, `bootFabricDataplane(settings, start)`, `loadCorpusSettings(env)`, `loadDocsReflectSettings(env)`, `loadReconcileSettings(env)`, `loadCachePreloadSettings(env)`, `loadEventBusSettings(env, cache)`, `loadAdmissionSettings(env)`, and `loadMentalModelConfig(env)`.

Exported boot-warning functions are `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`.

Exported authorization helpers are `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `anonymousBridge`, `tokenedSurfaces`, `unmappedBearer`, and `isReviewToken`. Exported constants and types include `DEFAULT_DESKTOP_DIR`, `DEFAULT_RAG_MACHINE_SETTINGS`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, corpus and telemetry bounds, `DEFAULT_BUDGETS`, warning strings, and `MAX_MENTAL_MODELS`.

`packages/mcp-server/src/conformance-seed-run.ts` exports nothing; it is a top-level executable script.

## Contracts

`loadConfig` throws `ConfigError` for selected invalid values, including an out-of-range `SUBSTRATE_PORT`, unknown dataplane surfaces or runners, invalid guest or memory-scope configuration, cache preload enabled without an enabled cache, and Greptime `enforce` mode rejected by `assertGreptimeEnforceBoot`.

Other parsers deliberately return defaults instead of throwing. `loadRagMachineSettings` ignores invalid values and uses `DEFAULT_RAG_MACHINE_SETTINGS`; hash-version, memory-lifecycle, memory-expiry, event-idempotency, and skills-governance parsers fall back to a default mode and store the rejected input for a warning function. `loadReconcileSettings` is stricter for non-whole numbers and throws `ConfigError`.

`tokenConfig` scans `SUBSTRATE_TOKEN_*` variables, lowercases the suffix, converts underscores to hyphens, and maps each distinct token value to one surface. It throws `ConfigError` for an unknown surface, a token variable for the anonymous surface, or the same value under two different variables; repeats under one variable are deduplicated.

`allowAnonymousFrom` in the visible code returns true for `1|true|yes`, false for `0|false|no`, and otherwise depends on whether any tokens exist. `isOperator` has separate bare-local, swarm, guest, `substrate`, and unmapped-token branches; `operatorSurfaces` applies swarm and `substrate` exclusions but does not show the same guest exclusion.

`loadFabricDataplaneSettings` throws when NATS is not `off` but no valid NATS URL is produced. `bootFabricDataplane` returns without calling `start` when NATS is `off`; otherwise it awaits `start(settings.natsUrl)`.

The seed script exits with status 2 for arguments or missing `SUBSTRATE_PG_URL`/`GREPTIME_URL`, runs migrations, registers the contract, corpus, and mappings, submits and evaluates two tables, prints JSON, and exits 1 if any note emission failed.

## Connections

`packages/mcp-server/src/config.ts` depends on identifiers not defined in the visible excerpt, including `ConfigError`, `SubstrateConfig`, `SURFACES`, `FEATURE_SURFACES`, `parseGuestTenants`, `memoryScopeFromEnv`, endpoint classifiers, and many `*FromEnv`/`load*Settings` helpers; their definitions are outside the given part.

The seed script imports from `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-contract-registry.ts`, `packages/mcp-server/src/loop-conformance.ts`, `packages/mcp-server/src/loop-conformance-seed.ts`, `packages/mcp-server/src/loop-conformance.fixtures.ts`, and `packages/mcp-server/src/service.ts`.

## Review notes

Check whether each new setting should throw `ConfigError`, fall back silently, or fall back with a `*Rejected`/`problems` warning; the visible code uses all three patterns.

Review changes to `tokenConfig`, `isOperator`, `operatorSurfaces`, and `unmappedBearer` together, because token attribution and operator authority are related but not implemented identically.

Check warning functions for values quoted into log messages, early returns in `configWarnings`, and whether a warning remains reachable when operator tokens are absent.

For the seed script, check exit codes, migration idempotence assumptions at the call site, and the path where registry or conformance writes succeed but note emission fails.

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
