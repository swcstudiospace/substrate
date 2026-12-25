<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/47)","sourcesHash":"c7d00ce7de2e34389d97747e2cb686c20f3e5991390ec1c95cbf53452ff0c52e","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds environment-derived server configuration and provides two standalone operator executables for conformance seeding and cross-store consistency checking.

## Interface

- `packages/mcp-server/src/config.ts` (part shown): exports warning helpers such as `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `configWarnings`, `swarmTokenWarnings`, and `desktopConfigWarnings`; settings loaders including `loadFabricDataplaneSettings`, `loadCorpusSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadLedgerSettings`, and `loadMentalModelConfig`; token helpers `surfaceForToken`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, and `isReviewToken`; and types/constants such as `SubstrateConfig` fields, `HASH_VERSIONS`, `MEMORY_LIFECYCLE_MODES`, `SKILLS_GOVERNANCE_MODES`, and corpus bounds. `loadConfig` is imported by both executables below; its definition is outside the shown fragment.
- `packages/mcp-server/src/conformance-seed-run.ts`: a top-level Bun script with no exports. It rejects any arguments, requires a Postgres URL and Greptime configuration, runs migrations, registers contracts, corpus and mappings, submits and evaluates two tables, prints JSON, and exits `1` if any note emission failed.
- `packages/mcp-server/src/consistency-run.ts`: exports `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, and `openRealContext`. When run as the main module it calls `runConsistency` with `openRealContext` and exits with the returned code `0`, `1`, `2`, or `3`.

## Contracts

- Configuration parsing has three behaviours: some loaders throw `ConfigError` on invalid input (for example invalid reconcile numbers, cache-preload values, event-bus mode, ledger TTL, or NATS settings); others fall back to a default and record a rejected value or `problems` entry for a warning helper; others silently clamp or fall back through helpers such as `boundedInt`, `positiveOr`, `unitIntervalOr`, and `clampedIntOr`.
- Several mode parsers default conservatively in code: unrecognised memory expiry and lifecycle values become `report`, hash version becomes `v1`, event idempotency and skills governance become `off`, and skills-governance rejected values are truncated to 40 characters.
- Token matching hashes presented and configured values with SHA-256 and compares digests using `timingSafeEqual` without returning on the first match. `isOperator` returns true for the bare no-token anonymous case, otherwise requires a configured operator token whose mapped surface is not a swarm surface, not a guest surface, and not `substrate`; unmapped bearers are distinguished by `unmappedBearer`.
- `packages/mcp-server/src/consistency-run.ts` parses only known flags, rejects duplicates, `--flag=value` forms for value flags, positional arguments, invalid bank/limit/since values, `--repair-orphans` without `--repair`, and `--repair` without `--server-stopped`. Repair actions must have a recognised shape ending in exactly one matching write; each action re-evaluates its `require` steps and re-reads the entry row immediately before writing.

## Connections

- `packages/mcp-server/src/conformance-seed-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, and the loop contract/conformance registry, seed, and fixture modules for `loop-contract-registry.ts`, `loop-conformance.ts`, `loop-conformance-seed.ts`, and `loop-conformance.fixtures.ts`.
- `packages/mcp-server/src/consistency-run.ts` depends on `loadConfig`, `GreptimeClient`, `IndexStore`, consistency verification and repair planning from `consistency-verify.ts`, retain/forget helpers from `memory-retain.ts` and `memory-forget.ts`, and Hindsight plane functions from `planes/hindsight.ts`.
- The shown `packages/mcp-server/src/config.ts` fragment calls many internal `*FromEnv` and `load*Settings` helpers and endpoint-classification helpers; their implementations are outside the shown fragment.

## Review notes

- Check that any new environment variable follows the intended failure class: boot refusal, recorded rejection/problem with a warning, or silent clamp/fallback, and that rejected values are not credentials.
- Check token changes through `configuredMatch`, `surfaceForToken`, `isOperator`, and `operatorSurfaces` together, especially anonymous, swarm, guest, and `substrate` cases.
- Check consistency repairs for the re-read-before-write path, the single-write shape check, and the post-retain forget handling; any new repair action needs a corresponding `ACTION_SHAPE` entry.
- Check exit-code changes in both executables: conformance seeding separates usage refusal (`2`) from emission failure (`1`), while consistency runs map unreadable stores or skipped checks to `3` ahead of drift (`1`).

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
