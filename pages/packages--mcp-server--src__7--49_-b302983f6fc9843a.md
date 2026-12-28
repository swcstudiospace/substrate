<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/49)","sourcesHash":"bf0ef7ba6cda75d5d9f77a6cf1c942d8f8156bcf87cbf3c4bc0afac3b662f15a","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds environment-derived server configuration and provides two operator-run consistency and conformance utilities.

## Interface

- `packages/mcp-server/src/config.ts` (part 2 of 2 only): the tail of `loadConfig()` returning `SubstrateConfig` fields, plus exported parsers and diagnostics including `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadAdmissionSettings`, `loadLedgerSettings`, `loadIndexArchiveSettings`, `loadMetricsHistorySettings`, `loadMentalModelConfig`, `parseRedisUrl`, `parseMetricsHistoryTtl`, and `isGreptimeDuration`.
- Also exported from `packages/mcp-server/src/config.ts`: token and operator helpers `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, and `isReviewToken`; warning functions `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `hindsightConfigWarnings`, `swarmTokenWarnings`, and `desktopConfigWarnings`; and constants/types such as `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, bounds, defaults, `CorpusSettings`, `FabricDataplaneSettings`, `LedgerSettings`, and `MentalModelSettings`.
- `packages/mcp-server/src/conformance-seed-run.ts` exports nothing; as a script it calls `loadConfig()`, constructs `GreptimeClient` and `Substrate`, runs migrations, registers contracts, corpus and mappings, submits and evaluates two tables, prints JSON, and exits.
- `packages/mcp-server/src/consistency-run.ts` exports `CONSISTENCY_USAGE`, `ConsistencyUsageError`, `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, and `openRealContext`, plus their argument, port, outcome, and result types. Its `import.meta.main` block calls `runConsistency(process.argv.slice(2), { now: Date.now, open: openRealContext })`.

## Contracts

- Many numeric parsers in `packages/mcp-server/src/config.ts` clamp or fall back: `boundedInt` truncates and clamps, `positiveOr` and `positiveIntOr` require positive values, `unitIntervalOr` requires `[0, 1]`, `clampedIntOr` rejects non-whole input by returning the fallback, and `nonNegativeOr` accepts zero.
- Several mode parsers retain a fallback and record the rejected raw value for a warning function: memory expiry falls back to `report`, hash version to `v1`, memory lifecycle to `report`, event idempotency to `off`, and skills governance to `off` with the rejected value truncated to 40 characters. Relative `SUBSTRATE_SLO_CHECKPOINT` and `SUBSTRATE_AGENT_SKILLS_ROOT` values produce `null` plus a rejected field.
- Other parsers throw `ConfigError`: invalid reconcile whole numbers, invalid dragonfly gate, invalid cache-preload mode or range, invalid event-bus mode, invalid Greptime ledger TTL or zero-total TTL, invalid NATS stream byte count, NATS enabled without a valid URL, and several settings loaded through `PlaneConfigError`-to-`ConfigError` wrappers.
- `natsUrlFrom` returns `null` unless the URL parses, has a host, uses `nats:` or `tls:`, and uses loopback for plaintext `nats:`. `loadDbEndpointSettings` throws for cloud plaintext URLs, for cloud TLS URLs on authoritative planes, and for `direct` endpoints under `enforce`. `parseRedisUrl` returns `refused` for a Redis URL classified `direct`.
- `configuredMatch` hashes the presented token and every configured token with SHA-256 and compares all digests with `timingSafeEqual` without returning on the first match. `isOperator` returns true for the tokenless anonymous case only when `tokens.size =[redacted] 0`, `allowAnonymous` is true, and no operator tokens exist; otherwise it requires an operator-token match and excludes swarm, guest, and `substrate` surfaces. `operatorSurfaces` omits swarm and `substrate` surfaces. `isReviewToken` requires a non-empty trimmed string matching `memoryReviewTokens`.
- `packages/mcp-server/src/consistency-run.ts` parsing rejects unknown, duplicate, positional, `--flag=value`, and missing-value arguments; validates bank, limit, and ISO timestamp formats; and rejects `--repair-orphans` without `--repair`, `--server-stopped` without `--repair`, and `--repair` without `--server-stopped`. `executeRepairPlan` requires each action to end in exactly one write of its own kind, re-reads entries and re-evaluates requirements immediately before writing, and records per-action outcomes without throwing per action. `runConsistency` maps usage failures to code 2, unread stores or skipped checks to code 3, findings to code 1, and no findings to code 0.
- `packages/mcp-server/src/conformance-seed-run.ts` exits with code 2 on arguments or missing `SUBSTRATE_PG_URL`/`GREPTIME_URL`, collects note-emission failures while continuing, prints results, and exits 1 if any emission failed.

## Connections

- `packages/mcp-server/src/config.ts` depends on symbols not defined in the shown fragment, including `ConfigError`, `PlaneConfigError`, numerous `load*`, `parse*`, and `*FromEnv` helpers, `DEFAULT_*` constants, `SURFACES`, `SWARM_SURFACES`, `isKnownDesktopSurface`, `isSwarmSurface`, `isGuestSurface`, `tokenEnvName`, and Node hashing and timing-comparison functions.
- `packages/mcp-server/src/conformance-seed-run.ts` imports from `./config.ts`, `./greptime.ts`, `./loop-contract-registry.ts`, `./loop-conformance.ts`, `./loop-conformance-seed.ts`, `./loop-conformance.fixtures.ts`, and `./service.ts`.
- `packages/mcp-server/src/consistency-run.ts` imports from `./config.ts`, `./consistency-verify.ts`, `./greptime.ts`, `./index-store.ts`, `./memory-forget.ts`, `./memory-retain.ts`, `./planes/hindsight.ts`, and `./types.ts`, and uses `readFileSync` from `node:fs`.

## Review notes

- Check every changed environment variable for its exact fallback, bounds, rejected-value field, and whether it throws, warns, clamps, or silently defaults; rejected-value warnings must match what the parser actually stores.
- Check token changes through `configuredMatch`, `surfaceForToken`, `isOperator`, `isOperatorFor`, `operatorSurfaces`, and `unmappedBearer` together, especially anonymous, swarm, guest, and `substrate` cases.
- Check repair changes against the single-final-write shape, pre-write re-reads, post-retain forget handling, orphan gating, and exit-code precedence in `packages/mcp-server/src/consistency-run.ts`.
- Check seed-script changes for argument rejection, missing-store exits, emission-failure collection, and the final exit code in `packages/mcp-server/src/conformance-seed-run.ts`.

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
