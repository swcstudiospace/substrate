<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/50)","sourcesHash":"7df66b3cb2753e55c27c92a0b29830d25d9848d92973c40451bc4301611bed82","sourceSha":"730bb1c7f6bdce0e499e5326c3d2f24893dc08a3","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts"]} -->
# packages/mcp-server/src (18/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the environment-flag registry data and the pure decision logic for gating loop claims on published FSM contract tables.

## Interface

`packages/mcp-server/src/flag-registry.ts` (part 2 of 2 only) closes the `FLAGS` array with entries grouped under comment banners for index, cache, brief, recall (Hindsight), docs, warehouse, admission, observability, vps, host, clients, and harness planes. Each entry records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `status`, and a `policy` object (`safe`, `enforcing`, `step`, `rollback`, `evidence`, `manual`); some `evidence` items carry `id`, `stat`, `numerator`, optional `denominator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, and `proposed`. Exported functions are `registeredNames()` (all flag names plus `FLAG_FAMILIES` members), `unregisteredSettings(env)`, `flagByName(name)` (lookup through the `FLAG_INDEX` map built from `FLAGS`), `policyFlags()` (entries with a `policy`, in registry order), and `findUnregistered(reads)`. No callers of these functions are shown; the `readBy` fields name the consuming files recorded per flag, most often `mcp-server/config.ts` and plane-specific modules under `mcp-server/`.

`packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES` (`off`, `shadow`, `enforce`), the `FsmMode` type, `FSM_MAX_BINDINGS` (100), `DEFAULT_CONTRACT_ID` (`loop-contract`), `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, and `claimDecision`, plus the types `FsmBinding`, `VersionRefusal`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, and `ClaimDecision`. No callers are shown in the given source.

## Contracts

In `packages/mcp-server/src/fsm-contract-gate.ts`, `parseFsmMode` returns `shadow` or `enforce` only for those exact values after trimming and lower-casing; everything else, including `undefined`, is `off`. `parseFsmBindings` returns an empty map for missing or blank input, and a failure `ParseOutcome` naming the variable for invalid JSON, a non-object or array top level, more than 100 entries, an empty repository key, a non-object value, keys other than `project`, `table_name`, `contract_id`, or any of those fields failing the pattern of 1–128 characters starting alphanumeric followed by alphanumerics, dots, underscores, colons, or hyphens. Repository keys are stored trimmed and lower-cased, and `contract_id` defaults to `loop-contract`.

`parseTableVersion` accepts only 1–4 dot-separated numeric parts of 1–6 digits, else returns `null`. `compareVersions` treats missing parts as zero. `versionPolicy` refuses an unparsable next version as `version_invalid`, allows publication when there is no current pin or the current version is unparsable, allows the same version with the same digest as a republish, refuses the same version with a different digest as `version_immutable`, and refuses an older version as `version_not_forward`.

`publicationStatus` applies a fixed precedence: no pin gives `unpublished`; a pin whose `contract_major` is below the newest gives `contract-stale`; no submission matching both the pin version and digest gives `unverified-pin`; a matching submission with no verdict gives `unevaluated`; a verdict against an older corpus than the newest gives `corpus-stale`; otherwise `pass` gives `conformant` and `fail` gives `non-conformant`. Only `conformant` satisfies `isAllowedToRun`. `claimDecision` proceeds for `conformant`, refuses with the status in `enforce` mode, and proceeds with an advisory status in `shadow` mode.

In `packages/mcp-server/src/flag-registry.ts`, `unregisteredSettings` returns only keys starting with `SUBSTRATE_` that are neither registered nor matched by a `REGISTRY_EXEMPT` entry name. `findUnregistered` drops reads whose name is exempt, checks `template`-form reads against `FLAG_FAMILIES` prefixes, and checks all other reads against the registered name set.

## Connections

`packages/mcp-server/src/fsm-contract-gate.ts` depends only on the `ParseOutcome` type imported from `./repo-scope.ts`; all shown functions operate on their arguments without I/O. `packages/mcp-server/src/flag-registry.ts` (part 2) references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, whose definitions are in the part not shown, so nothing is stated about them beyond their use here. The flag entries point at documentation paths such as `docs/data-planes.md`, `docs/memory-governance.md`, and `docs/observability.md`, which are recorded strings, not verified behaviour.

## Review notes

For `packages/mcp-server/src/flag-registry.ts`, check that a new or renamed flag is added to `FLAGS` (or a family) so `registeredNames`, `flagByName`, and `findUnregistered` stay consistent, that a duplicate name does not silently shadow an earlier entry in the `FLAG_INDEX` map, and that `readBy`, `documented`, `default`, `allowed`, and `unset` are updated together; entries marked `documented: false` or with `status` values such as `unread`, `legacy`, or `shell` are visible in the data and should be deliberate. For entries with a `policy`, check the `evidence` thresholds and the `proposed` markers, since `policyFlags()` surfaces every entry that carries one.

For `packages/mcp-server/src/fsm-contract-gate.ts`, check any change to the precedence order in `publicationStatus`, since reordering changes which status a pin receives when several conditions hold at once; check the binding name pattern and the 100-binding cap before loosening them; and preserve the distinction in `claimDecision` that `shadow` never refuses while `enforce` refuses every non-`conformant` status.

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
- `packages/mcp-server/src/fsm-contract-gate.ts`
