<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/50)","sourcesHash":"8d3ab9eaa38dc843f0e9c6ae30ea5a92c438dbff8dbac57a38d7f8d6151a4392","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines a typed, static registry of environment-variable names, metadata, composed name families, exemptions, and promotion-evidence descriptions in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exports from the visible part of `packages/mcp-server/src/flag-registry.ts`:

- Types: `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`.
- Constants: `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.
- `FLAG_PLANES` contains 15 planes, from `identity` to `harness`; `FlagPlane` is derived from that tuple.
- `FLAG_PLANE_TITLES` is a `Readonly<​Record<​FlagPlane, string>>`, so TypeScript requires a title for each listed plane.
- `FLAG_FAMILIES` describes runtime-composed names for tokens, fabric modes, admission budgets, breakers, and rehearsal variables, including `pattern`, `prefix`, `members`, and `documentedMembers`.
- `FLAGS` is a `readonly FlagSpec[]`. The visible portion ends partway through the `SUBSTRATE_INDEX_SWEEP` entry; entries after that are not described here.
- No caller of these exports is shown in the supplied source. Within this file, `SURFACES` and `ADMISSION_CLASSES` are used to construct family member names.

## Contracts

- `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional.
- `FlagFamily` requires concrete `members` and `documentedMembers` arrays alongside the display `pattern` and scan `prefix`.
- `Evidence.proposed` has the literal type `true`; `needs` is restricted to `"core"` or `"extended"`, `stat` to `"share" | "ratio" | "max" | "sum"`, and `comparator` to the listed comparison operators.
- `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`, with optional `manual`.
- Field values such as `default`, `allowed`, `unset`, `readBy`, thresholds, and evidence windows are data in object literals. The visible code defines no parser, validator, environment read, I/O operation, or error handling for them.
- Family membership is computed, not manually enumerated for every case: `spelled` uppercases a surface and replaces `-` with `_`; class and surface budget names are generated from `ADMISSION_CLASSES` and `SURFACES`.

## Connections

- Imports `ADMISSION_CLASSES` from `@​substrate/observability`.
- Imports `SURFACES` from `./types.ts` in `packages/mcp-server/src/flag-registry.ts`.
- Imports the type `EnvRead` from `./flag-registry-scan.ts` in the same directory; no use of that type appears in the visible portion.
- `readBy`, `doc`, and `documented` fields name other files and documents as string data; the visible code does not open or verify those targets.

## Review notes

- When `SURFACES` or `ADMISSION_CLASSES` changes, check the generated `members` and `documentedMembers` in `FLAG_FAMILIES`, especially because both budget families use the `SUBSTRATE_BUDGET_` prefix.
- When adding a plane, check both `FLAG_PLANES` and the complete `FLAG_PLANE_TITLES` record.
- Treat changes to `default`, `allowed`, `unset`, `status`, or `policy` as metadata changes in this file; verify any claimed reader behaviour against the named reader rather than against the registry entry alone.
- For `Evidence` changes, check `series`, optional `labels`, `denominator` requirements implied by the selected `stat`, `threshold`, `minSamples`, `window`, and `needs` together.
- Check that `documented` and `documentedMembers` match the documentation state they describe, and that `status` values such as `unread` are not mistaken for active reads.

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
