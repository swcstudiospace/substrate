<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"a930c33e0c535a02aa416ed0f518a23d26a87fbeda3194992b74a527c80fb49e","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` defines a typed, static registry describing environment variables, their runtime-composed name families, exemptions, and proposed policy-promotion evidence.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. `FlagKind` is `"mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string"`.

Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. `FLAG_PLANES` lists 16 planes from `identity` to `harness`; `FLAG_PLANE_TITLES` maps each to a display title. `EXTENDED_COVERAGE_SERIES` is the literal `"hindsight.outbox_size"`.

`FLAGS` is a `readonly FlagSpec[]`. Each row carries `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status`, `doc`, and `policy`. `FLAG_FAMILIES` describes composed names through `pattern`, `prefix`, `members`, and `documentedMembers`. `REGISTRY_EXEMPT` pairs names or prefixes with a `reason` string.

Within the shown portion, `readBy` strings name readers in areas such as `mcp-server/config.ts`, plane modules, CLI code, and `scripts/`; these are registry data, not imports or call sites in this file.

## Contracts

`Evidence.proposed` has the literal type `true`, so a conforming evidence object cannot mark itself non-proposed. Evidence requires `id`, `stat`, numerator, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, and `rationale`; `denominator` and `note` are optional. `needs` is restricted to `"core" | "extended"`.

`PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`; `manual` is optional. `FlagSpec.status`, when present, is restricted to `"active" | "unread" | "legacy" | "shell"`.

Family names are derived in code: `spelled` uppercases a surface and replaces `-` with `_`. Token and fabric-mode families exclude `ANONYMOUS_SURFACE` from `SURFACES`; surface budget names are derived from all `SURFACES`. Class and surface budget names, and class breaker names, are derived from `ADMISSION_CLASSES`.

## Connections

The shown code imports `ADMISSION_CLASSES` from `@​substrate/observability`, `ANONYMOUS_SURFACE` and `SURFACES` from `./types.ts`, and the type `EnvRead` from `./flag-registry-scan.ts`. Changes to `SURFACES` or `ADMISSION_CLASSES` therefore change the derived `members` of several families without any literal edit here.

## Review notes

Check that every new name uses a valid `FlagPlane` and `FlagKind`, and that `default`, `allowed`, and `unset` describe the same behaviour. Treat `readBy`, `doc`, `unset`, and policy text as descriptive strings: changing them does not change any reader's parsing, fallback, clamping, or boot behaviour.

Check family changes for generated-name drift, especially the anonymous-surface exclusion, hyphen spelling, and the shared `SUBSTRATE_BUDGET_` prefix used by both the budget and breaker families. For `FLAG_FAMILIES`, verify `members` and `documentedMembers` separately; several shown families intentionally have empty `documentedMembers`.

For policy rows, check `Evidence[]` thresholds, `minSamples`, `window`, and `needs`, and do not treat the `rationale`, `step`, or `manual` strings in this file as proof that the corresponding reader or history series behaves that way.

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
