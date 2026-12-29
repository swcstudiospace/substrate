<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"af4a9933c04c5e08b5cc7ede8c088d7dd8be1a58cacb9f3e831451a0aadfa5cd","sourceSha":"828a225425c2bb0df7d70f8c86053a8c2b027e0c","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This file defines the typed, static registry data describing environment variables, their groupings by plane, and proposed policy-promotion evidence.

## Interface

In `packages/mcp-server/src/flag-registry.ts`, the exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. `Evidence.proposed` is typed as the literal `true`.

The exported values are `FLAG_PLANES`, `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES` (`hindsight.outbox_size`), `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. No caller code is visible in this excerpt, which ends part-way through the `SUBSTRATE_INDEX_SWEEP` entry in `FLAGS`; the remainder is not described here.

`FLAG_FAMILIES` contains five runtime-composed families: `SUBSTRATE_TOKEN_<​SURFACE>`, `SUBSTRATE_FABRIC_MODE_<​SURFACE>`, `SUBSTRATE_BUDGET_<​CLASS>_RPS | _BURST`, `SUBSTRATE_BUDGET_<​CLASS>_BREAKER`, and `SUBSTRATE_REHEARSAL_<​NAME>`. Each specifies `pattern`, `prefix`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `members`, and `documentedMembers`, with an optional `doc`.

`REGISTRY_EXEMPT` is an array of `{name, reason}` records. `FLAGS` is a `readonly FlagSpec[]`; each entry carries descriptive fields including `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, plus optional `status`, `doc`, and `policy`.

## Contracts

The visible code performs no environment reading, parsing, validation, I/O, or throwing. Its compile-time constraints are structural: `FlagPlane` is derived from `FLAG_PLANES`, `FLAG_PLANE_TITLES` is a `Readonly<​Record<​FlagPlane, string>>`, and flag entries must use the `FlagKind` and `FlagPlane` unions.

`FlagSpec` distinguishes documented intent through its fields rather than enforcing behaviour in this file. The `default`, `allowed`, and `unset` strings describe reader behaviour per flag, including cases recorded as boot refusal, clamping, fallback, or disabled tools, but no code in this excerpt implements those outcomes. Optional `PolicySpec` values contain `safe`, `enforcing`, `step`, `rollback`, `evidence`, and optional `manual` strings.

Family members are computed at module load. The anonymous surface is excluded from token, fabric-mode, and per-surface budget names via filtering against `ANONYMOUS_SURFACE`.

## Connections

This file imports `ADMISSION_CLASSES` from `@​substrate/observability`, used to compose class and per-surface budget names and breaker names. It imports `ANONYMOUS_SURFACE` and `SURFACES` from `packages/mcp-server/src/types.ts`, used to compose token, fabric-mode, and budget family members. It also imports the `EnvRead` type from `packages/mcp-server/src/flag-registry-scan.ts`; no use of `EnvRead` appears in the visible portion.

## Review notes

Check that new planes are added to both `FLAG_PLANES` and `FLAG_PLANE_TITLES`, and that family members still derive correctly if `SURFACES`, `ANONYMOUS_SURFACE`, or `ADMISSION_CLASSES` change. Check that each `FlagSpec` uses a valid `FlagKind` and `FlagPlane`, and that changes to `members` and `documentedMembers` remain distinct. Treat `readBy`, `doc`, `unset`, and policy text as descriptive data in this file: their accuracy against actual readers, documentation files, and `.env.example` cannot be confirmed from this excerpt alone.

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
