<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/50)","sourcesHash":"2da8346b09f0ef8998af329c32e80be44670ef1af849e6aa79c497117798f6d8","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (17/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a typed, declarative registry of environment variable names, kinds, defaults, allowed values, and promotion criteria in `packages/mcp-server/src/flag-registry.ts`.

## Interface

Exported types are `FlagKind`, `FlagPlane`, `Comparator`, `SeriesTerm`, `EvidenceStat`, `Evidence`, `PolicySpec`, `FlagSpec`, and `FlagFamily`. `FlagKind` is `mode | toggle | number | path | list | secret-ref | string`; `Comparator` is `<​= | >= | <​ | > | ==`; `EvidenceStat` is `share | ratio | max | sum`.

Exported constants are `FLAG_PLANES` (15 planes from `identity` to `harness`), `FLAG_PLANE_TITLES`, `EXTENDED_COVERAGE_SERIES` (`hindsight.outbox_size`), `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAGS`. No function in the visible source invokes these exports; internal helpers `spelled`, `TOKEN_NAMES`, `FABRIC_MODE_NAMES`, `CLASS_BUDGET_NAMES`, `SURFACE_BUDGET_NAMES`, and `CLASS_BREAKER_NAMES` only compose family member names.

`FLAG_FAMILIES` covers `SUBSTRATE_TOKEN_<​SURFACE>`, `SUBSTRATE_FABRIC_MODE_<​SURFACE>`, `SUBSTRATE_BUDGET_<​CLASS>_RPS | _BURST`, `SUBSTRATE_BUDGET_<​CLASS>_BREAKER`, and `SUBSTRATE_REHEARSAL_<​NAME>`. `REGISTRY_EXEMPT` lists non-registry names such as `HOME`, `PATH`, `PGSERVICE`, and `HERDR_` with a `reason` string for each.

## Contracts

A `FlagSpec` requires `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; `status`, `doc`, and `policy` are optional. `status` is limited to `active | unread | legacy | shell`. A `FlagFamily` requires `pattern`, `prefix`, `members`, and `documentedMembers` alongside the shared descriptor fields.

An `Evidence` entry requires `id`, `stat`, `numerator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, and `proposed`, and `proposed` is the literal type `true`. `needs` is only `core | extended`; `unit` is only `share | ms | bytes | bytes/brief | count`. `PolicySpec` requires `safe`, `enforcing`, `step`, `rollback`, and `evidence`, with optional `manual`.

The visible code performs no environment reading, parsing, validation, or throwing; it only declares data and derives names. `spelled` uppercases a surface and replaces `-` with `_`. Family members expand mechanically: token and fabric-mode names iterate `SURFACES`, while budget and breaker names iterate `ADMISSION_CLASSES` alone and combined with `SURFACES`. Individual `FLAGS` entries record reader behaviour in their `unset` and `allowed` strings, including cases described as refusing boot, clamping, falling back to a default, or counting a bypass, but those outcomes are not implemented in this file.

## Connections

The visible source imports `ADMISSION_CLASSES` from `@​substrate/observability`, `SURFACES` from `./types.ts`, and the type `EnvRead` from `./flag-registry-scan.ts`. Entries cross-reference readers and documents by string fields such as `readBy: "mcp-server/config.ts"` and `doc: "docs/observability.md"`; those references are data in the registry, not imports.

## Review notes

Check that every new entry uses a valid `FlagKind` and `FlagPlane`, supplies all required `FlagSpec` fields, and keeps `documented` consistent with the presence described for `.env.example`. For families, verify `prefix` matches the composed names and that changes to `SURFACES` or `ADMISSION_CLASSES` produce the intended `members` and `documentedMembers`.

Check `policy` entries for a distinct `safe` and `enforcing` value, a concrete `step` and `rollback`, and either populated `evidence` or a `manual` fallback. For each `Evidence`, verify the `stat` matches the numerator and denominator shape, `needs` matches the series availability described, `minSamples` and `window` are plausible for the threshold, and `proposed: true` is preserved. Confirm `REGISTRY_EXEMPT` additions are genuinely outside the registry's scope and that any trailing-underscore prefix entry is intentional.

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
