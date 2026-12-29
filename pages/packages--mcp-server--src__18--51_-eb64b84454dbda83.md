<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"5881b12f9564e96fee72ad9e2fec334173369107f9164d66082d655ed1f7fc14","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

In the supplied portion of `packages/mcp-server/src/flag-registry.ts`, this module defines the typed, declarative registry data for environment-variable flags, flag families, exemptions, and promotion-evidence criteria.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. The internal helper `spelled` upper-cases a surface name and replaces every `-` with `_`; it and the derived name arrays `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES` are not exported. No caller of the exports is shown in this portion; `readBy`, `doc`, and similar fields inside registry entries are string data, not imports or call sites.

## Contracts

`FLAG_PLANES` is a `const` tuple of 15 plane names, and `FlagPlane` is derived from it. `FLAG_PLANE_TITLES` is typed as `Readonly<​Record<​FlagPlane, string>>`, so its type requires a title for each listed plane. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional, with `status` limited to `"active" | "unread" | "legacy" | "shell"`. `FlagFamily` requires `pattern`, `prefix`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `members`, and `documentedMembers`. `Evidence.proposed` is the literal type `true`, and `PolicySpec.evidence` is a readonly array of `Evidence`. In this portion the module performs no environment reading, parsing, validation, or I/O; it only constructs constants, including family member lists computed with `map` and `flatMap` over `SURFACES` and `ADMISSION_CLASSES`. The five `FLAG_FAMILIES` entries expand token, fabric-mode, class-budget, surface-budget, breaker, and rehearsal name sets; two admission families share the `SUBSTRATE_BUDGET_` prefix. `REGISTRY_EXEMPT` entries pair a `name` with a `reason` string.

## Connections

This portion imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `./types.ts`, and the type `EnvRead` from `./flag-registry-scan.ts`. `SURFACES` drives the token, fabric-mode, and surface-budget member lists, while `ADMISSION_CLASSES` drives the class-budget and breaker member lists. All other systems named in `readBy` or `doc` fields are referenced only as string literals in the data.

## Review notes

When `SURFACES` or `ADMISSION_CLASSES` changes, check that the generated `members` and `documentedMembers` arrays for the token, fabric, budget, and breaker families still match the intended concrete names, including the shared `SUBSTRATE_BUDGET_` prefix. When adding a plane, check both `FLAG_PLANES` and the `Record`-typed titles. When adding or editing `FLAGS`, `FLAG_FAMILIES`, or `REGISTRY_EXEMPT` entries, check required-field completeness, the `plane` and `kind` unions, duplicate names or prefixes, and whether `documented`/`documentedMembers` values correspond to the entry's intent. When editing `Evidence`, preserve the `proposed: true` literal and the required denominator, window, sample, and `needs` fields as typed.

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
