<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/51)","sourcesHash":"c45c9c7b921e4c7c6a0057707dacf28faca271f875f70eb6796e55e2ac5096fa","sourceSha":"2e168771ed03f36187a080ff64730a5858cc56e0","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the declarative registry of environment-variable names, kinds, defaults, allowed values, and promotion evidence for TypeScript code under `packages/` and `scripts/`.

## Interface

`packages/mcp-server/src/flag-registry.ts` exports the unions `FlagKind` (`mode | toggle | number | path | list | secret-ref | string`), `Comparator`, and `EvidenceStat` (`share | ratio | max | sum`), plus the ordered `FLAG_PLANES` tuple (15 planes from `identity` to `harness`), its `FlagPlane` type, and the complete `FLAG_PLANE_TITLES` record mapping each plane to a display title. It exports interfaces `SeriesTerm`, `Evidence` (with `proposed: true` as a literal type), `PolicySpec`, `FlagSpec`, and `FlagFamily`, the constant `EXTENDED_COVERAGE_SERIES` (`"hindsight.outbox_size"`), the `FLAG_FAMILIES` array, the `REGISTRY_EXEMPT` name/reason list, and the `FLAGS` array of `FlagSpec` rows. Internal (non-exported) helpers derive family member names: `spelled` upper-cases a surface and replaces `-` with `_`, and `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES` are computed from `SURFACES` and `ADMISSION_CLASSES`. Five families are declared: `SUBSTRATE_TOKEN_<​SURFACE>`, `SUBSTRATE_FABRIC_MODE_<​SURFACE>`, the two `SUBSTRATE_BUDGET_…` families sharing prefix `SUBSTRATE_BUDGET_`, and `SUBSTRATE_REHEARSAL_<​NAME>` with a single member. No caller of these exports is visible in this portion; `FlagSpec.readBy` and `FlagFamily.readBy` are descriptive strings naming reader files, not imports or calls.

## Contracts

The visible code is type definitions and constant initialisers only: it contains no environment reading, parsing, validation, or throwing logic, so any defaulting, clamping, boot refusal, or fallback described in a row's `default`, `allowed`, or `unset` string is data recorded here, not behaviour enforced by this file. `Evidence.proposed` is typed as the literal `true`, so a non-proposed criterion cannot type-check. `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `status` (`active | unread | legacy | shell`), `doc`, and `policy`; `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`, with optional `manual`. Rows whose `documented` is `false`, families whose `documentedMembers` is empty (fabric mode, rehearsal), and rows marked `status: "unread"` all appear in the visible data. `FLAGS` is `readonly` and each row is a plain object literal; the array in this portion runs from identity-plane rows through ledger and into index-plane rows, ending mid-row at `SUBSTRATE_HASH_VERSION`, so no claim is made about later rows.

## Connections

The file imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `packages/mcp-server/src/types.ts`, and the type `EnvRead` from `packages/mcp-server/src/flag-registry-scan.ts` (no use of `EnvRead` appears in this portion). It references no other modules. Row fields point outward only as strings: `readBy` names files under `mcp-server/`, `cli/`, `scripts/`, `fleet/`, `host/`, `projector/`, `collectors/`, `audit/`, and `dispatcher/`, and `doc` names paths under `docs/` and `infra/`.

## Review notes

Check that a new row's `plane` is a `FLAG_PLANES` member and that `FLAG_PLANE_TITLES` still covers every plane if the tuple changes. Adding a surface to `SURFACES` or a class to `ADMISSION_CLASSES` silently expands the token, fabric-mode, budget, and breaker families, so review generated `members` and `documentedMembers` rather than assuming they are hand-listed. Watch for prefix collisions between families sharing `SUBSTRATE_BUDGET_` and between family prefixes and individual `FLAGS` names. For policy rows, verify `Evidence` entries carry plausible `minSamples`, `window`, `needs`, and `threshold` values, since this file performs no runtime checking of them. Confirm `REGISTRY_EXEMPT` additions are genuinely non-configuration names, and treat `documented`, `doc`, and `readBy` accuracy as enforced, if at all, by files outside this portion.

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
