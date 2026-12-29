<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"ef3e2ef418a1332b0f63fba9650a84b265b823e7fd8c452480bb551634b17f7c","sourceSha":"ced5ee01e5ac29110fb32c89ba7cb2315867fc1e","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` defines typed, static data describing environment-variable names, their categories, defaults, allowed values, and promotion-evidence shapes.

## Interface

Exported types in the visible portion are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. No callers of these exports are shown in the provided portion. Internally, the non-exported `spelled` helper uppercases a surface name and replaces `-` with `_`; derived non-exported arrays build token, fabric-mode, class-budget, surface-budget, and breaker names.

## Contracts

`FLAG_PLANES` is a readonly tuple of sixteen plane names, and `FlagPlane` is derived from its members. `FLAG_PLANE_TITLES` maps every `FlagPlane` to a title string. `FlagKind` restricts `kind` to `mode`, `toggle`, `number`, `path`, `list`, `secret-ref`, or `string`; `Comparator` and `EvidenceStat` are similarly closed string unions. `Evidence.proposed` has the literal type `true`, so a conforming `Evidence` value must set `proposed: true`. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional. `FlagFamily` requires pattern, prefix, classification, descriptive fields, `readBy`, `members`, and `documentedMembers`, with optional `doc`. `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`, with optional `manual`. The visible code contains no parsing, validation, throwing, or other runtime failure behaviour; these constraints are expressed through types and literal data. The provided portion ends inside a `FLAGS` entry, so nothing is stated about the remainder of that array or the rest of the file.

## Connections

The visible imports are `ADMISSION_CLASSES` from `@​substrate/observability`, the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`, and `ANONYMOUS_SURFACE` and `SURFACES` from `packages/mcp-server/src/types.ts`. `TOKENED_SURFACE_NAMES` excludes `ANONYMOUS_SURFACE` from `SURFACES`; token and fabric-mode families are generated from that filtered list. Budget and breaker families are generated from `ADMISSION_CLASSES`, alone and combined with tokened surfaces.

## Review notes

When `SURFACES` or surface spelling changes, check `spelled`, the anonymous-surface exclusion, and every generated `members` and `documentedMembers` array. When `ADMISSION_CLASSES` changes, check the generated RPS, BURST, and BREAKER names for duplicates and omissions. When adding a row to `FLAGS` or `FLAG_FAMILIES`, check that `kind` and `plane` use the declared unions, `Evidence.proposed` remains `true`, and any `policy.evidence` matches the `Evidence` shape. Because enforcement logic is not in the visible code, do not assume from this portion that defaults, ranges, documentation presence, or referenced files are validated here.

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
