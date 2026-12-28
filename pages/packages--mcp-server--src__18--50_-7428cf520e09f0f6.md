<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/50)","sourcesHash":"baf18fa5ab09824c3de996e6b8984598ee0451e21f4bd88296436c77a44a9241","sourceSha":"d3f293e1375f4b40c5a20a1c6fab7135ff6bc0c8","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts"]} -->
# packages/mcp-server/src (18/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part defines environment-flag metadata and drift checks in `packages/mcp-server/src/flag-registry.ts` (part 2 of 2 only) and pure FSM-contract gating logic in `packages/mcp-server/src/fsm-contract-gate.ts`.

## Interface

`packages/mcp-server/src/flag-registry.ts` exports `registeredNames()` (all `FLAGS` names plus `FLAG_FAMILIES` members as a `ReadonlySet<​string>`), `unregisteredSettings(env)` (`SUBSTRATE_*` keys in `env` with no row or `REGISTRY_EXEMPT` entry, names only), `flagByName(name)` (lookup in the module-level `FLAG_INDEX` map built from `FLAGS`), `policyFlags()` (rows with a `policy` field, in registry order), and `findUnregistered(reads)` (filter over `EnvRead` entries). Each registry row in the visible segment carries `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, and optionally `doc`, `policy` (with `safe`, `enforcing`, `step`, `rollback`, `evidence`, `manual`), or `status`; `readBy` values name consumers such as `mcp-server/config.ts`, `mcp-server/index-sweep.ts`, `observability/config.ts`, `cli/corpus/index.ts`, and `scripts/verify.ts`.

`packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `FsmBinding`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`. No callers of these are shown in the given source.

## Contracts

In `packages/mcp-server/src/fsm-contract-gate.ts`: `parseFsmMode` trims and lowercases, returning `shadow` or `enforce` only for those exact values, otherwise `off`. `parseFsmBindings` returns `{ok:false, problem}` on the first problem found: invalid JSON, non-object top level, more than 100 entries, an empty repository key, a non-object value, fields other than `project`/`table_name`/`contract_id`, or any of those fields failing `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`; on success keys are trimmed and lowercased and a missing `contract_id` defaults to `DEFAULT_CONTRACT_ID`. `parseTableVersion` accepts only 1–4 dot-separated groups of 1–6 digits, else `null`; `compareVersions` treats missing parts as zero. `versionPolicy` returns `version_invalid` for an unparseable next version, allows publication when there is no current pin or the current version is unparseable, returns `version_immutable` for the same version with a different digest, `version_not_forward` for an older version, and `republish:true` for the same version and digest. `publicationStatus` resolves in fixed order: no pin → `unpublished`; pin `contract_major` below the newest → `contract-stale`; no submission matching both version and digest → `unverified-pin`; matching submission with no verdict → `unevaluated`; verdict corpus below the newest → `corpus-stale`; otherwise `conformant` on `pass`, `non-conformant` on `fail`. `isAllowedToRun` is true only for `conformant`. `claimDecision` proceeds without an advisory for `conformant`, refuses with the status under `enforce`, and proceeds with an advisory under `shadow`.

In `packages/mcp-server/src/flag-registry.ts`, `findUnregistered` drops reads whose name is in `REGISTRY_EXEMPT`, then for `form === "template"` requires the name to be a `FLAG_FAMILIES` prefix, otherwise requires it to be a registered name.

## Connections

`packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `./repo-scope.ts` and has no I/O, storage, or service calls in the visible code. `packages/mcp-server/src/flag-registry.ts` (part 2) builds on `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the `FlagSpec`/`EnvRead` types, whose definitions are outside the segment given.

## Review notes

Check that new environment reads gain a registry row, a family member/prefix, or an exemption, or `unregisteredSettings`/`findUnregistered` will report them. Check for duplicate `FLAGS` names, since `FLAG_INDEX` is a `Map` constructed from the array. When changing `versionPolicy` or `publicationStatus`, preserve the refusal/status precedence above (digest mismatch before forwardness, contract staleness before evidence checks) and the rule that only `conformant` may run under `enforce`. When changing `parseFsmBindings`, keep the field allowlist, name pattern, 100-entry cap, and key normalisation together. Treat each row's `unset`, `allowed`, and `policy` strings as recorded metadata in this file, not as proof of behaviour in the `readBy` modules.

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
