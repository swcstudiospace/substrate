<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/49)","sourcesHash":"343e826c4e64778b47c175d5eed048e6684aa54095e0c5acb22d2f00e9b45531","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` is a declarative, typed registry of environment-variable names, classifications, defaults, reader locations, and promotion-evidence descriptions.

## Interface

Exported types in the visible part are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the beginning of `FLAGS`. `EXTENDED_COVERAGE_SERIES` is exactly `"hindsight.outbox_size"`. No external call sites are shown in this part. Internally, the non-exported `spelled` helper upper-cases a surface name and replaces `-` with `_`; it is used with `SURFACES` and `ADMISSION_CLASSES` to construct `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES`, which then supply `members` and `documentedMembers` for entries in `FLAG_FAMILIES`.

## Contracts

The visible code contains data definitions and type constraints, not environment parsing or runtime validation. `FLAG_PLANES` is a readonly tuple of fifteen plane names, and `FlagPlane` is derived from it. `FLAG_PLANE_TITLES` is typed as `Readonly<​Record<​FlagPlane, string>>`, so TypeScript requires one title per plane in that record. `Evidence.proposed` has the literal type `true`. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional. `FlagFamily` requires concrete `members` and `documentedMembers` arrays. Fields such as `default`, `allowed`, `unset`, `readBy`, and `rationale` are strings recorded in the registry; the visible code does not itself apply those defaults, enforce those ranges, read the named environment variables, or contact the named readers. Two different `FLAG_FAMILIES` entries share the prefix `SUBSTRATE_BUDGET_`. `REGISTRY_EXEMPT` is a list of `{name, reason}` records, including platform, systemd, Docker, Grafana, and libpq names.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `./types.ts`, and the type `EnvRead` from `./flag-registry-scan.ts`. In the visible part, `ADMISSION_CLASSES` and `SURFACES` drive the generated family member lists. No use of `EnvRead` appears before the cut. Registry strings name many other repository files through `readBy` and `doc` fields, but those are data values, not imports or calls in this file. Nothing is said here about the unseen remainder of the file.

## Review notes

When changing a plane, check that `FLAG_PLANE_TITLES` still satisfies the complete `Record<​FlagPlane, string>` type. When changing `SURFACES` or `ADMISSION_CLASSES`, check the generated family members, because they expand automatically and may change coverage without any literal name being edited. When adding or editing `FLAGS`, `FLAG_FAMILIES`, or `REGISTRY_EXEMPT`, check for duplicate names, duplicate or overlapping prefixes, correct `kind` and `plane` values, and consistency between `members` and `documentedMembers`; no sorting, deduplication, or cross-checking code is visible in this part to catch those. Check that new `Evidence` entries can satisfy `proposed: true` and that their series, comparator, threshold, window, sample, and unit fields are mutually coherent, since the visible code only types them. The `FLAGS` array is cut off mid-entry at `SUBSTRATE_INDEX_SWEEP` in the supplied source, so its total size, later planes, ordering, and closing syntax cannot be assessed from this part.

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
