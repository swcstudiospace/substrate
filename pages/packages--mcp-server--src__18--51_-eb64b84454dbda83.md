<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"7f31c9effa42974681f1b498a01bf82b2d34a4f3edb99b04315836fa2c9c4706","sourceSha":"132f81c6b5033d0cbfadae5b6f767ea890d3d96a","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file is a typed, side-effect-free data registry describing environment variables, their defaults, allowed values, and promotion evidence in `packages/mcp-server/src/flag-registry.ts`.

## Interface

The visible part of `packages/mcp-server/src/flag-registry.ts` exports the types `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`, the constants `FLAG_PLANES`, `FLAG_PLANE_TITLES`, and `EXTENDED_COVERAGE_SERIES`, and the data arrays `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.

`FlagSpec` records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status`, `doc`, and `policy`. `FlagFamily` records a runtime-composed `pattern` and `prefix`, its metadata, `members`, and `documentedMembers`. `PolicySpec` records `safe`, `enforcing`, `step`, `rollback`, `evidence`, and optional `manual`. `Evidence` records the statistic, series terms, comparator, threshold, unit, sample requirement, window, coverage need, rationale, optional note, and `proposed`.

No caller of these exports is shown in this part. The `readBy` values inside entries are descriptive strings in the data, not code references exercised here. The provided `FLAGS` array ends partway through the `SUBSTRATE_INDEX_SWEEP` entry, so no statement is made about its remainder.

## Contracts

This part contains declarations and literal data rather than parsers, validators, or environment access. It does not read `process.env`, throw errors, or change behaviour when a described variable is invalid; any boot refusal, clamping, fallback, or refusal described in `allowed` or `unset` is text stored in a row, not behaviour implemented in this file.

Type-level constraints visible here are that `FLAG_PLANES` is a readonly tuple, `FlagPlane` is derived from it, `FLAG_PLANE_TITLES` is a `Readonly<​Record<​FlagPlane, string>>`, and `Evidence.proposed` has the literal type `true`. `FLAGS`, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT` are typed as readonly arrays, while several nested arrays are also readonly.

Derived family members are computed by `spelled`, which uppercases a surface name and replaces `-` with `_`. The anonymous surface from `SURFACES` is filtered out before token and fabric-mode names are generated. Budget families expand each admission class and each remaining surface by class, and breaker names expand each admission class alone.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, `ANONYMOUS_SURFACE` and `SURFACES` from `packages/mcp-server/src/types.ts`, and the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`. No use of `EnvRead` appears in the visible part.

Changes to `SURFACES` or `ADMISSION_CLASSES` therefore change the generated `members` of the `FLAG_FAMILIES` entries even when this file is otherwise untouched.

## Review notes

Check that every new row uses a `kind` from `FlagKind` and a `plane` from `FLAG_PLANES`, and that a new plane also has a `FLAG_PLANE_TITLES` entry. Check `pattern`, `prefix`, `members`, and `documentedMembers` together for families, especially when surfaces or admission classes change. Check that each `Evidence` object supplies all required fields and keeps `proposed: true`. Look for duplicate names, inconsistent `default` and `unset` wording, and mismatches between `kind` and `allowed`. Because this part performs no runtime de-duplication or validation, those checks are not enforced by the code shown here.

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
