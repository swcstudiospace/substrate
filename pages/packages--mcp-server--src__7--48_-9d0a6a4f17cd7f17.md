<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/48)","sourcesHash":"b124fee197a59801cbc0ea6911c39359b032fd4713b31c609c6cfa5c4ea82a2c","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part builds the server's environment-derived configuration and provides two operator-run executables for seeding conformance data and checking and repairing cross-store memory drift.

## Interface

Only the second part of `packages/mcp-server/src/config.ts` was supplied, so this page covers only the code visible there.

- `packages/mcp-server/src/config.ts` (part 2): the main config builder returns a large object assembled from dozens of `*FromEnv`/`load*Settings`/`parse*` helpers; exported helpers include `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadLedgerSettings`, `loadIndexArchiveSettings`, `loadMetricsHistorySettings`, `loadMentalModelConfig`, `parseRedisUrl`, `parseMetricsHistoryTtl`, `isGreptimeDuration`, and the warning functions `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `hindsightConfigWarnings`, `configWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`. Token resolution is exported as `surfaceForToken`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`. `loadConfig` is called by both executables below.
- `packages/mcp-server/src/conformance-seed-run.ts`: a top-level script with no exports; it builds the service from `loadConfig()`, runs index migrations, registers a contract, corpus, and state mappings, submits and evaluates two tables, and prints a JSON summary.
- `packages/mcp-server/src/consistency-run.ts`: exports `CONSISTENCY_USAGE`, `ConsistencyUsageError`, `ConsistencyArgs`, `parseConsistencyArgs`, `RepairPorts`, `RepairOutcome`, `RepairRun`, `executeRepairPlan`, `RunnerContext`, `RunnerDeps`, `RunResult`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, `openRealContext`. `runConsistency` is invoked at the bottom under `import.meta.main`.

## Contracts

- Config parsing splits three ways, visibly in code: many helpers silently fall back to a default and record the rejected value for a boot warning (`memoryExpiryFromEnv`, `hashVersionFromEnv`, `memoryLifecycleFromEnv`, `eventIdempotencyFromEnv`, `skillsGovernanceFromEnv`); some clamp into bounds (`clampedIntOr`, `boundedInt`); some throw `ConfigError` naming the variable (`SUBSTRATE_PORT` over 65535, `SUBSTRATE_CACHE_PRELOAD` on with the cache off, `loadCachePreloadSettings` out-of-range numbers, `SUBSTRATE_NATS_URL` missing when NATS is not off, `natsStreamMaxBytesFrom`, `loadLedgerSettings` for an invalid or zero TTL, `wholeNumberOrRefuse`, `breakerPolicyOf`, `dbEndpointPolicyFrom`). Several `*ForBoot` wrappers convert `PlaneConfigError` into `ConfigError`.
- `cachePreload` is forced to `enabled: false` when the cache is not enabled; one branch throws when the cache is off via `cacheOff` or a refused endpoint, another only writes to stderr when the endpoint was refused.
- Token matching in `configuredMatch` digests the presented token and every configured token with SHA-256 and compares all digests with `timingSafeEqual` without early exit. `isReviewToken` returns false for missing, non-string, empty, or unmatched tokens and when no review tokens are configured. `isOperator` returns true only for a bare local run (no surface tokens, anonymous allowed, no operator tokens) or for a presented operator token whose surface exists and is not a swarm surface, not a guest surface, and not `substrate`. `operatorSurfaces` applies the same surface exclusions but does not special-case the guest check. `unmappedBearer` is true only when surface tokens exist and a presented bearer matches none of them.
- `parseConsistencyArgs` accepts only the listed boolean and value flags, each at most once, values as the next argument; it throws `ConsistencyUsageError` for duplicates, missing values, unknown flags, positional arguments, malformed `--bank`/`--limit`/`--since`, `--repair-orphans` or `--server-stopped` without `--repair`, and `--repair` without `--server-stopped`.
- `runConsistency` returns exit codes 0 (consistent), 1 (drift), 2 (usage/refusal), 3 (store unreadable or skipped checks; 3 wins over 1). Repair actions are validated by `wellFormed` to have exactly one write of their own kind, last; `changedBeforeWrite` re-reads and re-requires every step before the write and aborts if the entry row changed; `afterRetain` re-reads the entry and deletes the re-created document if it was forgotten meanwhile. `executeRepairPlan` never throws; a throwing port marks that action failed and the run continues. `RepairPorts` offers no index or ledger write.

## Connections

- `packages/mcp-server/src/consistency-run.ts` imports `verifyConsistency`, `planRepairs`, and formatting helpers from `packages/mcp-server/src/consistency-verify.ts`, `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, `IndexStore` from `packages/mcp-server/src/index-store.ts`, `replayRetain` from `packages/mcp-server/src/memory-retain.ts`, `isForgetMarker` from `packages/mcp-server/src/memory-forget.ts`, Hindsight helpers from `packages/mcp-server/src/planes/hindsight.ts`, and `SURFACES`/`MemoryEntry` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/conformance-seed-run.ts` imports `GreptimeClient`, `Substrate` from `packages/mcp-server/src/service.ts`, seed data from `packages/mcp-server/src/loop-conformance-seed.ts` and `packages/mcp-server/src/loop-conformance.fixtures.ts`, and registry/conformance types from `packages/mcp-server/src/loop-contract-registry.ts` and `packages/mcp-server/src/loop-conformance.ts`.
- The visible part of `packages/mcp-server/src/config.ts` references many helpers not defined in the excerpt (for example `loadPlanningSettings`, `cacheSettings`, `loadDbEndpointSettings` internals are shown, but `readHandoffKeys`, `parseGrants`, `readSkills`, `readSolana` are only called); their behaviour is not described here.

## Review notes

- When changing any env-var parser, check which of the three failure modes the change moves it between: silent fallback, fallback plus recorded rejection surfaced by a warning function, or `ConfigError` at boot. Check also that warning strings interpolate only variable names, surface names, or the rejected mode value as coded, never a token or URL.
- The config return object is a single large literal; adding, renaming, or reordering a field affects every consumer of `SubstrateConfig`, so grep for the field name across the package before changing it.
- For token changes, re-verify the four `isOperator` inputs together: token-set size, `allowAnonymous`, operator-token membership, and surface kind (swarm, guest, `substrate`), plus the bare-local-run branch.
- For consistency repair changes, preserve the invariants the code enforces structurally: no new write operation in `RepairPorts`, one write per action in last position, re-validation immediately before the write, and the `--repair`/`--server-stopped` coupling in `parseConsistencyArgs`.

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
