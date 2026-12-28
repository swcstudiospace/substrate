<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/48)","sourcesHash":"1fb40b78bf976a44275769f3d34a2792949deafecf864f73141f85c6ba3adb5a","sourceSha":"2da6cab815ca282320e8af776c07edb141fb92de","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file is the declarative registry of environment-variable names, kinds, defaults and promotion criteria for TypeScript code under `packages/` and `scripts/`.

## Interface

`packages/mcp-server/src/flag-registry.ts` exports the types `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec` and `FlagFamily`, the constants `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT` and `FLAGS`, and the internal helpers `spelled`, `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES` and `CLASS_BREAKER_NAMES` are module-local. No caller is shown in the visible source; the only consumers named are strings in the `readBy` fields of individual rows, which are data, not imports. The visible portion ends inside `FLAGS`, at `SUBSTRATE_INDEX_ARCHIVE_MAX_AGE_H`, so nothing is said here about rows after that point.

## Contracts

The visible code is data declarations plus five derived name arrays; it contains no environment parsing, validation function, or boot logic. `FLAG_PLANES` is a 15-element `as const` tuple, and `FlagPlane` is derived from it, so `FLAG_PLANE_TITLES: Record<​FlagPlane, string>` must supply a title for every plane. `FlagKind` is a closed union of seven literals, `Comparator` of five, and `EvidenceStat` of four. `Evidence.proposed` is typed as the literal `true`, so a criterion cannot be typed with any other value. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy` and `documented`; `status`, `doc` and `policy` are optional. `FlagFamily` requires `members` and `documentedMembers` as separate lists. Runtime behaviour of the named variables, including defaults, ranges and boot refusals, appears only as string content of `default`, `allowed` and `unset` fields; this file does not itself apply them.

## Connections

It imports `ADMISSION_CLASSES` from `@​substrate/observability`, the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`. `SURFACES` drives `TOKEN_NAMES` and `FABRIC_MODE_NAMES`, and both `SURFACES` and `ADMISSION_CLASSES` drive the budget and breaker name arrays, via `spelled`, which uppercases a surface and replaces `-` with `_`. It has no other imports in the visible part.

## Review notes

Check that a new plane is added to both `FLAG_PLANES` and `FLAG_PLANE_TITLES`, since the type only forces the latter once the former changes. Check derived families when `SURFACES` or `ADMISSION_CLASSES` change: `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES` and `CLASS_BREAKER_NAMES` share the prefix `SUBSTRATE_BUDGET_`, so overlapping or duplicated members are possible. Check that `documentedMembers` is deliberately narrower than `members` where they differ, as in the fabric-mode and rehearsal families, and deliberately equal where they match. Check each row's `plane` against the section it sits in, since several rows in the visible list are placed among neighbours of a different plane. Verify `readBy`, `default` and `allowed` against the reader they name, because nothing in this file checks them.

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
