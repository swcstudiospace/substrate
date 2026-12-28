<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/50)","sourcesHash":"ad12d646d3ac41155ac3124418ee2b68cac853f709487f6fbf9bbf6d35a65408","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts","packages/mcp-server/src/consistency-run.ts"]} -->
# packages/mcp-server/src (7/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides environment-derived configuration for the MCP server and two standalone Bun runners for conformance seeding and cross-store consistency verification.

## Interface

In the shown part of `packages/mcp-server/src/config.ts`, `loadConfig(env, probes)` assembles a `SubstrateConfig` from environment variables, while `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, and `loadMentalModelConfig` parse narrower settings groups. `bootFabricDataplane` invokes its `start` callback only when NATS mode is not `off`. Authentication helpers are `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `anonymousBridge`, and `tokenedSurfaces`. Boot-warning helpers are `configWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, `contextualRecallConfigWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, and `hindsightConfigWarnings`; `assertGreptimeEnforceBoot` revalidates Greptime enforce mode.

`packages/mcp-server/src/conformance-seed-run.ts` exports nothing and runs at startup. It calls `loadConfig`, constructs `GreptimeClient` and `Substrate`, migrates the index, registers contract, corpus, and state mappings, submits and evaluates two conformance tables, prints JSON, and exits `1` if any mirrored event emission failed.

`packages/mcp-server/src/consistency-run.ts` exports `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, and `openRealContext`, plus related types and `CONSISTENCY_USAGE`. Its main entry passes `process.argv.slice(2)` to `runConsistency` and exits with the returned code.

## Contracts

`loadConfig` throws `ConfigError` for several invalid inputs visible here, including an out-of-range `SUBSTRATE_PORT`, cache preload requested without an enabled cache, invalid legacy numeric values, and errors wrapped from `*ForBoot` loaders when they raise `PlaneConfigError`. Other parsers fall back or clamp instead: `loadRagMachineSettings` uses defaults for invalid values, `loadReconcileSettings` clamps intervals and windows after refusing non-whole numbers, and several mode parsers retain a default mode while storing the rejected value for a warning function.

Token comparison in `configuredMatch` digests the presented and every configured token with SHA-256 and uses `timingSafeEqual` without returning on the first match. `isOperator` returns `true` for a token-free anonymous configuration with no operator tokens, requires an operator-token match otherwise, and excludes swarm, guest, and `substrate` surfaces; `operatorSurfaces` applies the swarm and `substrate` exclusions but not the guest exclusion shown in `isOperator`.

`parseConsistencyArgs` rejects unknown, duplicated, positional, and malformed arguments, requires `--repair` to include `--server-stopped`, and requires `--repair-orphans` and `--server-stopped` to accompany `--repair`. `executeRepairPlan` accepts only actions with one final write of the expected kind, re-evaluates requirements before writing, and records outcomes instead of throwing for individual action failures. `runConsistency` returns codes `0` through `3`, with unreachable stores or skipped checks taking precedence over drift.

## Connections

`packages/mcp-server/src/conformance-seed-run.ts` depends on `loadConfig` from `packages/mcp-server/src/config.ts`, `GreptimeClient`, `Substrate`, conformance seed and fixture data, and registry/conformance accessors obtained from the substrate index.

`packages/mcp-server/src/consistency-run.ts` depends on `loadConfig`, consistency verification and repair planning, `GreptimeClient`, `IndexStore`, memory retain/forget helpers, Hindsight plane functions, and Node filesystem reading for the retain outbox.

The shown part of `packages/mcp-server/src/config.ts` calls numerous configuration, endpoint-classification, plane-settings, and parsing helpers whose definitions are outside the shown part.

## Review notes

Check changes to default, clamped, rejected, and throwing branches separately; similar environment variables use different failure behaviour. Check `SUBSTRATE_PORT` boundary values, blank-versus-unset handling, and port `65535`/`65536`. Preserve the distinctions among missing, unknown, short, operator, swarm, guest, and `substrate` tokens, and verify warning functions never receive token values from the paths shown. For consistency repairs, check malformed plans, changed entries before writes, forgotten entries after re-retain, shared documents, orphan gating, and exit-code precedence.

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
