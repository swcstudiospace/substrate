<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/50)","sourcesHash":"774b61bf0aec42563b716f4ee77d54bfb889c790941599d0bcf3e358d48b5e19","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts"]} -->
# packages/mcp-server/src (18/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` contains the tail of the environment-flag registry and the pure FSM contract publication and claim-gate logic.

## Interface

`packages/mcp-server/src/flag-registry.ts` (part 2 of 2) shows registry rows with `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, and optional `doc`, `status`, and `policy` fields, spanning the index, cache, brief, recall/docs, warehouse, admission, observability, vps, host, clients, and harness planes. Its exported functions are `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`; no call sites for them are shown. `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode(raw)`, `FsmBinding`, `parseFsmBindings(raw)`, `parseTableVersion(raw)`, `compareVersions(a, b)`, `VersionRefusal`, `versionPolicy(current, next)`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus(input)`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision(mode, status)`. Within the shown code, `claimDecision` calls `isAllowedToRun`, and `versionPolicy` calls `parseTableVersion` and `compareVersions`; external callers are not shown.

## Contracts

In the registry fragment, `registeredNames()` returns a `Set` built from every `FLAGS` row name plus every `FLAG_FAMILIES` member. `unregisteredSettings(env)` returns only the names of keys starting with `SUBSTRATE_` that are in neither that set nor `REGISTRY_EXEMPT`. `flagByName(name)` returns `FLAG_INDEX.get(name)`, where `FLAG_INDEX` is a `Map` built from `FLAGS`. `policyFlags()` returns, in registry order, rows whose `policy` is not `undefined`. `findUnregistered(reads)` drops reads whose name is exempt, then for `form === "template"` checks the name against family prefixes, and for other forms checks it against registered names. The row fields record per-consumer defaults and parsing descriptions as data; this fragment contains no code that parses those environment values itself.

For the FSM gate, `parseFsmMode` trims and lowercases its input and returns `shadow` or `enforce` only for those exact values, otherwise `off`. `parseFsmBindings` returns an empty `Map` for undefined or blank input, and `ok: false` with a problem string for invalid JSON, a non-object/array/null top level, more than `FSM_MAX_BINDINGS` entries, an empty repository key, a non-object binding, keys other than `project`, `table_name`, and `contract_id`, or any of those fields failing `NAME` (`/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`); a missing `contract_id` defaults to `DEFAULT_CONTRACT_ID`, and map keys are trimmed and lowercased. `parseTableVersion` accepts only strings matching `/^\d{1,6}(\.\d{1,6}){0,3}$/` and returns numeric parts, else `null`; `compareVersions` treats missing parts as zero. `versionPolicy` rejects an unparsable next version as `version_invalid`, allows publication when there is no current pin or the current version is unparsable, allows same-version/same-digest as a republish, returns `version_immutable` for same version with a different digest, and `version_not_forward` for an older version. `publicationStatus` applies this precedence: no pin gives `unpublished`; `pin.contract_major` below the newest contract major gives `contract-stale`; no submission with the pin's exact `table_version` and `digest_matches_pin` gives `unverified-pin`; a matching submission with no verdict gives `unevaluated`; a verdict corpus version below the newest gives `corpus-stale`; otherwise `pass` gives `conformant` and `fail` gives `non-conformant`. `isAllowedToRun` is true only for `conformant`, and `claimDecision` proceeds without an advisory for allowed statuses, refuses with the status in `enforce` mode, and proceeds with an advisory in `shadow` mode.

## Connections

`packages/mcp-server/src/flag-registry.ts` part 2 references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, whose declarations are not in the provided part; its rows record `readBy` targets across `packages/mcp-server/src`, `observability`, `scripts`, `cli`, `host`, `collectors`, `projector`, `corpus`, and `infra/vps`. `packages/mcp-server/src/fsm-contract-gate.ts` imports only the type `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`.

## Review notes

Check registry changes for duplicate row names, since `registeredNames()` deduplicates via a `Set` while `FLAG_INDEX` is built with `new Map(...)`. Check changes to `findUnregistered` for the template-versus-literal distinction and for exemptions masking a real read. For the FSM gate, check the binding count test, which runs before key trimming/lowercasing collapses entries into the `Map`; the `versionPolicy` branch that allows publication when the current pin's version is unparsable; and `publicationStatus`, which uses the first submission matching version and digest, so input ordering affects which verdict is considered.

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
