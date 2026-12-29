<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/51)","sourcesHash":"4dc27ab92130450188d2c6200641762f884a97a184bfec884a1a1e6bc029c191","sourceSha":"2e168771ed03f36187a080ff64730a5858cc56e0","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase parses the server's environment-derived configuration and provides an operator-run script for seeding the hosted conformance runner.

## Interface

Only part 2 of 2 of `packages/mcp-server/src/config.ts` was given, so nothing is stated about its unseen parts.

- `packages/mcp-server/src/config.ts` exports `loadConfig(env = process.env, probes = {})`, which assembles a `SubstrateConfig` from dozens of `SUBSTRATE_*`, `GREPTIME_*`, `HINDSIGHT_*`, `DRAGONFLY_URL`, and related variables, delegating groups to loaders such as `loadDbEndpointSettings`, `cacheSettings`, `loadFabricDataplaneSettings`, `loadCorpusSettings`, `loadAdmissionSettings`, `loadRagMachineSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, and `loadMentalModelConfig`.
- The same file exports token and authorization helpers called by request handling: `tokenConfig`, `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperator`, `isOperatorFor`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `anonymousBridge`, and `tokenedSurfaces`.
- It exports boot-warning producers `configWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, `hindsightConfigWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, and `contextualRecallConfigWarnings`, plus constants and types including `DEFAULT_DESKTOP_DIR`, `DEFAULT_RAG_MACHINE_SETTINGS`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, corpus and telemetry bounds, `DEFAULT_BUDGETS`, and warning strings for operator-token problems.
- It also exports `assertGreptimeEnforceBoot`, `bootFabricDataplane`, `parseRedisUrl`, and `loadFabricDataplaneSettings`.
- `packages/mcp-server/src/conformance-seed-run.ts` exports nothing; it is an executable that calls `loadConfig()`, constructs the service, runs migrations, registers contract, corpus, and state mappings, submits and evaluates two conformance tables, and prints a JSON result.

## Contracts

- Several configuration paths throw `ConfigError`: unknown or duplicate cross-surface values in `tokenConfig`; invalid dataplane runner names; failed guest-tenant or memory-scope parsing; `enforce` Greptime mode rejected by `assertGreptimeEnforceBoot`; a port above 65535 or an invalid legacy number; non-off NATS without a valid `SUBSTRATE_NATS_URL`; invalid `SUBSTRATE_NATS_STREAM_MAX_BYTES`; invalid reconcile, cache-preload, or event-bus values; invalid breaker policy; invalid database-endpoint policy; cloud plaintext or authoritative cloud endpoints in `refuseCloudUrl`; and `direct` endpoints when the database-endpoint policy is `enforce`.
- Other paths fall back instead of throwing: `loadRagMachineSettings`, `nonNegativeOr`, `positiveOr`, `unitIntervalOr`, `clampedIntOr`, and `positiveIntOr` substitute defaults; rejected mode values for memory expiry, hash version, lifecycle, event idempotency, and skills governance are retained in `*Rejected` fields for warning functions.
- `tokenConfig` lowercases `SUBSTRATE_TOKEN_*` suffixes, converts underscores to hyphens, splits values on commas and whitespace, deduplicates within one variable, and rejects the same value under two different variables.
- `configuredMatch` digests the presented and every configured value with SHA-256 and compares all candidates with `timingSafeEqual` before returning.
- `isOperator` returns true for the no-surface-token, anonymous-allowed, no-operator-token case; otherwise it requires an operator-token match and excludes swarm, guest, and `substrate` surfaces. `isOperatorFor` additionally requires the operation to be in the surface's configured scope when a scope exists.
- `parseRedisUrl` returns `refused` for a `redis:​//` or `rediss:​//` endpoint classified as `direct`; `cacheSettings` then leaves the cache disabled and records the reason.
- `bootFabricDataplane` does not invoke its `start` callback when NATS mode is `off`.
- In `packages/mcp-server/src/conformance-seed-run.ts`, any argument exits with code 2, missing `SUBSTRATE_PG_URL` or `GREPTIME_URL` exits with code 2, and accumulated note-emit failures cause exit code 1 after the JSON output is printed.

## Connections

- `packages/mcp-server/src/config.ts` depends on identifiers not defined in the given part, including `SURFACES`, `SWARM_SURFACES`, `ConfigError`, `SubstrateConfig`, surface predicates, and numerous parsers and loaders for planes, Greptime, cache, planning, events, memory, and database endpoints; it also uses Node's `createHash` and `timingSafeEqual`, `process.env`, and `process.stderr`.
- `packages/mcp-server/src/conformance-seed-run.ts` depends on `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, registry and conformance types and seed fixtures from `packages/mcp-server/src/loop-contract-registry.ts`, `packages/mcp-server/src/loop-conformance.ts`, `packages/mcp-server/src/loop-conformance-seed.ts`, and `packages/mcp-server/src/loop-conformance.fixtures.ts`.

## Review notes

- Check that any new environment variable follows the surrounding refusal-versus-fallback pattern, and that a rejected value is either thrown as `ConfigError` or carried in a `*Rejected`/`problems` field consumed by a warning function.
- Check that warning and error messages name variables, surfaces, or mode values but do not include token values or endpoint URLs, following the existing messages in `tokenConfig`, `loadDbEndpointSettings`, and `configWarnings`.
- Check changes to `isOperator`, `operatorSurfaces`, and swarm or `substrate` exclusions together, because `configWarnings` and `swarmTokenWarnings` derive their output from the same token maps.
- Check blank-versus-unset handling for numeric settings, especially `loadConfig`'s port path through `legacyNumberOrRefuse` and the bounded helpers.
- For `packages/mcp-server/src/conformance-seed-run.ts`, check that registration, mapping, submission, and evaluation order is preserved and that emit failures still reach the exit code.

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
