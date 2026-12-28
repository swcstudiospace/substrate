<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/49)","sourcesHash":"58cec989f95100b05e7a2c4302932637a4822b802d178dd384e699b65be91e9a","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines a typed static registry of environment-variable names, their classification metadata, and promotion-evidence descriptions in `packages/mcp-server/src/flag-registry.ts`.

## Interface

- `FlagKind`: `"mode" | "toggle" | "number" | "path" | "list" | "secret-ref" | "string"`.
- `FLAG_PLANES` and `FlagPlane`: the fifteen plane names, in declaration order from `identity` to `harness`; `FLAG_PLANE_TITLES` maps each plane to a display title.
- `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, and `PolicySpec`: types describing promotion criteria and policy metadata. `EXTENDED_COVERAGE_SERIES` is the constant `"hindsight.outbox_size"`.
- `FlagSpec` and `FlagFamily`: record types for individual variables and for families whose names are composed from prefixes.
- `FLAG_FAMILIES`: five entries covering `SUBSTRATE_TOKEN_<​SURFACE>`, `SUBSTRATE_FABRIC_MODE_<​SURFACE>`, two `SUBSTRATE_BUDGET_` families, and `SUBSTRATE_REHEARSAL_<​NAME>`. Their `members` arrays are computed from `SURFACES` and `ADMISSION_CLASSES`.
- `REGISTRY_EXEMPT`: name/reason records for names without registry rows, including platform, systemd, Docker, and Grafana-side names.
- `FLAGS`: the main `FlagSpec` array. The portion provided runs from `identity` entries through `index` sweep entries; nothing is stated here about the remainder of the file.
- Each `FlagSpec` carries a `readBy` string, but no caller code is shown in the provided portion, so actual call sites cannot be confirmed from this source alone.

## Contracts

- The registry is declarative data in the seen portion: no environment parsing, I/O, validation, sorting, or deduplication code appears here.
- `FLAG_PLANES` is a `const` tuple and `FlagPlane` is derived from it, so a valid plane value is one of those literals at type level.
- `Evidence.proposed` has the literal type `true`; it cannot be typed as `false`.
- `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional. `status`, when present, is `"active" | "unread" | "legacy" | "shell"`.
- Family members are derived, not hand-listed: surface names are upper-cased with `-` replaced by `_`, then interpolated into token, fabric-mode, and budget name templates.
- The `default`, `allowed`, and `unset` fields are descriptive strings stored in the records. The provided code does not itself apply those defaults or enforce those ranges.

## Connections

- `@​substrate/observability`, imported for `ADMISSION_CLASSES`, used to build budget family member names.
- `packages/mcp-server/src/types.ts`, imported for `SURFACES`, used to build token, fabric-mode, and surface-budget family member names.
- `packages/mcp-server/src/flag-registry-scan.ts`, imported for the `EnvRead` type; no use of that type is visible in the provided portion.

## Review notes

- When adding a plane, update `FLAG_PLANES` and `FLAG_PLANE_TITLES` together, since the latter is typed as a complete record over `FlagPlane`.
- When `SURFACES` or `ADMISSION_CLASSES` change, check the derived family `members` and `documentedMembers` arrays, because they expand automatically and may diverge from the intended documented set.
- Check that a family's `pattern` and `prefix` still match its generated `members`.
- For new `FLAGS` entries, verify every required `FlagSpec` field is present and that `kind`, `plane`, and any `status` use only the declared literals; there is no runtime check in this file to catch mistakes.
- Treat changes to `default`, `allowed`, `unset`, `readBy`, and `policy` text as metadata changes only unless the corresponding reader code, which is outside the provided portion, is also reviewed.
- If a new `Evidence` record is added, confirm `proposed: true`, a valid `Comparator`, `EvidenceStat`, and `unit`, and that `denominator` is supplied where the type comments in the record structure indicate ratio/share semantics require it.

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
