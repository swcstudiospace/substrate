<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/52)","sourcesHash":"88c6b4177c84f8a0106bf0c2b2b8ac08580ec1c1fe9daa230ed1d65ba335759a","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines ClickHouse migration validation, the file-backed client registry, cognition runtime and settings, confidence calibration, a configuration error type, and the first part of environment-derived server configuration.

## Interface

- `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS` with expand entries `0001-recall-events` and `0002-tool-events`, and `migrationProblem(migrations)` returning the first problem string or `null`.
- `packages/mcp-server/src/client-registry.ts` exports `readClientSurfaces(path)`, process-cached `registeredClients()`, `ClientRegistryEntry`, `ClientRegistryFile`, `readClientRegistry(path)`, process-cached `clientRegistry()`, `ClientRegistryReport`, and `describeClients(registry, state?)`.
- `packages/mcp-server/src/cognition-runtime.ts` exports `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW` (`60`), `CognitionRuntime` with `noteClass`, `hintFor`, `observeVerdict`, `consolidationRound`, `reinforcementDue`, and `stats`, and `anyCognition(settings)`.
- `packages/mcp-server/src/cognition-settings.ts` exports `CognitionSettings` and `loadCognitionSettings(env)`.
- `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe` and `report`, and `armBelief(arm)`.
- `packages/mcp-server/src/config-error.ts` exports `ConfigError extends Error`, setting `name` to `"ConfigError"`.
- `packages/mcp-server/src/config.ts` (part 1 of 2 only) re-exports `ConfigError` and defines `SubstrateConfig` plus parsers including `resolveLightragQueryMode`, `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `claudeMemSettingsFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`, alongside many default constants. No caller outside these files is shown except internal imports between them.

## Contracts

`migrationProblem` requires ids matching `NNNN-name` with strictly ascending numeric prefixes, non-empty `up` and `down`, and every statement to be a single `CREATE TABLE`, `ALTER TABLE`, or `DROP TABLE` naming one table prefixed by `CLICKHOUSE_TABLE_PREFIX`, with no semicolon. Each `down` target must appear among its migration's `up` targets. An `expand` statement must be `CREATE TABLE` or `ALTER TABLE ... ADD COLUMN|INDEX`, an `ALTER` must contain exactly one such `ADD`, and a following comma clause containing `DROP`, `MODIFY`, `RENAME`, `CLEAR`, `DELETE`, `UPDATE`, or `ALTER` is rejected. Across the whole list, added and dropped columns and indexes must be inversely restored by `down`, a created table must be dropped by `down`, a dropped table must be recreated by `down`, every `down` statement must undo an `up` statement, a `contract` must not drop a table created by an earlier migration, and an `expand` `CREATE TABLE` must not recreate a table already created earlier or earlier in the same migration.

In `packages/mcp-server/src/client-registry.ts`, unreadable or malformed input returns `null` from `readClientSurfaces`, `readClientRegistry`, `registeredClients`, and `clientRegistry`; `readClientSurfaces` also returns `null` when no surface survives filtering. It requires `clients` to be an array and each entry's `surface` and `state` to be strings, excludes states `not-installed` and any starting with `dormant`, and returns sorted unique surfaces. `readClientRegistry` coerces non-string `id`, `evidence`, and `delivery.kind`, and non-number `version`, to `null`. `describeClients` counts every row by verbatim `state`, optionally filters by exact state, and sorts by `surface` then `id`.

`CognitionRuntime.hintFor` returns `null` without counting when `planHint` is off; otherwise it increments requests and increments `hinted` only for non-null hints. `observeVerdict` forwards only when `calibration` is enabled. `consolidationRound` returns `null` when mode is `off`; empty recent entries or a null or length-mismatched embedding result returns a zero report without incrementing round counters; other exceptions are caught and the accumulated partial round is still counted. `reinforcementDue` returns `[]` when disabled, when classes are null or empty, or on exception; it discards entries whose `created` does not parse to a finite time, records each returned id in `scheduled` at the current time, and increments its round counter only on the successful path. `CalibrationTracker.observe` ignores non-finite beliefs or beliefs outside `[0, 1]`; `report` sorts by source and gives `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, otherwise `fair`. `armBelief` computes `alpha / (alpha + beta)` with no zero-denominator guard in the shown code.

In the shown part of `packages/mcp-server/src/config.ts`, several parsers fall back instead of throwing: unrecognised warehouse and Anda modes become `off`, bad bounded numbers use defaults via `boundedInt`, blank URLs make the corresponding config `null`, and `readEvmAnchor`, `readZkProof`, and `readSoonAnchor` collect rule text into `problem` fields. By contrast, `parseFabricConfig` and the shown `*OrRefuse` helpers throw `ConfigError` for invalid fabric modes, a missing or malformed root fingerprint, an invalid fabric URL, non-loopback plaintext `enforce`, and malformed registry, seed, binding, artefact, or session-blob settings.

## Connections

`packages/mcp-server/src/clickhouse-migrations.ts` depends on `RECALL_EVENTS_DDL` and `RECALL_EVENTS_TABLE` from `packages/mcp-server/src/recall-telemetry.ts`, `TOOL_EVENTS_DDL` and `TOOL_EVENTS_TABLE` from `packages/mcp-server/src/tool-telemetry.ts`, and `CLICKHOUSE_TABLE_PREFIX` from `packages/mcp-server/src/planes/clickhouse.ts`. `packages/mcp-server/src/client-registry.ts` uses `readFileSync` from `node:fs` and resolves `../../../infra/identity/clients.json` relative to its own module URL. `packages/mcp-server/src/cognition-runtime.ts` depends on `NexusPort`, `CalibrationTracker`, `CognitionSettings`, `runConsolidation`, `ClassTally`, `planHintFor`, `dueReinforcements`, and `MemoryEntry` from sibling modules. `packages/mcp-server/src/cognition-settings.ts` uses `envFlag` and `parsePlaneMode`. The shown part of `packages/mcp-server/src/config.ts` imports a large set of sibling settings parsers and types, plus `@​substrate/ledger`, `@​substrate/corpus`, `@​substrate/observability`, and Node `node:crypto`, `node:path`, and `node:fs`.

## Review notes

Check that new migrations keep ascending unused ids, that `expand` and `contract` semantics still match the validator's statement patterns, and that every added or dropped column, index, and table has the exact inverse in `down`. Check registry changes against the `null`-versus-empty distinction, the `dormant` prefix filter, and the process-level caches, which are never invalidated in the shown code. Check cognition changes for counter increments on early-return and exception paths, per-writer space skipping, and the `scheduled` cooldown map. Check calibration threshold and sample-count changes against `report`, and re-check any config parser change for whether it falls back, records a `problem`, or throws `ConfigError`, since the shown code uses all three.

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

- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/client-registry.ts`
- `packages/mcp-server/src/cognition-runtime.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/confidence-calibration.ts`
- `packages/mcp-server/src/config-error.ts`
- `packages/mcp-server/src/config.ts`
