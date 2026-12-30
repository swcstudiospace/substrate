<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/52)","sourcesHash":"217a524ebe731d6bc805923a124e0284a0426417e90be9617cc910fc48d4e4f6","sourceSha":"62dc9c670bcbad5f286a043834ead03dbf434b79","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file is the typed, data-only registry of environment-variable flags, their grouped name families, exemptions, and promotion-evidence shapes in `packages/mcp-server/src/flag-registry.ts`, as shown in part 1 of 2.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. `FLAG_PLANES` is a readonly tuple of 16 planes; `FLAG_PLANE_TITLES` maps each plane to a display title. No importer of this module is visible in the supplied part. Internally, `SURFACES` and `ANONYMOUS_SURFACE` are consumed to derive token and fabric-mode names, and `ADMISSION_CLASSES` is consumed to derive class and surface budget and breaker names. Helper `spelled` upper-cases a surface name and replaces `-` with `_`; the anonymous surface is filtered out before those names are built.

## Contracts

`Evidence.proposed` is typed as the literal `true`, so every evidence object in the data must carry that value. `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`; `manual` is optional. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional. `FlagFamily` requires concrete `members` and `documentedMembers` alongside its display `pattern` and scan `prefix`. `REGISTRY_EXEMPT` entries each pair a `name` with a `reason`; an entry ending in `_` represents a prefix in the data. `FLAGS` entries are object literals grouped under plane section markers in the visible order; the array and family collections are typed `readonly`. The supplied part ends inside the `SUBSTRATE_HASH_VERSION` entry, so no contract is stated for later `FLAGS` entries.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`, and `ANONYMOUS_SURFACE` and `SURFACES` from `packages/mcp-server/src/types.ts`. `EnvRead` is imported as a type only in the visible code and is not otherwise referenced there. The `readBy`, `doc`, and reason fields are string data naming other files and documents; they are not imports in this file.

## Review notes

Check that any new flag uses an existing `FlagPlane` and `FlagKind`, keeps `FLAGS` grouped by plane, and supplies all required `FlagSpec` fields. For runtime-composed names, check the family `prefix`, `pattern`, `members`, and `documentedMembers` rather than adding individual rows that the scan cannot spell. When `SURFACES` or `ADMISSION_CLASSES` changes, verify the derived token, fabric-mode, budget, and breaker member lists, including exclusion of `ANONYMOUS_SURFACE` and `spelled` conversion. When adding an exemption, require an explicit `reason` and use a trailing `_` only for a genuine prefix. For policy entries, verify `Evidence` fields `stat`, `numerator`, optional `denominator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, and `rationale` remain consistent with the series names in the data.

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
