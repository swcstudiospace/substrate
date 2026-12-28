<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/50)","sourcesHash":"f7bb1318917d091a35cb25b069af0f2ba05659eb8d51697001e03fb98b7964b9","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts"]} -->
# packages/mcp-server/src (18/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This portion of `packages/mcp-server/src` provides a central registry of environment settings and a pure gate for deciding whether an FSM contract table is allowed to run.

## Interface

- `packages/mcp-server/src/flag-registry.ts` — part 2 of 2 only was provided, comprising the tail of a flag array and five exported helpers. Each visible entry records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, and `readBy`; some also record `doc`, `documented`, `status`, and a `policy` object with `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual` fields.
- Visible entries span the `index`, `cache`, `brief`, `recall`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness` planes.
- `registeredNames()` returns a `ReadonlySet<​string>` containing every flag row name plus every member of every flag family.
- `unregisteredSettings(env)` returns the names in `env` that start with `SUBSTRATE_`, are not in `registeredNames()`, and match no exemption name; it returns names only.
- `flagByName(name)` returns the `FlagSpec` for an exact name from an internal `Map`, or `undefined`.
- `policyFlags()` returns, in registry order, the flags whose `policy` field is defined. `findUnregistered(reads)` returns the subset of `EnvRead` values that are neither exempt nor otherwise registered.
- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS` (`100`), `DEFAULT_CONTRACT_ID` (`"loop-contract"`), `parseFsmMode`, `FsmBinding`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`. No call sites for either file are shown in the provided source; registry entries name reader files only in their `readBy` strings.

## Contracts

- In `packages/mcp-server/src/flag-registry.ts`, `findUnregistered` treats a `template`-form read as registered only when its name is a known family prefix, and any other form as registered only when its name is a known row or family member; exempt names are always excluded first.
- `parseFsmMode` returns `shadow` or `enforce` only for those exact values after trimming and lower-casing; every other input, including `undefined`, yields `off`.
- `parseFsmBindings` accepts an absent or blank value as an empty map. Invalid JSON, a non-object top level, more than 100 entries, an empty repository key, a non-object value, unexpected fields, or a `project`, `table_name`, or effective `contract_id` failing the name pattern each return `{ ok: false, problem }` naming the variable; `contract_id` defaults to `loop-contract` and repository keys are stored trimmed and lower-cased.
- `parseTableVersion` accepts one to four dot-separated numeric parts of up to six digits and returns them as numbers, otherwise `null`. `compareVersions` pads missing parts with zero. `versionPolicy` rejects an unparseable next version as `version_invalid`, rejects the same version with a different digest as `version_immutable`, rejects an older version as `version_not_forward`, and permits a first publish, a forward version, and a same-version same-digest republish.
- `publicationStatus` applies a fixed precedence: no pin gives `unpublished`; a pin behind the newest contract major gives `contract-stale`; no digest-matching submission for the pinned version gives `unverified-pin`; a matching submission with no verdict gives `unevaluated`; a verdict against an older corpus gives `corpus-stale`; otherwise `conformant` on a pass verdict and `non-conformant` on a fail verdict. `isAllowedToRun` is true only for `conformant`.
- `claimDecision` proceeds for `conformant` in either mode; in `enforce` it refuses any other status, and in `shadow` it proceeds with that status attached as an advisory.

## Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts` and has no other imports in the provided source.
- The helpers in `packages/mcp-server/src/flag-registry.ts` depend on the same file's `FLAGS`, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT` values, whose definitions fall outside the provided part 2 excerpt.

## Review notes

- When adding a setting, check whether it needs a registry row, a family membership, or an exemption, since `registeredNames`, `unregisteredSettings`, and `findUnregistered` each apply different membership rules; also check whether it should carry a `policy` so that `policyFlags` picks it up.
- When changing `parseFsmBindings`, preserve the report-everything behaviour: validation returns on the first problem, caps bindings at 100, and normalises repository keys. When changing `versionPolicy` or `publicationStatus`, review the refusal reasons and the status precedence together, because `claimDecision` and `isAllowedToRun` admit only `conformant` and any reordering changes what `enforce` refuses.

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
