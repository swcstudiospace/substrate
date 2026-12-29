<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"5aad715454679c6b6d2b8ffbd25fd4c1a4e41d41b859940c1d03d3a6d4f4be17","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a typed, static registry of environment-variable names, kinds, defaults, allowed values, and promotion criteria in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported types in the supplied portion are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported constants are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.

`FLAG_PLANES` contains 15 plane names, from which `FlagPlane` is derived, and `FLAG_PLANE_TITLES` supplies a title for each plane. `FlagKind` is `"mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string"`. `Evidence` describes a criterion with `id`, `stat`, `numerator`, optional `denominator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, optional `note`, and `proposed: true`. `EXTENDED_COVERAGE_SERIES` is the string `"hindsight.outbox_size"`.

`FLAG_FAMILIES` contains five families: `SUBSTRATE_TOKEN_<​SURFACE>`, `SUBSTRATE_FABRIC_MODE_<​SURFACE>`, two `SUBSTRATE_BUDGET_` families, and `SUBSTRATE_REHEARSAL_<​NAME>`. `REGISTRY_EXEMPT` is an array of `{name, reason}` objects. `FLAGS` is a large `FlagSpec` array; the supplied portion ends part-way through the `SUBSTRATE_INDEX_SWEEP` entry, so nothing is said here about the remaining entries or any later code in the file.

No call site for these exports appears in the supplied portion.

## Contracts

In the supplied code, the registry is data declarations plus name construction. It contains no environment reads, parsers, I/O, throwing validation, or mutation of configuration. The apparent contracts are therefore mostly type-level: `FlagPlane` must come from `FLAG_PLANES`, `FLAG_PLANE_TITLES` must cover every `FlagPlane`, and each `FlagSpec` must supply `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status`, `doc`, and `policy`.

Values such as `default`, `allowed`, `unset`, and `readBy` are plain strings in this file; the supplied code does not parse, range-check, or verify them. Likewise, `Evidence.window`, `Evidence.threshold`, `PolicySpec.safe`, and `PolicySpec.enforcing` are not validated beyond their declared TypeScript types. Failure behaviour described inside individual entries is descriptive text for readers named in `readBy`, not behaviour executed by this portion.

Unset and invalid-value handling varies by entry text, including defaults, clamping, boot refusal, disabled tools, and ignored values, but none of that is implemented in the supplied registry code.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `packages/mcp-server/src/types.ts`, and the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`.

`SURFACES` and `ADMISSION_CLASSES` are used at module initialisation to compose family members for token, fabric-mode, class-budget, surface-budget, and class-breaker names. The local helper `spelled` uppercases a surface name and replaces hyphens with underscores before those names are built.

Many entries also carry descriptive references to other areas through `readBy`, `doc`, and `policy` fields, but the supplied code does not import or invoke those readers or documents.

## Review notes

Check that new `FlagSpec` names are not duplicated, because the type system does not enforce uniqueness across the array. Check that `kind`, `plane`, `default`, `allowed`, and `unset` match the actual reader named in `readBy`; that correspondence cannot be verified from this file alone.

For `FLAG_FAMILIES`, check `prefix`, generated `members`, and `documentedMembers` together, especially where they intentionally differ and where two budget families share the `SUBSTRATE_BUDGET_` prefix. Review changes to `SURFACES` or `ADMISSION_CLASSES` for their effect on generated member names.

For `policy` additions, inspect every `Evidence` field, including `needs`, `minSamples`, denominator use for the chosen `stat`, and the fixed `proposed: true` marker. For `REGISTRY_EXEMPT`, check whether a trailing underscore is being used as a prefix exemption and whether the named variable is genuinely outside the registry’s scope.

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
