<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/50)","sourcesHash":"7758f0eedf9ff31e821fbe9d1e499d82869241c1881d70c1d22768117e303cbf","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase builds the MCP server's environment-derived configuration and provides two operator-run executables for seeding conformance data and verifying cross-store consistency.

## Interface

- The visible part of `packages/mcp-server/src/config.ts` exports `loadConfig(env, probes)`, which assembles a `SubstrateConfig`, plus focused loaders `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, and `loadAdmissionSettings`.
- `packages/mcp-server/src/config.ts` also exports authentication helpers `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, and `isReviewToken`, and boot-warning helpers including `configWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, `hindsightConfigWarnings`, and mode-specific warning functions.
- `packages/mcp-server/src/config.ts` exports constants and types including `DEFAULT_DESKTOP_DIR`, `DEFAULT_RAG_MACHINE_SETTINGS`, `RagMachineSettings`, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, corpus bounds, and `DEFAULT_BUDGETS`.
- `packages/mcp-server/src/conformance-seed-run.ts` is a top-level executable with no exported interface; it rejects arguments, then registers contract, corpus, and mapping data and prints a JSON summary.
- `packages/mcp-server/src/consistency-run.ts` exports `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, and `openRealContext`; its main guard runs `runConsistency` with `Date.now` and `openRealContext`.

## Contracts

- In `packages/mcp-server/src/config.ts`, an unknown `SUBSTRATE_TOKEN_<​SURFACE>` suffix throws `ConfigError`, and the same token value under two different token variables throws `ConfigError`; duplicates within one variable are de-duplicated.
- `readHandoffKeys` inserts the previous handoff key before the active key, so the active value wins if both use the same id; `handoffKeyId` is `null` when no active key is set, and default ids are `k1` for active and `k0` for previous.
- `loadConfig` throws `ConfigError` for cases including `SUBSTRATE_PORT` above 65535, invalid legacy numeric values, cache preload enabled while the cache is off in the specified configuration, and delegated loaders that convert `PlaneConfigError` into `ConfigError`.
- Several loaders fall back instead of throwing: `loadRagMachineSettings` uses defaults for invalid numbers, unrecognised mode loaders such as memory expiry, hash version, memory lifecycle, event idempotency, and skills governance keep a default mode and store the rejected value for warning functions.
- `anonymousBridge` returns true only when `allowAnonymous` is true and at least one token exists; `tokenedSurfaces` returns the set of surfaces present in `config.tokens.values()`.
- `isOperator` excludes swarm surfaces, guest surfaces, and the `substrate` surface from operator authority even when their token is listed, and `operatorSurfaces` applies swarm and `substrate` exclusions when collecting surfaces; `configuredMatch` compares SHA-256 digests with `timingSafeEqual` without early return on a match.
- In `packages/mcp-server/src/consistency-run.ts`, `parseConsistencyArgs` rejects unknown flags, duplicates, positional arguments, missing values, `--repair-orphans` without `--repair`, `--server-stopped` without `--repair`, and `--repair` without `--server-stopped`.
- `runConsistency` returns exit code `3` when any store is not `ok` or checks were skipped, otherwise `1` when findings exist and `0` when none exist; usage and open refusals return `2`.
- `executeRepairPlan` validates each action's shape, re-reads entries and documents before the single final write, re-checks after a retain, and converts per-action throws into `failed` outcomes while continuing.

## Connections

- `packages/mcp-server/src/config.ts` depends on `process.env` by default, `process.stderr` for some parse warnings and skipped-preload output, and injected `ConfigProbes` for the SLO checkpoint default-directory check.
- `packages/mcp-server/src/conformance-seed-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, contract-registry and conformance types, and seed and fixture exports from `loop-conformance-seed.ts` and `loop-conformance.fixtures.ts`.
- `packages/mcp-server/src/consistency-run.ts` depends on `loadConfig`, `consistency-verify.ts` for verification and repair planning, `GreptimeClient`, `IndexStore`, `isForgetMarker`, `replayRetain`, Hindsight plane helpers, and `SURFACES` and `MemoryEntry` from `types.ts`.

## Review notes

- When changing `packages/mcp-server/src/config.ts`, check every new environment variable for its chosen failure mode: throw `ConfigError`, fall back silently, or fall back with a stored rejected value and a warning function.
- Check token and operator changes against duplicate-token refusal, short-token handling in `readReviewTokens`, swarm, guest, and `substrate` exclusions, and whether warnings name variables or surfaces rather than token values.
- When changing loaders that delegate to plane settings, check that `PlaneConfigError` is wrapped as `ConfigError` and other errors are rethrown unchanged.
- When changing `packages/mcp-server/src/consistency-run.ts`, check argument strictness, the repair guards around `--server-stopped`, re-reads before writes, `afterRetain` handling, and exit-code precedence.
- When changing `packages/mcp-server/src/conformance-seed-run.ts`, check that missing `SUBSTRATE_PG_URL` or Greptime configuration exits before seeding, and that collected emit failures still cause exit `1` after the JSON summary is printed.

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
