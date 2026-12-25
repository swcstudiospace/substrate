<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/47)","sourcesHash":"deb5d825cd21ca90c82be0560e6957f70150b24a86f07deaa63b12e5625454c9","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (16/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a typed, static registry of environment variables, their declared kinds, defaults, allowed values, and promotion policies in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exports in the portion shown include `FlagKind`, `FLAG_PLANES`, `FlagPlane`, `FLAG_PLANE_TITLES`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `EXTENDED_COVERAGE_SERIES`, `Evidence`, `PolicySpec`, `FlagSpec`, `FlagFamily`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.

`FlagSpec` describes one variable through `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status`, `doc`, and `policy`. `FlagFamily` describes runtime-composed names through `pattern`, `prefix`, descriptive fields, `members`, and `documentedMembers`. `PolicySpec` carries `safe`, `enforcing`, `step`, `rollback`, `evidence`, and optional `manual`. `Evidence` carries a series comparison, threshold, unit, minimum samples, window, coverage requirement, rationale, optional note, and `proposed`.

No caller code appears in this file. Reader relationships are represented by `readBy` strings inside registry records, most frequently naming `mcp-server/config.ts` and feature-specific modules.

## Contracts

`Evidence.proposed` has the literal type `true`, so an evidence object cannot type-check with another value. `FLAG_PLANES` is a readonly tuple, and `FlagPlane` is derived from its members. `FLAG_PLANE_TITLES` is typed as a complete `Record<​FlagPlane, string>`, requiring one title for each listed plane.

`FLAG_FAMILIES` derives token names from every entry in `SURFACES`, and admission names from combinations of `SURFACES` and `ADMISSION_CLASSES`. The helper `spelled` uppercases a surface name and replaces hyphens with underscores.

The shown code defines types and constants and performs array mapping at module level. It contains no environment parsing, validation, exception handling, or other runtime enforcement; defaults, ranges, unset behaviour, and failure behaviour are recorded as string fields in `FlagSpec`, `FlagFamily`, and `PolicySpec` records.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `./types.ts`, and the type `EnvRead` from `./flag-registry-scan.ts`.

Registry records reference other repository files only textually through fields such as `readBy` and `doc`; those fields do not create imports in this file.

## Review notes

Check that each added variable has a `FlagSpec`, or belongs to a `FlagFamily` when its concrete name is composed at runtime. Verify its `plane`, `kind`, `default`, `allowed`, `unset`, `readBy`, and `documented` values against the intended reader.

When `SURFACES` or `ADMISSION_CLASSES` changes, check the automatically expanded `members` and whether `documentedMembers` should also change. For policy additions, check that every `Evidence` has coherent series terms, comparator, threshold, sample minimum, window, coverage requirement, and the required literal `proposed: true`.

Also check additions to `REGISTRY_EXEMPT`: each entry requires a `name` and `reason`, and names ending in `_` represent prefixes in the data.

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
