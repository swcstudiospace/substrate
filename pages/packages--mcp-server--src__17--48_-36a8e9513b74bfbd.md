<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/48)","sourcesHash":"35e3f0aa1bcf071cdd7c5ac49653ce032d9458d09743f736c99b0b605eba4124","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/mcp-server/src/flag-registry.ts` holds a typed, static registry of environment-variable names as structured data, organised by functional plane.

## Interface

Exported types in the seen portion are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. Exported values are `FLAG_PLANES` (15 plane names in fixed order), `FLAG_PLANE_TITLES` (a title per plane), `EXTENDED_COVERAGE_SERIES` (the string `hindsight.outbox_size`), `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. `FLAGS` is a `readonly FlagSpec[]`; the seen portion runs from identity-plane entries through index-plane entries ending at `SUBSTRATE_INDEX_ARCHIVE_MAX_AGE_H`, and nothing is said here about entries after that point. Each `FlagSpec` row carries `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status`, `doc`, and `policy`. `FlagFamily` instead carries a display `pattern`, a scan `prefix`, and explicit `members` and `documentedMembers` lists. No call sites of these exports appear in the seen code; the only consumers visible are internal, where the unexported `spelled` helper and module-level name arrays feed `FLAG_FAMILIES`.

## Contracts

This portion contains data and type definitions only: it declares no parser, validator, or loader, and performs no I/O. Compile-time shape is the main constraint visible — `FLAG_PLANES` is `as const`, so `FlagPlane` is exactly that union; `Evidence.proposed` is the literal type `true`, so a criterion cannot be typed without it; `Evidence.needs` is restricted to `"core"` or `"extended"`, `stat` to `"share" | "ratio" | "max" | "sum"`, and `FlagKind` to seven literals. Fields such as `default`, `allowed`, and `unset` are plain strings with no runtime checking in this code, so ranges, clamping, and boot-refusal behaviour recorded in those strings are descriptions of other modules' behaviour, not behaviour this file executes. `PolicySpec.evidence` is a readonly array and may be empty; `manual` is the optional fallback pointer for that case. `REGISTRY_EXEMPT` pairs each exempt name with a `reason` string, including one trailing-underscore prefix entry (`HERDR_`).

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `packages/mcp-server/src/types.ts`, and the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts` (no use of `EnvRead` is visible in this portion). Family membership is computed from those imports: token and fabric-mode names are mapped over `SURFACES` via `spelled` (uppercase, hyphens to underscores), while budget and breaker names are built from `ADMISSION_CLASSES` alone and crossed with `SURFACES`. Two distinct families share the `SUBSTRATE_BUDGET_` prefix, and the rehearsal family lists a single composed member.

## Review notes

Check that any new row's `plane` matches its grouping and that `kind` fits the value grammar stated in `allowed`. Because family members are derived, a change to `SURFACES`, `ADMISSION_CLASSES`, or `spelled` silently expands or renames many registry names at once; review those diffs as registry changes. When adding a family, verify the `prefix` does not collide with an existing family's prefix in a way that misattributes scanned names. Confirm `documented` and `documentedMembers` against `.env.example` and any `doc` path against the tree, since neither is validated by code seen here. For `policy` additions, check each `Evidence` entry's series, denominator requirement for `ratio`, `minSamples`, `window`, and `needs` value against the history data it references, and note that changing a threshold changes only this data, not any reader's behaviour.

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
