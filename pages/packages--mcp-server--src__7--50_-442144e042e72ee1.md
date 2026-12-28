<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/50)","sourcesHash":"6188f0ce1cc8171a8a78469e5f378eb0e11069d4bc7f878f51b46ce3009d617b","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase loads environment-derived server configuration, resolves token-based surface and operator authority, and provides two operator-run scripts for conformance seeding and cross-store consistency verification.

## Interface

- `packages/mcp-server/src/config.ts` (part 2 of 2 only): exports `loadConfig`, `assertGreptimeEnforceBoot`, `loadRagMachineSettings`, `anonymousBridge`, `tokenedSurfaces`, `surfaceForToken`, `isOperator`, `isOperatorFor`, `operatorScopeFor`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `readOperatorScopes`, and loader functions `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadMentalModelConfig`, and `parseRedisUrl`. It also exports warning producers including `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`, plus constants and settings types such as `SubstrateConfig`-related picks, `RagMachineSettings`, `DEFAULT_RAG_MACHINE_SETTINGS`, `DEFAULT_DESKTOP_DIR`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, and `SKILLS_GOVERNANCE_MODES`.
- `packages/mcp-server/src/conformance-seed-run.ts`: exports nothing; it is a top-level executable. Within the shown sources it calls `loadConfig`, constructs `GreptimeClient` and `Substrate`, runs index migration, registers contract/corpus/mappings, submits and evaluates two conformance tables, and prints a JSON summary.
- `packages/mcp-server/src/consistency-run.ts`: exports `CONSISTENCY_USAGE`, `ConsistencyUsageError`, `ConsistencyArgs`, `parseConsistencyArgs`, `RepairPorts`, `RepairOutcome`, `RepairRun`, `executeRepairPlan`, `RunnerContext`, `RunnerDeps`, `RunResult`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, and `openRealContext`. When run as main it calls `runConsistency(process.argv.slice(2), { now: Date.now, open: openRealContext })`, writes stdout/stderr, and exits with the returned code.

## Contracts

- In `packages/mcp-server/src/config.ts`, parsing is mixed by design in the code: helpers such as `nonNegativeOr`, `positiveOr`, `positiveNumberOr`, `unitIntervalOr`, `positiveIntOr`, and `clampedIntOr` fall back or clamp, while `wholeNumberOrRefuse`, `legacyNumberOrRefuse`, `cacheWholeNumberOr`, `dragonflyGateOr`, `breakerPolicyOf`, and `natsStreamMaxBytesFrom` throw `ConfigError` for malformed values. Several `*ForBoot` wrappers convert `PlaneConfigError` into `ConfigError` and rethrow other causes unchanged.
- `loadConfig` throws `ConfigError` when the parsed `SUBSTRATE_PORT` exceeds 65535, when cache preload is requested while the cache is off through `SUBSTRATE_CACHE`/missing Dragonfly rather than a refused endpoint, and when delegated loaders refuse boot. `assertGreptimeEnforceBoot` wraps failures from `assertGreptimeEnforceAllowed` as `ConfigError`. Unknown desktop surface names are dropped into `desktopIgnored`; a non-absolute desktop directory falls back to `DEFAULT_DESKTOP_DIR` and is retained in `desktopDirRejected`.
- Token matching in `configuredMatch` hashes the presented value and every candidate with SHA-256 and uses `timingSafeEqual` without returning on the first match. `surfaceForToken` returns `null` for a missing or unmatched bearer. `isOperator` returns `true` for the no-surface-token, anonymous, no-operator-token case; otherwise it requires an operator-token match naming a surface, and rejects swarm, guest, and `substrate` surfaces. `operatorSurfaces` excludes swarm and `substrate` but does not apply the guest check used by `isOperator`.
- In `packages/mcp-server/src/consistency-run.ts`, `parseConsistencyArgs` rejects unknown flags, duplicates, `--flag=value` form for value flags, positional arguments, invalid bank/limit/since values, `--repair-orphans` without `--repair`, `--server-stopped` without `--repair`, and `--repair` without `--server-stopped`, all as `ConsistencyUsageError`. `executeRepairPlan` validates each action through `wellFormed`, requiring exactly one final write of the action’s own kind, re-reads entries/documents before writes, and converts per-action throws into `failed` outcomes. `runConsistency` returns codes 0, 1, 2, or 3; unread stores or skipped checks produce 3 before the drift-based 1.
- In `packages/mcp-server/src/conformance-seed-run.ts`, any argument, missing `SUBSTRATE_PG_URL`, or missing Greptime config exits 2 through `exitUsage`. Emit failures are collected in `emitFailures`, included in the JSON output, and cause exit 1 after the registrations and evaluations have run.

## Connections

- `packages/mcp-server/src/config.ts` depends on many symbols not defined in the shown part, including `ConfigError`, `SubstrateConfig`, `Surface`, `SURFACES`, numerous `*FromEnv`/`load*` helpers, endpoint classification helpers from the database-endpoint code, `createHash`, and `timingSafeEqual`.
- `packages/mcp-server/src/conformance-seed-run.ts` depends on `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient`, `Substrate`, contract/conformance registry types, and seed/fixture data from `loop-conformance-seed.ts` and `loop-conformance.fixtures.ts`.
- `packages/mcp-server/src/consistency-run.ts` depends on `loadConfig`, `GreptimeClient`, `IndexStore`, consistency verification and repair planning from `consistency-verify.ts`, `replayRetain`, `isForgetMarker`, Hindsight plane helpers, and `readFileSync` for the retain-outbox file reader.

## Review notes

- Check each changed environment variable against its intended failure mode: fallback, clamp, rejected-value warning field, or `ConfigError`. These outcomes differ across neighbouring settings in `packages/mcp-server/src/config.ts`.
- Check warning text for whether it quotes the raw rejected value, only names the variable, or bounds the quoted value, especially in the `*ConfigWarnings` functions and `loadRequestPathSettings`/`loadContextualRecallSettings`.
- Check any change touching `isOperator`, `isOperatorFor`, `operatorSurfaces`, `configWarnings`, and `swarmTokenWarnings` for consistent treatment of swarm, guest, `substrate`, stranded operator tokens, and the no-token anonymous case.
- In `packages/mcp-server/src/consistency-run.ts`, check that repair actions still end in exactly one write, that `changedBeforeWrite` and `afterRetain` still re-read state around plane writes, and that exit code 3 still takes precedence over drift.
- In `packages/mcp-server/src/conformance-seed-run.ts`, check argument handling, required-config exits, migration ordering, and that emit failures still surface in JSON and force exit 1.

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
