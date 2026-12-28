<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/50)","sourcesHash":"1fc460454dbc98b252cb11073998ef9e30a309980c4c8cedb922e6f09d0124c8","sourceSha":"730bb1c7f6bdce0e499e5326c3d2f24893dc08a3","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the typed registry describing every environment variable read by TypeScript under `packages/` and `scripts/`, held as data in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported types in `packages/mcp-server/src/flag-registry.ts` are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported constants are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. `FlagKind` is `"mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string"`. `FLAG_PLANES` is a 15-entry `as const` tuple from `identity` to `harness`, and `FLAG_PLANE_TITLES` is a `Readonly<​Record<​FlagPlane, string>>` with one title per plane. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status` (`"active" | "unread" | "legacy" | "shell"`), `doc`, and `policy`. `FlagFamily` requires `pattern`, `prefix`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `members`, and `documentedMembers`, with optional `doc`. `Evidence` requires `id`, `stat`, `numerator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, and `proposed: true`, with optional `denominator` and `note`. No call sites outside this file are shown in the part provided; internally, local arrays `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES` feed `FLAG_FAMILIES`.

## Contracts

The shown code contains only imports, type declarations, a `spelled` helper, name-array derivations, and constant literals; it defines no parser, validator, or reader function in the part provided. `FLAGS` and `FLAG_FAMILIES` are typed as `readonly` arrays of the interfaces above, and `REGISTRY_EXEMPT` is a `readonly` array of `{ name: string; reason: string }`. The `FlagSpec` and `FlagFamily` rows carry the `default`, `allowed`, and `unset` descriptions as string data; any boot refusal, clamping, fallback, or gating described in those strings is not implemented by the code shown here. `Evidence.proposed` is typed as the literal `true`, so a non-proposed evidence entry does not satisfy the type. The local `spelled` helper upper-cases a surface name and replaces `-` with `_`.

## Connections

`packages/mcp-server/src/flag-registry.ts` imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `./types.ts`, and the type `EnvRead` from `./flag-registry-scan.ts`. `SURFACES` drives `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, and `SURFACE_BUDGET_NAMES`; `ADMISSION_CLASSES` drives `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES`. The five entries in `FLAG_FAMILIES` cover the `SUBSTRATE_TOKEN_`, `SUBSTRATE_FABRIC_MODE_`, `SUBSTRATE_BUDGET_`, and `SUBSTRATE_REHEARSAL_` prefixes.

## Review notes

Check that every new `plane` value is a member of `FLAG_PLANES` and every `kind` value is a member of `FlagKind`, since rows are plain object literals. Check additions or removals in `SURFACES` or `ADMISSION_CLASSES`, because they change the derived `members` and `documentedMembers` arrays in `FLAG_FAMILIES` without any edit to the family literals. Check that `FLAG_PLANE_TITLES` still covers each `FlagPlane`, that `documented` and `documentedMembers` values match what each row intends to claim about `.env.example`, and that `readBy` and `doc` strings are updated when a reader or document moves. Check `Evidence` entries for a valid `Comparator`, `unit`, `needs`, and `window` string, and for the `proposed: true` literal.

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
