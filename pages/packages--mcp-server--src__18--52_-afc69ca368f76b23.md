<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/52)","sourcesHash":"1733a77abec7260438aacfae0de0979605e8acccabf281ef512127ad2cc75d29","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file is the typed, declarative registry of environment-variable flags, flag families, exemptions, planes, and promotion-evidence criteria for the codebase.

## Interface

`packages/mcp-server/src/flag-registry.ts` exports:

- Types: `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`.
- Constants: `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.
- `FlagKind` is a closed union: `"mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string"`.
- `FlagPlane` is derived from `FLAG_PLANES`, which lists 16 planes from `identity` through `harness`.
- `FlagSpec` describes one named flag with `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, and optional `status`, `doc`, and `policy`.
- `FlagFamily` describes runtime-composed names with `pattern`, `prefix`, `members`, and `documentedMembers`.
- `Evidence` describes one promotion criterion with statistic, numerator/denominator series, comparator, threshold, unit, minimum samples, window, history requirement, rationale, and optional note.
- No caller code is shown in this part of the file, so no specific in-file call sites can be identified beyond the exported declarations themselves.

## Contracts

- `Evidence.proposed` has the literal type `true`; TypeScript therefore requires every evidence object shown to carry `proposed: true`.
- `FLAG_PLANE_TITLES` is typed as a complete `Readonly<​Record<​FlagPlane, string>>`, so every plane in `FLAG_PLANES` must have a title.
- `FlagSpec.documented` is a required boolean, while `status`, `doc`, and `policy` are optional.
- `PolicySpec.evidence` is a required readonly array; it may be empty, in which case `manual` is the optional fallback field defined by the type.
- Family member names are generated at module load: token and fabric-mode names exclude `ANONYMOUS_SURFACE`, uppercase surface names, and replace `-` with `_`; admission budget and breaker names are generated from `ADMISSION_CLASSES`.
- In the code shown, the registry contains declarations and derived constants only. It defines no parser, validator, loader, or error-throwing enforcement function for individual flag values; descriptions of boot refusal, clamping, fallbacks, or refusal behaviour appear as string data inside flag entries.

## Connections

- Imports `ADMISSION_CLASSES` from `@​substrate/observability` to generate class budget and breaker family members.
- Imports `ANONYMOUS_SURFACE` and `SURFACES` from `packages/mcp-server/src/types.ts` to generate per-surface token and fabric-mode names.
- Imports the `EnvRead` type from `packages/mcp-server/src/flag-registry-scan.ts`; its use is not visible in the portion provided.
- Individual `FlagSpec` and `FlagFamily` entries name reader locations and documentation paths as strings in `readBy` and `doc`; those references are data fields in this file, not imports.

## Review notes

- When `SURFACES` or `ADMISSION_CLASSES` changes, check the generated `FLAG_FAMILIES` members and `documentedMembers`, especially the anonymous-surface exclusion and hyphen-to-underscore conversion.
- When adding a flag, verify that `kind` and `plane` use the closed exported unions, `documented` is set deliberately, and any `policy` has coherent `safe`, `enforcing`, `step`, `rollback`, and `evidence` values.
- When adding evidence, check `stat`, `comparator`, `unit`, `minSamples`, `window`, and `needs` together; the type makes `denominator` optional even though some statistics describe it as required in field comments.
- When adding a family, ensure `prefix` matches the generated or composed names and that `members` and `documentedMembers` remain consistent.
- Treat changes to `default`, `allowed`, `unset`, `readBy`, `status`, and `doc` as registry-data changes only unless reader or test code outside the shown portion is also changed.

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
