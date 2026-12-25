<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/48)","sourcesHash":"386bb22934e2c020ed8fe1dea66d3009c94d17062abbc3a04f618b8fedb11de7","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines the typed data registry for environment-variable flags, their runtime-composed name families, exemptions, and promotion-policy evidence in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. `FlagKind` is a union of `mode`, `toggle`, `number`, `path`, `list`, `secret-ref`, and `string`.

Exported constants are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. `FLAG_PLANES` fixes fifteen plane identifiers, and `FLAG_PLANE_TITLES` maps each to a display title. `EXTENDED_COVERAGE_SERIES` is the string `hindsight.outbox_size`.

`FLAG_FAMILIES` contains five families whose members are computed from imported surfaces and admission classes: token, fabric-mode, class/surface budget, class breaker, and rehearsal names. `REGISTRY_EXEMPT` lists non-registry names or prefixes with a `reason`. `FLAGS` is a `readonly FlagSpec[]`; only the portion through the index-plane entries is visible here, so no claim is made about entries in part 2.

No external caller is shown in this source. Within the file, the unexported `spelled` helper upper-cases surface names and replaces `-` with `_` to build family members.

## Contracts

`FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional. `status` is restricted to `active`, `unread`, `legacy`, or `shell` when present.

`Evidence` requires `proposed: true` as a literal type, a `Comparator`, an `EvidenceStat`, numerator data, `threshold`, `unit`, `minSamples`, `window`, `needs` of `core` or `extended`, and `rationale`. `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`, with optional `manual`.

`FlagFamily` requires concrete `members` and a separate `documentedMembers` list. The derived family arrays are built directly from `SURFACES` and `ADMISSION_CLASSES`, so changes to those inputs change the registry members without edits here.

The visible code defines data and types only; it contains no flag parser, environment read, or flag-driven execution apart from computing the family-name arrays.

## Connections

It imports `ADMISSION_CLASSES` from `@​substrate/observability`, the `EnvRead` type from `packages/mcp-server/src/flag-registry-scan.ts`, and `SURFACES` from `packages/mcp-server/src/types.ts`.

Individual `FlagSpec.readBy` and `FlagFamily.readBy` strings name files such as `mcp-server/config.ts`, plane modules, stores, scripts, and CLI modules, but those relationships are registry data in this file rather than imports or calls shown here.

## Review notes

Check that every new entry uses a valid `FlagPlane` and `FlagKind`, supplies all required fields, and places concrete runtime-generated names in `members` rather than only naming a pattern. Review changes to `SURFACES` or `ADMISSION_CLASSES` for their propagated effect on token, fabric-mode, and budget families.

Check changes to `documentedMembers`, `documented`, `doc`, and optional `status`, since they alter the declared documentation and status metadata. Check any `Evidence` change carefully: the type fixes `proposed` to `true`, and thresholds, sample minimums, windows, and `needs` are part of the exported data shape.

Do not infer parser behaviour, boot failures, or runtime effects from `default`, `allowed`, or `unset` strings alone; those effects must be checked in the reader named by `readBy`.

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
