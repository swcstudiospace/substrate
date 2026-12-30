<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/52)","sourcesHash":"fd4b0f2d34fe170c6fafa3583e19c12a42b1be964723c87206446ab8b1a5fddd","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/mcp-server/src/flag-registry.ts` defines typed structures and literal data describing environment-variable names, their categories, defaults, allowed values, and promotion-evidence metadata.

## Interface

Exported types in the visible part are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. `Evidence.proposed` is typed as the literal `true`, and `FlagPlane` is derived from `FLAG_PLANES`.

Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. `FLAG_PLANE_TITLES` maps every `FlagPlane` to a display title. `FLAG_FAMILIES` contains five families covering per-surface tokens, per-surface fabric modes, admission budgets, admission breakers, and rehearsal variables. No external call site is shown in this part; internally, derived name arrays built from `SURFACES`, `ANONYMOUS_SURFACE`, and `ADMISSION_CLASSES` populate several family `members` fields. The visible `FLAGS` array is incomplete because the source ends inside the `SUBSTRATE_HASH_VERSION` entry.

## Contracts

The visible code declares data and types; it contains no environment-reading, parsing, validation, or boot-refusal implementation. Values such as `default`, `allowed`, `unset`, `readBy`, and `documented` are string, string, string, string, and boolean fields on each `FlagSpec`, respectively, rather than behaviour executed by this file.

Family-member construction excludes `ANONYMOUS_SURFACE` before generating token and fabric-mode names. The helper `spelled` uppercases a surface name and replaces `-` with `_`. Class and surface budget names and class breaker names are generated from `ADMISSION_CLASSES`; rehearsal members are a one-element literal array.

`REGISTRY_EXEMPT` entries pair a `name` with a `reason`; a trailing `_` in a name represents a prefix in the data as written. `Evidence` requires `id`, `stat`, `numerator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, and `proposed: true`, with `denominator` and `note` optional.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`, and `ANONYMOUS_SURFACE` and `SURFACES` from `packages/mcp-server/src/types.ts`. In the visible part, `EnvRead` has no use shown. Individual registry rows name readers and documents in their `readBy` and `doc` fields, but the corresponding reader and document files are not included here.

## Review notes

Check that every new `plane` value exists in `FLAG_PLANES` and has a `FLAG_PLANE_TITLES` entry, and that `kind` uses an existing `FlagKind`. For families, verify the `prefix`, generated or literal `members`, and `documentedMembers` remain consistent after changes to surfaces or admission classes. For policy-bearing rows, verify `PolicySpec` fields are complete and every `Evidence` still satisfies the literal `proposed: true` type. Because the enforcement and reader behaviour are not in this visible code, changes to `default`, `allowed`, `unset`, `readBy`, or `documented` should be reviewed against the named reader and any separate validation code, neither of which is shown here.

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
