<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/51)","sourcesHash":"d7ffbe9215ab5504a0f06dcae1de09a092346776df6bc7989ff359edf1446693","sourceSha":"ced5ee01e5ac29110fb32c89ba7cb2315867fc1e","sources":["packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` loads environment-derived process configuration and implements the client-surface registry and in-process cognition counters, consolidation, and reinforcement scheduling.

## Interface

- `packages/mcp-server/src/client-registry.ts` exports `readClientSurfaces(path)` and `registeredClients()`; the latter calls the former once with `REGISTRY_URL` resolved relative to the module file and caches the result in module state.
- `packages/mcp-server/src/cognition-settings.ts` exports `CognitionSettings` and `loadCognitionSettings(env)`, which maps five `SUBSTRATE_*` variables through `parsePlaneMode` and `envFlag`.
- `packages/mcp-server/src/cognition-runtime.ts` exports `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW` (`60`), `anyCognition(s)`, and `CognitionRuntime` with `noteClass`, `hintFor`, `observeVerdict`, `consolidationRound`, `reinforcementDue`, and `stats`. Callers supply all I/O through `CognitionDeps`: `recentEntries`, `embed`, `kindClasses`, `spaceFor`, `now`, `port`, and `settings`.
- `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` (`observe`, `report`), and `armBelief`.
- `packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass that sets `name` to `"ConfigError"`.
- The visible part of `packages/mcp-server/src/config.ts` (part 1 of 2 only) re-exports `ConfigError` and exports many `*FromEnv`/`resolve*`/`read*`/`parse*` functions, constants, and types, including `SubstrateConfig`, `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `claudeMemSettingsFromEnv`, `readEvmAnchor`, `readZkProof`, `readSoonAnchor`, `tokenEnvName`, `fabricModeEnvName`, and `parseFabricConfig`. No external callers are shown in the provided source.

## Contracts

- `readClientSurfaces` returns `null` on any read/parse error, non-object registry, missing or non-array `clients`, non-string `surface`/`state` in any entry, or an empty filtered set. Otherwise it returns sorted unique surfaces whose state is not `not-installed` and does not start with `dormant`.
- `CognitionRuntime.hintFor` returns `null` without counting when `settings.planHint` is false; otherwise it increments `hintRequests` before awaiting `planHintFor` and increments `hinted` only on a non-null hint. `observeVerdict` forwards only when `settings.calibration` is true.
- `consolidationRound` returns `null` when mode is `off`. It returns a zeroed round when there are no recent entries or the vector count differs, groups entries by `writer`, skips writers with a null space, catches all errors, and still increments `consolidationRounds` and accumulates the partial round.
- `reinforcementDue` returns `[]` when disabled, when `kindClasses()` is null/empty, or on any thrown error. It filters entries with non-finite parsed `created` values and records each returned id in `scheduled` with the current `nowMs`.
- `CalibrationTracker.observe` ignores non-finite beliefs or beliefs outside `[0, 1]`. `report` sorts by source and computes verdicts as `unknown` below 30 samples, `well-calibrated` at Brier ≤ 0.15, `poor` above 0.25, otherwise `fair`.
- In the visible `packages/mcp-server/src/config.ts`, several parsers return `null` when their primary URL variable is unset/blank and use `boundedInt` fallbacks for numeric values. `parseFabricConfig` and the various `*OrRefuse` helpers throw `ConfigError` on invalid modes, fingerprints, URLs, or malformed seeds/bindings, while `readEvmAnchor`, `readZkProof`, and `readSoonAnchor` collect problems into a `problem` field instead of throwing.

## Connections

- `packages/mcp-server/src/client-registry.ts` depends only on `node:fs`.
- `packages/mcp-server/src/cognition-runtime.ts` depends on `./anda/port.ts`, `./confidence-calibration.ts`, `./cognition-settings.ts`, `./episode-consolidation.ts`, `./memory-class.ts`, `./plan-hint.ts`, `./reinforcement.ts`, and `./types.ts`.
- The visible `packages/mcp-server/src/config.ts` imports `node:crypto`, `node:path`, `node:fs`, `@​substrate/ledger`, `@​substrate/corpus`, `@​substrate/observability`, and a large set of sibling modules under `./planes/`, `./planning/`, `./gpc/`, `./anda/`, and `./insights/`, plus many single-purpose parsers in the same directory.

## Review notes

- Check `null` versus empty results in `packages/mcp-server/src/client-registry.ts` and the config parsers; several call sites distinguish unconfigured from configured-but-empty.
- Check the module-level `cached` variable in `registeredClients` for test isolation and stale reads after registry changes.
- Check the catch-all blocks in `CognitionRuntime`: they swallow dependency errors but still advance round counters and, in `reinforcementDue`, mutate `scheduled` only on success.
- Check any change to thresholds or sample minimums in `packages/mcp-server/src/confidence-calibration.ts` against `stats()` output shape in `CognitionRuntime`.
- For `packages/mcp-server/src/config.ts`, only part 1 was provided; do not assume the behaviour of `loadConfig` or any later definitions not shown here.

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

- `packages/mcp-server/src/client-registry.ts`
- `packages/mcp-server/src/cognition-runtime.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/confidence-calibration.ts`
- `packages/mcp-server/src/config-error.ts`
- `packages/mcp-server/src/config.ts`
