<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/50)","sourcesHash":"ecaf87493174403fb993fdc7e80b5d933bffe5ec7691881633cf37fdd4bba39d","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file is the typed registry of environment variable names, kinds, defaults, allowed values, readers, documentation status, and promotion criteria in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.

`FLAG_PLANES` contains 15 planes, from `identity` through `harness`, and `FLAG_PLANE_TITLES` provides a title for each. `FlagSpec` describes one variable through `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status`, `doc`, and `policy`. `FlagFamily` describes runtime-composed names through a display `pattern`, scan `prefix`, and enumerated `members` and `documentedMembers`.

`FLAG_FAMILIES` contains five families: surface tokens, fabric modes, admission budgets, admission breakers, and rehearsal variables. `REGISTRY_EXEMPT` lists names without registry rows, each with a `reason`. `FLAGS` is an array of `FlagSpec` rows; the visible portion covers identity, server, ledger, index, cache, brief, recall, docs-adjacent, observability, and other entries before ending partway through a row.

No functions consuming these exports are shown in the supplied portion.

## Contracts

`Evidence.proposed` is typed as the literal `true`, so every defined criterion is marked as proposed. `Evidence` also requires a statistic, numerator series, comparator, threshold, unit, minimum sample count, window, coverage need, and rationale.

`PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`; `manual` is optional. `FlagSpec.status`, when present, is restricted to `active`, `unread`, `legacy`, or `shell`.

The visible code is primarily declarations and data. Apart from composing family member names, it contains no parser, validator, or enforcement logic in this portion. Boot refusals, clamping, fallbacks, and other behaviours appearing in `allowed` and `unset` fields are registry descriptions, not operations performed by this file.

`EXTENDED_COVERAGE_SERIES` is fixed to `hindsight.outbox_size`.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, the `EnvRead` type from `packages/mcp-server/src/flag-registry-scan.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`.

The internal `spelled` function uppercases a surface name and replaces hyphens with underscores. It generates token, fabric-mode, and per-surface budget names. `ADMISSION_CLASSES` generates class budget and breaker names.

## Review notes

Check that every new plane is added to both `FLAG_PLANES` and `FLAG_PLANE_TITLES`. Check that generated family members still match the names composed by readers when `SURFACES` or `ADMISSION_CLASSES` changes.

For each new `FLAGS` row, verify the `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, optional `doc`, and optional `policy` fields against the actual reader. For families, verify `prefix`, `members`, and `documentedMembers` separately because the code composes those names dynamically.

When adding evidence, preserve `proposed: true` and check `needs`, `window`, `minSamples`, series names, comparator, and threshold as a unit. When adding an exemption, confirm that its scope, especially any trailing-underscore prefix entry in `name`, is not broader than intended.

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

- `packages/mcp-server/src/flag-registry.ts`
