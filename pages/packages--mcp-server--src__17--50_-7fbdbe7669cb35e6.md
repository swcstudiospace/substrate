<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/50)","sourcesHash":"6517a168e156bb1390d7c26a2935bee02332e7abb8b898b2205831d3f539e897","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the typed, data-only registry of environment-variable names, kinds, defaults, ranges, readers, and promotion evidence in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exports in the supplied part of `packages/mcp-server/src/flag-registry.ts` are: `FlagKind`, `FLAG_PLANES`, `FlagPlane`, `FLAG_PLANE_TITLES`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `EXTENDED_COVERAGE_SERIES`, `Evidence`, `PolicySpec`, `FlagSpec`, `FlagFamily`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.

`FLAG_PLANES` is a 15-item `as const` tuple; `FlagPlane` is derived from it and `FLAG_PLANE_TITLES` maps each plane to a display title. `FlagSpec` describes one variable (`name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, optional `status`, `doc`, `policy`). `FlagFamily` describes runtime-composed names via `pattern`, `prefix`, `members`, and `documentedMembers`. `Evidence` and `PolicySpec` describe promotion criteria and operator steps attached to some `FlagSpec.policy` entries.

Within the visible source, the header identifies consumers by file path: `scripts/promote-advisor.ts` reads `policy` evidence, `scripts/config-reference.ts` renders the registry, and scripts in general import this module rather than spelling the restricted names it contains. No other call sites are shown in this part.

## Contracts

The file defines constants and types only; the visible code contains no parsing, I/O, or reader logic beyond deriving family member names. The internal `spelled` helper uppercases a surface name and replaces `-` with `_`; `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES` are computed from `SURFACES` and `ADMISSION_CLASSES`.

`Evidence.proposed` is typed as the literal `true`, so a criterion object cannot be typed with any other value for that field. `Evidence` also fixes the shapes used for statistics (`share`, `ratio`, `max`, `sum`), comparators (`<​=`, `>=`, `<​`, `>`, `==`), units, windows, and `needs: "core" | "extended"`.

`FLAGS` entries carry their behavioural description in string fields such as `default`, `allowed`, and `unset`; those strings are registry data in this file, not enforcement code shown here. Entries may be marked `status: "active" | "unread" | "legacy" | "shell"`, and `documented` records whether a `.env.example` line is expected. `REGISTRY_EXEMPT` pairs names or prefixes (`HERDR_` is the visible trailing-underscore entry) with a `reason` string.

The supplied part ends inside the `SUBSTRATE_MEMORY_EXPIRY` entry of `FLAGS`; nothing is stated here about rows after that point.

## Connections

Visible imports in `packages/mcp-server/src/flag-registry.ts` are `ADMISSION_CLASSES` from `@​substrate/observability`, the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`.

Registry rows reference readers and docs by path strings in `readBy` and `doc`, including `mcp-server/config.ts` (as written in the rows), assorted other `mcp-server/…` modules, `scripts/…`, `cli/…`, `fleet/config.ts`, and documentation paths under `docs/`. These are data fields in this file; the readers themselves are not shown.

## Review notes

Check that any new variable gets exactly one `FlagSpec` in `FLAGS`, or one `FlagFamily` in `FLAG_FAMILIES` when its name is composed at runtime, with a valid `FlagPlane`, `FlagKind`, `default`, `allowed`, `unset`, `readBy`, and `documented` value. Verify family `members` still match what the `SURFACES` and `ADMISSION_CLASSES` derivations produce, and that `documentedMembers` includes only names intended to be required in `.env.example`.

When a plane is added, removed, or reordered, check `FLAG_PLANES`, `FLAG_PLANE_TITLES`, and the ordering of `FLAGS`, since the source presents plane order as document order. For policy entries, check `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual` together, and treat each `Evidence.threshold` as the proposal its `proposed: true` field marks it as. For `REGISTRY_EXEMPT`, require a concrete `reason` and confirm a trailing `_` is used only for a prefix entry.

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
