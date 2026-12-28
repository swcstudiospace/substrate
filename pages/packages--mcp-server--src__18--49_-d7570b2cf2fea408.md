<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/49)","sourcesHash":"5ef57a073edfb39da1116bc74d16700b80a1e1da4a9c0e9e668055d8cc81f032","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts"]} -->
# packages/mcp-server/src (18/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase records environment-flag metadata and defines the FSM contract gate logic that decides whether a pinned table version may run.

## Interface

In `packages/mcp-server/src/flag-registry.ts`, `registeredNames()` returns a `ReadonlySet<​string>` built from every `FLAGS` row name plus every member of every `FLAG_FAMILIES` entry. `unregisteredSettings(env)` returns the keys of `env` that start with `SUBSTRATE_`, are absent from `registeredNames()`, and match no `REGISTRY_EXEMPT` entry name. `flagByName(name)` returns `FlagSpec | undefined` from `FLAG_INDEX`, a `Map` constructed from `FLAGS`. `policyFlags()` returns the `FLAGS` rows whose `policy` field is not `undefined`, in array order. `findUnregistered(reads)` returns the `EnvRead` entries that are neither exempt nor known, using family prefixes for `form === "template"` reads and exact names otherwise. The rows shown in this part declare `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented` fields, with some rows also carrying `doc`, `policy`, or `status` fields; `readBy` values name consumers such as `mcp-server/config.ts`, `mcp-server/index-sweep.ts`, and `observability/config.ts`.

In `packages/mcp-server/src/fsm-contract-gate.ts`, the exported constants are `FSM_MODES` (`["off", "shadow", "enforce"]`), `FSM_MAX_BINDINGS` (`100`), and `DEFAULT_CONTRACT_ID` (`"loop-contract"`). Exported functions are `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, and `claimDecision`, with exported types `FsmMode`, `FsmBinding`, `VersionRefusal`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, and `ClaimDecision`. Within the file, `versionPolicy` calls `parseTableVersion` and `compareVersions`, and `claimDecision` calls `isAllowedToRun`.

## Contracts

`parseFsmMode` trims and lowercases its input and returns `shadow` or `enforce` only for those exact values; everything else, including `undefined`, returns `off`.

`parseFsmBindings` returns an empty `Map` for `undefined` or blank input. It returns `{ ok: false, problem }` for invalid JSON, for a non-object or array top level, for more than 100 entries, for an empty repository key, for a non-object entry value, for entry keys other than `project`, `table_name`, and `contract_id`, and for any of those fields failing the `NAME` pattern `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`. On success it stores each binding under the trimmed, lowercased repository key and defaults `contract_id` to `DEFAULT_CONTRACT_ID`.

`parseTableVersion` accepts only strings matching `^\d{1,6}(\.\d{1,6}){0,3}$` and returns their numeric parts, otherwise `null`. `compareVersions` compares part by part, treating missing parts as zero. `versionPolicy` returns `version_invalid` when the next version does not parse; allows publication with `republish: false` when there is no current pin or the current version does not parse; returns `version_immutable` when versions are equal but digests differ; returns `version_not_forward` when the next version is older; and allows `republish: true` when version and digest both match.

`publicationStatus` applies checks in a fixed order: `unpublished` when the pin is `null`; `contract-stale` when the pin's `contract_major` is below the newest contract major; `unverified-pin` when no submission matches both the pin's `table_version` and digest; `unevaluated` when that submission has no verdict; `corpus-stale` when the verdict's `corpus_version` is below the newest corpus version; then `conformant` for a `pass` verdict and `non-conformant` otherwise. `isAllowedToRun` is true only for `conformant`. `claimDecision` proceeds for `conformant`, refuses with the status in `enforce` mode, and proceeds with an `advisory` carrying the status in `shadow` mode.

## Connections

`packages/mcp-server/src/flag-registry.ts` depends on the `FLAGS`, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT` collections it iterates and on the `FlagSpec` and `EnvRead` types it references. `packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `./repo-scope.ts` and otherwise operates on its own types and parameters.

## Review notes

Check that any new `SUBSTRATE_` environment read is covered by a registry row, a family member, a family prefix for template-formed reads, or an exemption, since `unregisteredSettings` and `findUnregistered` treat anything else as unregistered. Check that duplicate flag names do not silently collapse in the `Set` used by `registeredNames()` or the `Map` used by `flagByName`. When changing `parseFsmBindings`, verify the 100-entry cap, the allowed-key restriction, and the `NAME` pattern still reject the cases listed above. When changing `versionPolicy` or `publicationStatus`, verify the refusal precedence is preserved, since reordering the checks changes which reason or status a given input produces.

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
