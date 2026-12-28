<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/50)","sourcesHash":"e0cb47d0d092bab21b7b33d877f1976e73a563be306487c80aa981642cde8f88","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase loads environment-derived server configuration and provides two operator-run scripts for seeding conformance data and checking consistency across the memory stores.

## Interface

- `packages/mcp-server/src/config.ts` (part 2 only): exports `loadConfig(env, probes)`, `loadRagMachineSettings`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadFabricDataplaneSettings`, `loadMentalModelConfig`, and `assertGreptimeEnforceBoot`. Auth helpers are `anonymousBridge`, `tokenedSurfaces`, `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, and `isReviewToken`. Boot-warning producers are `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`, plus constants such as `DEFAULT_DESKTOP_DIR`, `DEFAULT_RAG_MACHINE_SETTINGS`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, corpus bounds, and the three operator-token warning strings.
- `packages/mcp-server/src/conformance-seed-run.ts`: exports nothing; top-level code calls `loadConfig()`, builds `GreptimeClient` and `Substrate`, runs migrations, registry and conformance calls, prints JSON, and sets the exit code.
- `packages/mcp-server/src/consistency-run.ts`: exports `CONSISTENCY_USAGE`, `ConsistencyUsageError`, `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, `openRealContext`, and the `RepairPorts`, `RepairOutcome`, `RepairRun`, `RunnerContext`, `RunnerDeps`, and `RunResult` types. Its `import.meta.main` block runs `runConsistency` and exits with its code.

## Contracts

- In `packages/mcp-server/src/config.ts`, two failure styles coexist: numeric and mode parsers such as `nonNegativeOr`, `positiveOr`, `unitIntervalOr`, `clampedIntOr`, and the memory-expiry/hash/lifecycle/event-idempotency/skills-governance parsers fall back to a default and retain the rejected value; others throw `ConfigError`, including `wholeNumberOrRefuse`, `legacyNumberOrRefuse`, `breakerPolicyOf`, `dragonflyGateOr`, `natsStreamMaxBytesFrom`, invalid cache-preload and event-bus modes, a port above 65535, cache preload requested while the cache is off in the stated condition, Greptime `enforce` without evidence via `assertGreptimeEnforceBoot`, and a non-`off` NATS mode without a valid URL. Several `*ForBoot` wrappers convert `PlaneConfigError` into `ConfigError` and rethrow anything else.
- `configuredMatch` hashes the presented and every candidate token with SHA-256 and compares with `timingSafeEqual` without early exit; `surfaceForToken` returns `null` for a missing or unmatched bearer. `isOperator` returns `true` for the tokenless, anonymous, operator-tokenless case, otherwise requires an operator-token match naming a surface, and excludes swarm, guest, and `substrate` surfaces; `operatorSurfaces` excludes swarm and `substrate`. `anonymousBridge` is `allowAnonymous && tokens.size > 0`.
- In `packages/mcp-server/src/consistency-run.ts`, `parseConsistencyArgs` rejects unknown, duplicated, positional, and `=`-style arguments, validates `--bank`, `--limit`, and `--since`, and rejects `--repair` without `--server-stopped` and the dependent flags without `--repair`. `runConsistency` returns codes 0, 1, 2, or 3, with an unread store or skipped check producing 3. `executeRepairPlan` requires each action to end in exactly one write of its own kind, re-reads and re-checks before writing, and converts a throwing port into a `failed` outcome for that action only.
- In `packages/mcp-server/src/conformance-seed-run.ts`, arguments, a missing `SUBSTRATE_PG_URL`, or a missing `GREPTIME_URL` exit with code 2 before work; collected emit failures print in the JSON result and cause exit 1 after the registry and conformance writes.

## Connections

- `packages/mcp-server/src/consistency-run.ts` depends on `loadConfig` from `packages/mcp-server/src/config.ts`, on `verifyConsistency`, `planRepairs`, and formatting helpers from `packages/mcp-server/src/consistency-verify.ts`, and on `GreptimeClient`, `IndexStore`, `isForgetMarker`, `replayRetain`, and the Hindsight plane helpers.
- `packages/mcp-server/src/conformance-seed-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, the contract-registry and conformance types, and the seed constants and fixtures in `packages/mcp-server/src/loop-conformance-seed.ts` and `packages/mcp-server/src/loop-conformance.fixtures.ts`.

## Review notes

- When changing a parser in `packages/mcp-server/src/config.ts`, check whether the intended behaviour is fallback-with-warning or `ConfigError` at boot, whether the rejected value is retained for a warning function, and whether any error or warning text echoes a raw value rather than only a variable name.
- When changing auth, re-check the interplay of `tokens`, `operatorTokens`, `allowAnonymous`, and surface exclusions across `isOperator`, `operatorSurfaces`, `unmappedBearer`, `isOperatorFor`, and both warning functions.
- When changing repairs in `packages/mcp-server/src/consistency-run.ts`, verify the single-write-last invariant, the re-read before each write, the post-retain forgotten-entry path, and that exit code 3 still wins over drift.
- When changing `packages/mcp-server/src/conformance-seed-run.ts`, verify the exit-2 preconditions, the fixed `substrate` surface and session id on emitted notes, and that emit failures still force exit 1.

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
- `packages/mcp-server/src/consistency-run.ts`
