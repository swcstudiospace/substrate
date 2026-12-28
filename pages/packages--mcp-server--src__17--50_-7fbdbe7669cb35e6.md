<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/50)","sourcesHash":"b5b18fbc2b173ae96f79f343dfe61df584c462bbd2d31d749b48577027eed85a","sourceSha":"d3f293e1375f4b40c5a20a1c6fab7135ff6bc0c8","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file defines a typed, static registry of environment-variable names, groupings, and promotion-evidence metadata in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. `FlagKind` is `"mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string"`; `Comparator` is `"<​=" | ">=" | "<​" | ">" | "=="`; `EvidenceStat` is `"share" | "ratio" | "max" | "sum"`.

Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. `FLAG_PLANES` lists 15 planes from `identity` to `harness`, and `FlagPlane` is derived from it. `FLAG_PLANE_TITLES` maps each plane to a display title. `EXTENDED_COVERAGE_SERIES` is the string `"hindsight.outbox_size"`.

`FLAG_FAMILIES` contains five families: per-surface tokens, per-surface fabric modes, admission budgets, admission breakers, and rehearsal variables. Their member names are generated at module initialization from `SURFACES` and `ADMISSION_CLASSES`, using an internal helper that uppercases a surface name and replaces `-` with `_`. `REGISTRY_EXEMPT` is an array of `{name, reason}` objects. `FLAGS` is a `readonly FlagSpec[]` of object literals; each entry stores fields such as `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, and optional `status`, `doc`, and `policy`. No caller of these exports is visible in the provided part.

## Contracts

In the provided part, enforcement is compile-time typing rather than runtime validation. `Evidence.proposed` must be the literal `true`. `FlagSpec.documented` is a required boolean, while `status` is restricted to `"active" | "unread" | "legacy" | "shell"` when present. `FlagFamily` separates all `members` from the subset in `documentedMembers`.

The only executable logic visible is constant construction: token, fabric-mode, class-budget, surface-budget, and breaker names are computed with `map` and `flatMap`. No environment reading, parsing, throwing, boot refusal, or other failure behaviour is implemented in the provided part. Behaviour recorded in string fields such as `default`, `allowed`, `unset`, and `readBy` is data in this file, not behaviour executed by it. The provided part ends partway through a `SUBSTRATE_MEMORY_LIFECYCLE` entry, so no claim is made about that entry or later content.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability` and `SURFACES` from `packages/mcp-server/src/types.ts`; both determine generated family members. It also imports the `EnvRead` type from `packages/mcp-server/src/flag-registry-scan.ts`, although no use of that type appears in the provided part. Other file and document names occur only as string values in `readBy`, `doc`, and related fields.

## Review notes

Check that every new plane appears in both `FLAG_PLANES` and `FLAG_PLANE_TITLES`, since the latter is typed as a complete `Record<​FlagPlane, string>`. Check that generated family members remain correct if `SURFACES` or `ADMISSION_CLASSES` changes, and that the two budget families sharing the `SUBSTRATE_BUDGET_` prefix do not create ambiguous entries. Check that `documentedMembers` remains a subset of `members`, that each `Evidence` keeps `proposed: true`, and that changes to `FlagSpec` or `FlagFamily` fields are reflected in every literal in `FLAGS` and `FLAG_FAMILIES`.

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
