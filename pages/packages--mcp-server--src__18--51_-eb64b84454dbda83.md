<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"ca72b8a8c9d0794c6d468ce9f1ddc13de6517a7096c1d475af09d57d2f69e0b3","sourceSha":"44567369514c06bfb4c9172b4cf0995e7397d2ad","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the typed data catalogue of environment-variable names, kinds, defaults, allowed values, and promotion criteria in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported from `packages/mcp-server/src/flag-registry.ts` are the types `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`; the constants `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`; and the internal helper `spelled`. Within the excerpt shown, no external call sites appear: consumers are named only as strings in the `readBy` fields of individual rows, and `EnvRead` is imported as a type but not used in the visible code beyond that import. The excerpt ends mid-entry inside the `SUBSTRATE_INDEX_SWEEP` row of `FLAGS`, so nothing is said here about rows after that point.

## Contracts

The file is declarations and array literals; it contains no parsing, validation, I/O, or boot logic in the visible portion. `FlagKind` is the union `"mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string"`, and `FlagPlane` is derived from the 16-element `FLAG_PLANES` tuple, whose order `FLAG_PLANE_TITLES` mirrors with a title for every plane. `Evidence.proposed` is typed as the literal `true`, so a criterion object with `proposed: false` does not type-check, and `Evidence.needs` is restricted to `"core" | "extended"` with `EXTENDED_COVERAGE_SERIES` fixed to `"hindsight.outbox_size"`. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with `status`, `doc`, and `policy` optional; `FlagFamily` requires `pattern`, `prefix`, `members`, and `documentedMembers`. Failure behaviour, defaults, ranges, and boot-refusal conditions appear only as string data in the `default`, `allowed`, and `unset` fields of each row; this excerpt enforces none of them. `FLAGS`, `FLAG_FAMILIES`, and their nested `evidence`, `members`, and label arrays are typed `readonly`.

## Connections

The module imports `ADMISSION_CLASSES` from `@​substrate/observability`, the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`. `SURFACES` and `ADMISSION_CLASSES` drive the generated member lists `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES` via `spelled`, which upper-cases a surface name and replaces `-` with `_`.

## Review notes

Check that any new row uses a `kind` and `plane` from the closed unions, that `documented` and `doc` values match the actual state of the files they name, and that `readBy` names a real reader, since none of these string fields is verified by the types in this file. Duplicate `name` strings across `FLAGS` compile fine, so duplicates and ordering by plane then name need eyeballing. Two families share the prefix `SUBSTRATE_BUDGET_`, so confirm a new budget name lands in the intended family's `members`. A change to `SURFACES` or `ADMISSION_CLASSES` silently changes generated family membership. For any `policy` block, verify `safe`, `enforcing`, `step`, and `rollback` are present and that every `Evidence` entry carries `minSamples`, `window`, `needs`, and `proposed: true`.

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
