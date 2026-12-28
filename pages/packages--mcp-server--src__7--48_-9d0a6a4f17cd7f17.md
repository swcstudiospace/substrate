<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/48)","sourcesHash":"bf0ef7ba6cda75d5d9f77a6cf1c942d8f8156bcf87cbf3c4bc0afac3b662f15a","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds the server configuration from environment variables and provides two operator-run entry points for conformance seeding and cross-store consistency checking.

## Interface

- `packages/mcp-server/src/config.ts` (part 2 only): the tail of a large config-object construction plus exported helpers including `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadLedgerSettings`, `loadIndexArchiveSettings`, `loadMetricsHistorySettings`, `loadMentalModelConfig`, `parseRedisUrl`, `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `configWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, and `hindsightConfigWarnings`, alongside mode constants and settings interfaces. Within the given source, `loadConfig` is called by the two runner files below; no other callers are shown.
- `packages/mcp-server/src/conformance-seed-run.ts`: a no-argument executable script with no exports. It loads config, migrates the index, registers a contract, corpus and state mappings, submits and evaluates two conformance tables, and prints a JSON summary.
- `packages/mcp-server/src/consistency-run.ts`: exports `CONSISTENCY_USAGE`, `ConsistencyUsageError`, `ConsistencyArgs`, `parseConsistencyArgs`, `RepairPorts`, `RepairOutcome`, `RepairRun`, `executeRepairPlan`, `RunnerContext`, `RunnerDeps`, `RunResult`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, and `openRealContext`. Its `import.meta.main` block runs `runConsistency` with `openRealContext`.

## Contracts

- `packages/mcp-server/src/config.ts` applies three distinct failure styles that must not be conflated: many parsers clamp or fall back silently (`boundedInt`, `positiveOr`, `unitIntervalOr`, `clampedIntOr`, `nonNegativeOr`); several fall back and store a `*Rejected` or `problems` value for a separate warning function (`memoryExpiryFromEnv`, `hashVersionFromEnv`, `memoryLifecycleFromEnv`, `eventIdempotencyFromEnv`, `skillsGovernanceFromEnv`, `loadRequestPathSettings`, `loadContextualRecallSettings`, `loadMetricsHistorySettings`); and others throw `ConfigError` at boot (`dragonflyGateOr`, `wholeNumberOrRefuse`, `breakerPolicyOf`, `natsStreamMaxBytesFrom`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadLedgerSettings` for an invalid or zero-total TTL, `loadFabricDataplaneSettings` when NATS is not `off` without a valid URL, and `loadDbEndpointSettings` under `enforce` for a `direct` endpoint).
- Token comparison in `packages/mcp-server/src/config.ts` digests every configured candidate with SHA-256 and uses `timingSafeEqual` without early exit in `configuredMatch`. `isOperator` returns true for a bare local run only when there are no surface tokens, anonymous access is allowed, and no operator tokens exist; otherwise a listed token must also name a surface, and swarm, guest, and `substrate` surfaces are excluded. `operatorSurfaces` applies the swarm and `substrate` exclusions but not the guest exclusion. `isReviewToken` requires a non-empty trimmed string matching `memoryReviewTokens`.
- `parseRedisUrl` in `packages/mcp-server/src/config.ts` returns `refused` only for a parseable `redis:`/`rediss:` URL classified `direct`; an unparseable URL is returned as `ok`.
- `parseConsistencyArgs` in `packages/mcp-server/src/consistency-run.ts` rejects duplicate, unknown, positional, and `--flag=value` forms, validates `--bank`, `--limit`, and `--since`, and rejects `--repair` without `--server-stopped` and orphan/server-stopped flags without `--repair`. `runConsistency` returns exit codes 0, 1, 2, or 3, with 3 taking precedence over drift.
- Repairs in `packages/mcp-server/src/consistency-run.ts` are shape-checked by `wellFormed` (exactly one write, of the action's own kind, last), re-read and re-required immediately before the write in `changedBeforeWrite`, and orphan actions are skipped unless `allow.orphans` is set.

## Connections

- `packages/mcp-server/src/config.ts` depends on helpers and types not shown in this fragment, including `ConfigError`, `PlaneConfigError`, endpoint classification in the `db-endpoints` area, and numerous `*FromEnv`/`load*Settings` functions.
- `packages/mcp-server/src/conformance-seed-run.ts` imports `GreptimeClient`, `Substrate`, contract/conformance types, and seed fixtures from sibling modules.
- `packages/mcp-server/src/consistency-run.ts` imports `verifyConsistency`, `planRepairs`, and report formatters from `consistency-verify.ts`, `IndexStore`, `GreptimeClient`, `replayRetain`, `isForgetMarker`, and Hindsight plane helpers including `hindsightFromEnv`, `bankForSurface`, `getDocument`, and `deleteDocument`.

## Review notes

- When changing `packages/mcp-server/src/config.ts`, check that each new variable follows the intended failure style (fallback, fallback-plus-warning, or boot refusal) consistently, and that warning functions do not emit raw secret-bearing values.
- Check changes to `isOperator`, `operatorSurfaces`, and `isOperatorFor` together, since their surface exclusions differ.
- When changing `packages/mcp-server/src/consistency-run.ts`, verify repair actions still end in exactly one write, that re-reads before writes are preserved, and that exit code 3 still wins over 1.
- When changing `packages/mcp-server/src/conformance-seed-run.ts`, verify emit failures still force exit 1 after the JSON summary is printed.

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
