<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"fd4b0f2d34fe170c6fafa3583e19c12a42b1be964723c87206446ab8b1a5fddd","sourceSha":"ee95de59e7da90912375654a543bcf9520470d44","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a typed, declarative registry of environment-variable names, families, exemptions, and promotion-evidence metadata in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`.

`FLAG_PLANES` defines sixteen ordered planes, from `identity` to `harness`, and `FLAG_PLANE_TITLES` supplies a display title for each. `FlagSpec` records a single variable's `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status`, `doc`, and `policy`. `FlagFamily` records a runtime-composed name group through `pattern`, `prefix`, `members`, and `documentedMembers`. `REGISTRY_EXEMPT` records names or prefixes without registry rows, each with a `reason` string.

In the visible part, `FLAGS` contains entries chiefly under the identity, server, ledger, and index planes; the list is incomplete and ends mid-entry at `SUBSTRATE_HASH_VERSION`. No call sites for the exported registry are shown in this part, apart from internal construction of family member names.

## Contracts

This part contains data declarations and type definitions, not reader or validation logic. `Evidence.proposed` is typed as the literal `true`, so evidence objects in this source must carry that value. `Evidence` also requires a statistic, numerator, comparator, numeric threshold, unit, minimum sample count, window, `core` or `extended` dependency, and rationale. `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence` fields, with optional `manual` guidance.

The `default`, `allowed`, and `unset` fields are registry text describing each variable's recorded fallback, accepted values, and unset meaning. Some entries record consequences such as boot refusal, clamping, fallback, or disabled tools, but this file part does not itself implement those behaviours. `FlagSpec.status`, when present, distinguishes `active`, `unread`, `legacy`, and `shell` entries. Several visible entries are explicitly marked `status: "unread"`.

`FLAG_FAMILIES` excludes the anonymous surface from token, fabric-mode, and per-surface budget names. Both budget families use the prefix `SUBSTRATE_BUDGET_`, while their patterns and member lists distinguish class budgets, surface budgets, and class breakers.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, `ANONYMOUS_SURFACE` and `SURFACES` from `packages/mcp-server/src/types.ts`, and the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts`. In this part, `EnvRead` is not otherwise referenced.

Surface names are converted with an internal helper that uppercases them and replaces hyphens with underscores. That transformation builds `SUBSTRATE_TOKEN_*`, `SUBSTRATE_FABRIC_MODE_*`, and per-surface budget names. Admission class names similarly build class-level budget and breaker names.

Individual `FlagSpec.readBy` strings name readers across server, CLI, projector, host, scripts, audit, fleet, collector, and dispatcher locations, but those readers' implementations are not shown here.

## Review notes

Check that every new entry uses a valid `FlagPlane` and `FlagKind`, and that its `name`, reader, default, allowed values, unset text, and `documented` marker remain consistent. For families, verify `prefix`, concrete `members`, and `documentedMembers` separately; a documented class member does not imply every generated surface member is documented.

Review changes to the anonymous-surface exclusion, surface spelling, admission-class expansion, and the shared `SUBSTRATE_BUDGET_` prefix for accidental name collisions or omissions. Check additions to `REGISTRY_EXEMPT`, especially trailing-underscore prefixes, because each entry removes the need for a normal registry row.

For policy-bearing entries, inspect the `safe`, `enforcing`, rollback, evidence, and manual fields together. Treat recorded thresholds and reader consequences as registry declarations to verify against the named reader code, which is outside this source part.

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
