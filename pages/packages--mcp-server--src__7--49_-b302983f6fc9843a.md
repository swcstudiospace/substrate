<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/49)","sourcesHash":"c8db8e24890354e467b34c7bad887bcdd5d7795cf360b114ecada34d915f9c53","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part turns process environment into the server's typed configuration and access checks, and provides two operator-run scripts for seeding conformance data and verifying or repairing memory-store consistency.

## Interface

- `packages/mcp-server/src/config.ts` (part 2 of 2 only): the tail of a config-building function returning a large object assembled from many `*FromEnv`/`load*` helpers, plus exported loaders and parsers including `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadLedgerSettings`, `loadIndexArchiveSettings`, `loadMetricsHistorySettings`, `loadMentalModelConfig`, and `parseRedisUrl`. Auth helpers are `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, and `isReviewToken`. Boot-warning producers are `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `hindsightConfigWarnings`, `swarmTokenWarnings`, and `desktopConfigWarnings`, with exported constants `STRANDED_OPERATOR_TOKEN_WARNING`, `ANONYMOUS_OPERATOR_TOKEN_WARNING`, and `WHITESPACE_OPERATOR_ENTRY_WARNING`.
- `packages/mcp-server/src/conformance-seed-run.ts`: a top-level executable with no exports; it imports `loadConfig` from `packages/mcp-server/src/config.ts` and runs when invoked directly.
- `packages/mcp-server/src/consistency-run.ts`: exports `CONSISTENCY_USAGE`, `ConsistencyUsageError`, `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, `openRealContext`, and the `ConsistencyArgs`, `RepairPorts`, `RepairOutcome`, `RepairRun`, `RunnerContext`, `RunnerDeps`, and `RunResult` types. `runConsistency` is called by its own `import.meta.main` block; `openRealContext` supplies its real dependencies.

## Contracts

- In `packages/mcp-server/src/config.ts`, numeric helpers fall back or clamp rather than throw: `nonNegativeOr`, `positiveOr`, `positiveNumberOr`, `unitIntervalOr`, `clampedIntOr`, `boundedInt`, and `positiveIntOr` return defaults or bounds for blank, non-finite, or out-of-range input. Several mode parsers similarly keep a default and store the rejected raw value for a warning: `memoryExpiryFromEnv`, `hashVersionFromEnv`, `memoryLifecycleFromEnv`, `eventIdempotencyFromEnv`, and `skillsGovernanceFromEnv` (truncated to 40 characters). Others throw `ConfigError`: `dragonflyGateOr`, `wholeNumberOrRefuse`, `natsStreamMaxBytesFrom`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings` for a non-`on`/`off` value, `breakerPolicyOf`, `dbEndpointPolicyFrom`, and `loadLedgerSettings` for a non-duration or zero-total TTL.
- `loadFabricDataplaneSettings` throws `ConfigError` when NATS is not `off` and `natsUrlFrom` returns null; `natsUrlFrom` also returns null for non-`nats:`/`tls:` URLs, empty hosts, and plaintext `nats:` to a non-loopback host. `bootFabricDataplane` returns without calling `start` when `nats` is `off`.
- `loadDbEndpointSettings` throws for cloud-plaintext URLs, for cloud-TLS URLs on authoritative planes, and in `enforce` policy for a `direct` class; report-only Hindsight/LightRAG classes are set only when `hasEndpointTarget` holds. `parseRedisUrl` returns `refused` for a `redis:`/`rediss:` URL classified `direct`, and returns an unparseable URL as `ok`.
- Token comparison in `configuredMatch` hashes every configured candidate with SHA-256 and uses `timingSafeEqual` without early exit. `isOperator` returns true for a tokenless, anonymous, operator-tokenless config; otherwise it requires a match in `operatorTokens` that maps to a surface, and excludes swarm, guest, and `substrate` surfaces. `operatorSurfaces` applies the swarm/`substrate` exclusion but not the guest exclusion. `isOperatorFor` further requires the operation to be in the surface's scope when a scope exists. `isReviewToken` returns false for non-string, blank, or unmatched input.
- In `packages/mcp-server/src/consistency-run.ts`, `parseConsistencyArgs` rejects unknown, duplicated, positional, and `--flag=value` forms, and rejects `--repair` without `--server-stopped`. `executeRepairPlan` accepts only actions whose steps end in exactly one write of the action's kind, re-reads and re-checks before that write via `changedBeforeWrite`, and converts a throwing port into a `failed` outcome. `runConsistency` returns exit code 3 when any store state is not `ok` or checks were skipped, else 1 on findings, else 0.
- In `packages/mcp-server/src/conformance-seed-run.ts`, any argument, missing `postgresUrl`, or missing `greptime` exits 2 before writes; after printing its JSON summary it exits 1 if any `emitNote` call failed.

## Connections

- `packages/mcp-server/src/config.ts` depends on `process.env`-shaped records, `node:crypto` hashing, and many sibling loaders and constants not shown in this part.
- `packages/mcp-server/src/conformance-seed-run.ts` depends on `GreptimeClient`, `Substrate`, and the contract/conformance registries reached through `substrate.index`.
- `packages/mcp-server/src/consistency-run.ts` depends on `IndexStore`, `GreptimeClient`, `verifyConsistency`/`planRepairs` from `packages/mcp-server/src/consistency-verify.ts`, `replayRetain`, and the Hindsight plane functions in `packages/mcp-server/src/planes/hindsight.ts`.

## Review notes

- Check any default, bound, or fallback change against every field in the returned config object, since most knobs silently substitute rather than throw.
- Check whether a new rejected-value warning quotes the raw value, quotes it truncated, or names only the variable; the existing functions differ.
- Recheck `isOperator`, `operatorSurfaces`, and `configWarnings` together when surface sets change; they do not apply identical exclusion sets.
- For repair changes, preserve the single-write-last shape, the pre-write re-read, and the `afterRetain` cleanup; weakening any one reopens the interleavings they guard.
- For `listBankDocuments`, test the no-`total` pagination path and the 404 probe path separately; both decide whether orphan checks run at all.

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
