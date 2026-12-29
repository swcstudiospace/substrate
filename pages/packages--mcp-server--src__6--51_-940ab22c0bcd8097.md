<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/51)","sourcesHash":"fc9a70719383517caf1eff3ca1ef6b032282243aca35c90a97b85bb94748a9d4","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the MCP server's environment-derived configuration, off-by-default cognition features with in-process calibration, the client-surface registry, and validated ClickHouse migration definitions.

## Interface

- `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS` — two paired `up`/`down` statements creating the recall- and tool-events tables — and `migrationProblem(migrations)`, which returns a problem string or `null`; no caller is shown in the provided source.
- `packages/mcp-server/src/client-registry.ts` exports `readClientSurfaces(path)` and `registeredClients()`; the latter memoises the former over a registry path resolved relative to the file.
- `packages/mcp-server/src/cognition-runtime.ts` exports `CognitionRuntime`, `CognitionDeps`, `CognitionStats`, `CONSOLIDATION_WINDOW` (60), and `anyCognition(settings)`; methods are `noteClass`, `hintFor`, `observeVerdict`, `consolidationRound`, `reinforcementDue`, and `stats`, called by wiring not shown here.
- `packages/mcp-server/src/cognition-settings.ts` exports `CognitionSettings` and `loadCognitionSettings(env)`; `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationTracker`, `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (30), and `armBelief(arm)`; `packages/mcp-server/src/config-error.ts` exports `ConfigError`, re-exported from `packages/mcp-server/src/config.ts` (part 1 provided only).
- `packages/mcp-server/src/config.ts` (part 1) exports `SubstrateConfig`, `GreptimeConfig` and many section types, constants such as `DEFAULT_HERMES_LINEAR_URL`, `DEFAULT_DOD_GATE_TIMEOUT_MS`, `DOCS_BACKENDS`, `DEFAULT_TEI_TIMEOUT_MS`, `DEFAULT_DATABEND_TIMEOUT_MS`, `DEFAULT_ANDA_TIMEOUT_MS`, and env parsers including `resolveLightragQueryMode`, `lightragFromEnv`, `docsGraphFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaFromEnv`, `andaCognitionFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `claudeMemSettingsFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`.

## Contracts

- `migrationProblem` requires ids matching `\d{4}-[a-z0-9-]+` in strictly ascending numeric order, non-empty `up` and `down`, and every statement to be a single `CREATE`/`ALTER`/`DROP TABLE` (no `;`) naming one table matching the `CLICKHOUSE_TABLE_PREFIX`-prefixed pattern; each `down` must name a table its own `up` changed and must invert each `up`: created tables dropped, dropped tables recreated, added/dropped columns and indexes re-dropped/re-added on the same table. In `expand`, `up` statements must be `CREATE TABLE` or a single-clause `ALTER ... ADD COLUMN|INDEX` with no `DROP`/`MODIFY`/`RENAME`/`CLEAR`/`DELETE`/`UPDATE`/`ALTER` elsewhere, and a `CREATE` may not name a table created earlier; in `contract`, a `DROP TABLE` may not name a table an earlier migration created.
- `readClientSurfaces` returns `null` on any read/parse error, non-object registry, missing/non-array `clients`, or any entry whose `surface`/`state` is not a string; otherwise it returns the sorted unique surfaces whose state is neither `not-installed` nor prefixed `dormant`, or `null` when none remain.
- `CognitionRuntime.hintFor` returns `null` without counting when `planHint` is off, else counts requests and hinted results; `observeVerdict` forwards only when `calibration` is on. `consolidationRound` returns `null` when mode is `off`, returns a zero report when no recent entries or embedding count mismatch, skips writers with no space, catches errors from its injected deps and still accumulates round counters; `reinforcementDue` returns `[]` when off, when kind classes are null/empty, or on caught errors, and records scheduled ids with the current time.
- `CalibrationTracker.observe` ignores non-finite or out-of-`[0,1]` beliefs; `report` is sorted by source and sets `verdict` to `unknown` below 30 samples, else `well-calibrated` at Brier ≤ 0.15, `poor` above 0.25, else `fair`; `armBelief` is `alpha / (alpha + beta)`.
- `loadCognitionSettings` uses `parsePlaneMode` for `SUBSTRATE_RETAIN_CLASS`/`SUBSTRATE_CONSOLIDATE` and `envFlag` for the three boolean switches.
- In `packages/mcp-server/src/config.ts`, several parsers fall back rather than throw: missing URLs yield `null` (`lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, `railwayHostingFromEnv`), numeric fields go through `boundedInt` or explicit range checks, and unrecognised warehouse/Anda feature modes resolve to `off`. `andaFromEnv` writes a stderr warning when `SUBSTRATE_ANDA` is on, `ANDA_BRAIN_URL` is set and `ANDA_NEXUS_URL` is unset, and only includes a Brain config when the Nexus URL is set, global mode is not `off`, and the Brain mode is `shadow`/`enforce`. `readEvmAnchor`, `readZkProof` and `readSoonAnchor` return `problem` strings instead of throwing. By contrast `parseFabricConfig` and the internal `*OrRefuse` helpers throw `ConfigError` on bad values (unknown fabric mode, missing root fingerprint with an engaged mode, malformed fabric URL, non-loopback `http` under enforce, malformed repo/memory/capability/artefact/FSM/crew seeds); `ConfigError` sets `name` to `"ConfigError"`.

## Connections

These files depend on `node:fs`, `node:crypto`, `node:path` and on sibling modules including `./recall-telemetry.ts`, `./tool-telemetry.ts`, `./planes/clickhouse.ts`, `./env-flag.ts`, `./planes/plane-kit.ts`, `./confidence-calibration.ts`, `./episode-consolidation.ts`, `./memory-class.ts`, `./plan-hint.ts`, `./reinforcement.ts`, `./anda/port.ts`, `./types.ts`, plus, for `packages/mcp-server/src/config.ts`, a large set of per-feature settings modules under `src/` and `src/planes/`, `src/planning/`, `src/anda/`, `src/gpc/`, `src/dataplane/catalogue/`, and the `@​substrate/ledger`, `@​substrate/corpus` and `@​substrate/observability` packages.

## Review notes

Check that new migrations keep ascending, never-reused ids and exact `down` inverses, especially column/index matching and the expand/contract restrictions. Preserve the `null`-versus-empty distinction in `registeredClients` and the per-setting gating and counter updates in `CognitionRuntime`, noting that `hintFor` has no local error handling around `planHintFor`. For config changes, verify each env variable's default/off behaviour, clamp bounds, and whether a bad value falls back, records a `problem`/`rejected` field, or throws `ConfigError`, and confirm error/warning strings name variables rather than values.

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
