<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/52)","sourcesHash":"0bc4839ba11ec33e6155193187c16e435db556775e5209743fdcb732ff8063e6","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` defines ClickHouse migration validation, client-registry reading, the cognition runtime and its calibration tracking, and central environment-derived configuration.

## Interface

- `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS` (two `expand` entries), and `migrationProblem(migrations)`, which returns a problem string or `null`; no caller is shown in the supplied sources.
- `packages/mcp-server/src/client-registry.ts` exports `readClientSurfaces(path)`, `registeredClients()`, `ClientRegistryEntry`, `ClientRegistryFile`, `readClientRegistry(path)`, `clientRegistry()`, `ClientRegistryReport`, and `describeClients(registry, state?)`. The cached wrappers call the readers with a module-level URL resolved from `import.meta.url`.
- `packages/mcp-server/src/cognition-runtime.ts` exports `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW` (`60`), `CognitionRuntime` (`noteClass`, `hintFor`, `observeVerdict`, `consolidationRound`, `reinforcementDue`, `stats`), and `anyCognition(settings)`.
- `packages/mcp-server/src/cognition-settings.ts` exports `CognitionSettings` and `loadCognitionSettings(env)`; `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker`, and `armBelief(arm)`; `packages/mcp-server/src/config-error.ts` exports `ConfigError`.
- `packages/mcp-server/src/config.ts` (part 1 only) defines `SubstrateConfig` and many exported parsers and constants, including `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `claudeMemSettingsFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`.

## Contracts

- `migrationProblem` enforces ascending, never-reused `NNNN-name` ids; non-empty `up`/`down`; single statements without `;` matching `CREATE`/`ALTER`/`DROP TABLE` on a prefixed table; each `down` target appearing in `up`; `expand` statements only adding, with one `ADD COLUMN|INDEX` clause per `ALTER`; paired create/drop, add/drop column, and add/drop index inverses; `down` statements undoing an `up`; a `contract` not dropping a table created earlier; and an `expand` `CREATE` naming a table not created earlier.
- `readClientSurfaces` returns `null` on read/parse failure, wrong shape, or non-string `surface`/`state`, and also when no surface survives filtering out `not-installed` and `dormant*` states; otherwise it returns sorted unique surfaces. `readClientRegistry` likewise returns `null` for unreadable or malformed input, maps missing `id`/`evidence`/delivery `kind` to `null`, and `describeClients` counts every row by verbatim state while filtering by exact state and sorting by `surface`, then `id`.
- `CognitionRuntime.hintFor` returns `null` without counting when the setting is off; `consolidationRound` returns `null` when off and returns a zero report without incrementing round counters when there are no recent entries or embedding vectors are `null`/length-mismatched. Its `try/catch` returns the partial round and still increments counters; `reinforcementDue` returns `[]` when disabled, when classes are `null`/empty, or on exception, and records scheduled ids only on the successful path.
- `CalibrationTracker.observe` ignores non-finite or out-of-`[0,1]` beliefs; `report` sorts by source and labels a source `unknown` below 30 samples, `well-calibrated` at Brier `<​= 0.15`, `poor` above `0.25`, otherwise `fair`.
- In the visible part of `packages/mcp-server/src/config.ts`, several parsers return `null` or fallback values for unset/invalid input, while `parseFabricConfig` and the `*OrRefuse` helpers throw `ConfigError` for malformed values; `readEvmAnchor`, `readZkProof`, and `readSoonAnchor` instead carry a `problem` string.

## Connections

- `packages/mcp-server/src/clickhouse-migrations.ts` depends on `./recall-telemetry.ts`, `./tool-telemetry.ts`, and `./planes/clickhouse.ts`; `packages/mcp-server/src/client-registry.ts` depends only on `node:fs`.
- `packages/mcp-server/src/cognition-runtime.ts` depends on `./anda/port.ts`, `./confidence-calibration.ts`, `./cognition-settings.ts`, `./episode-consolidation.ts`, `./memory-class.ts`, `./plan-hint.ts`, `./reinforcement.ts`, and `./types.ts`; `packages/mcp-server/src/cognition-settings.ts` depends on `./env-flag.ts` and `./planes/plane-kit.ts`.
- `packages/mcp-server/src/config.ts` aggregates loaders and types from many sibling modules, including analytics, fabric, cognition, ledger, planes, planning, and admission modules, plus `@​substrate/ledger`, `@​substrate/corpus`, and `@​substrate/observability`.

## Review notes

- Check migration changes against both directions of every pair, the `substrate_*` target regex, expand-only-add wording, and the earlier-created-table tracking across the whole list.
- Check registry changes for the `null`-versus-empty distinction, cached-once behaviour in `registeredClients`/`clientRegistry`, and exact-state filtering in `describeClients`.
- Check cognition changes for gate-off return values, counter increments on early-return and exception paths, writer grouping, skipped writers with no space, and the calibration sample threshold.
- For `packages/mcp-server/src/config.ts`, check each new env key for its chosen failure mode (fallback, `null`, `problem`, or `ConfigError`), bounded ranges, and whether messages name variables without echoing values; only part 1 was supplied, so later definitions and `loadConfig` behaviour are not covered here.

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
