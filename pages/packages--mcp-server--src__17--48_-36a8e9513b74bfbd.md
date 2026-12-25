<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/48)","sourcesHash":"0d85e036a7e23252c9875c38476a64e55116294fb6239472175a14823629f1a5","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is a typed data registry describing environment variables, their categories, and promotion-evidence criteria in `packages/mcp-server/src/flag-registry.ts`.

## Interface

The seen portion of `packages/mcp-server/src/flag-registry.ts` exports the types `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. It also exports the values `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.

`FLAG_PLANES` defines fifteen plane names, and `FLAG_PLANE_TITLES` maps each plane to a display title. `FLAG_FAMILIES` contains five family records for composed names based on the prefixes `SUBSTRATE_TOKEN_`, `SUBSTRATE_FABRIC_MODE_`, `SUBSTRATE_BUDGET_`, and `SUBSTRATE_REHEARSAL_`. `REGISTRY_EXEMPT` is a list of name-and-reason records. `FLAGS` is an array of `FlagSpec` records; the array is not closed in the seen portion, so its full contents are not described here.

No call sites for these exports are shown in the given source. Strings in `readBy`, `doc`, `unset`, `allowed`, and similar fields are data recorded in the registry records.

## Contracts

The contracts visible in this source are primarily type-level. A `FlagSpec` record requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional. `kind` is restricted to `"mode"`, `"toggle"`, `"number"`, `"path"`, `"list"`, `"secret-ref"`, or `"string"`, and `plane` must be a member of `FLAG_PLANES`.

A `FlagFamily` record requires `pattern`, `prefix`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `members`, and `documentedMembers`; `doc` is optional. An `Evidence` record requires `id`, `stat`, `numerator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, and `proposed`; its `proposed` field is typed as the literal `true`. A `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`; `manual` is optional.

The seen code contains no runtime parser, validator, or environment-reading function. The exported arrays and records are declared with `const` bindings and `readonly` types. Family member lists are computed at module level by mapping and flattening imported constants.

## Connections

`packages/mcp-server/src/flag-registry.ts` imports `ADMISSION_CLASSES` from `@​substrate/observability`, the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`.

It derives generated names from `SURFACES` and `ADMISSION_CLASSES`: per-surface token and fabric-mode names, per-class budget and breaker names, and per-surface/per-class budget names. Those derived lists are used as `members` and `documentedMembers` values in `FLAG_FAMILIES`.

## Review notes

When changing `packages/mcp-server/src/flag-registry.ts`, check that new records satisfy the exported types and that any new plane is also added to `FLAG_PLANE_TITLES`. Check composed families carefully: changes to `SURFACES` or `ADMISSION_CLASSES` change generated member names even when no family literal changes. Review additions or edits to `FLAGS`, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT` for consistency between `name` or `prefix`, `members`, `documentedMembers`, `documented`, `readBy`, and `doc` fields as recorded data. For policy-bearing records, check that `policy.evidence` entries keep `proposed: true` and use only the comparators, statistics, units, and `needs` values allowed by the types.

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
