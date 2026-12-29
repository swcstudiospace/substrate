<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/51)","sourcesHash":"8c6f50fd39032d7d2302c67997ba6da6ed6beec8220ac6ad3e03772111d49292","sourceSha":"44567369514c06bfb4c9172b4cf0995e7397d2ad","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This section parses environment-derived configuration for `packages/mcp-server/src/config.ts` and provides an operator-run seeding executable in `packages/mcp-server/src/conformance-seed-run.ts`.

## Interface

`packages/mcp-server/src/config.ts` (part 2 of 2) exports `loadConfig(env = process.env, probes = {})`, which assembles a `SubstrateConfig`, plus `tokenConfig`, `anonymousBridge`, `tokenedSurfaces`, `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, and `isReviewToken`. It also exports settings loaders `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadMentalModelConfig`, `parseRedisUrl`, and `assertGreptimeEnforceBoot`. Warning helpers include `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`, alongside constants and types such as `DEFAULT_DESKTOP_DIR`, `RagMachineSettings`, `FabricDataplaneSettings`, `HASH_VERSIONS`, and `MAX_MENTAL_MODELS`.

`packages/mcp-server/src/conformance-seed-run.ts` exports nothing; executed directly, it calls `loadConfig()`, constructs `GreptimeClient` and `Substrate`, runs migrations, registers contract, corpus, and state mappings, submits and evaluates two conformance tables, and prints a JSON summary.

## Contracts

In `packages/mcp-server/src/config.ts`, `tokenConfig` throws `ConfigError` for a `SUBSTRATE_TOKEN_*` variable naming no member of `SURFACES` or for the same token value appearing under two different variables; repeats under one variable are deduplicated. `loadConfig` throws `ConfigError` for invalid ports above 65535, cache-preload without an enabled cache under specified conditions, unknown dataplane surfaces, invalid runner surfaces, and failures forwarded from guest, memory-scope, and several `*OrRefuse` or `*ForBoot` helpers. `dataplaneRunnersOrRefuse` excludes `substrate` and guest surfaces; a count mismatch throws.

Other parsers fall back instead of throwing: `loadRagMachineSettings` uses `nonNegativeOr` and `positiveOr`, `loadDocsReflectSettings` maps unrecognised rerank values to `off`, and mode parsers for memory expiry, hash version, lifecycle, event idempotency, and skills governance return a default mode with a rejected value retained. `loadMentalModelConfig` drops malformed, unknown-bank, repeated, or excess entries with warnings, capped at `MAX_MENTAL_MODELS`. `bootFabricDataplane` does not call `start` when `settings.nats === "off"`. `configuredMatch` hashes each candidate with SHA-256 and compares all entries using `timingSafeEqual` without early exit.

In `packages/mcp-server/src/conformance-seed-run.ts`, any argument exits with code 2, missing `SUBSTRATE_PG_URL` or `GREPTIME_URL` also exits with code 2, and collected event-emit failures cause exit code 1 after the JSON output is printed.

## Connections

`packages/mcp-server/src/config.ts` calls numerous helpers not defined in the supplied portion, including endpoint, cache, planning, recall, event, ledger, and plane settings loaders, and uses identifiers such as `SURFACES`, `FEATURE_SURFACES`, `ConfigError`, and `SubstrateConfig` whose definitions are outside this part.

`packages/mcp-server/src/conformance-seed-run.ts` imports from `./config.ts`, `./greptime.ts`, `./loop-contract-registry.ts`, `./loop-conformance.ts`, `./loop-conformance-seed.ts`, `./loop-conformance.fixtures.ts`, and `./service.ts`. It obtains registry and conformance objects from `substrate.index` and emits `note` events through `substrate.emit`.

## Review notes

Check whether each new environment variable is classified as refusing boot, falling back with a retained rejected value, or silently defaulting, and whether warning text quotes values or only variable names. Verify token deduplication, cross-variable token collisions, `allowAnonymousFrom` handling of unrecognised values, and the differing guest-surface treatment between `isOperator` and `operatorSurfaces`. Recheck port parsing for unset, blank, fractional, and out-of-range inputs, and confirm that changes to `loadConfig` preserve ordering where later writes overwrite earlier map entries in `readHandoffKeys`. For `packages/mcp-server/src/conformance-seed-run.ts`, verify argument rejection, missing-configuration exits, migration ordering, emitted payload fields, and exit code 1 when any emit fails.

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
