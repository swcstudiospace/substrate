<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/50)","sourcesHash":"cee3f20eb2e9e467a9a1f25cdfe1d0538afa1cb48104753b6440b24b815b3ed9","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase loads environment-derived server configuration, seeds hosted loop-conformance data, and runs a read-only-or-repair consistency check across the memory index, Hindsight plane, and ledger.

## Interface

- `packages/mcp-server/src/config.ts` exports `loadConfig(env = process.env, probes = {})` returning a `SubstrateConfig`, `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadMentalModelConfig`, and constants including `DEFAULT_DESKTOP_DIR`, `DEFAULT_RAG_MACHINE_SETTINGS`, `HASH_VERSIONS`, `SKILLS_GOVERNANCE_MODES`, and corpus/telemetry bounds. It also exports auth helpers `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `anonymousBridge`, `tokenedSurfaces`, `parseRedisUrl`, and warning producers `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`. `assertGreptimeEnforceBoot` re-checks a supplied config. Nothing is said here about definitions not in the supplied portion.
- `packages/mcp-server/src/conformance-seed-run.ts` is a top-level executable with no exports shown; it calls `loadConfig`, constructs `GreptimeClient` and `Substrate`, runs migrations, registers contract/corpus/mappings, submits and evaluates two tables, and prints JSON.
- `packages/mcp-server/src/consistency-run.ts` exports `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency(argv, deps)`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, `openRealContext`, `CONSISTENCY_USAGE`, `ConsistencyUsageError`, and types `ConsistencyArgs`, `RepairPorts`, `RepairOutcome`, `RepairRun`, `RunnerContext`, `RunnerDeps`, and `RunResult`; its `import.meta.main` block runs `runConsistency`.

## Contracts

- In `packages/mcp-server/src/config.ts`, the visible token-building fragment throws `ConfigError` when the same token value appears under two different keys. `readHandoffKeys` stores the previous key first and the active key last, defaults ids to `k0`/`k1`, and returns `handoffKeyId: null` when no active key is set. `allowAnonymousFrom` returns `true` for `1|true|yes`, `false` for `0|false|no`, and otherwise `tokenCount =[redacted] 0`. `loadConfig` throws `ConfigError` when cache preload is enabled while the cache is off through the shown branch, when `SUBSTRATE_PORT` parses above `65535`, and via called helpers; `loadRagMachineSettings`, `loadDocsReflectSettings`, `loadCorpusSettings`, and `loadReconcileSettings` show fallback-or-clamp behaviour except that `loadReconcileSettings` uses `wholeNumberOrRefuse`, which throws for non-`^\d+$` values. `loadFabricDataplaneSettings` throws when `SUBSTRATE_NATS` is not `off` and the parsed NATS URL is `null`; `natsUrlFrom` returns `null` unless the URL parses with `nats:` or `tls:` and a host, and rejects plaintext `nats:` for non-loopback hosts. `configuredMatch` SHA-256-digests the presented value and every candidate and uses `timingSafeEqual` without returning on the first match.
- In `packages/mcp-server/src/conformance-seed-run.ts`, any argument, missing `config.postgresUrl`, missing `config.greptime`, or missing index exits `2`; accumulated `emitNote` failures cause exit `1` after output.
- In `packages/mcp-server/src/consistency-run.ts`, `parseConsistencyArgs` rejects unknown, duplicate, positional, `=`-joined, and missing-value forms, rejects `--repair-orphans` without `--repair`, `--server-stopped` without `--repair`, and `--repair` without `--server-stopped`. `executeRepairPlan` requires each action to end in exactly one write of its expected kind, re-reads and re-evaluates before writing, counts outcomes as `repaired|already_consistent|skipped|failed`, and does not throw for a throwing port. `runConsistency` returns codes `0`, `1`, `2`, or `3`, with `3` when a store state is not `ok` or checks were skipped.

## Connections

- `packages/mcp-server/src/config.ts` depends inside `loadConfig` on helpers including `loadDbEndpointSettings`, `cacheSettings`, `loadCachePreloadSettings`, `loadPlanningSettings`, `loadBreakerSettings`, `parseGreptimeRecallMode`, `greptimeEvidenceRow`, and many per-feature `*FromEnv`/`load*` functions, and in the visible auth code on `createHash` and `timingSafeEqual`.
- `packages/mcp-server/src/conformance-seed-run.ts` imports from `config.ts`, `greptime.ts`, `loop-contract-registry.ts`, `loop-conformance.ts`, `loop-conformance-seed.ts`, `loop-conformance.fixtures.ts`, and `service.ts`.
- `packages/mcp-server/src/consistency-run.ts` imports from `config.ts`, `consistency-verify.ts`, `greptime.ts`, `index-store.ts`, `memory-forget.ts`, `memory-retain.ts`, `planes/hindsight.ts`, and `types.ts`, plus `readFileSync` from `node:fs`.

## Review notes

- Check that any new `loadConfig` field preserves its shown throw/fallback/clamp mode, that warning functions quote only the fields visible in their messages, and that changes to `configuredMatch`, `isOperator`, `operatorSurfaces`, and `unmappedBearer` keep the token/size/surface branches consistent.
- Check that `packages/mcp-server/src/conformance-seed-run.ts` still gates on arguments, `SUBSTRATE_PG_URL`, and `GREPTIME_URL` before migrating, and that emit failures still force a non-zero exit.
- Check that `packages/mcp-server/src/consistency-run.ts` keeps repair behind `--repair --server-stopped`, keeps the single-final-write shape check, re-reads before writes, scrubs reasons where shown, and preserves the `0|1|2|3` result mapping.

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
